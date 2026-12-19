import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";

export async function highland(spec, dir, clip) {
  const port = Number(process.env.PORT || 8731);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid director port");
  const { chromium } = createRequire(path.resolve("package.json"))(
    "playwright",
  );
  const browser = await chromium.launch({ channel: "chrome", timeout: 30000 });
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 900 },
    });
    await page.goto(
      "http://127.0.0.1:" + port + "/scene03_live.html?bare=1&mute=1",
      { waitUntil: "domcontentloaded" },
    );
    await page.waitForFunction(() => window.__S03_LIVE?.isReady(), null, {
      timeout: 150000,
    });
    await page.evaluate(async (start) => {
      const s = window.__S03_LIVE;
      s.setIpStream(false);
      s.setPaused(true);
      await s.stepFrames(4 + Math.round(start * 30), 1 / 30);
    }, spec.start);
    for (let i = 0; i < spec.frames; i++) {
      await page.evaluate(() => window.__S03_LIVE.stepFrames(1, 1 / 30));
      await page.screenshot({
        path: path.join(dir, String(i).padStart(4, "0") + ".png"),
      });
    }
  } finally {
    await browser.close();
  }
  await promisify(execFile)(
    process.env.VG_FFMPEG || "ffmpeg",
    [
      "-v",
      "error",
      "-framerate",
      "30",
      "-i",
      path.join(dir, "%04d.png"),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "15",
      clip,
    ],
    { timeout: 180000 },
  );
}
