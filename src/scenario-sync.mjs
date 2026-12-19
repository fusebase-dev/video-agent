import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { validateData } from "./index.mjs";
export const canonical = (value) => JSON.stringify(sort(value));
function sort(value) {
  return Array.isArray(value)
    ? value.map(sort)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sort(value[key])]),
        )
      : value;
}
export const digest = (value) =>
  createHash("sha256").update(canonical(value)).digest("hex");
export async function validatePortable(document) {
  await validateData(document, "scenario");
  if (
    document.steps.length > 50 ||
    document.title.length > 200 ||
    document.goal.length > 20000 ||
    document.steps.some((s) => !/^[a-z0-9][a-z0-9-]{0,79}$/.test(s.id))
  )
    throw Error("Scenario exceeds authoring limits or has invalid step IDs");
  const ids = new Set();
  for (const step of document.steps) {
    if (ids.has(step.id)) throw Error("Duplicate step ID");
    ids.add(step.id);
  }
  if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(document.id))
    throw Error("Use a stable lowercase scenario ID");
  const visit = (value) => {
    if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value)) {
        if (
          /^(password|token|apiKey|secret|cookies|storageState|authorization)$/i.test(
            key,
          )
        )
          throw Error(
            "Credentials and browser sessions must not be included in scenarios",
          );
        visit(item);
      }
  };
  visit(document);
  return document;
}
export async function resolveMockup(library, reference) {
  if (!library)
    throw Error("Shared mockups require --mockup-library DIRECTORY");
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(reference.id ?? ""))
    throw Error("Invalid shared mockup ID");
  const root = await fs.realpath(library);
  const manifestPath = path.join(root, reference.id, "mockup.json");
  const actual = await fs.realpath(manifestPath);
  if (actual !== manifestPath)
    throw Error("Mockup manifest symlinks are not supported");
  const manifest = JSON.parse(await fs.readFile(actual, "utf8"));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.id !== reference.id ||
    !Number.isInteger(manifest.revision) ||
    manifest.revision < 1 ||
    typeof manifest.directory !== "string" ||
    !manifest.directory ||
    typeof manifest.entry !== "string"
  )
    throw Error("Invalid mockup manifest");
  if (
    reference.revision !== undefined &&
    reference.revision !== manifest.revision
  )
    throw Error("Shared mockup revision mismatch");
  const packageRoot = path.dirname(actual);
  const directory = await fs.realpath(
    path.resolve(packageRoot, manifest.directory),
  );
  if (!directory.startsWith(packageRoot + path.sep))
    throw Error("Mockup assets must remain inside their library package");
  const entryPath = path.resolve(directory, manifest.entry);
  if (
    !entryPath.startsWith(directory + path.sep) ||
    !manifest.entry.endsWith(".html")
  )
    throw Error("Invalid shared mockup entry");
  if ((await fs.realpath(entryPath)) !== entryPath)
    throw Error("Mockup entry symlinks are not supported");
  return { ...manifest, directory };
}

export async function collectScenarios(directory, collection, options = {}) {
  const root = await fs.realpath(directory),
    files = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (
        entry.name.startsWith(".") ||
        ["node_modules", "output", "dist"].includes(entry.name)
      )
        continue;
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && entry.name.endsWith(".scenario.json"))
        files.push(file);
    }
  };
  await walk(root);
  if (!files.length || files.length > 100)
    throw Error("Choose a folder containing 1–100 .scenario.json files");
  let config = {};
  try {
    config = JSON.parse(
      await fs.readFile(
        path.join(root, "video-guides.collection.json"),
        "utf8",
      ),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const name = collection ?? config.collection ?? path.basename(root);
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(name))
    throw Error("Use --collection with a lowercase collection name");
  const items = [],
    ids = new Set();
  for (const file of files.sort()) {
    if ((await fs.stat(file)).size > 256 * 1024)
      throw Error("Scenario file exceeds 256 KiB");
    const document = await validatePortable(
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    if (ids.has(document.id)) throw Error(`Duplicate scenario: ${document.id}`);
    ids.add(document.id);
    const item = { document };
    let mockup = config.mockups?.[document.id];
    let shared = false;
    if (document.mockup && mockup)
      throw Error(
        "Choose one mockup source: scenario reference or legacy collection config",
      );
    if (document.mockup) {
      if (
        !Number.isInteger(document.mockup.revision) ||
        document.mockup.revision < 1
      )
        throw Error("Pin the shared mockup revision in the scenario");
      mockup = await resolveMockup(options.mockupLibrary, document.mockup);
      shared = true;
    }
    if (mockup) {
      const assetRoot = await fs.realpath(path.resolve(root, mockup.directory));
      if (!shared && !assetRoot.startsWith(root + path.sep))
        throw Error("Mockup directory must be inside the collection folder");
      const assets = [];
      let total = 0;
      const scan = async (dir) => {
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
          const filename = path.join(dir, entry.name);
          if (entry.isSymbolicLink())
            throw Error("Mockup symlinks are not supported");
          if (entry.isDirectory()) await scan(filename);
          else if (entry.isFile()) {
            const relative = path
              .relative(assetRoot, filename)
              .split(path.sep)
              .join("/");
            if (
              !/^[a-zA-Z0-9_./-]{1,200}$/.test(relative) ||
              !/\.(html|css|js|json|png|jpg|jpeg|svg|webp|woff2)$/i.test(
                relative,
              )
            )
              throw Error(
                "Mockups accept only HTML/CSS/JS/JSON, supported images and WOFF2 fonts",
              );
            const size = (await fs.stat(filename)).size;
            total += size;
            if (total > 2 * 1024 * 1024 || assets.length >= 100)
              throw Error("Mockup exceeds 100 files / 2 MiB");
            assets.push({
              path: path
                .relative(assetRoot, filename)
                .split(path.sep)
                .join("/"),
              base64: (await fs.readFile(filename)).toString("base64"),
            });
          }
        }
      };
      await scan(assetRoot);
      const entry = mockup.entry ?? "index.html";
      if (
        !entry.endsWith(".html") ||
        !assets.some((file) => file.path === entry)
      )
        throw Error("Mockup entry must reference an included HTML file");
      item.mockup = { entry, files: assets };
    }
    items.push(item);
  }
  const bundle = { schemaVersion: 1, collection: name, items };
  if (Buffer.byteLength(JSON.stringify(bundle)) > 3 * 1024 * 1024)
    throw Error(
      "Collection upload exceeds 3 MiB; split it into smaller collections",
    );
  return bundle;
}
