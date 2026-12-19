import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  preparePublication,
  publishManifest,
  verifyDelivery,
} from "../src/publish.mjs";

const options = {
  bucket: "demo-guides",
  region: "us-east-1",
  prefix: "how-to/",
};
async function fixture(callback) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-guides-publish-"),
  );
  const manifest = {
    schemaVersion: 1,
    guideId: "demo",
    videoId: "basic",
    language: "en",
    title: "Demo",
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
    await fs.writeFile(path.join(directory, file), bytes);
    manifest.artifacts.push({
      role,
      file,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  const file = path.join(directory, "demo.v1.manifest.json");
  await fs.writeFile(file, JSON.stringify(manifest));
  try {
    await callback({ directory, file, manifest });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
function awsError(status, name = "S3Error") {
  return Object.assign(new Error("Do not leak service details"), {
    name,
    $metadata: { httpStatusCode: status },
  });
}
class MemoryS3 {
  constructor() {
    this.objects = new Map();
    this.calls = [];
  }
  async send(command) {
    const input = command.input;
    this.calls.push({ name: command.constructor.name, input });
    if (command.constructor.name === "HeadObjectCommand") {
      if (this.denyHead) throw awsError(403, "AccessDenied");
      const item = this.objects.get(input.Key);
      if (!item) throw awsError(404, "NotFound");
      return item;
    }
    if (command.constructor.name === "PutObjectCommand") {
      if (
        this.failPutAt ===
        this.calls.filter((call) => call.name === "PutObjectCommand").length
      )
        throw awsError(500);
      if (this.race) this.objects.set(input.Key, { protected: true });
      if (this.objects.has(input.Key))
        throw awsError(412, "PreconditionFailed");
      assert.equal(input.IfNoneMatch, "*");
      const chunks = [];
      for await (const chunk of input.Body) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      assert.equal(
        createHash("sha256").update(bytes).digest("base64"),
        input.ChecksumSHA256,
      );
      this.objects.set(input.Key, {
        ContentLength: bytes.length,
        ContentType: input.ContentType,
        CacheControl: input.CacheControl,
        Metadata: input.Metadata,
        ChecksumSHA256: input.ChecksumSHA256,
        VersionId: "test-version",
      });
      return {};
    }
    throw new Error("Unexpected S3 mutation");
  }
}

test("dry-run validates hashes and keys without AWS or report writes", async () =>
  fixture(async ({ file, directory }) => {
    const result = await publishManifest(
      file,
      { ...options, dryRun: true },
      {
        client: {
          send() {
            throw new Error("Must not contact AWS");
          },
        },
      },
    );
    assert.equal(result.status, "dry-run");
    assert.deepEqual(
      result.objects.map((item) => item.key),
      ["how-to/demo.v1.mp4", "how-to/demo.v1.jpg", "how-to/demo.v1.vtt"],
    );
    assert.equal((await fs.readdir(directory)).length, 4);
  }));
test("rejects tampered files and unversioned names before AWS calls", async () =>
  fixture(async ({ file, directory, manifest }) => {
    await fs.writeFile(path.join(directory, "demo.v1.mp4"), "changed");
    await assert.rejects(preparePublication(file, options), /differs/);
    manifest.artifacts[0].file = "unversioned.mp4";
    await fs.writeFile(file, JSON.stringify(manifest));
    await assert.rejects(preparePublication(file, options), /versioned/);
  }));
test("only public bundle files are accepted; credentials are never API parameters", async () =>
  fixture(async ({ file, manifest }) => {
    manifest.artifacts.push({ role: "internal", file: "run.json" });
    await fs.writeFile(file, JSON.stringify(manifest));
    await assert.rejects(preparePublication(file, options), /exactly three/);
    await assert.rejects(
      preparePublication(file, { ...options, prefix: "../private" }),
      /relative S3 prefix/,
    );
  }));
test("uploads three conditional checksum-protected objects and verifies S3 metadata", async () =>
  fixture(async ({ file }) => {
    const client = new MemoryS3();
    const result = await publishManifest(file, options, { client });
    assert.equal(result.status, "published");
    assert.equal(result.objects.length, 3);
    assert.equal(result.cdn.status, "not-checked");
    assert.equal(
      client.calls.filter((call) => call.name === "PutObjectCommand").length,
      3,
    );
    assert.ok(
      client.calls
        .slice(0, 3)
        .every((call) => call.name === "HeadObjectCommand"),
    );
    assert.equal(JSON.stringify(result).includes("credential"), false);
  }));
test("existing key stops entire bundle before writes; resume only reuses matching objects", async () =>
  fixture(async ({ file }) => {
    const client = new MemoryS3();
    await publishManifest(file, options, { client });
    client.calls = [];
    await assert.rejects(
      publishManifest(file, options, { client }),
      /already exists/,
    );
    assert.equal(
      client.calls.filter((call) => call.name === "PutObjectCommand").length,
      0,
    );
    const resumed = await publishManifest(
      file,
      { ...options, resume: true },
      { client },
    );
    assert.ok(resumed.objects.every((item) => item.status === "reused"));
    client.objects.get("how-to/demo.v1.mp4").Metadata = { sha256: "other" };
    await assert.rejects(
      publishManifest(file, { ...options, resume: true }, { client }),
      /already exists/,
    );
  }));
test("403 HEAD never becomes a PUT; a racing writer is protected by If-None-Match", async () =>
  fixture(async ({ file }) => {
    const forbidden = new MemoryS3();
    forbidden.denyHead = true;
    await assert.rejects(
      publishManifest(file, options, { client: forbidden }),
      /AccessDenied/,
    );
    assert.equal(
      forbidden.calls.filter((call) => call.name === "PutObjectCommand").length,
      0,
    );
    const race = new MemoryS3();
    race.race = true;
    await assert.rejects(
      publishManifest(file, options, { client: race }),
      /PreconditionFailed/,
    );
    assert.deepEqual(race.objects.get("how-to/demo.v1.mp4"), {
      protected: true,
    });
  }));
test("partial failures retain progress and resume uploads only remaining files", async () =>
  fixture(async ({ file }) => {
    const client = new MemoryS3();
    client.failPutAt = 2;
    await assert.rejects(
      publishManifest(file, options, { client }),
      /PUT poster/,
    );
    const failed = JSON.parse(
      await fs.readFile(file.replace(".json", ".publication.json")),
    );
    assert.equal(failed.status, "failed");
    assert.equal(failed.objects.length, 1);
    client.failPutAt = undefined;
    const result = await publishManifest(
      file,
      { ...options, resume: true },
      { client },
    );
    assert.deepEqual(
      result.objects.map((item) => item.status),
      ["reused", "uploaded", "uploaded"],
    );
  }));
test("CDN checks MIME, byte ranges and requested origin without downloading the video", async () => {
  const catalogue = {
    src: "https://cdn.example/a.mp4",
    poster: "https://cdn.example/a.jpg",
    captions: "https://cdn.example/a.vtt",
  };
  const items = [
    { role: "video", mime: "video/mp4", bytes: 2048 },
    { role: "poster", mime: "image/jpeg", bytes: 2 },
    { role: "captions", mime: "text/vtt", bytes: 3 },
  ];
  const fetcher = async (url, request) => {
    if (request.method === "HEAD") {
      const item = items.find(
        (item) =>
          url ===
          catalogue[
            { video: "src", poster: "poster", captions: "captions" }[item.role]
          ],
      );
      return new Response(null, {
        status: 200,
        headers: {
          "content-type": item.mime,
          "content-length": String(item.bytes),
          "access-control-allow-origin": "*",
        },
      });
    }
    assert.equal(request.headers.Range, "bytes=0-1023");
    return new Response(Buffer.alloc(1024), {
      status: 206,
      headers: {
        "content-range": "bytes 0-1023/2048",
        "access-control-allow-origin": "*",
      },
    });
  };
  const result = await verifyDelivery(catalogue, items, {
    origin: "https://app.example",
    fetcher,
  });
  assert.equal(result.cors, "passed");
  await assert.rejects(
    verifyDelivery(catalogue, items, {
      fetcher: async () => new Response(null, { status: 200 }),
    }),
    /HEAD/,
  );
});
test("CDN failure leaves a failed report and no ready catalogue", async () =>
  fixture(async ({ file }) => {
    await assert.rejects(
      publishManifest(
        file,
        { ...options, baseUrl: "https://cdn.example/how-to/" },
        {
          client: new MemoryS3(),
          fetcher: async () => new Response(null, { status: 404 }),
        },
      ),
      /CDN/,
    );
    const report = JSON.parse(
      await fs.readFile(file.replace(".json", ".publication.json")),
    );
    assert.equal(report.status, "failed");
    assert.equal(report.objects.length, 3);
    assert.equal(report.catalogue, undefined);
  }));
