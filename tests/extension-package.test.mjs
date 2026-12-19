import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { publishExtensionPackage } from "../scripts/publish-extension-package.mjs";

test("extension registry upload uses unique dev versions, reuses exact bytes and rejects conflicts", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "vg-extension-registry-"),
  );
  try {
    const commit = "a".repeat(40);
    const zip = Buffer.from("fixture-zip");
    const metadata = {
      version: "0.2.3",
      commit,
      channel: "development",
      zip: "video-agent-0.2.3.zip",
      sha256: createHash("sha256").update(zip).digest("hex"),
    };
    await fs.writeFile(path.join(directory, metadata.zip), zip);
    const save = () =>
      fs.writeFile(
        path.join(directory, "build.json"),
        JSON.stringify(metadata),
      );
    await save();
    const env = {
      CI_API_V4_URL: "https://gitlab.invalid/api/v4",
      CI_PROJECT_ID: "836",
      CI_JOB_TOKEN: "private-token",
      CI_COMMIT_SHA: commit,
      CI_PIPELINE_ID: "123",
    };
    const stored = new Map();
    let puts = 0;
    const request = async (url, options) => {
      assert.equal(options.headers["JOB-TOKEN"], "private-token");
      assert.equal(options.redirect, "error");
      if (options.method === "PUT") {
        puts++;
        stored.set(url, options.body);
        return new Response(null, { status: 201 });
      }
      return stored.has(url)
        ? new Response(stored.get(url))
        : new Response(null, { status: 404 });
    };
    const logs = [];
    const options = { directory, env, request, log: (line) => logs.push(line) };
    const first = await publishExtensionPackage(options);
    assert.equal(first.version, "0.2.3-dev.123.aaaaaaaaaaaa");
    assert.equal(puts, 2);
    await publishExtensionPackage(options);
    assert.equal(puts, 2);
    assert.ok(!logs.join().includes("private-token"));
    stored.set(first.url, Buffer.from("conflict"));
    await assert.rejects(
      publishExtensionPackage(options),
      /refusing overwrite/,
    );
    assert.equal(puts, 2);
    await assert.rejects(
      publishExtensionPackage({
        ...options,
        request: async () => new Response(null, { status: 403 }),
      }),
      /HTTP 403/,
    );
    assert.equal(puts, 2);
    await assert.rejects(
      publishExtensionPackage({
        ...options,
        env: { ...env, CI_COMMIT_TAG: "v0.2.3" },
      }),
      /metadata/,
    );
    metadata.channel = "production";
    await save();
    const release = await publishExtensionPackage({
      ...options,
      env: { ...env, CI_COMMIT_TAG: "v0.2.3" },
    });
    assert.equal(release.version, "0.2.3");
    await assert.rejects(
      publishExtensionPackage({
        ...options,
        env: { ...env, CI_COMMIT_TAG: "v0.2.4" },
      }),
      /metadata/,
    );
    metadata.sha256 = "incorrect";
    await save();
    await assert.rejects(
      publishExtensionPackage({
        ...options,
        env: { ...env, CI_COMMIT_TAG: "v0.2.3" },
      }),
      /checksum/,
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
