import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { root, packageNames } from "./build-packages.mjs";

export function resolvePublishConfig(
  target,
  env = process.env,
  { dryRun = false } = {},
) {
  if (!packageNames[target]) throw new Error("Choose internal or public");
  const registry =
    target === "public"
      ? env.PUBLIC_NPM_REGISTRY?.trim() || "https://registry.npmjs.org/"
      : env.INTERNAL_NPM_REGISTRY?.trim() ||
        (env.CI_API_V4_URL && env.CI_PROJECT_ID
          ? `${env.CI_API_V4_URL}/projects/${env.CI_PROJECT_ID}/packages/npm/`
          : env.CI_SERVER_HOST && env.CI_PROJECT_ID
            ? `https://${env.CI_SERVER_HOST}/api/v4/projects/${env.CI_PROJECT_ID}/packages/npm/`
            : undefined);
  if (!registry)
    throw new Error(
      "Set INTERNAL_NPM_REGISTRY or GitLab CI_API_V4_URL and CI_PROJECT_ID",
    );
  const url = new URL(registry);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Use a clean HTTPS npm registry URL");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  // In GitLab CI the public registry is reached only from a protected stable tag and only with
  // the protected PUBLIC_NPM_TOKEN; generic tokens are for explicit local commands.
  const ciPublic = target === "public" && env.GITLAB_CI === "true" && !dryRun;
  if (
    ciPublic &&
    (!/^v\d+\.\d+\.\d+$/.test(env.CI_COMMIT_TAG || "") ||
      env.CI_COMMIT_REF_PROTECTED !== "true")
  )
    throw new Error(
      "Public npm publication in CI runs only from a protected stable v<version> tag",
    );
  const token =
    target === "public"
      ? (ciPublic
          ? env.PUBLIC_NPM_TOKEN
          : env.PUBLIC_NPM_TOKEN || env.NPM_TOKEN || env.NODE_AUTH_TOKEN
        )?.trim()
      : (
          env.CI_JOB_TOKEN ||
          env.GITLAB_NPM_TOKEN ||
          env.NODE_AUTH_TOKEN
        )?.trim();
  if (!dryRun && !token)
    throw new Error(
      ciPublic
        ? "Set the protected, masked CI variable PUBLIC_NPM_TOKEN"
        : target === "public"
          ? "Set PUBLIC_NPM_TOKEN (or NPM_TOKEN/NODE_AUTH_TOKEN locally)"
          : "Set CI_JOB_TOKEN, GITLAB_NPM_TOKEN or NODE_AUTH_TOKEN",
    );
  // The file references an environment variable; no raw token is written to disk.
  const npmrc = `registry=${url.href}\n${packageNames[target].split("/")[0]}:registry=${url.href}\n//${url.host}${url.pathname}:_authToken=\${VIDEO_GUIDES_REGISTRY_TOKEN}\n`;
  return {
    target,
    packageName: packageNames[target],
    registry: url.href,
    token,
    npmrc,
  };
}
export function runNpm(args, { cwd, env }) {
  const windows = process.platform === "win32";
  // Invoke the npm script directly because Windows .cmd files need a shell.
  const command = windows ? process.execPath : "npm";
  const npmScript =
    env.npm_execpath ??
    path.join(
      path.dirname(process.execPath),
      "node_modules/npm/bin/npm-cli.js",
    );
  return spawnSync(command, windows ? [npmScript, ...args] : args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: "pipe",
  });
}
function parsedOutput(result) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    return undefined;
  }
}
function commandFailed(result, action) {
  const code = parsedOutput(result)?.error?.code;
  // Do not echo stdout/stderr: npm diagnostics may contain private configuration.
  return new Error(
    `${action} failed (${typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : `exit ${result.status ?? "unknown"}`})`,
  );
}
export async function publishPackage(
  target,
  {
    dryRun = false,
    source = path.join(root, "dist/npm"),
    env = process.env,
  } = {},
  dependencies = {},
) {
  const config = resolvePublishConfig(target, env, { dryRun });
  const directory = path.join(source, target);
  const metadata = JSON.parse(
    await fs.readFile(path.join(directory, "package.json"), "utf8"),
  );
  if (
    metadata.name !== config.packageName ||
    metadata.private ||
    !metadata.version
  )
    throw new Error("Run npm run build:packages before publishing");
  for (const file of [
    "bin/video-agent.mjs",
    "src/index.mjs",
    "src/render.py",
    "src/speech.mjs",
    "src/publish.mjs",
    "schemas/plan.schema.json",
    "profiles/marin-lively.json",
  ])
    await fs.access(path.join(directory, file));
  if (env.CI_COMMIT_TAG && env.CI_COMMIT_TAG !== `v${metadata.version}`)
    throw new Error("Release tag does not match package version");
  const auth = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-guides-npm-auth-"),
  );
  const execute = dependencies.runNpm || runNpm;
  try {
    const npmrc = path.join(auth, "npmrc");
    await fs.writeFile(npmrc, config.npmrc, { mode: 0o600 });
    const npmEnv = {
      ...env,
      NPM_CONFIG_USERCONFIG: npmrc,
      VIDEO_GUIDES_REGISTRY_TOKEN: config.token || "dry-run-no-credential",
      NPM_CONFIG_UPDATE_NOTIFIER: "false",
      NPM_CONFIG_AUDIT: "false",
    };
    if (!dryRun) {
      const existing = execute(
        [
          "view",
          `${config.packageName}@${metadata.version}`,
          "version",
          "--json",
          "--registry",
          config.registry,
        ],
        { cwd: directory, env: npmEnv },
      );
      const output = parsedOutput(existing);
      if (existing.status === 0) {
        if (output !== metadata.version)
          throw new Error("Registry returned an unexpected version");
        return {
          target,
          name: config.packageName,
          version: metadata.version,
          status: "already-published",
        };
      }
      if (output?.error?.code !== "E404")
        throw commandFailed(existing, "Registry version check");
    }
    const tag = metadata.version.includes("-") ? "next" : "latest";
    const args = dryRun
      ? ["pack", "--dry-run", "--json", "--ignore-scripts"]
      : [
          "publish",
          "--json",
          "--registry",
          config.registry,
          "--tag",
          tag,
          "--ignore-scripts",
          ...(target === "public" ? ["--access", "public"] : []),
        ];
    const result = execute(args, { cwd: directory, env: npmEnv });
    if (result.status !== 0) throw commandFailed(result, "npm publish");
    return {
      target,
      name: config.packageName,
      version: metadata.version,
      tag,
      status: dryRun ? "dry-run" : "published",
    };
  } finally {
    await fs.rm(auth, { recursive: true, force: true });
  }
}
export async function publishTargets(target, options = {}, dependencies = {}) {
  const targets = target === "all" ? ["internal", "public"] : [target];
  // Check both credentials before publishing either registry.
  for (const item of targets)
    resolvePublishConfig(item, options.env ?? process.env, options);
  const results = [];
  for (const item of targets)
    results.push(await publishPackage(item, options, dependencies));
  return results;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const [target, ...args] = process.argv.slice(2);
  if (!target || args.some((argument) => argument !== "--dry-run")) {
    console.error(
      "Usage: node scripts/publish-package.mjs internal|public|all [--dry-run]",
    );
    process.exitCode = 1;
  } else
    publishTargets(target, { dryRun: args.includes("--dry-run") })
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
      });
}
