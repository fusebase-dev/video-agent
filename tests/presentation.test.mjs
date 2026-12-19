import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { presentation, presets } from "../src/presentation.mjs";
import { synthesizeBed, musicList } from "../src/music.mjs";
test("presets preserve legacy output and validate social framing and pinned music", () => {
  assert.equal(presets[presentation().preset].width, 1440);
  for (const id of ["tiktok", "reels", "shorts"])
    assert.equal(presets[id].height / presets[id].width, 16 / 9);
  assert.equal(
    presentation({ preset: "tiktok", music: { id: "spark-pop", revision: 1 } })
      .music.duck,
    true,
  );
  for (const x of [
    { preset: "unknown" },
    { preset: "constructor" },
    { focusX: 2 },
    { music: { id: "spark-pop" } },
    { music: { id: "spark-pop", revision: 1, gain: 2 } },
    { style: "bad" },
    { url: "https://example.com" },
  ])
    assert.throws(() => presentation(x));
});
test("original music beds are repeatable PCM assets and never claimed as trending tracks", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-music-"));
  try {
    const a = await synthesizeBed("spark-pop", 1, path.join(root, "a.wav"));
    const b = await synthesizeBed("spark-pop", 1, path.join(root, "b.wav"));
    assert.equal(a.sha256, b.sha256);
    assert.equal((await fs.readFile(a.file)).toString("ascii", 8, 12), "WAVE");
    assert.equal(musicList("upbeat").length, 1);
    assert.ok(musicList().every((t) => t.charted === false));
    await assert.rejects(
      synthesizeBed("spark-pop", 2, path.join(root, "bad.wav")),
      /Unknown/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("scene focus rectangles must stay within the source frame", async () => {
  const { validateData } = await import("../src/index.mjs");
  const plan = {
    schemaVersion: 1,
    guideId: "guide",
    videoId: "video",
    title: "Guide",
    scenes: [
      {
        kind: "card",
        chapterId: "one",
        title: "Test",
        narration: "Hello",
        focus: { x: 0.1, y: 0.7, width: 0.5, height: 0.2 },
      },
    ],
  };
  await validateData(plan);
  plan.scenes[0].focus.x = 0.8;
  await assert.rejects(validateData(plan), /Focus rectangle/);
});
