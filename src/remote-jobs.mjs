// Resumable remote generation. Local recording and rendering remain separate.
import { presentation as resolvePresentation } from "./presentation.mjs";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export class GuideError extends Error {}

const terminal = new Set(["completed", "failed", "cancelled"]);
const digest = (data) => createHash("sha256").update(data).digest("hex");

export async function prepare(manifestPath, presentationOverrides) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(manifest.requestId || "") ||
    !manifest.attempt ||
    typeof manifest.attempt !== "string" ||
    manifest.attempt.length > 100
  )
    throw new GuideError(
      "Set requestId and an explicit attempt name in the manifest.",
    );
  if (presentationOverrides && Object.keys(presentationOverrides).length)
    manifest.input = {
      ...manifest.input,
      presentation: resolvePresentation({
        ...manifest.input?.presentation,
        ...presentationOverrides,
      }),
    };
  const input = manifest.input;
  if (!input || !["render", "record"].includes(input.type))
    throw new GuideError("input.type must be render or record.");
  const clips = [];
  if (input.type === "render") {
    if (!Array.isArray(input.scenes) || !input.scenes.length)
      throw new GuideError("Render requires scenes.");
    const seen = new Set();
    for (const scene of input.scenes) {
      if (!scene.chapterId || seen.has(scene.chapterId))
        throw new GuideError("Use unique chapter IDs.");
      seen.add(scene.chapterId);
      const source = manifest.clips?.[scene.chapterId];
      if (typeof source !== "string")
        throw new GuideError("Missing local clip for " + scene.chapterId);
      const file = path.resolve(path.dirname(manifestPath), source);
      const bytes = await readFile(file);
      if (bytes.length !== scene.bytes)
        throw new GuideError("Clip size mismatch: " + scene.chapterId);
      clips.push({ chapterId: scene.chapterId, file, hash: digest(bytes) });
    }
  } else if (!input.recipeId)
    throw new GuideError("Record requires an operator-registered recipeId.");
  const fingerprint = digest(
    JSON.stringify({ manifest, hashes: clips.map((c) => c.hash) }),
  );
  return { manifest, clips, fingerprint };
}

async function save(file, data) {
  const temp = file + ".tmp";
  const handle = await open(temp, "w", 0o600);
  try {
    await handle.writeFile(JSON.stringify(data, null, 2) + "\n");
  } finally {
    await handle.close();
  }
  await rename(temp, file);
}

export async function run({
  command,
  manifestPath,
  statePath,
  api,
  origin,
  waitSeconds = 1200,
  pollMs = 2000,
  presentationOverrides,
  log = console.log,
}) {
  if (!["run", "status", "events", "cancel"].includes(command))
    throw new GuideError("Unknown command.");
  if (command !== "run") {
    const state = JSON.parse(await readFile(statePath, "utf8"));
    const identity = await (await api.request("/v1/me")).json();
    if (
      state.origin !== origin ||
      state.owner !== digest(JSON.stringify(identity))
    )
      throw new GuideError(
        "Receipt belongs to a different server or identity.",
      );
    if (!state.jobId) throw new GuideError("No saved job ID.");
    if (command === "cancel") return await api.cancel(state.jobId);
    if (command === "events") return await api.events(state.jobId);
    return await api.status(state.jobId);
  }
  const prepared = await prepare(manifestPath, presentationOverrides);
  await mkdir(path.dirname(statePath), { recursive: true, mode: 0o700 });
  // One process owns a receipt. A leftover lock must be inspected, never auto-stolen.
  const lock = await open(statePath + ".lock", "wx", 0o600);
  try {
    let state;
    try {
      state = JSON.parse(await readFile(statePath, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const identity = await (await api.request("/v1/me")).json();
    const owner = digest(JSON.stringify(identity));
    if (
      state &&
      (state.fingerprint !== prepared.fingerprint ||
        state.origin !== origin ||
        state.owner !== owner)
    )
      throw new GuideError(
        "Receipt belongs to different input, server or identity. Use a new attempt and receipt.",
      );
    if (!state) {
      state = {
        version: 1,
        fingerprint: prepared.fingerprint,
        origin,
        owner,
        key: `job:${prepared.fingerprint}`,
        uploaded: [],
      };
      await save(statePath, state);
    }
    if (!state.jobId) {
      log(JSON.stringify({ stage: "create-job" }));
      const input = prepared.manifest.input;
      const job =
        input.type === "record"
          ? await api.createRecording(
              input.recipeId,
              input.mode,
              state.key,
              undefined,
              input.sessions,
              input.presentation,
            )
          : await api.create(input, state.key);
      state.jobId = job.id;
      await save(statePath, state);
    }
    const id = state.jobId;
    let job = await api.status(id);
    if (state.pendingUpload && job.status === "uploading")
      throw new GuideError(
        "Uncertain upload acknowledgement. Inspect this job; do not retry or accept HTTP 409 as success.",
      );
    if (job.status === "uploading") {
      for (const clip of prepared.clips) {
        if (state.uploaded.includes(clip.chapterId)) continue;
        const bytes = await readFile(clip.file);
        if (digest(bytes) !== clip.hash)
          throw new GuideError("Clip changed during submission.");
        state.pendingUpload = clip.chapterId;
        await save(statePath, state);
        log(
          JSON.stringify({
            jobId: id,
            stage: "upload",
            chapterId: clip.chapterId,
          }),
        );
        await api.upload(id, clip.chapterId, bytes);
        state.uploaded.push(clip.chapterId);
        delete state.pendingUpload;
        await save(statePath, state);
      }
      log(JSON.stringify({ jobId: id, stage: "start" }));
      await api.start(id); // Safe to repeat after an uncertain start response.
    }
    const deadline = Date.now() + waitSeconds * 1000;
    while (true) {
      job = await api.status(id);
      log(
        JSON.stringify({
          jobId: id,
          status: job.status,
          progress: job.progress,
          completedScenes: job.completedScenes,
          totalScenes: job.totalScenes,
        }),
      );
      state.status = job.status;
      await save(statePath, state);
      if (terminal.has(job.status)) break;
      if (Date.now() >= deadline)
        throw new GuideError(
          "Wait timed out. Job continues; run again with the same receipt or cancel explicitly.",
        );
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    if (job.status !== "completed")
      throw new GuideError(`Job ${job.status}; no automatic paid retry.`);
    const directory = path.join(path.dirname(statePath), "artifacts-" + id);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    log(JSON.stringify({ jobId: id, stage: "download" }));
    for (const name of job.mode === "screenshots"
      ? ["guide.md", "guide.zip", "guide.manifest.json"]
      : ["guide.mp4", "guide.vtt", "guide.manifest.json"]) {
      const response = await api.artifact(id, name);
      const file = path.join(directory, name);
      await pipeline(
        Readable.fromWeb(response.body),
        createWriteStream(file + ".part", { mode: 0o600 }),
      );
      await rename(file + ".part", file);
    }
    state.artifacts = directory;
    await save(statePath, state);
    return { jobId: id, status: job.status, artifacts: directory };
  } finally {
    await lock.close();
    await unlink(statePath + ".lock");
  }
}
