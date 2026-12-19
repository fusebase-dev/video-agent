import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import {
  buildScreenshotGuide,
  screenshotOptions,
} from "../src/screenshot-guide.mjs";
const exec = promisify(execFile);
test("annotations require bounded normalized coordinates and valid timestamps", () => {
  for (const annotation of [
    { x: -1, y: 0, width: 0.1, height: 0.1 },
    { x: 0.9, y: 0, width: 0.2, height: 0.1 },
    { x: 0, y: 0, width: 0, height: 0.1 },
  ])
    assert.throws(() => screenshotOptions({ annotation }));
  assert.throws(() => screenshotOptions({ screenshotAt: NaN }));
  assert.equal(
    screenshotOptions({
      annotation: { x: 0.1, y: 0.1, width: 0.2, height: 0.1, style: "arrow" },
    }).annotation.style,
    "arrow",
  );
});
test("offline text guide exports real annotated PNGs, ordered Markdown and a self-contained ZIP without speech", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "vg-screenshot-"));
  try {
    const clip = path.join(root, "source.mp4");
    await exec(process.env.VG_FFMPEG || "ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=white:s=320x240:r=25:d=1",
      "-c:v",
      "libx264",
      clip,
    ]);
    const plan = {
      guideId: "demo",
      title: "Demo <script>",
      scenes: [
        {
          chapterId: "first",
          title: "Open settings",
          narration: "Select **Settings**.",
          video: "source.mp4",
          screenshotAt: 0.5,
          annotation: {
            x: 0.4,
            y: 0.4,
            width: 0.2,
            height: 0.2,
            style: "both",
          },
        },
      ],
    };
    const file = path.join(root, "plan.json");
    await writeFile(file, JSON.stringify(plan));
    const out = path.join(root, "guide");
    const result = await buildScreenshotGuide(file, out);
    assert.equal(result.kind, "screenshot-guide");
    assert.equal(result.verification, "source-frames-only");
    const png = await readFile(path.join(out, "step-01.png"));
    assert.equal(png.readUInt32BE(0), 0x89504e47);
    const { stdout: pixel } = await exec(
      process.env.VG_FFMPEG || "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        path.join(out, "step-01.png"),
        "-vf",
        "crop=1:1:128:96,format=rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { encoding: "buffer" },
    );
    assert.ok(
      pixel[0] > 200 && pixel[1] < 150,
      `Annotation border pixel ${[...pixel]}`,
    );
    const markdown = await readFile(path.join(out, "guide.md"), "utf8");
    assert.ok(markdown.includes("![Step 1](step-01.png)"));
    assert.ok(markdown.includes("\\*\\*Settings\\*\\*"));
    const zipped = await exec(process.env.VG_PYTHON || "python3", [
      "-c",
      "import zipfile,sys,json; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))",
      path.join(out, "guide.zip"),
    ]);
    assert.deepEqual(JSON.parse(zipped.stdout), [
      "guide.md",
      "guide.manifest.json",
      "step-01.png",
    ]);
    await assert.rejects(buildScreenshotGuide(file, out), /exists/);
    plan.scenes[0].screenshotAt = 2;
    await writeFile(file, JSON.stringify(plan));
    await assert.rejects(
      buildScreenshotGuide(file, path.join(root, "invalid")),
      /outside/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
