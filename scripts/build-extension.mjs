import fs from "node:fs/promises";
import { DEFAULT_SERVER_URL } from "../authoring/apps/extension/lib/authoring-api.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createPublicKey } from "node:crypto";
import { zipFiles } from "../authoring/apps/extension/lib/zip.js";
const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(root, "authoring/apps/extension");
const output = path.join(root, "dist/extension");
const metadata = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
);
const manifest = JSON.parse(
  await fs.readFile(path.join(source, "manifest.json"), "utf8"),
);
const key = createPublicKey(
  await fs.readFile(path.join(root, "authoring/extension-public-key.pem")),
).export({ type: "spki", format: "der" });
manifest.key = key.toString("base64");
manifest.version = metadata.version.split("-")[0];
manifest.version_name = metadata.version;
const extensionId = [
  ...createHash("sha256").update(key).digest().subarray(0, 16),
]
  .map((n) => String.fromCharCode(97 + (n >> 4), 97 + (n & 15)))
  .join("");
const files = [
  {
    name: "manifest.json",
    blob: new Blob([JSON.stringify(manifest, null, 2) + "\n"]),
  },
];
const top = [
  "background.js",
  "settings.html",
  "settings.js",
  "panel.html",
  "panel.js",
  "background-guides.html",
  "background-guides.js",
  "scenarios.html",
  "scenarios.js",
  "demos.html",
  "demos.js",
  "editor.html",
  "editor.js",
  "offscreen.html",
  "offscreen.js",
  "replay.html",
  "replay.js",
  "dry-run.html",
  "dry-run.js",
  "chat.html",
  "theme.js",
  "styles.css",
];
const production = Boolean(process.env.CI_COMMIT_TAG);
const serverOrigin = production
  ? process.env.VG_EXTENSION_PROD_SERVER_ORIGIN
  : process.env.VG_EXTENSION_DEV_SERVER_ORIGIN ||
    process.env.VG_EXTENSION_SERVER_ORIGIN ||
    DEFAULT_SERVER_URL;
if (production && !serverOrigin)
  throw Error("Tagged builds require VG_EXTENSION_PROD_SERVER_ORIGIN.");
if (production && serverOrigin === DEFAULT_SERVER_URL)
  throw Error("Production builds cannot use the development backend.");
if (
  serverOrigin &&
  (new URL(serverOrigin).origin !== serverOrigin ||
    !serverOrigin.startsWith("https://"))
)
  throw Error("Use an HTTPS server origin.");
const add = async (relative) =>
  files.push({
    name: relative,
    blob: new Blob([
      serverOrigin && /\.(js|html)$/.test(relative)
        ? (await fs.readFile(path.join(source, relative), "utf8"))
            .replaceAll(DEFAULT_SERVER_URL, serverOrigin)
            .replaceAll("http://127.0.0.1:4317", serverOrigin)
        : await fs.readFile(path.join(source, relative)),
    ]),
  });
for (const f of top) await add(f);
for (const directory of ["lib", "icons", "chat-assets"])
  for (const f of (await fs.readdir(path.join(source, directory))).sort()) {
    if (!/^[a-zA-Z0-9.-]+\.(js|css|png|svg)$/.test(f))
      throw Error(`Unexpected extension file: ${directory}/${f}`);
    await add(`${directory}/${f}`);
  }
if (!files.some((f) => f.name === "chat-assets/chat.js"))
  throw Error("Build the extension chat before packaging.");
await fs.mkdir(output, { recursive: true });
const zip = await zipFiles(files, { allowDirectories: true });
const name = `video-agent-${metadata.version}.zip`;
await fs.writeFile(
  path.join(output, name),
  Buffer.from(await zip.arrayBuffer()),
);
await fs.writeFile(
  path.join(output, "build.json"),
  JSON.stringify(
    {
      version: metadata.version,
      commit: process.env.CI_COMMIT_SHA || null,
      extensionId,
      channel: production ? "production" : "development",
      serverOrigin,
      zip: name,
      sha256: createHash("sha256")
        .update(Buffer.from(await zip.arrayBuffer()))
        .digest("hex"),
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `Extension ${metadata.version}: ${extensionId}; artifact dist/extension/${name}. No publication.`,
);
