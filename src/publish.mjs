import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { catalogueEntry } from "./index.mjs";

// The AWS SDK loads only when an S3 publication runs, so the core CLI
// neither needs nor touches it.
const s3 = () => import("@aws-sdk/client-s3");

const cacheControl = "public,max-age=31536000,immutable";
const mediaTypes = {
  video: { extension: "mp4", mime: "video/mp4" },
  poster: { extension: "jpg", mime: "image/jpeg" },
  captions: { extension: "vtt", mime: "text/vtt" },
};
function s3Error(error, action) {
  const name = String(error.name || "UnknownError").replace(
    /[^a-zA-Z0-9_]/g,
    "",
  );
  return new Error(
    `S3 ${action} failed (${name}, HTTP ${error.$metadata?.httpStatusCode ?? "unknown"}). Uploaded objects are not rolled back; inspect the run and use --resume only for matching content.`,
  );
}
async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
function matches(head, item) {
  return (
    head.ContentLength === item.bytes &&
    head.Metadata?.sha256 === item.sha256 &&
    head.ChecksumSHA256 ===
      Buffer.from(item.sha256, "hex").toString("base64") &&
    head.ContentType === item.mime &&
    head.CacheControl === cacheControl
  );
}
async function inspect(client, bucket, item) {
  const { HeadObjectCommand } = await s3();
  try {
    return await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: item.key,
        ChecksumMode: "ENABLED",
      }),
    );
  } catch (error) {
    if (
      error.$metadata?.httpStatusCode === 404 ||
      (error.$metadata?.httpStatusCode === undefined &&
        ["NotFound", "NoSuchKey"].includes(error.name))
    )
      return undefined;
    throw s3Error(error, `HEAD ${item.role}`);
  }
}
export async function preparePublication(
  manifestFile,
  { bucket, prefix = "", baseUrl, region, awsProfile, origin } = {},
) {
  // General-purpose S3 buckets only. No endpoints, secrets or policies in manifests.
  if (
    !/^(?!\d+\.\d+\.\d+\.\d+$)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(
      bucket || "",
    )
  )
    throw new Error("Supply a general-purpose S3 bucket name with --bucket");
  if (!region)
    throw new Error("Supply --region, AWS_REGION or AWS_DEFAULT_REGION");
  if (
    prefix.startsWith("/") ||
    prefix.includes("\\") ||
    prefix.split("/").some((part) => part === "." || part === "..") ||
    /[\x00-\x1f\x7f]/.test(prefix)
  )
    throw new Error("Use a relative S3 prefix without dot segments");
  const normalizedPrefix = prefix.replace(/\/+$/, "");
  if (
    origin &&
    (!baseUrl ||
      new URL(origin).origin !== origin ||
      !["http:", "https:"].includes(new URL(origin).protocol))
  )
    throw new Error(
      "--origin requires --base-url and an HTTP(S) origin without a path",
    );
  const manifest = JSON.parse(await fs.readFile(manifestFile, "utf8"));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.verification?.media !== "passed" ||
    !Array.isArray(manifest.artifacts) ||
    manifest.artifacts.length !== 3 ||
    !Array.isArray(manifest.chapters) ||
    !manifest.chapters.length ||
    !(manifest.durationSeconds > 0)
  )
    throw new Error(
      "Use a successful renderer manifest with exactly three public artifacts",
    );
  const directory = await fs.realpath(path.dirname(path.resolve(manifestFile)));
  let stem;
  const items = [];
  for (const [role, { extension, mime }] of Object.entries(mediaTypes)) {
    const selected = manifest.artifacts.filter((item) => item.role === role);
    const item = selected[0];
    if (
      selected.length !== 1 ||
      typeof item?.file !== "string" ||
      path.basename(item.file) !== item.file ||
      !new RegExp(
        `^[A-Za-z0-9][A-Za-z0-9._-]*\\.v[1-9][0-9]*\\.${extension}$`,
      ).test(item.file)
    )
      throw new Error(
        `Use a versioned ${role} filename such as guide.v1.${extension}`,
      );
    const nextStem = item.file.slice(0, -(extension.length + 1));
    if (stem && stem !== nextStem)
      throw new Error(
        "All artifacts must share the same versioned filename stem",
      );
    stem = nextStem;
    const file = path.join(directory, item.file);
    const stat = await fs.lstat(file);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size <= 0 ||
      stat.size > 5 * 1024 ** 3 ||
      stat.size !== item.bytes ||
      !/^[a-f0-9]{64}$/.test(item.sha256 ?? "") ||
      (await digest(file)) !== item.sha256
    )
      throw new Error(
        `Local ${role} differs from the renderer manifest or exceeds the single-PUT size limit`,
      );
    items.push({
      ...item,
      file,
      filename: item.file,
      mime,
      key: normalizedPrefix ? `${normalizedPrefix}/${item.file}` : item.file,
    });
  }
  if (baseUrl) {
    const url = new URL(baseUrl);
    if (url.username || url.password || url.search || url.hash)
      throw new Error(
        "Use a clean HTTPS CDN directory URL without credentials, query or fragment",
      );
  }
  const catalogue = baseUrl ? catalogueEntry(manifest, baseUrl) : undefined;
  return {
    manifest,
    bucket,
    prefix: normalizedPrefix,
    region,
    awsProfile,
    origin,
    catalogue,
    items,
  };
}

/** Verify public delivery separately from S3 durability. No retries or autoplay. */
export async function verifyDelivery(
  catalogue,
  items,
  { origin, fetcher = fetch } = {},
) {
  const headers = origin ? { Origin: origin } : {};
  const urls = {
    video: catalogue.src,
    poster: catalogue.poster,
    captions: catalogue.captions,
  };
  for (const item of items) {
    const response = await fetcher(urls[item.role], {
      method: "HEAD",
      headers,
      signal: AbortSignal.timeout(30000),
    });
    const mime = response.headers.get("content-type")?.split(";")[0].trim();
    if (
      response.status !== 200 ||
      mime !== item.mime ||
      Number(response.headers.get("content-length")) !== item.bytes
    )
      throw new Error(
        `CDN ${item.role} HEAD has unexpected status, MIME or length`,
      );
    if (
      origin &&
      !["*", origin].includes(
        response.headers.get("access-control-allow-origin"),
      )
    )
      throw new Error(
        `CDN ${item.role} is missing CORS for the supplied origin`,
      );
  }
  const video = items.find((item) => item.role === "video");
  const last = Math.min(video.bytes - 1, 1023);
  const response = await fetcher(urls.video, {
    headers: { ...headers, Range: `bytes=0-${last}` },
    signal: AbortSignal.timeout(30000),
  });
  if (
    response.status !== 206 ||
    response.headers.get("content-range") !== `bytes 0-${last}/${video.bytes}`
  ) {
    await response.body?.cancel();
    throw new Error("CDN video must support byte ranges (HTTP 206)");
  }
  if (
    origin &&
    !["*", origin].includes(response.headers.get("access-control-allow-origin"))
  ) {
    await response.body?.cancel();
    throw new Error("CDN video range is missing CORS for the supplied origin");
  }
  const reader = response.body?.getReader();
  let bytes = 0;
  if (reader)
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
        if (bytes > last + 1)
          throw new Error("CDN returned more than the requested range");
      }
    } finally {
      await reader.cancel();
    }
  if (bytes !== last + 1) throw new Error("CDN returned an incomplete range");
  return {
    status: "passed",
    mime: "passed",
    range: "passed",
    cors: origin ? "passed" : "not-checked: supply --origin",
  };
}

/** Upload only the approved public bundle. Never modifies bucket policies or product code. */
export async function publishManifest(
  manifestFile,
  options,
  dependencies = {},
) {
  const prepared = await preparePublication(manifestFile, options);
  const { bucket, items, catalogue } = prepared;
  if (options.dryRun)
    return {
      status: "dry-run",
      bucket,
      prefix: prepared.prefix,
      region: prepared.region,
      objects: items.map(({ role, key, bytes, mime, sha256 }) => ({
        role,
        key,
        bytes,
        mime,
        sha256,
      })),
      ...(catalogue ? { catalogue } : {}),
    };
  const { S3Client, PutObjectCommand } = await s3();
  const client =
    dependencies.client ||
    new S3Client({
      region: prepared.region,
      credentials: (
        await import("@aws-sdk/credential-provider-node")
      ).defaultProvider(
        prepared.awsProfile ? { profile: prepared.awsProfile } : {},
      ),
      maxAttempts: 1,
    });
  const reportFile = manifestFile.replace(/\.json$/i, "") + ".publication.json";
  const lock = reportFile + ".lock";
  await fs.mkdir(lock);
  const report = {
    schemaVersion: 1,
    guideId: prepared.manifest.guideId,
    videoId: prepared.manifest.videoId,
    bucket,
    prefix: prepared.prefix,
    region: prepared.region,
    createdAt: new Date().toISOString(),
    status: "in-progress",
    objects: [],
    cdn: { status: "not-checked" },
  };
  const save = () =>
    fs.writeFile(reportFile, JSON.stringify(report, null, 2) + "\n");
  try {
    await save();
    // Check the entire bundle first. A forbidden HEAD is not proof of absence.
    for (const item of items) {
      const head = await inspect(client, bucket, item);
      if (head && (!options.resume || !matches(head, item)))
        throw new Error(
          `S3 ${item.role} already exists. Existing versions are never overwritten; use a new version or --resume for identical content.`,
        );
      item.existing = !!head;
    }
    for (const item of items) {
      if (!item.existing) {
        try {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: item.key,
              Body: createReadStream(item.file),
              ContentLength: item.bytes,
              ContentType: item.mime,
              CacheControl: cacheControl,
              IfNoneMatch: "*",
              ChecksumSHA256: Buffer.from(item.sha256, "hex").toString(
                "base64",
              ),
              Metadata: { sha256: item.sha256 },
            }),
          );
        } catch (error) {
          throw s3Error(error, `PUT ${item.role}`);
        }
      }
      const head = await inspect(client, bucket, item);
      if (!head || !matches(head, item))
        throw new Error(`S3 ${item.role} verification failed`);
      report.objects.push({
        role: item.role,
        key: item.key,
        bytes: item.bytes,
        sha256: item.sha256,
        status: item.existing ? "reused" : "uploaded",
        s3Uri: `s3://${bucket}/${item.key}`,
        ...(head.VersionId ? { versionId: head.VersionId } : {}),
      });
      await save();
    }
    if (catalogue) {
      try {
        report.cdn = await verifyDelivery(catalogue, items, {
          origin: prepared.origin,
          fetcher: dependencies.fetcher,
        });
      } catch (error) {
        report.cdn = { status: "failed" };
        throw error;
      }
      report.catalogue = catalogue;
    }
    report.status = "published";
    await save();
    return report;
  } catch (error) {
    report.status = "failed";
    await save();
    throw error;
  } finally {
    if (!dependencies.client) client.destroy();
    await fs.rm(lock, { recursive: true, force: true });
  }
}
