import fs from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const identifier = /^[a-z0-9][a-z0-9-]{0,63}$/;
async function readEvents(file) {
  return (await fs.readFile(file, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
async function append(file, entry) {
  await fs.appendFile(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
}
export async function markDesktopEvent(file, type, id) {
  if (!["wait-start", "wait-end"].includes(type) || !identifier.test(id || ""))
    throw Error("Use wait-start or wait-end and a lowercase step ID.");
  const events = await readEvents(file);
  if (
    !events.some((e) => e.type === "capture-ready") ||
    events.some((e) => e.type === "capture-ended")
  )
    throw Error("Capture is not active and ready.");
  const previous = events.filter(
    (e) => e.id === id && ["wait-start", "wait-end"].includes(e.type),
  );
  if (
    (type === "wait-start" && previous.length) ||
    (type === "wait-end" &&
      (previous.length !== 1 || previous[0].type !== "wait-start"))
  )
    throw Error("Each wait ID must have exactly one ordered start and end.");
  const entry = { type, id, time: Date.now() };
  await append(file, entry);
  return entry;
}
export async function desktopReport(file, threshold = 5) {
  if (!Number.isFinite(threshold) || threshold < 0)
    throw Error("Invalid threshold.");
  const events = await readEvents(file);
  const ready = events.find((e) => e.type === "capture-ready");
  if (!ready) throw Error("Capture did not produce a ready marker.");
  const starts = new Map();
  const waits = [];
  for (const e of events) {
    if (e.type === "wait-start") starts.set(e.id, e.time);
    if (e.type === "wait-end" && starts.has(e.id)) {
      const start = starts.get(e.id);
      starts.delete(e.id);
      const durationSeconds = (e.time - start) / 1000;
      waits.push({
        id: e.id,
        startSeconds: Math.max(0, (start - ready.time) / 1000),
        endSeconds: Math.max(0, (e.time - ready.time) / 1000),
        durationSeconds,
        review: durationSeconds >= threshold,
      });
    }
  }
  return {
    timing: "estimated-wall-clock-from-first-encoded-frame",
    thresholdSeconds: threshold,
    waits,
    incomplete: [...starts.keys()],
  };
}
const COMMON_OUTPUT = [
  // H.264 with yuv420p needs even sizes; crop one pixel at most when the screen or region is odd
  "-vf",
  "crop=trunc(iw/2)*2:trunc(ih/2)*2",
  "-an",
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  "-progress",
  "pipe:2",
];
const REGION = /^(\d+)x(\d+)\+(-?\d+),(-?\d+)$/;
const UNSUPPORTED =
  "Desktop capture supports macOS, Linux (X11) and Windows only.";
/** ffmpeg arguments for one screen. macOS: avfoundation screen index. Linux: an X11 display, optionally one region. Windows: the gdigrab desktop, optionally one region (one monitor or window). */
export function captureArgs({
  platform = process.platform,
  device,
  region,
  output,
  cursor = true,
}) {
  const head = ["-y", "-hide_banner", "-loglevel", "error"];
  if (platform === "darwin") {
    if (!/^\d+$/.test(device || ""))
      throw Error("Supply a numeric screen device index from desktop devices.");
    return [
      ...head,
      "-f",
      "avfoundation",
      "-capture_cursor",
      cursor ? "1" : "0",
      "-framerate",
      "25",
      "-i",
      `${device}:none`,
      ...COMMON_OUTPUT,
      output,
    ];
  }
  if (platform === "linux") {
    if (!/^:\d+(\.\d+)?$/.test(device || ""))
      throw Error("Supply an X11 display such as :0 (see desktop devices).");
    let size = [];
    let input = device;
    if (region) {
      const m = region.match(REGION);
      if (!m || m[3].startsWith("-") || m[4].startsWith("-"))
        throw Error("Region must look like 1280x720+0,0.");
      size = ["-video_size", `${m[1]}x${m[2]}`];
      input = `${device}+${m[3]},${m[4]}`;
    }
    return [
      ...head,
      "-f",
      "x11grab",
      "-draw_mouse",
      cursor ? "1" : "0",
      "-framerate",
      "25",
      ...size,
      "-i",
      input,
      ...COMMON_OUTPUT,
      output,
    ];
  }
  if (platform === "win32") {
    if (device !== "desktop")
      throw Error(
        "On Windows supply --device desktop (see desktop devices); add --region to record one monitor.",
      );
    let area = [];
    if (region) {
      const m = region.match(REGION);
      if (!m) throw Error("Region must look like 1920x1080+0,0.");
      area = [
        "-offset_x",
        m[3],
        "-offset_y",
        m[4],
        "-video_size",
        `${m[1]}x${m[2]}`,
      ];
    }
    return [
      ...head,
      "-f",
      "gdigrab",
      "-draw_mouse",
      cursor ? "1" : "0",
      "-framerate",
      "25",
      ...area,
      "-i",
      "desktop",
      ...COMMON_OUTPUT,
      output,
    ];
  }
  throw Error(UNSUPPORTED);
}

// Lists monitors with their bounds; offsets may be negative left of or above the primary one.
const WINDOWS_SCREENS = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "[System.Windows.Forms.Screen]::AllScreens | ForEach-Object {",
  "$b = $_.Bounds",
  "'{0}x{1}+{2},{3} {4}' -f $b.Width, $b.Height, $b.X, $b.Y, $(if ($_.Primary) { 'primary' } else { '' })",
  "}",
].join("; ");

/** Text for Windows `desktop devices`, from `powershell` output (injectable for tests). */
export function windowsDevices(list) {
  const screens = String(list.stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => REGION.test(line.split(" ")[0]));
  const lines = [
    "desktop  all monitors  Windows desktop (gdigrab): --device desktop",
  ];
  if (list.error || list.status !== 0 || !screens.length)
    lines.push(
      "Monitor list unavailable (PowerShell failed); --device desktop records every monitor.",
    );
  for (const screen of screens) {
    const [bounds, primary] = screen.split(" ");
    lines.push(
      `desktop  ${bounds}  monitor${primary ? " (primary)" : ""}: --device desktop --region ${bounds}`,
    );
  }
  return lines.join("\n");
}

/** Text for `desktop devices`: screens the recorder can use on this machine. */
export function desktopDevices({
  platform = process.platform,
  ffmpeg = "ffmpeg",
} = {}) {
  if (platform === "darwin") {
    const result = spawnSync(
      ffmpeg,
      ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
      { encoding: "utf8" },
    );
    return result.stderr;
  }
  if (platform === "linux") {
    const display = process.env.DISPLAY;
    if (!display)
      return "DISPLAY is not set: run the recorder inside an X11 session.";
    const probe = spawnSync("xdpyinfo", ["-display", display], {
      encoding: "utf8",
    });
    if (probe.error || probe.status !== 0)
      return `Display ${display} is not reachable (xdpyinfo ${probe.error ? "is not installed" : "failed"}).`;
    const size =
      probe.stdout.match(/dimensions:\s+(\S+)/)?.[1] ?? "unknown size";
    const lines = [`${display}  ${size}  X11 screen`];
    if (process.env.XDG_SESSION_TYPE === "wayland")
      lines.push(
        "Wayland session: if this display is XWayland, only X11 windows are captured; native Wayland windows show black or are missing.",
      );
    return lines.join("\n");
  }
  if (platform === "win32")
    return windowsDevices(
      spawnSync(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCREENS],
        { encoding: "utf8", windowsHide: true },
      ),
    );
  return UNSUPPORTED;
}

export async function captureDesktop({
  output,
  events,
  device,
  region,
  cursor = true,
  ffmpeg = process.env.VG_FFMPEG || "ffmpeg",
  platform = process.platform,
}) {
  if (platform === "darwin") {
    if (!/^\d+$/.test(device || ""))
      throw Error("Supply a numeric screen device index from desktop devices.");
    const devices = spawnSync(
      ffmpeg,
      ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
      { encoding: "utf8" },
    );
    if (
      !String(devices.stderr)
        .split("\n")
        .some((line) => line.includes(`[${device}] Capture screen`))
    )
      throw Error(
        "Device is not an available screen; run desktop devices. Cameras are not accepted.",
      );
  } else if (platform === "linux") {
    const probe = spawnSync("xdpyinfo", ["-display", device || ""], {
      encoding: "utf8",
    });
    if (probe.error || probe.status !== 0)
      throw Error(
        `X11 display ${device} is not reachable; run desktop devices.`,
      );
  } else if (platform !== "win32") throw Error(UNSUPPORTED);
  if (!output?.endsWith(".mp4") || !events)
    throw Error("Supply --output .mp4 and --events .jsonl.");
  const args = captureArgs({ platform, device, region, output, cursor });
  await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true });
  const outputHandle = await fs.open(output, "wx", 0o600);
  await outputHandle.close();
  let eventHandle;
  try {
    eventHandle = await fs.open(events, "wx", 0o600);
    await eventHandle.close();
  } catch (e) {
    await fs.unlink(output);
    throw e;
  }
  const child = spawn(ffmpeg, args, { stdio: ["pipe", "ignore", "pipe"] });
  let ready = false,
    buffer = "",
    ending = false,
    lines = "",
    pending = Promise.resolve();
  const onSignal = () => {
    if (!ending) {
      ending = true;
      child.stdin.write("q\n");
    }
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.stdin.resume();
  const onData = (data) => {
    if (String(data).includes("q")) onSignal();
  };
  process.stdin.on("data", onData);
  child.stderr.on("data", (data) => {
    buffer += data.toString();
    lines += data.toString();
    if (lines.length > 8000) lines = lines.slice(-8000);
    if (!ready && /frame=\s*[1-9]/.test(buffer)) {
      ready = true;
      const encoded =
        Number(buffer.match(/out_time_us=(\d+)/)?.[1] ?? 0) / 1000;
      pending = pending.then(() =>
        append(events, {
          type: "capture-ready",
          time: Math.round(Date.now() - encoded),
        }),
      );
      process.stderr.write("Recording ready. Press q or Ctrl-C to stop.\n");
    }
    if (buffer.length > 2000) buffer = buffer.slice(-1000);
  });
  try {
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    await pending;
    await append(events, {
      type: "capture-ended",
      time: Date.now(),
      status: code === 0 && ready ? "complete" : "failed",
    });
    if (code !== 0 || !ready)
      throw Error(
        `Desktop capture failed (FFmpeg exit ${code}). ${lines.slice(-1000)}`,
      );
    return { output: path.resolve(output), events: path.resolve(events) };
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.stdin.off("data", onData);
    process.stdin.pause();
  }
}
