import { screenshotMarkdown } from "./screenshot-guide.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const MEDIA_ACCESS_NOTICE =
  "Uploaded media gets a direct URL that anyone holding it can open, even when the note itself is not shared. Restricting the note later does not revoke a copied media link.";
const TOKEN_HELP =
  "Set FUSEBASE_TOKEN to a personal FuseBase API token (environment or --env-file). It needs org.read, notes.read, notes.markdown.read, notes.markdown.write and files.write; notes.write only to create the Video Guides folder.";
const MAX_MEDIA = 200 * 1024 * 1024;

const URL_HELP =
  "Set FUSEBASE_API_URL to your FuseBase API base URL (environment or --env-file); the CLI has no built-in host.";

function resolveConnection(options) {
  const env = process.env;
  // No host is built in: the user names the API. FUSEBASE_TOKEN follows only
  // FUSEBASE_API_URL, so a team setting such as VG_GATE_BASE_URL never
  // redirects a personal token. GATE_TOKEN and GATE_DEV_TOKEN stay accepted
  // for team members together with VG_GATE_BASE_URL.
  let token = options.token || env.FUSEBASE_TOKEN;
  let baseUrl = options.baseUrl || env.FUSEBASE_API_URL;
  if (!token) {
    token = env.GATE_TOKEN || env.GATE_DEV_TOKEN;
    baseUrl = options.baseUrl || env.VG_GATE_BASE_URL || env.FUSEBASE_API_URL;
  }
  if (!token) throw Error(TOKEN_HELP);
  if (/\s/.test(token)) throw Error("The FuseBase token contains whitespace.");
  return { token, baseUrl };
}

function apiBase(baseUrl) {
  if (!baseUrl) throw Error(URL_HELP);
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw Error(URL_HELP);
  }
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw Error(
      "FuseBase API URL must use HTTPS without credentials, query or fragment.",
    );
  return base;
}

async function checkedFile(file, expected) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size < 1 || stat.size > MAX_MEDIA)
    throw Error(
      `${path.basename(file)} must be a file between 1 byte and 200 MiB.`,
    );
  if (expected) {
    const bytes = await fs.readFile(file);
    if (
      bytes.length !== expected.bytes ||
      createHash("sha256").update(bytes).digest("hex") !== expected.sha256
    )
      throw Error(`${path.basename(file)} differs from the renderer manifest.`);
  }
  return stat;
}

const clock = (seconds) => {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
};
const plain = (text) =>
  String(text)
    .replace(/[\r\n]+/g, " ")
    .trim();

/** Markdown for a rendered guide: description, then chapters with start times. */
export function renderedGuideMarkdown(manifest, description) {
  const lines = [description?.trim() || "AI-narrated video guide.", ""];
  if (manifest.chapters?.length) {
    lines.push("## Chapters", "");
    for (const chapter of manifest.chapters)
      lines.push(`- ${clock(chapter.startSeconds)} ${plain(chapter.title)}`);
    lines.push("");
  }
  return lines.join("\n");
}

// Explicit publication only. A receipt prevents accidental duplicate writes;
// uncertain writes require inspection instead of an automatic retry.
export async function publishFusebase(video, options = {}) {
  const {
    fetcher = fetch,
    notify = (message) => process.stderr.write(`${message}\n`),
  } = options;
  const { token, baseUrl } = resolveConnection(options);
  let guide, rendered;
  const media = [];
  let screenshotBytes = 0;
  if (!/\.mp4$/i.test(video)) {
    const json = JSON.parse(await fs.readFile(video, "utf8"));
    if (json.schemaVersion === 1 && Array.isArray(json.artifacts)) {
      // Renderer manifest: the video with its captions and chapters.
      rendered = json;
      if (json.verification?.media !== "passed")
        throw Error("Use a renderer manifest whose media verification passed.");
      for (const [role, mime] of [
        ["video", "video/mp4"],
        ["captions", "text/vtt"],
      ]) {
        const items = json.artifacts.filter((a) => a.role === role);
        const item = items[0];
        if (
          items.length !== 1 ||
          typeof item.file !== "string" ||
          path.basename(item.file) !== item.file
        )
          throw Error(`The renderer manifest needs exactly one ${role} file.`);
        const file = path.join(path.dirname(video), item.file);
        await checkedFile(file, item);
        media.push({ file, mime, role });
      }
    } else {
      guide = json;
      if (
        guide.kind !== "screenshot-guide" ||
        !Array.isArray(guide.steps) ||
        !guide.steps.length ||
        guide.steps.length > 30
      )
        throw Error(
          "Provide an MP4, a renderer manifest or a screenshot guide manifest.",
        );
      for (const [i, step] of guide.steps.entries()) {
        const filename = `step-${String(i + 1).padStart(2, "0")}.png`;
        if (step.image !== filename)
          throw Error("Invalid screenshot filename.");
        const file = path.join(path.dirname(video), filename),
          bytes = await fs.readFile(file);
        if (bytes.length < 8 || bytes.length > 32 * 1024 * 1024)
          throw Error("Screenshot must be between 8 bytes and 32 MiB.");
        screenshotBytes += bytes.length;
        if (screenshotBytes > MAX_MEDIA)
          throw Error("Screenshot guide exceeds 200 MiB.");
        const expected = guide.artifacts?.find((a) => a.file === filename);
        if (
          !expected ||
          bytes.length !== expected.bytes ||
          createHash("sha256").update(bytes).digest("hex") !==
            expected.sha256 ||
          bytes.readUInt32BE(0) !== 0x89504e47
        )
          throw Error("Screenshot differs from its export manifest.");
        media.push({ file, mime: "image/png", role: "screenshot" });
      }
    }
  } else media.push({ file: video, mime: "video/mp4", role: "video" });
  const stat = await fs.stat(video);
  if (!stat.isFile() || stat.size < 1 || stat.size > MAX_MEDIA)
    throw Error("Video must be between 1 byte and 200 MiB.");
  let mediaBytes = 0;
  for (const asset of media) mediaBytes += (await fs.stat(asset.file)).size;
  const base = apiBase(baseUrl);
  const title =
    options.title ||
    guide?.title ||
    rendered?.title ||
    path.basename(video, path.extname(video));
  const description = options.description
    ? await fs.readFile(options.description, "utf8")
    : undefined;
  let markdown = guide
    ? screenshotMarkdown(guide)
    : rendered
      ? renderedGuideMarkdown(rendered, description)
      : description || "AI-narrated video guide.\n";
  const receipt = options.receipt || `${video}.fusebase.json`;
  const request = async (
    route,
    body,
    method = body === undefined ? "GET" : "POST",
  ) => {
    let response;
    try {
      response = await fetcher(base.href.replace(/\/$/, "") + route, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(120000),
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw Error(
        `FuseBase ${method} request failed. No automatic retry; inspect the receipt before publishing again.`,
      );
    }
    if (!response.ok)
      throw Error(
        response.status === 401
          ? `FuseBase rejected the token (HTTP 401). ${TOKEN_HELP}`
          : `FuseBase returned HTTP ${response.status}. Check the token's permissions and the destination; inspect the receipt before retrying.`,
      );
    return response.json();
  };
  const me = await request("/me");
  if (!me.authenticated || !me.user?.id)
    throw Error(`A personal FuseBase token is required. ${TOKEN_HELP}`);
  const orgs = (me.auth?.scopes || []).filter(
    (s) => s.scopeType === "org" && s.scopeId !== "*",
  );
  const org = options.org || (orgs.length === 1 ? orgs[0].scopeId : null);
  if (!org) throw Error("Choose an organization with --org.");
  const enc = encodeURIComponent;
  const root = `/${enc(org)}`;
  const { workspaces } = await request(`${root}/workspaces`);
  const workspace =
    options.workspace || workspaces.find((w) => w.isDefault)?.id;
  if (!workspace || !workspaces.some((w) => w.id === workspace))
    throw Error(
      "Choose an accessible workspace with --workspace; no accessible default was found.",
    );
  const scope = `${root}/workspaces/${enc(workspace)}`;
  const { folders } = await request(`${scope}/notes/folders`);
  let folder =
    options.folder ||
    folders
      .filter(
        (f) =>
          f.title === "Video Guides" &&
          (!f.parentId || f.parentId === "default"),
      )
      .sort((a, b) => a.globalId.localeCompare(b.globalId))[0]?.globalId;
  if (
    options.folder &&
    options.folder !== "default" &&
    !folders.some((f) => f.globalId === options.folder)
  )
    throw Error("Choose an accessible folder with --folder.");
  const mediaAccess = { directUrl: "public", note: "not-shared" };
  if (options.dryRun)
    return {
      dryRun: true,
      apiUrl: base.origin,
      orgId: org,
      workspaceId: workspace,
      folderId: folder || "Video Guides (create)",
      title,
      files: media.map((a) => path.basename(a.file)),
      bytes: mediaBytes,
      mediaAccess,
      notice: MEDIA_ACCESS_NOTICE,
    };
  notify(MEDIA_ACCESS_NOTICE);
  await fs.mkdir(path.dirname(path.resolve(receipt)), { recursive: true });
  const handle = await fs.open(receipt, "wx", 0o600).catch(() => {
    throw Error(
      `Receipt already exists: ${receipt}. Inspect it before another publication.`,
    );
  });
  const state = {
    status: "running",
    orgId: org,
    workspaceId: workspace,
    title,
    mediaAccess,
  };
  const save = async () => {
    await handle.truncate(0);
    await handle.write(JSON.stringify(state, null, 2) + "\n", 0, "utf8");
    await handle.sync();
  };
  try {
    await save();
    if (!folder) {
      state.stage = "creating folder";
      await save();
      folder = (
        await request(`${scope}/notes/folders`, {
          title: "Video Guides",
          parentId: "default",
        })
      ).folder?.globalId;
      if (!folder) throw Error("FuseBase did not confirm folder creation.");
    }
    state.folderId = folder;
    state.files = {};
    for (const asset of media) {
      const assetStat = await fs.stat(asset.file);
      state.stage = `uploading ${path.basename(asset.file)}`;
      await save();
      const upload = await request(`${root}/files/uploads/start`, {
        filename: path.basename(asset.file),
        size: assetStat.size,
        contentType: asset.mime,
        folder: "video-guides",
      });
      const urls = upload.partsUrls?.length
        ? upload.partsUrls
        : [upload.uploadUrl];
      if (
        !Number.isSafeInteger(upload.partSize) ||
        upload.partSize < 1 ||
        urls.length !== Math.ceil(assetStat.size / upload.partSize)
      )
        throw Error("Invalid multipart upload response.");
      const parts = [],
        input = await fs.open(asset.file, "r");
      try {
        for (let i = 0; i < urls.length; i++) {
          const url = new URL(urls[i]);
          if (url.protocol !== "https:" || url.username || url.password)
            throw Error("Invalid upload URL.");
          const bytes = Buffer.alloc(
            Math.min(upload.partSize, assetStat.size - i * upload.partSize),
          );
          if (
            (await input.read(bytes, 0, bytes.length, i * upload.partSize))
              .bytesRead !== bytes.length
          )
            throw Error("Video changed during upload.");
          const headers = Object.fromEntries(
            Object.entries(upload.headers || {}).filter(
              ([key]) =>
                !/^(authorization|cookie|proxy-authorization)$/i.test(key),
            ),
          );
          const response = await fetcher(url, {
            method: "PUT",
            headers,
            body: bytes,
            redirect: "error",
            signal: AbortSignal.timeout(120000),
          });
          const etag = response.headers.get("etag")?.replace(/^"|"$/g, "");
          if (!response.ok || !etag) throw Error("Media upload failed.");
          parts.push({ etag, partNumber: i + 1 });
        }
      } finally {
        await input.close();
      }
      const file = await request(
        `${root}/files/uploads/${enc(upload.uploadId)}/complete`,
        {
          tempStoredfileName: upload.tempStoredfileName,
          parts,
          contentType: asset.mime,
          folder: "video-guides",
        },
      );
      if (!file.committed || !file.storedFileUUID)
        throw Error("FuseBase did not confirm the uploaded file.");
      state.files[path.basename(asset.file)] = file.storedFileUUID;
      state.storedFileUUID = file.storedFileUUID;
      await save();
    }
    state.stage = "creating note";
    await save();
    const result = await request(`${scope}/markdown-notes`, {
      title,
      parentId: folder,
      markdown,
    });
    state.noteId = result.note?.globalId;
    if (!state.noteId) throw Error("FuseBase did not confirm note creation.");
    state.attachmentURLs = {};
    for (const asset of media) {
      state.stage = `attaching ${path.basename(asset.file)}`;
      await save();
      const attached = await request(
        `${scope}/markdown-notes/${enc(state.noteId)}/attachments`,
        {
          storedFileUUID: state.files[path.basename(asset.file)],
          alt:
            asset.role === "captions"
              ? "Captions (WebVTT)"
              : guide
                ? path.basename(asset.file)
                : "Watch the video guide",
        },
      );
      if (!attached.url || !attached.markdown)
        throw Error("FuseBase did not confirm the attachment.");
      state.attachmentURLs[path.basename(asset.file)] = attached.url;
      await save();
    }
    let verified = await request(
      `${scope}/markdown-notes/${enc(state.noteId)}`,
    );
    if (guide) {
      markdown = screenshotMarkdown(
        guide,
        (step) => state.attachmentURLs[step.image],
      );
      state.stage = "placing screenshots with steps";
      await save();
      await request(
        `${scope}/markdown-notes/${enc(state.noteId)}/content`,
        { markdown, revision: verified.note.revision },
        "PUT",
      );
      verified = await request(`${scope}/markdown-notes/${enc(state.noteId)}`);
    }
    if (
      !Object.values(state.attachmentURLs).every((url) =>
        verified.note?.markdown?.includes(url),
      )
    )
      throw Error("An attachment was not found in the note.");
    state.status = "complete";
    state.stage = "verified attachment";
    state.noteUrl = verified.note.url || result.note.url;
    await save();
    return state;
  } catch (error) {
    state.status = "needs-inspection";
    await save();
    throw Error(
      `${error.message} Receipt: ${receipt}. No automatic retry or public sharing was performed.`,
    );
  } finally {
    await handle.close();
  }
}
