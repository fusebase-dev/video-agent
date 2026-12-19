import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { composeAndroidGuide } from "../src/android-compose.mjs";

test("compose downloads the android clip and writes a two-chapter plan", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "vg-android-"));
  const browser = path.join(root, "browser.mp4");
  await writeFile(browser, "browser");
  let calls = 0;
  const fetcher = async (url) => {
    calls += 1;
    const name = String(url);
    if (name.endsWith("/v1/recordings") && calls === 1)
      return {
        ok: true,
        status: 202,
        json: async () => ({ id: "job-1", status: "running" }),
      };
    if (name.endsWith("/v1/recordings/job-1"))
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "job-1", status: "succeeded" }),
      };
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new TextEncoder().encode("phone").buffer,
    };
  };
  const result = await composeAndroidGuide({
    outputDirectory: path.join(root, "out"),
    browserClip: browser,
    url: "https://studio.example",
    origin: "http://video-guides-android",
    fetcher,
  });
  const plan = JSON.parse(await readFile(result.planFile, "utf8"));
  assert.deepEqual(
    plan.scenes.map((scene) => scene.chapterId),
    ["browser-settings", "android-install"],
  );
  assert.equal(await readFile(result.androidFile, "utf8"), "phone");
});
