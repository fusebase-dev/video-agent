import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { constants } from "node:fs";
const run = promisify(execFile);
const script = fileURLToPath(new URL("./laptop.py", import.meta.url));

export function validateMotion(spec) {
  if (
    !spec ||
    !Number.isInteger(spec.frames) ||
    spec.frames < 2 ||
    spec.frames > 450
  )
    throw Error("Use 2–450 frames at 30 fps");
  const allowed = ["engine", "frames"];
  if (spec.engine === "blender") {
    allowed.push("image", "direction");
    if (
      !["in", "out"].includes(spec.direction) ||
      typeof spec.image !== "string" ||
      !spec.image.endsWith(".png")
    )
      throw Error("Expected a PNG image and direction in or out");
  } else if (spec.engine === "open-scenes") {
    allowed.push("scene", "start");
    if (
      typeof spec.scene !== "string" ||
      !/^[a-z0-9][a-z0-9-]{0,80}$/.test(spec.scene) ||
      !Number.isFinite(spec.start) ||
      spec.start < 0 ||
      (spec.scene === "03-forest-house" && spec.start > 5)
    )
      throw Error("Invalid scene slug or start time");
  } else throw Error("Unsupported motion engine");
  if (Object.keys(spec).some((k) => !allowed.includes(k)))
    throw Error("Unexpected motion option");
}
export async function renderMotion(file, output) {
  const spec = JSON.parse(await fs.readFile(file, "utf8"));
  validateMotion(spec);
  if (!output.endsWith(".mp4")) throw Error("Use a new MP4 path");
  const dest = path.resolve(output);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  if (
    await fs.lstat(dest).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    })
  )
    throw Error("Output already exists");
  const dir = await fs.mkdtemp(path.join(tmpdir(), "vg-motion-"));
  const clip = path.join(dir, "clip.mp4");
  const options = { timeout: 900000, maxBuffer: 32 * 1024 * 1024 };
  const probe = async (f) =>
    JSON.parse(
      (
        await run(
          process.env.VG_FFPROBE || "ffprobe",
          [
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,codec_name,nb_frames,avg_frame_rate",
            "-of",
            "json",
            f,
          ],
          options,
        )
      ).stdout,
    ).streams[0];
  try {
    if (spec.engine === "blender") {
      const img = path.resolve(path.dirname(file), spec.image);
      const info = await probe(img);
      if (info?.codec_name !== "png" || info.width * 9 !== info.height * 16)
        throw Error("Screen requires a 16:9 PNG");
      const args = [script, img, dir, String(spec.frames), "1280"];
      if (process.env.VG_BPY_PYTHON)
        await run(process.env.VG_BPY_PYTHON, args, options);
      else
        await run(
          process.env.BLENDER_BIN || "blender",
          [
            "-b",
            "--factory-startup",
            "--disable-autoexec",
            "--python-exit-code",
            "1",
            "--python",
            script,
            "--",
            ...args.slice(1),
          ],
          options,
        );
      await encodeLaptop(dir, clip, spec.direction);
    } else {
      const cwd = process.env.VG_OPEN_SCENES;
      if (!cwd || !path.isAbsolute(cwd))
        throw Error(
          "Set VG_OPEN_SCENES to a trusted local Open Scenes checkout",
        );
      const sceneDir = path.join(cwd, "scenes", spec.scene);
      if (!(await fs.lstat(sceneDir)).isDirectory())
        throw Error("Expected an exact local scene directory");
      if (spec.scene === "03-forest-house") {
        const { highland } = await import("./highland.mjs");
        await highland(spec, dir, clip);
      } else {
        const lock = path.join(sceneDir, ".video-guides-clip.lock");
        await fs.mkdir(lock);
        try {
          const scratch = path.join(sceneDir, "score", "clip_tmp");
          const existing = await fs.readdir(scratch).catch((e) => {
            if (e.code !== "ENOENT") throw e;
            return [];
          });
          if (existing.length)
            throw Error(
              "Open Scenes clip_tmp is not empty. Inspect before capture.",
            );
          const name = "vg-" + randomUUID();
          const source = path.join(
            cwd,
            "scenes",
            spec.scene,
            "score",
            "clips",
            name + ".mp4",
          );
          await run(
            path.join(cwd, "harness", "scene"),
            [
              "clip",
              spec.scene,
              String(spec.start),
              String(spec.frames / 30),
              "",
              name,
            ],
            { ...options, cwd },
          );
          await fs.copyFile(source, clip);
          await fs.unlink(source);
        } finally {
          await fs.rmdir(lock);
        }
      }
    }
    const result = await probe(clip);
    if (
      result?.codec_name !== "h264" ||
      Number(result.nb_frames) !== spec.frames ||
      result.avg_frame_rate !== "30/1"
    )
      throw Error("Unexpected motion output");
    await fs.copyFile(clip, dest, constants.COPYFILE_EXCL);
    return { output: dest, ...result };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
export async function encodeLaptop(dir, clip, direction) {
  await run(
    process.env.VG_FFMPEG || "ffmpeg",
    [
      "-v",
      "error",
      "-framerate",
      "30",
      "-i",
      path.join(dir, "%04d.png"),
      "-f",
      "lavfi",
      "-i",
      "gradients=s=1280x720:r=30:c0=0x9cae9f:c1=0x193732:x0=1100:y0=0:x1=200:y1=720:speed=0.00001",
      "-filter_complex",
      "[1:v][0:v]overlay=shortest=1:format=auto," +
        (direction === "out" ? "reverse," : "") +
        "format=yuv420p",
      "-c:v",
      "libx264",
      "-crf",
      "15",
      "-movflags",
      "+faststart",
      clip,
    ],
    { timeout: 180000 },
  );
}
