import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { waitReady } from "../scripts/wait-ready.mjs";

test("release preflight rejects mismatched or unprotected production tags", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "vg-release-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(
    path.join(directory, "package.json"),
    JSON.stringify({ version: "1.2.3" }),
  );
  const script = fileURLToPath(
    new URL("../scripts/check-release-tag.mjs", import.meta.url),
  );
  const run = (tag, protectedTag) =>
    execFileSync(process.execPath, [script], {
      cwd: directory,
      env: {
        ...process.env,
        CI_COMMIT_TAG: tag,
        CI_COMMIT_REF_PROTECTED: protectedTag,
      },
      stdio: "pipe",
      encoding: "utf8",
    });
  assert.throws(() => run("v9.9.9", "true"), /must match/);
  assert.throws(() => run("v1.2.3", "false"), /must be protected/);
  assert.match(run("v1.2.3", "true"), /validated/);
});

test("rollout requires ready status at the exact revision, tolerates network errors and stops at its bound", async () => {
  let calls = 0,
    sleeps = 0;
  await waitReady({
    origin: "https://video-guides.example",
    revision: "expected",
    attempts: 3,
    sleep: async () => {
      sleeps++;
    },
    fetcher: async () => {
      calls++;
      if (calls === 1) throw Error("network");
      return Response.json({
        status: "ready",
        revision: calls === 2 ? "old" : "expected",
      });
    },
  });
  assert.equal(calls, 3);
  assert.equal(sleeps, 2);
  calls = 0;
  await assert.rejects(
    waitReady({
      origin: "https://video-guides.example",
      revision: "expected",
      attempts: 2,
      sleep: async () => {},
      fetcher: async () => {
        calls++;
        return Response.json({ status: "ready", revision: "old" });
      },
    }),
    /after 2 checks/,
  );
  assert.equal(calls, 2);
  await assert.rejects(
    waitReady({
      origin: "https://video-guides.example/mcp",
      revision: "expected",
    }),
    /origin/,
  );
});
