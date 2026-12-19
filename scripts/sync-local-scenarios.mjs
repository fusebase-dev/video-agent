import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parseArgs } from "node:util";
import { syncScenarios } from "../src/scenario-client.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
try {
  loadEnvFile(path.join(root, ".env"));
  const { values } = parseArgs({
    options: { "dry-run": { type: "boolean" }, offline: { type: "boolean" } },
  });
  if (!process.env.VG_SCENARIO_SOURCE)
    throw Error("Set VG_SCENARIO_SOURCE in the local .env");
  const result = await syncScenarios(process.env.VG_SCENARIO_SOURCE, {
    collection: process.env.VG_SCENARIO_COLLECTION,
    config: process.env.VG_CONFIG_FILE,
    dryRun: values["dry-run"],
    offline: values.offline,
  });
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  if (e.result) console.error(JSON.stringify(e.result, null, 2));
  console.error(e.message);
  process.exitCode = 1;
}
