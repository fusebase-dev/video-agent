import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const packageNames = {
  internal: "@internal/video-agent",
  public: "@fusebase/video-agent",
};
export const runtimePaths = ["bin", "src", "schemas"];
export const runtimeFiles = [
  "bin/video-agent.mjs",
  "src/index.mjs",
  "src/desktop-capture.mjs",
  "src/webinar-brief.mjs",
  "src/screenshot-guide.mjs",
  "src/presentation.mjs",
  "src/style-ai.mjs",
  "src/music.mjs",
  "src/audio-generation.mjs",
  "src/record-log.mjs",
  "src/scenario-sync.mjs",
  "src/scenario-client.mjs",
  "src/jobs-client.mjs",
  "src/remote-jobs.mjs",
  "src/render.py",
  "src/laptop.py",
  "src/highland.mjs",
  "src/motion-clip.mjs",
  "src/speech.mjs",
  "src/skill.mjs",
  "src/publish.mjs",
  "src/publish-fusebase.mjs",
  "schemas/plan.schema.json",
  "schemas/scenario.schema.json",
  "skills/video-agent/SKILL.md",
];

/** Only the internal package carries the team's default backend. */
export const internalOnlyFiles = ["src/internal-defaults.json"];
/** Hosts that must not appear in the public package. */
export const internalHosts =
  /dev-thefusebase\.com|thefusebase\.com|nimbusweb\.co|fusebase-ai-foundry|@internal\/video-agent/i;
/**
 * Public files that still name an internal host, with the task that removes it.
 * The check fails on any other file, and on a listed file that no longer needs it.
 */
export const pendingInternalHosts = {};

/** Lists public package files that name an internal host and are not pending. */
export async function checkPublicPackage(directory) {
  const found = [];
  for (const entry of await fs.readdir(directory, { recursive: true })) {
    const file = path.join(directory, entry);
    if (!(await fs.stat(file)).isFile()) continue;
    const relative = entry.split(path.sep).join("/");
    const named = internalHosts.test(await fs.readFile(file, "utf8"));
    if (named !== Boolean(pendingInternalHosts[relative]))
      found.push(
        named
          ? `${relative} names an internal host`
          : `${relative} no longer names an internal host: remove it from pendingInternalHosts`,
      );
  }
  if (found.length)
    throw new Error(`Public package check failed:\n- ${found.join("\n- ")}`);
  return { pending: pendingInternalHosts };
}

/** Build both scopes from the same reviewed runtime, never from the whole checkout. */
export async function buildPackages({
  source = root,
  destination = path.join(root, "dist/npm"),
} = {}) {
  const original = JSON.parse(
    await fs.readFile(path.join(source, "package.json"), "utf8"),
  );
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(original.version))
    throw new Error("Package version must be semantic");
  for (const [target, name] of Object.entries(packageNames)) {
    const directory = path.join(destination, target);
    await fs.rm(directory, { recursive: true, force: true });
    await fs.mkdir(directory, { recursive: true });
    for (const relative of [
      ...runtimeFiles,
      ...(target === "internal" ? internalOnlyFiles : []),
    ]) {
      const from = path.join(source, relative);
      if (!(await fs.stat(from).catch(() => null))) continue;
      await fs.mkdir(path.dirname(path.join(directory, relative)), {
        recursive: true,
      });
      await fs.copyFile(from, path.join(directory, relative));
    }
    await fs.mkdir(path.join(directory, "profiles"));
    for (const profile of ["elevenlabs-v4.json", "marin-lively.json"])
      await fs.copyFile(
        path.join(source, "profiles", profile),
        path.join(directory, "profiles", profile),
      );
    await fs.copyFile(
      path.join(source, "docs/PACKAGE_README.md"),
      path.join(directory, "README.md"),
    );
    await fs.copyFile(
      path.join(source, "LICENSE"),
      path.join(directory, "LICENSE"),
    );
    // The changelog records internal releases and names internal setup; the
    // public package starts its own history at its first public release.
    if (target === "internal")
      await fs.copyFile(
        path.join(source, "CHANGELOG.md"),
        path.join(directory, "CHANGELOG.md"),
      );
    const metadata = Object.fromEntries(
      [
        "version",
        "description",
        "license",
        "homepage",
        "repository",
        "bugs",
        "type",
        "engines",
        "bin",
        "exports",
        "dependencies",
      ]
        .map((key) => [key, original[key]])
        .filter(([, value]) => value !== undefined),
    );
    await fs.writeFile(
      path.join(directory, "package.json"),
      JSON.stringify(
        {
          name,
          ...metadata,
          files: [
            ...runtimePaths,
            "profiles/elevenlabs-v4.json",
            "profiles/marin-lively.json",
            "skills",
            "README.md",
            "LICENSE",
            ...(target === "internal" ? ["CHANGELOG.md"] : []),
          ],
        },
        null,
        2,
      ) + "\n",
    );
    if (target === "public") await checkPublicPackage(directory);
  }
  return { version: original.version, destination, packages: packageNames };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  buildPackages()
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
