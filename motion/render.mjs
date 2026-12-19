import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { verifyMedia, run } from "../src/index.mjs";
import { validateStyle } from "./config.mjs";

// A trusted composition consumes data only. Never evaluate JSX supplied by an API caller.
export async function decorateGuide(
  input,
  output,
  { style, browserExecutable = process.env.VG_REMOTION_BROWSER } = {},
) {
  input = path.resolve(input);
  output = path.resolve(output);
  if (input === output || !output.endsWith(".mp4"))
    throw new Error("Choose a new .mp4 output");
  const media = await verifyMedia(input);
  const sourceManifest = JSON.parse(
    await fs.readFile(input.replace(/\.mp4$/i, ".manifest.json"), "utf8"),
  );
  const visual = validateStyle(style ?? {}, media.duration);
  const fps = 30;
  const props = {
    ...visual,
    chapters: media.chapterTimings.map((chapter) => ({
      ...chapter,
      title: sourceManifest.chapters.find(
        (item) => item.id === chapter.chapterId,
      )?.title,
    })),
    title: sourceManifest.title ?? "Guide",
    width: media.width,
    height: media.height,
    fps,
    durationInFrames: Math.ceil(media.duration * fps),
  };
  await fs.mkdir(path.dirname(output), { recursive: true });
  const lock = `${output}.lock`;
  await fs.mkdir(lock);
  let temp,
    writing = false;
  try {
    for (const suffix of [
      "",
      ".vtt",
      ".timing.json",
      ".jpg",
      ".motion.json",
      ".manifest.json",
    ]) {
      const target = suffix ? output.replace(/\.mp4$/i, suffix) : output;
      try {
        await fs.access(target);
        throw new Error("Output exists; choose a new version");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    temp = await fs.mkdtemp(path.join(os.tmpdir(), "vg-motion-"));
    const publicDir = path.join(temp, "public");
    await fs.mkdir(publicDir);
    await fs.copyFile(input, path.join(publicDir, "source.mp4"));
    const serveUrl = await bundle({
      entryPoint: fileURLToPath(new URL("./src/index.jsx", import.meta.url)),
      publicDir,
      outDir: path.join(temp, "bundle"),
    });
    const composition = await selectComposition({
      serveUrl,
      id: "Guide",
      inputProps: props,
      browserExecutable,
    });
    const rendered = path.join(temp, "decorated.mp4");
    await renderMedia({
      composition,
      serveUrl,
      inputProps: props,
      codec: "h264",
      pixelFormat: "yuv420p",
      outputLocation: rendered,
      browserExecutable,
      concurrency: 2,
      onProgress: ({ progress }) =>
        process.stderr.write(`\rRemotion ${Math.round(progress * 100)}%`),
    });
    // Preserve the original audio and exact duration; graphics never resynthesize narration.
    writing = true;
    await run(process.env.VG_FFMPEG || "ffmpeg", [
      "-v",
      "error",
      "-n",
      "-i",
      rendered,
      "-i",
      input,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c",
      "copy",
      "-t",
      String(media.duration),
      "-movflags",
      "+faststart",
      output,
    ]);
    for (const suffix of [".vtt", ".timing.json"])
      await fs.copyFile(
        input.replace(/\.mp4$/i, suffix),
        output.replace(/\.mp4$/i, suffix),
      );
    await run(process.env.VG_FFMPEG || "ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      output,
      "-frames:v",
      "1",
      output.replace(/\.mp4$/i, ".jpg"),
    ]);
    const verified = await verifyMedia(output);
    const manifest = {
      schemaVersion: 1,
      guideId: sourceManifest.guideId,
      videoId: sourceManifest.videoId,
      title: sourceManifest.title,
      language: sourceManifest.language,
      generatedAt: new Date().toISOString(),
      durationSeconds: verified.duration,
      captions: sourceManifest.captions,
      chapters: props.chapters.map((chapter) => ({
        id: chapter.chapterId,
        title: chapter.title ?? chapter.chapterId,
        startSeconds: Number(chapter.start.toFixed(3)),
      })),
      artifacts: await Promise.all(
        [
          [output, "video"],
          [output.replace(/\.mp4$/i, ".jpg"), "poster"],
          [output.replace(/\.mp4$/i, ".vtt"), "captions"],
        ].map(async ([file, role]) => {
          const bytes = await fs.readFile(file);
          return {
            role,
            file: path.basename(file),
            bytes: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex"),
          };
        }),
      ),
      verification: {
        media: "passed",
        product: "not-checked-by-renderer",
        ...verified,
      },
      publication: { status: "local" },
    };
    await fs.writeFile(
      output.replace(/\.mp4$/i, ".manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
    );

    // Do not copy source artifact hashes or publication receipts to the new export.
    const report = {
      renderer: "remotion",
      source: path.basename(input),
      output: path.basename(output),
      style: visual,
      verification: verified,
      product: "not-checked-by-renderer",
      publication: "local",
    };
    await fs.writeFile(
      output.replace(/\.mp4$/i, ".motion.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    return report;
  } catch (error) {
    if (writing)
      await Promise.all(
        [
          "",
          ".vtt",
          ".timing.json",
          ".jpg",
          ".motion.json",
          ".manifest.json",
        ].map((suffix) =>
          fs.rm(suffix ? output.replace(/\.mp4$/i, suffix) : output, {
            force: true,
          }),
        ),
      );
    throw error;
  } finally {
    if (temp) await fs.rm(temp, { recursive: true, force: true });
    await fs.rm(lock, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD);
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { output: { type: "string" }, style: { type: "string" } },
    });
    if (positionals.length !== 1 || !values.output)
      throw new Error(
        "Usage: npm --prefix motion run render -- INPUT.mp4 --output OUTPUT.mp4 [--style STYLE.json]",
      );
    console.log(
      JSON.stringify(
        await decorateGuide(positionals[0], values.output, {
          style: values.style
            ? JSON.parse(await fs.readFile(values.style, "utf8"))
            : {},
        }),
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
