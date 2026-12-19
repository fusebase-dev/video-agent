import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run, renderPlan, verifyMedia, probe } from "../../src/index.mjs";
import { decorateGuide } from "../render.mjs";
test("Remotion export preserves audio, captions, identity and protects existing files", async () => {
  const root = fileURLToPath(
    new URL("../../output/remotion-smoke/", import.meta.url),
  );
  await fs.mkdir(root, { recursive: true });
  await run(process.env.VG_FFMPEG || "ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.3",
    path.join(root, "tone.wav"),
  ]);
  const plan = {
    schemaVersion: 1,
    guideId: "motion-test",
    videoId: "offline",
    title: "Motion fixture",
    speech: { provider: "file" },
    scenes: [
      {
        kind: "card",
        chapterId: "overview",
        title: "A clearer guide",
        narration: "Offline test.",
        duration: 1,
        audio: "tone.wav",
      },
    ],
  };
  await fs.writeFile(path.join(root, "plan.json"), JSON.stringify(plan));
  const input = path.join(root, "plain.mp4"),
    output = path.join(root, "styled.mp4");
  await renderPlan(path.join(root, "plan.json"), input, { force: true });
  for (const suffix of [
    ".mp4",
    ".vtt",
    ".jpg",
    ".timing.json",
    ".motion.json",
    ".manifest.json",
  ])
    await fs.rm(path.join(root, `styled${suffix}`), { force: true });
  await decorateGuide(input, output, {
    style: {
      accent: "#65c49a",
      callouts: [
        { start: 0.2, duration: 0.5, x: 10, y: 20, width: 40, height: 25 },
      ],
    },
  });
  const result = await verifyMedia(output),
    source = await verifyMedia(input);
  assert.deepEqual(result.chapterTimings, source.chapterTimings);
  assert.equal(
    await fs.readFile(output.replace(".mp4", ".vtt"), "utf8"),
    await fs.readFile(input.replace(".mp4", ".vtt"), "utf8"),
  );
  const manifest = JSON.parse(
    await fs.readFile(output.replace(".mp4", ".manifest.json"), "utf8"),
  );
  assert.equal(manifest.guideId, plan.guideId);
  assert.equal(manifest.chapters[0].id, "overview");
  assert.equal(manifest.artifacts[0].file, "styled.mp4");
  assert.equal(manifest.publication.status, "local");
  const before = await fs.readFile(output);
  await assert.rejects(decorateGuide(input, output), /Output exists/);
  assert.deepEqual(await fs.readFile(output), before);
  // The final export maps the original AAC track rather than a new speech render.
  assert.equal(
    (await probe(output)).streams.find((s) => s.codec_type === "audio")
      .codec_name,
    "aac",
  );
});
