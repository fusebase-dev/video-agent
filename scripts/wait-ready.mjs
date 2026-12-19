import { pathToFileURL } from "node:url";
export async function waitReady({
  origin,
  revision,
  attempts = 120,
  intervalMs = 10000,
  fetcher = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Use an HTTPS backend origin without a path or credentials.");
  if (!revision) throw Error("Expected CI_COMMIT_SHA is required.");
  let observed = "no successful readiness response";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetcher(`${url.origin}/ready`, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const status = await response.json();
        observed = `${status.status ?? "unknown"} ${status.revision ?? "unknown"}`;
        if (status.status === "ready" && status.revision === revision) {
          console.log(
            "Backend is ready at the expected commit; database schema is accessible.",
          );
          return;
        }
      } else observed = `HTTP ${response.status}`;
    } catch (error) {
      observed = error instanceof Error ? error.message : "request failed";
    }
    if (attempt < attempts) await sleep(intervalMs);
  }
  throw Error(
    `Rollout did not reach ${revision} after ${attempts} checks. Last response: ${observed}.`,
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await waitReady({
    origin: process.env.VG_BACKEND_ORIGIN,
    revision: process.env.CI_COMMIT_SHA,
  });
