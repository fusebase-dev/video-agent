import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execute = promisify(execFile);
export const escapeMarkdown = (value) =>
  String(value).replace(/[\\`*_[\]<>#]/g, "\\$&");
export function screenshotOptions(scene) {
  const at = scene.screenshotAt;
  if (
    at !== undefined &&
    (typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > 1800)
  )
    throw Error("Screenshot time must be between 0 and 1800 seconds.");
  const box = scene.annotation;
  if (
    box !== undefined &&
    (box === null ||
      typeof box !== "object" ||
      Object.keys(box).some(
        (k) => !["x", "y", "width", "height", "style"].includes(k),
      ) ||
      !["x", "y", "width", "height"].every(
        (k) =>
          typeof box[k] === "number" &&
          Number.isFinite(box[k]) &&
          box[k] >= 0 &&
          box[k] <= 1,
      ) ||
      !box.width ||
      !box.height ||
      box.x + box.width > 1 ||
      box.y + box.height > 1 ||
      ![undefined, "highlight", "arrow", "both"].includes(box.style))
  )
    throw Error(
      "Annotation requires normalized x/y/width/height inside the image and highlight, arrow or both style.",
    );
  return {
    ...(at !== undefined ? { screenshotAt: at } : {}),
    ...(box ? { annotation: { ...box } } : {}),
  };
}
export function screenshotMarkdown(manifest, image = (step) => step.image) {
  return `# ${escapeMarkdown(manifest.title)}\n\n${manifest.steps.map((s, i) => `## ${i + 1}. ${escapeMarkdown(s.title)}\n\n${escapeMarkdown(s.description)}\n\n![Step ${i + 1}](${image(s)})`).join("\n\n")}\n`;
}
async function probe(file) {
  return JSON.parse(
    (
      await execute(process.env.VG_FFPROBE || "ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        file,
      ])
    ).stdout,
  );
}
export async function buildScreenshotGuide(
  planFile,
  outputDirectory,
  { verified = false } = {},
) {
  const plan = JSON.parse(await fs.readFile(planFile, "utf8"));
  if (
    typeof plan.guideId !== "string" ||
    !plan.guideId.trim() ||
    typeof plan.title !== "string" ||
    !plan.title.trim() ||
    !Array.isArray(plan.scenes) ||
    !plan.scenes.length ||
    plan.scenes.length > 30
  )
    throw Error(
      "Screenshot guide needs a stable guideId, title and 1–30 steps.",
    );
  const ids = new Set();
  for (const s of plan.scenes) {
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(s.chapterId || "") ||
      ids.has(s.chapterId) ||
      typeof s.title !== "string" ||
      typeof s.narration !== "string" ||
      !(s.screenshot || s.video)
    )
      throw Error(
        "Each step needs a unique chapter ID, title, description and screenshot or source video.",
      );
    ids.add(s.chapterId);
    screenshotOptions(s);
  }
  const directory = path.resolve(outputDirectory);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = path.join(directory, ".screenshots.lock");
  await fs.mkdir(lock);
  try {
    // Do not mix an old export with new content; callers choose a new directory.
    try {
      await fs.access(path.join(directory, "guide.manifest.json"));
      throw Error("Guide output exists; choose a new output directory.");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const manifest = {
      schemaVersion: 1,
      kind: "screenshot-guide",
      guideId: plan.guideId,
      title: plan.title,
      language: plan.language || "en",
      generatedAt: new Date().toISOString(),
      verification: verified
        ? "expected-ui-results-checked"
        : "source-frames-only",
      steps: [],
      artifacts: [],
    };
    for (const [i, s] of plan.scenes.entries()) {
      const source = path.resolve(
        path.dirname(planFile),
        s.screenshot || s.video,
      );
      const info = await probe(source),
        stream = info.streams.find((v) => v.codec_type === "video");
      if (
        !stream ||
        !(stream.width > 0) ||
        !(stream.height > 0) ||
        stream.width > 7680 ||
        stream.height > 4320
      )
        throw Error("Screenshot source exceeds image bounds.");
      const opts = screenshotOptions(s),
        duration = Number(info.format.duration);
      const at = s.screenshot
        ? undefined
        : (opts.screenshotAt ?? Math.max(0, duration - 0.15));
      if (
        !s.screenshot &&
        (!(duration > 0) || !Number.isFinite(at) || at >= duration)
      )
        throw Error("Screenshot time is outside its source clip.");
      const filters = [];
      if (opts.annotation) {
        const b = opts.annotation,
          w = stream.width,
          h = stream.height;
        const x = Math.round(b.x * w),
          y = Math.round(b.y * h),
          bw = Math.max(1, Math.round(b.width * w)),
          bh = Math.max(1, Math.round(b.height * h));
        if (b.style !== "arrow")
          filters.push(
            `drawbox=x=${x}:y=${y}:w=${bw}:h=${bh}:color=0xff5733:t=4`,
          );
        if (b.style !== "highlight") {
          const tx = x + bw / 2,
            ty = y + bh / 2,
            sx = Math.max(5, tx - 90),
            sy = Math.max(5, ty - 70);
          const line = (ax, ay, bx, by) => {
            for (let n = 0; n <= 32; n++)
              filters.push(
                `drawbox=x=${Math.round(ax + ((bx - ax) * n) / 32)}:y=${Math.round(ay + ((by - ay) * n) / 32)}:w=4:h=4:color=0xff5733:t=fill`,
              );
          };
          line(sx, sy, tx, ty);
          const a = Math.atan2(ty - sy, tx - sx);
          for (const delta of [-0.55, 0.55])
            line(
              tx,
              ty,
              tx - 20 * Math.cos(a + delta),
              ty - 20 * Math.sin(a + delta),
            );
        }
      }
      const image = `step-${String(i + 1).padStart(2, "0")}.png`,
        file = path.join(directory, image);
      await execute(process.env.VG_FFMPEG || "ffmpeg", [
        "-v",
        "error",
        "-n",
        ...(at === undefined ? [] : ["-ss", String(at)]),
        "-i",
        source,
        "-frames:v",
        "1",
        ...(filters.length ? ["-vf", filters.join(",")] : []),
        file,
      ]);
      const bytes = await fs.readFile(file);
      if (bytes.length > 32 * 1024 * 1024)
        throw Error("Screenshot exceeds 32 MiB.");
      manifest.steps.push({
        chapterId: s.chapterId,
        title: s.title,
        description: s.narration,
        image,
        ...opts,
        ...(at === undefined ? {} : { screenshotAt: at }),
      });
      if (
        manifest.artifacts.reduce((total, a) => total + a.bytes, 0) +
          bytes.length >
        200 * 1024 * 1024
      )
        throw Error("Screenshot guide exceeds 200 MiB.");
      manifest.artifacts.push({
        file: image,
        mime: "image/png",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
    await fs.writeFile(
      path.join(directory, "guide.md"),
      screenshotMarkdown(manifest),
    );
    await fs.writeFile(
      path.join(directory, "guide.manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
    );
    const files = [
      "guide.md",
      "guide.manifest.json",
      ...manifest.steps.map((s) => s.image),
    ];
    await execute(process.env.VG_PYTHON || "python3", [
      "-c",
      "import zipfile,sys,pathlib; root=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(root/'guide.zip','w',zipfile.ZIP_DEFLATED); [z.write(root/f,f) for f in sys.argv[2:]]; z.close()",
      directory,
      ...files,
    ]);
    return manifest;
  } finally {
    await fs.rm(lock, { recursive: true, force: true });
  }
}
