import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { root, packageNames } from "./build-packages.mjs";
import { runNpm } from "./publish-package.mjs";

export const platforms = {
  win32: { name: "windows", extension: "zip" },
  darwin: { name: "macos", extension: "tar.gz" },
  linux: { name: "linux", extension: "tar.gz" },
};

export function archiveName(version, platform = process.platform) {
  const target = platforms[platform];
  if (!target) throw new Error(`No release archive for ${platform}`);
  return `video-agent-${version}-${target.name}.${target.extension}`;
}

/** The command that runs the CLI from an unpacked archive, relative to its folder. */
export function launcher(platform = process.platform) {
  return platform === "win32" ? "video-agent.cmd" : "bin/video-agent";
}

export function readme(version, platform = process.platform) {
  const run = launcher(platform);
  const shell = platform === "win32";
  return `FuseBase Video Agent ${version} (${platforms[platform].name})

The CLI of @fusebase/video-agent with its JavaScript dependencies, installed
by npm for this system. The same version is on npm:
  npm install --global @fusebase/video-agent

Requirements (not included):
- Node.js 22 or later
- Python 3.10 or newer (the renderer uses only its standard library);
  the CLI runs ${shell ? "python" : "python3"}, VG_PYTHON selects another one
- FFmpeg and ffprobe with libx264, aac, drawtext, loudnorm and tpad
  (VG_FFMPEG and VG_FFPROBE point to other builds)

Run from this folder:
  ${shell ? run : `./${run}`} --help
  ${shell ? run : `./${run}`} doctor

Add ${shell ? "this folder" : "its bin folder"} to PATH to run video-agent from anywhere.
`;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} ${args[0]} failed (exit ${result.status})`);
}

/**
 * Packs dist/npm/public, installs the tarball the way `npm install --global` lays it out on this
 * system (npm's own .cmd/.ps1 shims on Windows, bin/ links elsewhere), and archives that folder.
 */
export async function buildReleaseArchive({
  source = path.join(root, "dist/npm/public"),
  destination = path.join(root, "dist/release"),
  platform = process.platform,
  tag,
  execute = runNpm,
} = {}) {
  const metadata = JSON.parse(
    await fs.readFile(path.join(source, "package.json"), "utf8"),
  );
  if (metadata.name !== packageNames.public || metadata.private)
    throw new Error("Run npm run build:packages before building archives");
  if (tag !== undefined && tag !== `v${metadata.version}`)
    throw new Error("Release tag does not match package version");
  const name = archiveName(metadata.version, platform);
  const folder = name.replace(/\.(zip|tar\.gz)$/, "");
  await fs.mkdir(destination, { recursive: true });
  const work = await fs.mkdtemp(path.join(destination, ".stage-"));
  try {
    const env = {
      ...process.env,
      NPM_CONFIG_UPDATE_NOTIFIER: "false",
      NPM_CONFIG_AUDIT: "false",
      NPM_CONFIG_FUND: "false",
    };
    const packed = execute(
      ["pack", source, "--json", "--pack-destination", work],
      { cwd: work, env },
    );
    if (packed.status !== 0) throw new Error("npm pack failed");
    const tarball = path.join(work, JSON.parse(packed.stdout)[0].filename);
    const prefix = path.join(work, folder);
    const installed = execute(
      [
        "install",
        "--global",
        "--prefix",
        prefix,
        "--omit=dev",
        "--ignore-scripts",
        tarball,
      ],
      { cwd: work, env },
    );
    if (installed.status !== 0) throw new Error("npm install failed");
    const entry = path.join(prefix, launcher(platform));
    await fs.access(entry);
    await fs.writeFile(
      path.join(prefix, "README.txt"),
      readme(metadata.version, platform),
    );
    const output = path.join(destination, name);
    await fs.rm(output, { force: true });
    // Windows' own bsdtar writes zip from the suffix (Git's GNU tar, often first on PATH, cannot).
    run(
      platform === "win32"
        ? path.join(
            process.env.SystemRoot || "C:\\Windows",
            "System32",
            "tar.exe",
          )
        : "tar",
      platform === "win32"
        ? ["-a", "-c", "-f", output, folder]
        : ["-czf", output, folder],
      { cwd: work },
    );
    return { file: output, folder, launcher: launcher(platform) };
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const tag = process.argv.find((a) => a.startsWith("--tag="))?.slice(6);
  buildReleaseArchive({ tag })
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
