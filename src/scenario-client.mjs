import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import { collectScenarios } from "./scenario-sync.mjs";
const execute = promisify(execFile);
/**
 * The team's default backend lives in internal-defaults.json, which the source
 * checkout and the internal package carry. The public package has none: its
 * users name their own server.
 */
function internalDefaults() {
  try {
    return JSON.parse(
      readFileSync(
        new URL("./internal-defaults.json", import.meta.url),
        "utf8",
      ),
    );
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}
export const DEV_SERVER = internalDefaults().server;
export function serverOrigin(value = DEV_SERVER) {
  if (!value)
    throw Error(
      "No FuseBase Video Agent server is configured. Pass --server or set VG_SERVER_URL.",
    );
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      ))
  )
    throw Error(
      "Use an HTTPS server origin (or localhost for local development)",
    );
  return url.origin;
}
const configFile = (options) =>
  path.resolve(
    options.config ??
      process.env.VG_CONFIG_FILE ??
      path.join(os.homedir(), ".config/video-guides/connection.json"),
  );
async function saveWindowsConnection(file, contents) {
  const system32 = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
  );
  const options = { windowsHide: true, timeout: 10000 };
  const staging = await fs.mkdtemp(
    path.join(path.dirname(file), ".video-guides-"),
  );
  const temporary = path.join(staging, "connection.json");
  try {
    const { stdout } = await execute(
      path.join(system32, "whoami.exe"),
      ["/user", "/fo", "csv", "/nh"],
      options,
    );
    const sid = stdout.match(/"(S-1-\d+(?:-\d+)+)"/)?.[1];
    if (!sid) throw Error("Cannot determine the current Windows user SID");
    const icacls = path.join(system32, "icacls.exe");
    const protect = (entry, rights) =>
      execute(
        icacls,
        [entry, "/inheritance:r", "/grant:r", `*${sid}:${rights}`],
        options,
      );
    // A directory ACL prevents other users from opening the staging file.
    await protect(staging, "(OI)(CI)F");
    await fs.writeFile(temporary, "", { flag: "wx" });
    // The file keeps its explicit ACL when moved to the configured location.
    await protect(temporary, "F");
    await fs.writeFile(temporary, contents);
    await fs.rename(temporary, file);
  } catch (error) {
    throw Error(
      "Cannot save a private FuseBase Video Agent connection file on Windows",
      {
        cause: error,
      },
    );
  } finally {
    await fs.rm(temporary, { force: true });
    await fs.rmdir(staging);
  }
}
async function request(origin, route, { token, body, fetcher = fetch } = {}) {
  let response;
  try {
    response = await fetcher(origin + route, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(60000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Error(
      "FuseBase Video Agent connection failed. Check the selected server.",
    );
  }
  if (!response.ok)
    throw Error(
      response.status === 404
        ? "This backend does not support scenario sync yet. Deploy the current project through CI."
        : `FuseBase Video Agent returned HTTP ${response.status}. Check authentication and backend version.`,
    );
  return response.json();
}
export async function login(options = {}) {
  const origin = serverOrigin(options.server ?? process.env.VG_SERVER_URL);
  const gateToken =
    process.env.GATE_TOKEN ??
    (DEV_SERVER && origin === DEV_SERVER
      ? process.env.GATE_DEV_TOKEN
      : undefined);
  if (!gateToken)
    throw Error(
      "Set GATE_TOKEN, or GATE_DEV_TOKEN for the default dev service, in an env file",
    );
  const response = await request(origin, "/v1/auth/fusebase", {
    body: { token: gateToken, ...(options.org ? { orgId: options.org } : {}) },
    fetcher: options.fetcher,
  });
  if (response.requiresOrganization)
    throw Error(
      "This token has multiple organizations. Choose one with --org.",
    );
  if (
    typeof response.token !== "string" ||
    !response.expiresAt ||
    !response.userId ||
    !response.orgId
  )
    throw Error("Invalid login response");
  const file = configFile(options),
    config = {
      url: origin,
      token: response.token,
      expiresAt: response.expiresAt,
      userId: response.userId,
      orgId: response.orgId,
    };
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const contents = JSON.stringify(config, null, 2) + "\n";
  if (process.platform === "win32") await saveWindowsConnection(file, contents);
  else {
    const handle = await fs.open(file, "w", 0o600);
    try {
      await handle.chmod(0o600);
      await handle.writeFile(contents);
    } finally {
      await handle.close();
    }
  }
  return {
    server: origin,
    userId: config.userId,
    orgId: config.orgId,
    expiresAt: config.expiresAt,
    configFile: file,
  };
}
async function connection(options) {
  const origin = serverOrigin(options.server ?? process.env.VG_SERVER_URL);
  let config;
  try {
    config = JSON.parse(await fs.readFile(configFile(options), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT")
      throw Error("Cannot read local connection; run login again");
  }
  if (
    !config ||
    config.url !== origin ||
    typeof config.token !== "string" ||
    !Number.isFinite(Date.parse(config.expiresAt)) ||
    Date.parse(config.expiresAt) <= Date.now()
  ) {
    await login(options);
    config = JSON.parse(await fs.readFile(configFile(options), "utf8"));
  }
  return config;
}
export async function syncScenarios(directory, options = {}) {
  const bundle = await collectScenarios(directory, options.collection, {
    mockupLibrary: options.mockupLibrary ?? options["mockup-library"],
  });
  if (options.offline)
    return {
      collection: bundle.collection,
      offline: true,
      scenarios: bundle.items.map((item) => ({
        id: item.document.id,
        title: item.document.title,
        revision: item.document.revision,
        mockup: Boolean(item.mockup),
      })),
    };
  const config = await connection(options);
  const result = await request(config.url, "/v1/scenarios/sync", {
    token: config.token,
    body: { ...bundle, dryRun: Boolean(options.dryRun) },
    fetcher: options.fetcher,
  });
  if (result.results?.some((item) => item.status === "conflict")) {
    const error = Error(
      "Scenario sync conflicts; nothing was changed. Increase source revisions or preserve addon edits first.",
    );
    error.result = result;
    throw error;
  }
  return result;
}
export async function listScenarios(options = {}) {
  const config = await connection(options);
  return request(config.url, "/v1/scenarios", {
    token: config.token,
    fetcher: options.fetcher,
  });
}
