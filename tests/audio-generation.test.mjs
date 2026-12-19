import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generateAudioAsset } from "../src/audio-generation.mjs";

test("paid audio requests are bounded, explicit and never overwrite files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vg-audio-"));
  const output = path.join(dir, "track.mp3");
  let calls = 0;
  const fetcher = async (url, options) => {
    calls++;
    assert.match(url, /\/v1\/music\?/);
    assert.equal(JSON.parse(options.body).force_instrumental, true);
    return new Response(Buffer.alloc(512), {
      headers: { "content-type": "audio/mpeg" },
    });
  };
  try {
    await generateAudioAsset({
      kind: "music",
      prompt: "quiet background",
      seconds: 8,
      output,
      key: "secret",
      fetcher,
    });
    await assert.rejects(
      generateAudioAsset({
        kind: "music",
        prompt: "quiet background",
        seconds: 8,
        output,
        key: "secret",
        fetcher,
      }),
      /EEXIST/,
    );
    await assert.rejects(
      generateAudioAsset({
        kind: "effect",
        prompt: "whoosh",
        seconds: 20,
        output: path.join(dir, "bad.mp3"),
        key: "secret",
        fetcher,
      }),
      /Duration/,
    );
    assert.equal(calls, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("failed provider response removes reserved output without exposing credentials", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vg-audio-"));
  const output = path.join(dir, "effect.mp3");
  try {
    await assert.rejects(
      generateAudioAsset({
        kind: "effect",
        prompt: "soft whoosh",
        seconds: 1,
        output,
        key: "secret",
        fetcher: async () => new Response("secret", { status: 403 }),
      }),
      /HTTP 403/,
    );
    await assert.rejects(fs.stat(output), { code: "ENOENT" });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
