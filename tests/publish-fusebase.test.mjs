import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { publishFusebase } from "../src/publish-fusebase.mjs";

test("Gate publication uploads multipart without bearer, verifies attachment and refuses duplicates", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vg-gate-"));
  try {
    const video = path.join(tmp, "guide.mp4");
    await fs.writeFile(video, "video bytes");
    const calls = [];
    let failAttach = false;
    const fetcher = async (url, opts) => {
      url = new URL(url);
      calls.push([url.pathname, opts.method]);
      if (url.hostname === "uploads.example") {
        assert.equal(opts.headers.Authorization, undefined);
        assert.equal(opts.headers.authorization, undefined);
        assert.equal(opts.body.toString(), "video bytes");
        return new Response("", { headers: { etag: '"part"' } });
      }
      assert.equal(opts.headers.Authorization, "Bearer test-token");
      const route = url.pathname.replace("/api/v1", "");
      let result;
      if (route === "/me")
        result = {
          authenticated: true,
          user: { id: 1 },
          auth: { scopes: [{ scopeType: "org", scopeId: "org" }] },
        };
      else if (route === "/org/workspaces")
        result = {
          workspaces: [{ id: "wrong" }, { id: "right", isDefault: true }],
        };
      else if (route.endsWith("/notes/folders"))
        result =
          opts.method === "GET"
            ? { folders: [] }
            : { folder: { globalId: "guides" } };
      else if (route.endsWith("/uploads/start"))
        result = {
          uploadId: "upload",
          partSize: 100,
          uploadUrl: "https://uploads.example/video",
          headers: { authorization: "must-not-forward" },
        };
      else if (route.endsWith("/complete"))
        result = { committed: true, storedFileUUID: "stored" };
      else if (route.endsWith("/markdown-notes")) {
        const body = JSON.parse(opts.body);
        assert.equal(body.parentId, "guides");
        assert.ok(route.includes("/right/"));
        result = { note: { globalId: "note" } };
      } else if (route.endsWith("/attachments")) {
        if (failAttach) throw Error("lost response");
        result = { url: "https://media.example/video", markdown: "video" };
      } else
        result = {
          note: {
            markdown: "video https://media.example/video",
            url: "https://notes.example/note",
          },
        };
      return Response.json(result);
    };
    const options = {
      token: "test-token",
      baseUrl: "https://gate.example/api/v1",
      fetcher,
    };
    const preview = await publishFusebase(video, { ...options, dryRun: true });
    assert.equal(preview.workspaceId, "right");
    assert.ok(calls.every(([, method]) => method === "GET"));
    const result = await publishFusebase(video, options);
    assert.equal(result.status, "complete");
    assert.equal(result.noteUrl, "https://notes.example/note");
    const count = calls.filter(([, m]) => m === "POST").length;
    await assert.rejects(
      publishFusebase(video, options),
      /Receipt already exists/,
    );
    assert.equal(calls.filter(([, m]) => m === "POST").length, count);
    failAttach = true;
    const receipt = path.join(tmp, "failed.json");
    await assert.rejects(
      publishFusebase(video, { ...options, receipt }),
      /No automatic retry/,
    );
    const state = JSON.parse(await fs.readFile(receipt));
    assert.equal(state.noteId, "note");
    assert.equal(state.status, "needs-inspection");
    assert.ok(!JSON.stringify(state).includes("test-token"));
    assert.ok(!calls.some(([route]) => route.includes("share")));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("CLI publishes screenshot manifest as ordered note images and checks hashes before writes", async () => {
  const { createHash } = await import("node:crypto");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-gate-png-"));
  try {
    const image = Buffer.from("89504e470d0a1a0a", "hex");
    await fs.writeFile(path.join(root, "step-01.png"), image);
    const manifest = {
      kind: "screenshot-guide",
      title: "Illustrated",
      steps: [
        {
          title: "Open",
          description: "Choose Settings.",
          image: "step-01.png",
        },
      ],
      artifacts: [
        {
          file: "step-01.png",
          bytes: image.length,
          sha256: createHash("sha256").update(image).digest("hex"),
        },
      ],
    };
    const file = path.join(root, "guide.manifest.json");
    await fs.writeFile(file, JSON.stringify(manifest));
    let markdown = "",
      revision = 1,
      writes = 0;
    const fetcher = async (raw, options) => {
      const url = new URL(raw),
        route = url.pathname;
      const body =
        options.body && typeof options.body === "string"
          ? JSON.parse(options.body)
          : {};
      if (options.method !== "GET") writes++;
      if (url.hostname === "upload.example") {
        assert.equal(options.headers.Authorization, undefined);
        return new Response("", { headers: { etag: '"image"' } });
      }
      let data;
      if (route.endsWith("/me"))
        data = {
          authenticated: true,
          user: { id: 1 },
          auth: { scopes: [{ scopeType: "org", scopeId: "org" }] },
        };
      else if (route.endsWith("/workspaces"))
        data = { workspaces: [{ id: "workspace", isDefault: true }] };
      else if (route.endsWith("/notes/folders"))
        data = { folders: [{ globalId: "folder", title: "Video Guides" }] };
      else if (route.endsWith("/uploads/start")) {
        assert.equal(body.contentType, "image/png");
        data = {
          uploadId: "u",
          partSize: 100,
          uploadUrl: "https://upload.example/png",
        };
      } else if (route.endsWith("/complete"))
        data = { committed: true, storedFileUUID: "png" };
      else if (route.endsWith("/markdown-notes")) {
        markdown = body.markdown;
        data = { note: { globalId: "note" } };
      } else if (route.endsWith("/attachments")) {
        markdown += " attachment";
        revision++;
        data = {
          url: "https://media.example/step.png",
          markdown: "attachment",
        };
      } else if (route.endsWith("/content")) {
        assert.equal(body.revision, revision);
        markdown = body.markdown;
        revision++;
        data = { note: { markdown, revision } };
      } else
        data = {
          note: { markdown, revision, url: "https://notes.example/note" },
        };
      return Response.json(data);
    };
    const result = await publishFusebase(file, {
      token: "fixture",
      baseUrl: "https://gate.example/api/v1",
      folder: "folder",
      fetcher,
    });
    assert.equal(result.status, "complete");
    assert.ok(markdown.includes("![Step 1](https://media.example/step.png)"));
    const count = writes;
    await fs.writeFile(path.join(root, "step-01.png"), "changed");
    await assert.rejects(
      publishFusebase(file, { token: "fixture", fetcher }),
      /Screenshot/,
    );
    assert.equal(writes, count);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
