import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function composeAndroidGuide({
  outputDirectory,
  browserClip,
  url,
  seconds = 20,
  origin = process.env.VG_ANDROID_RECORDER_ORIGIN ||
    "http://video-guides-android",
  fetcher = fetch,
  guideId = "studio-pwa",
  videoId = "install-on-android",
  title = "Install the site as an Android app",
  browserNarration,
  androidNarration,
}) {
  const target = new URL(url);
  if (target.protocol !== "http:" && target.protocol !== "https:")
    throw new Error("Only http and https URLs can be recorded.");
  const root = path.resolve(outputDirectory);
  await mkdir(root, { recursive: true });
  const created = await fetcher(new URL("/v1/recordings", origin), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: target.toString(), seconds }),
  });
  if (!created.ok)
    throw new Error(
      `Android recorder rejected the job: HTTP ${created.status}`,
    );
  const job = await created.json();
  let status = job;
  const started = Date.now();
  while (!["succeeded", "failed"].includes(status.status)) {
    if (Date.now() - started > 15 * 60 * 1000)
      throw new Error("Android recording did not finish.");
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const polled = await fetcher(new URL(`/v1/recordings/${job.id}`, origin));
    if (!polled.ok)
      throw new Error(`Android status failed: HTTP ${polled.status}`);
    status = await polled.json();
  }
  if (status.status !== "succeeded")
    throw new Error(status.error || "Android recording failed.");
  const video = await fetcher(
    new URL(`/v1/recordings/${job.id}/video`, origin),
  );
  if (!video.ok) throw new Error(`Android video failed: HTTP ${video.status}`);
  const androidFile = path.join(root, "android.mp4");
  await writeFile(androidFile, Buffer.from(await video.arrayBuffer()));
  const plan = {
    schemaVersion: 1,
    guideId,
    videoId,
    title,
    scenes: [
      {
        chapterId: "browser-settings",
        title: "Turn on installation",
        narration:
          browserNarration ||
          "Open the site settings and turn on access as an installable app.",
        video: path.resolve(browserClip),
      },
      {
        chapterId: "android-install",
        title: "Install on Android",
        narration:
          androidNarration ||
          "On the phone, open the site and install it to the home screen.",
        video: androidFile,
      },
    ],
  };
  const planFile = path.join(root, "plan.json");
  await writeFile(planFile, JSON.stringify(plan, null, 2));
  return { planFile, androidFile, jobId: job.id };
}
