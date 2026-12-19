// Records a few seconds of the desktop through the CLI and checks the clip with ffprobe.
// Used by the Windows job of .github/workflows/cli.yml; needs an interactive desktop session.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const cli = path.resolve("bin/video-agent.mjs");
const device = process.argv[2] || "desktop";
const seconds = Number(process.argv[3] || 3);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-desktop-smoke-"));
const output = path.join(root, "clip.mp4");
const events = path.join(root, "events.jsonl");

const devices = spawnSync(process.execPath, [cli, "desktop", "devices"], {
  encoding: "utf8",
});
console.log(devices.stdout.trim());
if (devices.status !== 0) throw Error("desktop devices failed");

const child = spawn(
  process.execPath,
  [
    cli,
    "desktop",
    "capture",
    "--device",
    device,
    "--output",
    output,
    "--events",
    events,
  ],
  { stdio: ["pipe", "inherit", "pipe"] },
);
let stderr = "";
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(Error(`No ready marker in 60s. ${stderr.slice(-1000)}`)),
    60_000,
  );
  child.stderr.on("data", (data) => {
    stderr += data;
    if (stderr.includes("Recording ready")) {
      clearTimeout(timer);
      resolve();
    }
  });
  child.once("exit", (code) =>
    reject(
      Error(
        `Capture exited (${code}) before it was ready. ${stderr.slice(-1000)}`,
      ),
    ),
  );
});
await ready;
await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
child.stdin.write("q\n");
const code = await new Promise((resolve) => child.once("exit", resolve));
if (code !== 0) throw Error(`Capture exited ${code}. ${stderr.slice(-1000)}`);

const probe = spawnSync(
  process.env.VG_FFPROBE || "ffprobe",
  [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-count_frames",
    "-show_entries",
    "stream=codec_name,width,height,nb_read_frames",
    "-of",
    "json",
    output,
  ],
  { encoding: "utf8" },
);
if (probe.status !== 0) throw Error(`ffprobe failed: ${probe.stderr}`);
const stream = JSON.parse(probe.stdout).streams?.[0];
const log = (await fs.readFile(events, "utf8"))
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));
if (stream?.codec_name !== "h264" || !(Number(stream.nb_read_frames) > 0))
  throw Error(`Unexpected clip: ${probe.stdout}`);
if (log.at(-1)?.status !== "complete")
  throw Error("Capture did not end complete.");
console.log(
  `Desktop capture on ${process.platform}: ${stream.width}x${stream.height}, ${stream.nb_read_frames} frames, events ${log.map((e) => e.type).join(",")}`,
);
await fs.rm(root, { recursive: true, force: true });
