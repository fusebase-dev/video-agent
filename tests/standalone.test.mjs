import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { requireTools, missingTool, renderPlan } from "../src/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "bin/video-agent.mjs");
const missing = path.join(os.tmpdir(), "video-guides-no-such-tool");

async function withEnv(values, callback) {
  const saved = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, values);
  try {
    return await callback();
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
}
async function plan() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "vg-standalone-"));
  const file = path.join(directory, "plan.json");
  // Validation checks that the clip exists; render must stop before reading it.
  await fs.writeFile(path.join(directory, "open.webm"), "");
  await fs.writeFile(
    file,
    JSON.stringify({
      schemaVersion: 1,
      guideId: "getting-started",
      videoId: "basic-flow",
      title: "Getting started",
      language: "en",
      scenes: [
        {
          chapterId: "open",
          title: "Open the page",
          video: "open.webm",
          narration: "Open the page to get started.",
        },
      ],
    }),
  );
  return { directory, file };
}

test("a missing program is named with how to install it", () => {
  const error = missingTool(
    Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" }),
    "ffmpeg",
  );
  assert.equal(error.code, "VG_MISSING_TOOL");
  assert.match(error.message, /^ffmpeg was not found/);
  assert.match(error.message, /VG_FFMPEG/);
  const other = new Error("other");
  assert.equal(missingTool(other, "ffmpeg"), other);
});

for (const [variable, tool] of [
  ["VG_FFMPEG", "ffmpeg"],
  ["VG_FFPROBE", "ffprobe"],
  ["VG_PYTHON", "python"],
])
  test(`requireTools names ${tool} when it is missing`, () =>
    withEnv({ [variable]: missing }, () =>
      assert.rejects(requireTools(), (error) => {
        assert.equal(error.code, "VG_MISSING_TOOL");
        assert.equal(error.tool, tool);
        assert.match(error.message, new RegExp(variable));
        return true;
      }),
    ));

test("render stops on a missing FFmpeg before any narration request", async () => {
  const { directory, file } = await plan();
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    throw new Error("network is not allowed in this test");
  };
  try {
    await withEnv({ VG_FFMPEG: missing, ELEVENLABS_API_KEY: "test" }, () =>
      assert.rejects(
        renderPlan(file, path.join(directory, "out.mp4")),
        /ffmpeg was not found/,
      ),
    );
    assert.deepEqual(requests, []);
  } finally {
    globalThis.fetch = original;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("core CLI commands make no network request without FuseBase settings", async () => {
  const { directory, file } = await plan();
  const log = path.join(directory, "requests.log");
  const guard = path.join(directory, "guard.mjs");
  await fs.writeFile(
    guard,
    `import fs from "node:fs";
     const note = (what) => fs.appendFileSync(${JSON.stringify(log)}, what + "\\n");
     globalThis.fetch = async (url) => { note(String(url)); throw new Error("blocked"); };
     for (const name of ["request", "get"])
       for (const mod of ["node:http", "node:https"]) {
         const m = await import(mod);
         const original = m.default[name];
         m.default[name] = (...args) => { note(mod + " " + name); return original(...args); };
       }`,
  );
  const env = {
    PATH: process.env.PATH,
    HOME: directory,
    VG_FFMPEG: missing,
  };
  try {
    const commands = [
      ["--help"],
      ["presets", "list"],
      ["styles", "list"],
      ["validate", file],
      ["render", file, "--output", path.join(directory, "out.mp4")],
    ];
    for (const args of commands)
      spawnSync(
        process.execPath,
        ["--import", pathToFileURL(guard).href, cli, ...args],
        {
          env,
          encoding: "utf8",
        },
      );
    const scenarios = spawnSync(
      process.execPath,
      ["--import", pathToFileURL(guard).href, cli, "scenarios", "list"],
      { env, encoding: "utf8" },
    );
    const inSource = await fs
      .access(path.join(root, "src/internal-defaults.json"))
      .then(() => true)
      .catch(() => false);
    if (!inSource)
      assert.match(scenarios.stderr, /--server or set VG_SERVER_URL/);
    const requests = await fs.readFile(log, "utf8").catch(() => "");
    assert.equal(requests, "");
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
