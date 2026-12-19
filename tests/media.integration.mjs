import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { run, renderPlan, verifyMedia } from "../src/index.mjs";
test("offline FFmpeg render exports playable media, captions, poster and measured chapters", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-guides-media-"));
  try {
    const audio = path.join(root, "test.wav");
    const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      audio,
    ]);
    const plan = {
      schemaVersion: 1,
      guideId: "test",
      videoId: "offline",
      title: "Offline fixture",
      speech: { provider: "file" },
      scenes: [
        {
          kind: "card",
          chapterId: "start",
          title: "Test fixture",
          narration: "Synthetic test audio.",
          duration: 0.6,
          audio: "test.wav",
        },
        {
          kind: "card",
          chapterId: "end",
          title: "Second scene",
          narration: "Not a product demonstration.",
          duration: 0.8,
          audio: "test.wav",
        },
      ],
    };
    const planPath = path.join(root, "plan.json"),
      output = path.join(root, "test.mp4");
    await fs.writeFile(planPath, JSON.stringify(plan));
    const manifest = await renderPlan(planPath, output);
    assert.equal(manifest.chapters.length, 2);
    assert.ok(manifest.chapters[1].startSeconds > 0);
    assert.equal(manifest.verification.product, "not-checked-by-renderer");
    assert.equal(manifest.publication.status, "local");
    assert.equal(manifest.artifacts.length, 3);
    assert.equal((await verifyMedia(output)).videoCodec, "h264");
    await assert.rejects(renderPlan(planPath, output), /Output exists/);
    await fs.writeFile(output.replace(".mp4", ".vtt"), "broken");
    await assert.rejects(verifyMedia(output), /Missing native captions/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("clip padding accepts floating-point residue at the narration tail boundary", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-guides-padding-"),
  );
  try {
    const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=green:s=320x240:r=25:d=1.2",
      "-c:v",
      "libvpx-vp9",
      path.join(root, "clip.webm"),
    ]);
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      path.join(root, "test.wav"),
    ]);
    const plan = {
      schemaVersion: 1,
      guideId: "padding",
      videoId: "boundary",
      title: "Padding regression",
      speech: { provider: "file" },
      scenes: [
        {
          chapterId: "start",
          video: "clip.webm",
          audio: "test.wav",
          narration: "Synthetic audio fixture.",
        },
      ],
    };
    const planPath = path.join(root, "plan.json");
    await fs.writeFile(planPath, JSON.stringify(plan));
    const manifest = await renderPlan(planPath, path.join(root, "test.mp4"));
    assert.equal(manifest.chapters.length, 1);
    assert.ok(manifest.durationSeconds >= 1.2);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test(
  "renderer never lets caller stdin become FFmpeg interactive commands",
  { timeout: 20000 },
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-render-stdin-"));
    try {
      const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
      await run(ffmpeg, [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=green:s=320x240:r=25:d=0.6",
        "-c:v",
        "libvpx-vp9",
        path.join(root, "clip.webm"),
      ]);
      await run(ffmpeg, [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=24000",
        "-t",
        "0.8",
        path.join(root, "test-audio.wav"),
      ]);
      await fs.writeFile(
        path.join(root, "plan.json"),
        JSON.stringify({
          schemaVersion: 1,
          guideId: "stdin",
          videoId: "regression",
          title: "Private runtime input",
          speech: { provider: "file" },
          scenes: [
            {
              chapterId: "first",
              title: "First",
              video: "clip.webm",
              audio: "test-audio.wav",
              narration: "Synthetic fixture.",
            },
          ],
        }),
      );
      const { spawn } = await import("node:child_process");
      const child = spawn(process.execPath, [
        fileURLToPath(new URL("../bin/video-agent.mjs", import.meta.url)),
        "render",
        path.join(root, "plan.json"),
        "--output",
        path.join(root, "guide.mp4"),
      ]);
      let diagnostic = "";
      child.stdout.on("data", () => {});
      child.stderr.on("data", (chunk) => {
        diagnostic = (diagnostic + chunk).slice(-3000);
      });
      // The old renderer let FFmpeg interpret the c as an interactive command.
      child.stdin.on("error", () => {});
      child.stdin.end('{"actors":[]}');
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(Error("Renderer hung on inherited stdin"));
        }, 15000);
        child.on("error", reject);
        child.on("exit", (code) => {
          clearTimeout(timer);
          code === 0
            ? resolve()
            : reject(Error(diagnostic || `Renderer exit ${code}`));
        });
      });
      assert.equal(
        (await verifyMedia(path.join(root, "guide.mp4"))).audioCodec,
        "aac",
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
);

test("narration shorter than three seconds is loudness-normalized like longer narration", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-guides-short-"));
  try {
    const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
    // Speech-like fixture: quiet, amplitude-modulated noise, two seconds long.
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anoisesrc=d=2:c=pink:a=0.05:r=24000,tremolo=f=4:d=0.9",
      path.join(root, "short.wav"),
    ]);
    const plan = {
      schemaVersion: 1,
      guideId: "test",
      videoId: "short-narration",
      title: "Short narration",
      speech: { provider: "file" },
      scenes: [
        {
          kind: "card",
          chapterId: "short",
          title: "Short narration",
          narration: "Two seconds of narration.",
          duration: 3,
          audio: "short.wav",
        },
      ],
    };
    const planPath = path.join(root, "plan.json"),
      output = path.join(root, "short.mp4");
    await fs.writeFile(planPath, JSON.stringify(plan));
    await renderPlan(planPath, output);
    const { stderr } = await promisify(execFile)(ffmpeg, [
      "-hide_banner",
      "-nostats",
      "-i",
      output,
      "-vn",
      "-af",
      "volumedetect",
      "-f",
      "null",
      "-",
    ]);
    const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(stderr)?.[1]);
    assert.ok(peak > -6, `short narration peaks at ${peak} dB`);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("narration starts at the requested cue and captions follow it", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-guides-cue-"));
  try {
    const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.5",
      path.join(root, "tone.wav"),
    ]);
    const plan = {
      schemaVersion: 1,
      guideId: "cue",
      videoId: "cue",
      title: "Cue",
      speech: { provider: "file" },
      scenes: [
        {
          kind: "card",
          chapterId: "cue",
          title: "Cue",
          duration: 0.5,
          narration: "Audio cue test.",
          audio: "tone.wav",
          narrationStart: 1.25,
        },
      ],
    };
    const planPath = path.join(root, "plan.json"),
      output = path.join(root, "cue.mp4");
    await fs.writeFile(planPath, JSON.stringify(plan));
    const result = await renderPlan(planPath, output);
    assert.equal(result.verification.chapterTimings[0].voiceStart, 1.25);
    assert.ok(result.durationSeconds >= 2.25);
    assert.match(
      await fs.readFile(output.replace(".mp4", ".vtt"), "utf8"),
      /00:00:01\.250 -->/,
    );
    const { stdout } = await promisify(execFile)(
      ffmpeg,
      [
        "-v",
        "error",
        "-i",
        output,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        "8000",
        "-f",
        "s16le",
        "-",
      ],
      { encoding: "buffer", maxBuffer: 1000000 },
    );
    const peak = (a, b) => {
      let max = 0;
      for (let i = a * 16000; i < b * 16000; i += 2)
        max = Math.max(max, Math.abs(stdout.readInt16LE(i)));
      return max;
    };
    assert.ok(peak(0, 1) < 100, "audio is silent before the cue");
    assert.ok(peak(1.3, 1.6) > 100, "audio is audible after the cue");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("the opening scene waits one second and a clip speed shortens only the picture", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-guides-speed-"));
  try {
    const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      path.join(root, "tone.wav"),
    ]);
    await run(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=320x240:r=25:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=220:duration=2",
      "-shortest",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      path.join(root, "clip.mp4"),
    ]);
    const plan = {
      schemaVersion: 1,
      guideId: "pace",
      videoId: "pace",
      title: "Pace",
      speech: { provider: "file" },
      scenes: [
        {
          kind: "card",
          chapterId: "open",
          title: "Open",
          duration: 0.4,
          narration: "Opening word.",
          audio: "tone.wav",
        },
        {
          chapterId: "fast",
          title: "Fast",
          video: "clip.mp4",
          narration: "Still spoken normally.",
          audio: "tone.wav",
          narrationStart: 0.25,
          speed: 2,
        },
      ],
    };
    const planPath = path.join(root, "plan.json");
    const output = path.join(root, "pace.mp4");
    await fs.writeFile(planPath, JSON.stringify(plan));
    const result = await renderPlan(planPath, output);
    const [opening, fast] = result.verification.chapterTimings;
    assert.equal(opening.voiceStart, 1);
    assert.equal(fast.speed, 2);
    assert.ok(fast.measuredDuration > 0);
    assert.ok(fast.narrationEnd < fast.duration);
    assert.ok(
      fast.duration < 1.8,
      `sped clip should be shorter than its 2s source, got ${fast.duration}`,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
