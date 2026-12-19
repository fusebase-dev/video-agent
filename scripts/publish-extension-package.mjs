import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export async function publishExtensionPackage({
  directory = "dist/extension",
  env = process.env,
  request = fetch,
  log = console.log,
} = {}) {
  const {
    CI_API_V4_URL: api,
    CI_PROJECT_ID: project,
    CI_JOB_TOKEN: token,
    CI_COMMIT_SHA: commit,
    CI_PIPELINE_ID: pipeline,
    CI_COMMIT_TAG: tag,
  } = env;
  if (
    !api ||
    !/^https:\/\//.test(api) ||
    !/^\d+$/.test(project ?? "") ||
    !token ||
    !/^[a-f0-9]{40}$/.test(commit ?? "") ||
    !/^\d+$/.test(pipeline ?? "")
  )
    throw new Error("Package upload requires HTTPS GitLab CI configuration.");
  const metadata = JSON.parse(
    await fs.readFile(path.join(directory, "build.json"), "utf8"),
  );
  if (
    !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(metadata.version) ||
    metadata.commit !== commit ||
    metadata.channel !== (tag ? "production" : "development") ||
    (tag && tag !== `v${metadata.version}`) ||
    metadata.zip !== `video-agent-${metadata.version}.zip`
  )
    throw new Error("Extension metadata does not match this CI build.");
  const zip = await fs.readFile(path.join(directory, metadata.zip));
  if (createHash("sha256").update(zip).digest("hex") !== metadata.sha256)
    throw new Error("Extension ZIP checksum mismatch.");
  const version = tag
    ? metadata.version
    : `${metadata.version}-dev.${pipeline}.${commit.slice(0, 12)}`;
  const base = `${api.replace(/\/$/, "")}/projects/${project}/packages/generic/video-guides-extension/${version}`;
  const files = [
    [metadata.zip, zip, "application/zip"],
    [
      "build.json",
      await fs.readFile(path.join(directory, "build.json")),
      "application/json",
    ],
  ];
  // Check all existing files before writing. Job retries only reuse identical bytes.
  const missing = [];
  for (const [name, bytes, type] of files) {
    const url = `${base}/${name}`;
    const existing = await request(url, {
      headers: { "JOB-TOKEN": token },
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    });
    if (existing.status === 404) {
      missing.push([url, bytes, type]);
      continue;
    }
    if (existing.status !== 200)
      throw new Error(`Package lookup failed (HTTP ${existing.status}).`);
    const prior = Buffer.from(await existing.arrayBuffer());
    if (!prior.equals(bytes))
      throw new Error(
        "Package version already contains different bytes; refusing overwrite.",
      );
  }
  for (const [url, bytes, type] of missing) {
    const response = await request(url, {
      method: "PUT",
      headers: { "JOB-TOKEN": token, "Content-Type": type },
      body: bytes,
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    });
    if (response.status !== 201)
      throw new Error(`Package upload failed (HTTP ${response.status}).`);
  }
  log(`Extension package: video-guides-extension ${version}`);
  log(`Download ZIP: ${base}/${metadata.zip}`);
  return { version, url: `${base}/${metadata.zip}` };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    await publishExtensionPackage();
  } catch (error) {
    // Network exception details can include request headers; never dump them.
    console.error(
      error instanceof TypeError
        ? "Package request failed; check GitLab connectivity."
        : error.message,
    );
    process.exitCode = 1;
  }
}
