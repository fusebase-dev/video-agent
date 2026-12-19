import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { renderPlan, run, probe } from "../src/index.mjs";
test("vertical social render preserves timeline, burns short cues and mixes a pinned music bed", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-social-"));
  try {
    await run(process.env.VG_FFMPEG || "ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.5",
      path.join(root, "voice.wav"),
    ]);
    await run(process.env.VG_FFMPEG || "ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=320x180:r=25:d=0.6",
      "-c:v",
      "libx264",
      path.join(root, "clip.mp4"),
    ]);
    const plan = {
      schemaVersion: 1,
      guideId: "fixture",
      videoId: "social",
      title: "Social fixture",
      speech: { provider: "file" },
      presentation: {
        preset: "tiktok",
        style: "social",
        fit: "cover",
        focusX: 0.7,
        music: { id: "spark-pop", revision: 1 },
      },
      scenes: [
        {
          kind: "clip",
          chapterId: "ui",
          title: "A wide UI source",
          narration: "Inspect the action.",
          audio: "voice.wav",
          video: "clip.mp4",
          motion: {
            transition: "slide-left",
            transitionDuration: 0.25,
            rotation: 0.1,
            zoom: { x: 0.5, y: 0.5, scale: 1.2, start: 0.3, duration: 0.5 },
          },
        },
        {
          kind: "card",
          chapterId: "intro",
          title: "An original demo",
          narration: "This is an offline social video fixture.",
          duration: 0.8,
          audio: "voice.wav",
        },
      ],
    };
    const file = path.join(root, "plan.json"),
      output = path.join(root, "social.mp4");
    await fs.writeFile(file, JSON.stringify(plan));
    const manifest = await renderPlan(file, output);
    assert.equal(manifest.verification.width, 1080);
    assert.equal(manifest.verification.height, 1920);
    assert.equal(manifest.captions.userCanDisable, false);
    assert.equal(manifest.music.id, "spark-pop");
    assert.equal(manifest.chapters[0].startSeconds, 0);
    assert.equal(manifest.chapters.length, 2);
    const { stdout: pcm } = await promisify(execFile)(
      process.env.VG_FFMPEG || "ffmpeg",
      [
        "-v",
        "error",
        "-ss",
        "0.95",
        "-t",
        "0.1",
        "-i",
        output,
        "-vn",
        "-ac",
        "1",
        "-f",
        "f32le",
        "pipe:1",
      ],
      { encoding: "buffer" },
    );
    let energy = 0;
    for (let i = 0; i + 4 <= pcm.length; i += 4)
      energy += pcm.readFloatLE(i) ** 2;
    assert.ok(
      Math.sqrt(energy / (pcm.length / 4)) > 0.0001,
      "background music must be audible after narration ends",
    );
    const info = await probe(output);
    assert.equal(
      info.streams.find((s) => s.codec_type === "audio").codec_name,
      "aac",
    );
    assert.ok(await fs.stat(output.replace(".mp4", ".jpg")));
    const desktop = path.join(root, "desktop.mp4");
    const desktopManifest = await renderPlan(file, desktop, {
      stylePreset: "desktop-guide",
    });
    assert.equal(desktopManifest.presentation.stylePreset, "desktop-guide");
    assert.equal(desktopManifest.verification.width, 1080);
    assert.equal(desktopManifest.verification.height, 1920);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
