import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import Ajv from "ajv";
import {
  presentation as resolvePresentation,
  presets,
} from "./presentation.mjs";
import { synthesizeBed } from "./music.mjs";
import { createRecordLog } from "./record-log.mjs";
export { buildScreenshotGuide } from "./screenshot-guide.mjs";
export { synthesizeFile } from "./speech.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const ajv = new Ajv({ allErrors: true, strict: false });
const read = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const validators = Object.fromEntries(
  await Promise.all(
    ["plan", "scenario"].map(async (kind) => [
      kind,
      ajv.compile(
        await read(path.join(directory, `../schemas/${kind}.schema.json`)),
      ),
    ]),
  ),
);
export async function validateDocument(file, kind = "plan") {
  return validateData(await read(file), kind, file);
}
export async function validateData(
  document,
  kind = "plan",
  file = process.cwd() + "/plan.json",
) {
  if (!validators[kind]) throw new Error("Expected plan or scenario");
  if (!validators[kind](document))
    throw new Error(
      ajv.errorsText(validators[kind].errors, { separator: "\n" }),
    );
  if (kind === "plan" && document.presentation)
    resolvePresentation(document.presentation);
  const ids = new Set();
  for (const item of document[kind === "plan" ? "scenes" : "steps"]) {
    if (
      kind === "plan" &&
      item.focus &&
      (!item.focus.width ||
        !item.focus.height ||
        item.focus.x + item.focus.width > 1 ||
        item.focus.y + item.focus.height > 1)
    )
      throw new Error(
        `Focus rectangle must fit inside scene: ${item.chapterId}`,
      );
    if (ids.has(item.chapterId))
      throw new Error(`Duplicate chapterId: ${item.chapterId}`);
    ids.add(item.chapterId);
    if (!item.narration.trim())
      throw new Error("Narration cannot be whitespace");
    if (kind === "plan") {
      if (item.end !== undefined && item.end <= (item.start ?? 0))
        throw new Error(`Invalid trim: ${item.chapterId}`);
      for (const key of ["video", "audio"])
        if (item[key]) {
          const resolved = path.resolve(path.dirname(file), item[key]);
          if (!(await fs.stat(resolved)).isFile())
            throw new Error(`${key} must be a file`);
        }
      if (
        (item.speech?.provider ?? document.speech?.provider) === "file" &&
        !item.audio
      )
        throw new Error(`File speech requires scene.audio: ${item.chapterId}`);
    }
  }
  return document;
}

const toolHints = {
  ffmpeg: [
    "VG_FFMPEG",
    "Install a full FFmpeg build (macOS: brew install ffmpeg-full; Debian/Ubuntu: apt install ffmpeg; Windows: winget install Gyan.FFmpeg)",
  ],
  ffprobe: [
    "VG_FFPROBE",
    "ffprobe ships with FFmpeg (macOS: brew install ffmpeg-full; Debian/Ubuntu: apt install ffmpeg; Windows: winget install Gyan.FFmpeg)",
  ],
  python: [
    "VG_PYTHON",
    "Install Python 3.10 or newer (https://www.python.org/downloads/)",
  ],
};
/** One readable message when a required program is not installed. */
export function missingTool(error, command, tool) {
  if (error?.code !== "ENOENT") return error;
  const name =
    tool ??
    (/ffprobe/i.test(command)
      ? "ffprobe"
      : /ffmpeg/i.test(command)
        ? "ffmpeg"
        : /python|^py(\.exe)?$/i.test(command)
          ? "python"
          : undefined);
  if (!name) return error;
  const [variable, hint] = toolHints[name];
  return Object.assign(
    new Error(
      `${name} was not found (tried "${command}"). ${hint}, or set ${variable} to its path.`,
    ),
    { code: "VG_MISSING_TOOL", tool: name, cause: error },
  );
}
/** Windows installs Python as "python"; other systems as "python3". */
export const pythonCommand = () =>
  process.env.VG_PYTHON ||
  (process.platform === "win32" ? "python" : "python3");
/**
 * Fails fast, before any paid narration, when FFmpeg, ffprobe or Python 3.10+
 * is missing. Returns the commands that were found.
 */
export async function requireTools() {
  const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
  const ffprobe = process.env.VG_FFPROBE || "ffprobe";
  const python = pythonCommand();
  const check = (command, args, tool) =>
    executeFile(command, args).catch((error) => {
      throw missingTool(error, command, tool);
    });
  await check(ffmpeg, ["-hide_banner", "-version"], "ffmpeg");
  await check(ffprobe, ["-hide_banner", "-version"], "ffprobe");
  const { stdout, stderr } = await check(python, ["--version"], "python");
  const version = /Python (\d+)\.(\d+)/.exec(stdout + stderr);
  if (
    !version ||
    Number(version[1]) < 3 ||
    (version[1] === "3" && Number(version[2]) < 10)
  )
    throw Object.assign(
      new Error(
        `Python 3.10 or newer is required; "${python}" reports ${(stdout + stderr).trim() || "no version"}. Set VG_PYTHON to a newer Python.`,
      ),
      { code: "VG_MISSING_TOOL", tool: "python" },
    );
  return { ffmpeg, ffprobe, python };
}
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const process = spawn(command, args, { stdio: "inherit", ...options });
    process.once("error", (error) => reject(missingTool(error, command)));
    process.once("exit", (code, signal) =>
      code === 0
        ? resolve()
        : reject(new Error(`${command} failed (${signal ?? code})`)),
    );
  });
}
const executeFile = promisify(execFile);
const execute = (command, args, options) =>
  executeFile(command, args, options).catch((error) => {
    throw missingTool(error, command);
  });
export async function probe(file) {
  const { stdout } = await execute(process.env.VG_FFPROBE || "ffprobe", [
    "-v",
    "error",
    "-show_format",
    "-show_streams",
    "-of",
    "json",
    file,
  ]);
  return JSON.parse(stdout);
}
export async function verifyMedia(output) {
  if (!output.toLowerCase().endsWith(".mp4"))
    throw new Error("Expected an MP4 output");
  const media = await probe(output);
  const video = media.streams.find((stream) => stream.codec_type === "video");
  const audio = media.streams.find((stream) => stream.codec_type === "audio");
  const duration = Number(media.format.duration);
  if (
    video?.codec_name !== "h264" ||
    audio?.codec_name !== "aac" ||
    !(duration > 0)
  )
    throw new Error("Expected non-empty H.264/AAC media");
  const timing = await read(output.replace(/\.mp4$/i, ".timing.json"));
  if (!timing.length || timing[0].start !== 0)
    throw new Error("Invalid timing report");
  let end = 0;
  for (const chapter of timing) {
    if (
      !Number.isFinite(chapter.start) ||
      !Number.isFinite(chapter.duration) ||
      !(chapter.duration > 0) ||
      Math.abs(chapter.start - end) > 0.1
    )
      throw new Error("Chapter timing gap or overlap");
    end = chapter.start + chapter.duration;
  }
  if (Math.abs(end - duration) > 0.25)
    throw new Error("Chapter duration differs from video");
  const captions = await fs.readFile(output.replace(/\.mp4$/i, ".vtt"), "utf8");
  if (!captions.startsWith("WEBVTT") || !captions.includes(" --> "))
    throw new Error("Missing native captions");
  await fs.access(output.replace(/\.mp4$/i, ".jpg"));
  return {
    duration,
    width: video.width,
    height: video.height,
    videoCodec: video.codec_name,
    audioCodec: audio.codec_name,
    chapterTimings: timing,
    frozenSeconds: timing.reduce(
      (sum, item) => sum + (item.frozenSeconds ?? 0),
      0,
    ),
  };
}
async function artifact(file, role) {
  const bytes = await fs.readFile(file);
  return {
    role,
    file: path.basename(file),
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
export async function renderPlan(
  planFile,
  outputFile,
  {
    profile,
    scenario,
    force = false,
    preset,
    style,
    stylePreset,
    fit,
    music,
    musicRevision = 1,
    musicVolume,
    focusX,
    focusY,
  } = {},
) {
  const planPath = path.resolve(planFile),
    output = path.resolve(outputFile);
  if (!output.toLowerCase().endsWith(".mp4"))
    throw new Error("Output must end in .mp4");
  const plan = await validateDocument(planPath);
  const settings = resolvePresentation({
    ...plan.presentation,
    ...(preset ? { preset } : {}),
    ...(style ? { style } : {}),
    ...(stylePreset ? { stylePreset } : {}),
    ...(fit ? { fit } : {}),
    ...(focusX !== undefined ? { focusX: Number(focusX) } : {}),
    ...(focusY !== undefined ? { focusY: Number(focusY) } : {}),
    ...(music
      ? {
          music: {
            id: music,
            revision: Number(musicRevision),
            ...(musicVolume !== undefined ? { gain: Number(musicVolume) } : {}),
          },
        }
      : {}),
  });
  const replay = scenario
    ? await validateDocument(path.resolve(scenario), "scenario")
    : undefined;
  if (
    replay &&
    (replay.guideId !== plan.guideId ||
      replay.videoId !== plan.videoId ||
      replay.steps.map((s) => s.chapterId).join("|") !==
        plan.scenes.map((s) => s.chapterId).join("|"))
  )
    throw new Error("Plan does not match scenario identity and chapter order");
  await requireTools();
  const speech = {
    ...(profile ? await read(path.resolve(profile)) : {}),
    ...plan.speech,
  };
  // A plan profile must never contain credentials. Only declared fields are accepted.
  const resolved = {
    ...plan,
    speech,
    presentation: settings,
    videoFormat: presets[settings.preset],
  };
  const resolvedPath = path.join(
    path.dirname(output),
    `${path.basename(output, ".mp4")}.resolved-plan.json`,
  );
  await fs.mkdir(path.dirname(output), { recursive: true });
  const lock = `${output}.lock`;
  await fs.mkdir(lock); // same output cannot be rendered concurrently
  const manifestPath = output.replace(/\.mp4$/i, ".manifest.json");
  try {
    if (!force) {
      try {
        await fs.access(output);
        throw new Error(
          "Output exists; choose a new version or use --force locally",
        );
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    for (const item of resolved.scenes)
      for (const key of ["video", "audio"])
        if (item[key])
          item[key] = path.resolve(path.dirname(planPath), item[key]);
    if (resolved.font)
      resolved.font = path.resolve(path.dirname(planPath), resolved.font);
    if (settings.music) {
      if (plan.musicAsset) {
        const bytes = await fs.readFile(plan.musicAsset.file);
        if (
          plan.musicAsset.id !== settings.music.id ||
          plan.musicAsset.revision !== settings.music.revision ||
          createHash("sha256").update(bytes).digest("hex") !==
            plan.musicAsset.sha256
        )
          throw Error("Music file does not match its pinned asset");
        resolved.musicAsset = plan.musicAsset;
      } else
        resolved.musicAsset = await synthesizeBed(
          settings.music.id,
          settings.music.revision,
          output.replace(/\.mp4$/i, ".music.wav"),
        );
      const musicProbe = await probe(resolved.musicAsset.file);
      const musicDuration = Number(musicProbe.format.duration);
      if (
        !musicProbe.streams.some((stream) => stream.codec_type === "audio") ||
        !(musicDuration > 0) ||
        musicDuration > 600
      )
        throw Error("Music must contain valid audio of at most 10 minutes.");
    } else delete resolved.musicAsset;
    await validateData(resolved, "plan", resolvedPath); // reject secrets before persisting
    await fs.writeFile(resolvedPath, JSON.stringify(resolved, null, 2) + "\n");
    await fs.rm(manifestPath, { force: true });
    await doctor();
    // Preflight every clip before any paid speech generation.
    for (const item of resolved.scenes)
      if (item.video) {
        const info = await probe(item.video);
        const duration = Number(info.format.duration);
        if (
          !info.streams.some((s) => s.codec_type === "video") ||
          !(duration > 0) ||
          (item.start ?? 0) >= duration ||
          (item.end ?? duration) > duration + 0.1
        )
          throw new Error(`Invalid clip or trim: ${item.chapterId}`);
      }
    await run(pythonCommand(), [
      path.join(directory, "render.py"),
      resolvedPath,
      output,
    ]);
    const verification = await verifyMedia(output);
    const stem = output.slice(0, -4);
    const manifest = {
      schemaVersion: 1,
      guideId: plan.guideId,
      videoId: plan.videoId,
      title: plan.title,
      language: plan.language ?? "en",
      generatedAt: new Date().toISOString(),
      ...(replay
        ? { scenarioId: replay.id, scenarioRevision: replay.revision }
        : {}),
      presentation: settings,
      ...(resolved.musicAsset
        ? {
            music: {
              id: resolved.musicAsset.id,
              revision: resolved.musicAsset.revision,
              sha256: resolved.musicAsset.sha256,
            },
          }
        : {}),
      durationSeconds: verification.duration,
      captions: {
        format: "webvtt",
        default: true,
        userCanDisable:
          plan.subtitles !== "burned" && settings.style !== "social",
        timing: "estimated-from-narration",
      },
      chapters: verification.chapterTimings.map((item, index) => ({
        id: item.chapterId,
        title:
          plan.scenes[index].title ??
          replay?.steps[index].intent ??
          item.chapterId,
        startSeconds: Number(item.start.toFixed(3)),
      })),
      artifacts: await Promise.all([
        artifact(output, "video"),
        artifact(`${stem}.jpg`, "poster"),
        artifact(`${stem}.vtt`, "captions"),
      ]),
      verification: {
        media: "passed",
        product: "not-checked-by-renderer",
        ...verification,
      },
      publication: { status: "local" },
    };
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    return manifest;
  } finally {
    await fs.rm(lock, { recursive: true, force: true });
  }
}

/** A trusted project adapter executes UI actions, not an AI-authored JSON script. */
export async function recordScenario(
  scenarioFile,
  { adapter, inputs, outputDirectory, onProgress },
) {
  const output = path.resolve(outputDirectory);
  await fs.mkdir(output, { recursive: true });
  const runPath = path.join(output, "run.json");
  const lock = path.join(output, ".record.lock");
  await fs.mkdir(lock);
  let log;
  let status = "failed";
  try {
    log = await createRecordLog(output, onProgress);
    const { timing } = log;
    await fs.rm(runPath, { force: true });
    const scenario = await timing.span("scenario.validate", () =>
      validateDocument(path.resolve(scenarioFile), "scenario"),
    );
    const { record } = await timing.span(
      "adapter.load",
      () => import(pathToFileURL(path.resolve(adapter)).href),
    );
    if (typeof record !== "function")
      throw new Error("Adapter must export record(context)");
    const inputData = await timing.span("inputs.read", () =>
      read(path.resolve(inputs)),
    );
    const result = await timing.span("adapter.record", () =>
      record({
        scenario,
        inputs: inputData,
        outputDirectory: output,
        timing,
      }),
    );
    await timing.span("result.validate", async () => {
      if (
        !Array.isArray(result?.steps) ||
        result.steps.length !== scenario.steps.length ||
        scenario.steps.some(
          (step, index) =>
            result.steps[index]?.id !== step.id ||
            result.steps[index]?.status !== "passed",
        )
      )
        throw new Error(
          "Adapter must verify every scenario step; no successful run recorded",
        );
      const planPath = path.resolve(output, result.planPath);
      const plan = await validateDocument(planPath);
      if (
        plan.guideId !== scenario.guideId ||
        plan.videoId !== scenario.videoId ||
        plan.scenes.map((s) => s.chapterId).join("|") !==
          scenario.steps.map((s) => s.chapterId).join("|")
      )
        throw new Error("Recorded plan does not match scenario");
    });
    const completedLog = log;
    log = undefined;
    const diagnostics = await completedLog.finish("passed");
    await fs.writeFile(
      path.join(output, "run.json"),
      JSON.stringify(
        {
          ...result,
          schemaVersion: 1,
          scenarioId: scenario.id,
          scenarioRevision: scenario.revision,
          recordedAt: new Date().toISOString(),
          diagnostics,
        },
        null,
        2,
      ) + "\n",
    );
    status = "passed";
    return { ...result, diagnostics };
  } finally {
    try {
      if (log) await log.finish(status);
    } finally {
      await fs.rm(lock, { recursive: true, force: true });
    }
  }
}

/** Local runtime preflight; does not contact cloud services. */
export async function doctor() {
  const ffmpeg = process.env.VG_FFMPEG || "ffmpeg";
  const { stdout, stderr } = await execute(ffmpeg, [
    "-hide_banner",
    "-filters",
  ]);
  for (const filter of ["drawtext", "loudnorm", "tpad"])
    if (!new RegExp(`\\b${filter}\\b`).test(stdout + stderr))
      throw new Error(
        `FFmpeg is missing ${filter}; install a full build or set VG_FFMPEG`,
      );
  const encoders = await execute(ffmpeg, ["-hide_banner", "-encoders"]);
  for (const encoder of ["libx264", "aac"])
    if (!new RegExp(`\\b${encoder}\\b`).test(encoders.stdout + encoders.stderr))
      throw new Error(`FFmpeg is missing ${encoder}`);
  await execute(process.env.VG_FFPROBE || "ffprobe", ["-version"]);
  const { stdout: python } = await execute(pythonCommand(), ["--version"]);
  let playwright = "not installed (needed only for browser recording adapters)";
  try {
    await import("playwright");
    playwright = "installed";
  } catch {}
  return {
    ffmpeg,
    ffprobe: process.env.VG_FFPROBE || "ffprobe",
    python: python.trim(),
    node: process.version,
    platform: process.platform,
    narration:
      process.env.ELEVENLABS_API_KEY || process.env.VG_ELEVENLABS_API_KEY
        ? "ElevenLabs key set"
        : "no ElevenLabs key: narration uses the machine speech command",
    playwright,
  };
}
/** Produces catalogue metadata only. Caller must upload and verify CDN files first. */
export function catalogueEntry(manifest, baseUrl) {
  const url = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  if (url.protocol !== "https:") throw new Error("Use an HTTPS CDN base URL");
  const media = (role) => {
    const item = manifest.artifacts.find((item) => item.role === role);
    if (!item || path.basename(item.file) !== item.file)
      throw new Error(`Invalid ${role} artifact`);
    return new URL(encodeURIComponent(item.file), url).href;
  };
  return {
    id: manifest.videoId,
    title: manifest.title,
    ...(manifest.scenarioId
      ? { recordingScenarioId: manifest.scenarioId }
      : {}),
    src: media("video"),
    poster: media("poster"),
    captions: media("captions"),
    language: manifest.language,
    chapters: manifest.chapters,
  };
}
