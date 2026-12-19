import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { publishManifest } from "../src/publish.mjs";

test("official S3 SDK uploads and resumes against a local HTTP object store", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-guides-s3-"));
  const objects = new Map(),
    calls = [];
  const server = http.createServer(async (request, response) => {
    const key = new URL(request.url, "http://localhost").pathname;
    calls.push(`${request.method} ${key}`);
    const existing = objects.get(key);
    if (request.method === "HEAD") {
      if (!existing) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.writeHead(200, {
        "content-length": existing.bytes.length,
        "content-type": existing.mime,
        "cache-control": existing.cache,
        "x-amz-meta-sha256": existing.sha256,
        "x-amz-checksum-sha256": Buffer.from(existing.sha256, "hex").toString(
          "base64",
        ),
        "x-amz-version-id": "local-test-version",
      });
      response.end();
      return;
    }
    if (request.method === "PUT") {
      if (existing || request.headers["if-none-match"] !== "*") {
        response.writeHead(412, { "content-type": "application/xml" });
        response.end("<Error><Code>PreconditionFailed</Code></Error>");
        return;
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const checksum = createHash("sha256").update(bytes).digest("base64");
      if (checksum !== request.headers["x-amz-checksum-sha256"]) {
        response.writeHead(400, { "content-type": "application/xml" });
        response.end("<Error><Code>BadDigest</Code></Error>");
        return;
      }
      objects.set(key, {
        bytes,
        mime: request.headers["content-type"],
        cache: request.headers["cache-control"],
        sha256: request.headers["x-amz-meta-sha256"],
      });
      response.writeHead(200, {
        "x-amz-checksum-sha256": checksum,
        "x-amz-version-id": "local-test-version",
        etag: '"test-etag"',
      });
      response.end();
      return;
    }
    response.writeHead(405);
    response.end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const client = new S3Client({
    region: "us-east-1",
    endpoint: `http://127.0.0.1:${server.address().port}`,
    forcePathStyle: true,
    credentials: {
      accessKeyId: "LOCAL_TEST_ONLY",
      secretAccessKey: "LOCAL_TEST_ONLY",
    },
    maxAttempts: 1,
  });
  try {
    const manifest = {
      schemaVersion: 1,
      guideId: "demo",
      videoId: "basic",
      title: "Demo",
      language: "en",
      durationSeconds: 1,
      chapters: [{ id: "start", title: "Start", startSeconds: 0 }],
      verification: { media: "passed" },
      artifacts: [],
    };
    for (const [role, extension] of [
      ["video", "mp4"],
      ["poster", "jpg"],
      ["captions", "vtt"],
    ]) {
      const bytes = Buffer.from(`local-test-${role}`),
        file = `demo.v1.${extension}`;
      await fs.writeFile(path.join(root, file), bytes);
      manifest.artifacts.push({
        role,
        file,
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
    const file = path.join(root, "demo.manifest.json");
    await fs.writeFile(file, JSON.stringify(manifest));
    const options = {
      bucket: "demo-guides",
      region: "us-east-1",
      prefix: "how-to/",
    };
    const report = await publishManifest(file, options, { client });
    assert.equal(report.status, "published");
    assert.equal(objects.size, 3);
    assert.equal(calls.filter((call) => call.startsWith("PUT ")).length, 3);
    await assert.rejects(
      publishManifest(file, options, { client }),
      /already exists/,
    );
    const resumed = await publishManifest(
      file,
      { ...options, resume: true },
      { client },
    );
    assert.ok(resumed.objects.every((item) => item.status === "reused"));
    assert.equal(calls.filter((call) => call.startsWith("PUT ")).length, 3);
  } finally {
    client.destroy();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  }
});
