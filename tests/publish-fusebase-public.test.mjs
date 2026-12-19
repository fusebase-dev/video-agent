import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { internalHosts } from "../scripts/build-packages.mjs";
import {
  MEDIA_ACCESS_NOTICE,
  publishFusebase,
  renderedGuideMarkdown,
} from "../src/publish-fusebase.mjs";

const TOKEN_VARS = [
  "FUSEBASE_TOKEN",
  "FUSEBASE_API_URL",
  "GATE_TOKEN",
  "GATE_DEV_TOKEN",
  "VG_GATE_BASE_URL",
];
async function withEnv(values, callback) {
  const saved = Object.fromEntries(TOKEN_VARS.map((k) => [k, process.env[k]]));
  for (const key of TOKEN_VARS) delete process.env[key];
  Object.assign(process.env, values);
  try {
    return await callback();
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
}

async function renderedFixture(callback) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-fusebase-"));
  try {
    const files = {
      "guide.v1.mp4": Buffer.from("video bytes"),
      "guide.v1.vtt": Buffer.from("WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n"),
      "guide.v1.jpg": Buffer.from("poster"),
    };
    const roles = { mp4: "video", vtt: "captions", jpg: "poster" };
    for (const [name, bytes] of Object.entries(files))
      await fs.writeFile(path.join(root, name), bytes);
    const manifest = {
      schemaVersion: 1,
      title: "Create a project",
      durationSeconds: 70,
      chapters: [
        { id: "a", title: "Open projects", startSeconds: 0 },
        { id: "b", title: "Name it\nand save", startSeconds: 65.4 },
      ],
      artifacts: Object.entries(files).map(([file, bytes]) => ({
        file,
        role: roles[file.split(".").pop()],
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      })),
      verification: { media: "passed" },
    };
    const file = path.join(root, "guide.v1.json");
    await fs.writeFile(file, JSON.stringify(manifest));
    await callback({ root, file });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

function gateFixture(log) {
  let markdown = "";
  return async (raw, options) => {
    const url = new URL(raw);
    log.push({
      url: url.href,
      method: options.method,
      at: log.notices?.length,
    });
    if (url.hostname === "upload.example")
      return new Response("", { headers: { etag: '"p"' } });
    const body =
      typeof options.body === "string" ? JSON.parse(options.body) : {};
    const route = url.pathname;
    let data;
    if (route.endsWith("/me"))
      data = {
        authenticated: true,
        user: { id: 1 },
        auth: { scopes: [{ scopeType: "org", scopeId: "org" }] },
      };
    else if (route.endsWith("/workspaces"))
      data = { workspaces: [{ id: "ws", isDefault: true }] };
    else if (route.endsWith("/notes/folders"))
      data = { folders: [{ globalId: "folder", title: "Video Guides" }] };
    else if (route.endsWith("/uploads/start")) {
      log.uploads = [...(log.uploads || []), body.contentType];
      data = {
        uploadId: body.filename,
        partSize: 1024,
        uploadUrl: "https://upload.example/x",
      };
    } else if (route.endsWith("/complete"))
      data = { committed: true, storedFileUUID: `stored-${body.contentType}` };
    else if (route.endsWith("/markdown-notes")) {
      markdown = body.markdown;
      log.markdown = markdown;
      data = { note: { globalId: "note" } };
    } else if (route.endsWith("/attachments")) {
      const link = `https://media.example/${body.storedFileUUID}`;
      markdown += `\n${link}`;
      log.alts = [...(log.alts || []), body.alt];
      data = { url: link, markdown: link };
    } else data = { note: { markdown, url: "https://notes.example/note" } };
    return Response.json(data);
  };
}

test("sign-in uses FUSEBASE_TOKEN with the user's FUSEBASE_API_URL and names no internal host", async () => {
  const source = await fs.readFile(
    new URL("../src/publish-fusebase.mjs", import.meta.url),
    "utf8",
  );
  assert.ok(!internalHosts.test(source));
  await withEnv({}, () =>
    assert.rejects(publishFusebase("x.mp4"), /FUSEBASE_TOKEN.*files\.write/s),
  );
  await renderedFixture(async ({ file }) => {
    await withEnv({ FUSEBASE_TOKEN: "personal" }, () =>
      assert.rejects(
        publishFusebase(file, { fetcher: () => assert.fail("request") }),
        /FUSEBASE_API_URL.*no built-in host/s,
      ),
    );
    const log = [];
    await withEnv(
      {
        FUSEBASE_TOKEN: "personal",
        FUSEBASE_API_URL: "https://api.example/api/v1",
        VG_GATE_BASE_URL: "https://dev-gate.example/api/v1",
      },
      async () => {
        const seen = [];
        const fetcher = async (url, options) => {
          seen.push([new URL(url).origin, options.headers.Authorization]);
          return gateFixture(log)(url, options);
        };
        await publishFusebase(file, { fetcher, dryRun: true });
        assert.ok(seen.length > 0);
        for (const [origin, auth] of seen) {
          assert.equal(origin, "https://api.example");
          assert.equal(auth, "Bearer personal");
        }
      },
    );
    await withEnv(
      {
        FUSEBASE_TOKEN: "personal",
        FUSEBASE_API_URL: "https://api.example/api/v1",
      },
      async () => {
        const fetcher = async () => new Response("", { status: 401 });
        await assert.rejects(
          publishFusebase(file, { fetcher, dryRun: true }),
          /rejected the token.*FUSEBASE_TOKEN/s,
        );
      },
    );
  });
});

test("rendered guide publishes video, captions and chapters after the media notice", async () => {
  await renderedFixture(async ({ root, file }) => {
    const log = [];
    log.notices = [];
    const options = {
      token: "personal",
      baseUrl: "https://api.example/api/v1",
      fetcher: gateFixture(log),
      notify: (message) => log.notices.push(message),
    };
    const preview = await publishFusebase(file, { ...options, dryRun: true });
    assert.deepEqual(preview.files, ["guide.v1.mp4", "guide.v1.vtt"]);
    assert.deepEqual(preview.mediaAccess, {
      directUrl: "public",
      note: "not-shared",
    });
    assert.equal(preview.notice, MEDIA_ACCESS_NOTICE);
    assert.equal(preview.title, "Create a project");
    assert.ok(log.every((call) => call.method === "GET"));
    assert.equal(log.notices.length, 0);

    const result = await publishFusebase(file, options);
    assert.equal(result.status, "complete");
    assert.equal(result.noteUrl, "https://notes.example/note");
    assert.deepEqual(log.uploads, ["video/mp4", "text/vtt"]);
    assert.deepEqual(log.alts, ["Watch the video guide", "Captions (WebVTT)"]);
    assert.match(
      log.markdown,
      /## Chapters\n\n- 0:00 Open projects\n- 1:05 Name it and save/,
    );
    assert.deepEqual(log.notices, [MEDIA_ACCESS_NOTICE]);
    const firstWrite = log.find((call) => call.method !== "GET");
    assert.equal(firstWrite.at, 1, "notice is shown before the first write");
    assert.equal(result.mediaAccess.directUrl, "public");

    // A changed caption file is refused before any request.
    await fs.writeFile(path.join(root, "guide.v1.vtt"), "WEBVTT\n\nchanged");
    const before = log.length;
    await assert.rejects(
      publishFusebase(file, { ...options, receipt: path.join(root, "r.json") }),
      /differs from the renderer manifest/,
    );
    assert.equal(log.length, before);
  });
});

test("chapter markdown formats hours and keeps a description", () => {
  const markdown = renderedGuideMarkdown(
    { chapters: [{ title: "Late", startSeconds: 3725.9 }] },
    "  Intro text  ",
  );
  assert.equal(markdown, "Intro text\n\n## Chapters\n\n- 1:02:05 Late\n");
});

test("importing the publish modules loads no AWS SDK and makes no request", () => {
  const script = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({ resolve(specifier, context, next) {
      if (specifier.startsWith("@aws-sdk/")) loaded.push(specifier);
      return next(specifier, context);
    }});
    globalThis.fetch = () => { throw new Error("request made"); };
    await import(${JSON.stringify(new URL("../src/publish.mjs", import.meta.url).href)});
    await import(${JSON.stringify(new URL("../src/publish-fusebase.mjs", import.meta.url).href)});
    process.stdout.write(JSON.stringify(loaded));
  `;
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      encoding: "utf8",
    },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "[]");
});
