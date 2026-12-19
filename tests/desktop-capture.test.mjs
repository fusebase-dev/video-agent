import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { desktopReport, markDesktopEvent } from "../src/desktop-capture.mjs";
test("wait markers require an active capture and produce a reviewable timeline", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-desktop-"));
  try {
    const file = path.join(root, "events.jsonl");
    await fs.writeFile(
      file,
      JSON.stringify({ type: "capture-ready", time: Date.now() - 8000 }) + "\n",
    );
    await assert.rejects(
      markDesktopEvent(file, "wait-end", "publish"),
      /ordered/,
    );
    await markDesktopEvent(file, "wait-start", "publish");
    await assert.rejects(
      markDesktopEvent(file, "wait-start", "publish"),
      /ordered/,
    );
    await markDesktopEvent(file, "wait-end", "publish");
    const report = await desktopReport(file, 0);
    assert.equal(report.waits.length, 1);
    assert.equal(report.waits[0].review, true);
    assert.ok(report.waits[0].startSeconds >= 7);
    await fs.appendFile(
      file,
      JSON.stringify({ type: "capture-ended", time: Date.now() }) + "\n",
    );
    await assert.rejects(
      markDesktopEvent(file, "wait-start", "late"),
      /not active/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("capture arguments: macOS uses avfoundation, Linux uses an X11 display with an optional region", async () => {
  const { captureArgs } = await import("../src/desktop-capture.mjs");
  const mac = captureArgs({ platform: "darwin", device: "2", output: "a.mp4" });
  assert.ok(mac.includes("avfoundation"));
  assert.equal(mac[mac.indexOf("-i") + 1], "2:none");
  const full = captureArgs({
    platform: "linux",
    device: ":0",
    output: "a.mp4",
  });
  assert.ok(full.includes("x11grab"));
  assert.equal(full[full.indexOf("-i") + 1], ":0");
  assert.ok(!full.includes("-video_size"));
  const region = captureArgs({
    platform: "linux",
    device: ":0.0",
    region: "640x480+100,50",
    output: "a.mp4",
  });
  assert.equal(region[region.indexOf("-video_size") + 1], "640x480");
  assert.equal(region[region.indexOf("-i") + 1], ":0.0+100,50");
  assert.ok(region.includes("crop=trunc(iw/2)*2:trunc(ih/2)*2"));
  assert.throws(
    () => captureArgs({ platform: "linux", device: "0", output: "a.mp4" }),
    /X11 display/,
  );
  assert.throws(
    () =>
      captureArgs({
        platform: "linux",
        device: ":0",
        region: "wide",
        output: "a.mp4",
      }),
    /Region/,
  );
  assert.throws(
    () =>
      captureArgs({
        platform: "linux",
        device: ":0",
        region: "640x480+-10,0",
        output: "a.mp4",
      }),
    /Region/,
  );
  assert.throws(
    () => captureArgs({ platform: "freebsd", device: ":0", output: "a.mp4" }),
    /macOS, Linux \(X11\) and Windows only/,
  );
});

test("capture arguments: Windows records the gdigrab desktop, optionally one monitor", async () => {
  const { captureArgs } = await import("../src/desktop-capture.mjs");
  const all = captureArgs({
    platform: "win32",
    device: "desktop",
    output: "a.mp4",
    cursor: false,
  });
  assert.ok(all.includes("gdigrab"));
  assert.equal(all[all.indexOf("-i") + 1], "desktop");
  assert.equal(all[all.indexOf("-draw_mouse") + 1], "0");
  assert.ok(!all.includes("-video_size"));
  assert.ok(all.includes("crop=trunc(iw/2)*2:trunc(ih/2)*2"));
  const left = captureArgs({
    platform: "win32",
    device: "desktop",
    region: "1920x1080+-1920,0",
    output: "a.mp4",
  });
  assert.equal(left[left.indexOf("-offset_x") + 1], "-1920");
  assert.equal(left[left.indexOf("-offset_y") + 1], "0");
  assert.equal(left[left.indexOf("-video_size") + 1], "1920x1080");
  assert.ok(left.indexOf("-video_size") < left.indexOf("-i"));
  assert.throws(
    () => captureArgs({ platform: "win32", device: "0", output: "a.mp4" }),
    /--device desktop/,
  );
  assert.throws(
    () =>
      captureArgs({
        platform: "win32",
        device: "desktop",
        region: "monitor 2",
        output: "a.mp4",
      }),
    /Region/,
  );
});

test("Windows devices list each monitor as a ready --region, and say when the list is unavailable", async () => {
  const { windowsDevices, desktopDevices } = await import(
    "../src/desktop-capture.mjs"
  );
  const text = windowsDevices({
    status: 0,
    stdout: "1920x1080+0,0 primary\r\n1280x1024+-1280,56 \r\n",
  });
  assert.match(text, /--device desktop$/m);
  assert.match(
    text,
    /1920x1080\+0,0  monitor \(primary\): --device desktop --region 1920x1080\+0,0/,
  );
  assert.match(text, /--region 1280x1024\+-1280,56/);
  const failed = windowsDevices({ status: 1, stdout: "" });
  assert.match(failed, /Monitor list unavailable/);
  assert.match(failed, /--device desktop/);
  assert.match(
    desktopDevices({ platform: "aix" }),
    /macOS, Linux \(X11\) and Windows only/,
  );
});

test("capture refuses an unsupported system before creating any file", async () => {
  const { captureDesktop } = await import("../src/desktop-capture.mjs");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-desktop-"));
  try {
    await assert.rejects(
      captureDesktop({
        platform: "aix",
        device: ":0",
        output: path.join(root, "a.mp4"),
        events: path.join(root, "e.jsonl"),
      }),
      /Windows only/,
    );
    assert.deepEqual(await fs.readdir(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
