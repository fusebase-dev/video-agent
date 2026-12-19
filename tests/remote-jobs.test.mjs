import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/remote-jobs.mjs";

async function fixture(t, type = "render") {
  const dir = await mkdtemp(path.join(os.tmpdir(), "codee-guide-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const manifestPath = path.join(dir, "request.json");
  const statePath = path.join(dir, "job.json");
  await writeFile(path.join(dir, "clip.webm"), "clip");
  const input =
    type === "record"
      ? { type, recipeId: "demo", mode: "silent" }
      : {
          type,
          mode: "silent",
          scenes: [{ chapterId: "one", bytes: 4 }],
        };
  await writeFile(
    manifestPath,
    JSON.stringify({
      requestId: "NIM-123",
      attempt: "one",
      input,
      ...(type === "render" ? { clips: { one: "clip.webm" } } : {}),
    }),
  );
  const calls = [];
  let status = "uploading";
  const api = {
    request: async () =>
      Response.json({ userId: "service:codee", tenantId: "demo" }),
    create: async (_, key) => {
      calls.push(["create", key]);
      return { id: "job" };
    },
    createRecording: async () => {
      calls.push(["record"]);
      return { id: "job" };
    },
    upload: async () => {
      calls.push(["upload"]);
    },
    start: async () => {
      calls.push(["start"]);
      status = "completed";
    },
    status: async () => ({ id: "job", status }),
    events: async () => ["completed"],
    cancel: async () => {
      status = "cancelled";
      return { status };
    },
    artifact: async (_, name) => new Response(name),
  };
  const options = {
    manifestPath,
    statePath,
    api,
    origin: "https://guides.example",
    log() {},
  };
  return {
    options,
    calls,
    dir,
    api,
    setStatus: (v) => {
      status = v;
    },
  };
}

test("render completes and resume does not create, upload or start twice", async (t) => {
  const f = await fixture(t);
  const result = await run({ ...f.options, command: "run" });
  assert.equal(
    await readFile(path.join(result.artifacts, "guide.mp4"), "utf8"),
    "guide.mp4",
  );
  await run({ ...f.options, command: "run" });
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ["create", "upload", "start"],
  );
  const state = await readFile(f.options.statePath, "utf8");
  assert.ok(!state.includes("Bearer"));
});

test("uncertain upload is not retried or treated as a successful conflict", async (t) => {
  const f = await fixture(t);
  f.api.upload = async () => {
    f.calls.push(["upload"]);
    throw Error("network lost");
  };
  await assert.rejects(run({ ...f.options, command: "run" }), /network lost/);
  await assert.rejects(
    run({ ...f.options, command: "run" }),
    /Uncertain upload/,
  );
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ["create", "upload"],
  );
});

test("lost create response recovers with the same idempotency key", async (t) => {
  const f = await fixture(t);
  const create = f.api.create;
  const keys = [];
  f.api.create = async (input, key) => {
    keys.push(key);
    throw Error("lost create");
  };
  await assert.rejects(run({ ...f.options, command: "run" }));
  f.api.create = async (input, key) => {
    keys.push(key);
    return create(input, key);
  };
  await run({ ...f.options, command: "run" });
  assert.equal(keys[0], keys[1]);
});

test("changed clip or identity cannot reuse the receipt", async (t) => {
  const f = await fixture(t);
  await run({ ...f.options, command: "run" });
  await writeFile(path.join(f.dir, "clip.webm"), "edit");
  await assert.rejects(
    run({ ...f.options, command: "run" }),
    /different input/,
  );
  await writeFile(path.join(f.dir, "clip.webm"), "clip");
  f.api.request = async () => Response.json({ userId: "other" });
  await assert.rejects(
    run({ ...f.options, command: "run" }),
    /different input/,
  );
});

test("failed job is reported without resubmission and can be inspected", async (t) => {
  const f = await fixture(t);
  await run({ ...f.options, command: "run" });
  f.setStatus("failed");
  await assert.rejects(
    run({ ...f.options, command: "run" }),
    /no automatic paid retry/,
  );
  assert.equal(
    (await run({ ...f.options, command: "status" })).status,
    "failed",
  );
  assert.deepEqual(await run({ ...f.options, command: "events" }), [
    "completed",
  ]);
  assert.equal(f.calls.filter((c) => c[0] === "create").length, 1);
});

test("record path uses registry with no upload; explicit cancel uses saved job", async (t) => {
  const f = await fixture(t, "record");
  await run({ ...f.options, command: "run" });
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ["record", "start"],
  );
  assert.equal(
    (await run({ ...f.options, command: "cancel" })).status,
    "cancelled",
  );
});

test("timeout preserves job for resume and does not cancel it", async (t) => {
  const f = await fixture(t, "record");
  f.api.start = async () => f.setStatus("running");
  await assert.rejects(
    run({ ...f.options, command: "run", waitSeconds: 0 }),
    /Job continues/,
  );
  assert.equal(
    (await run({ ...f.options, command: "status" })).status,
    "running",
  );
});

test("lock prevents concurrent runs and status does not create jobs", async (t) => {
  const f = await fixture(t);
  await assert.rejects(run({ ...f.options, command: "status" }), {
    code: "ENOENT",
  });
  await writeFile(f.options.statePath + ".lock", "");
  await assert.rejects(run({ ...f.options, command: "run" }), {
    code: "EEXIST",
  });
  assert.deepEqual(f.calls, []);
});

test("status and cancel work while a generation lock exists and clips are gone", async (t) => {
  const f = await fixture(t);
  await run({ ...f.options, command: "run" });
  await writeFile(f.options.statePath + ".lock", "");
  await rm(f.options.manifestPath);
  await rm(path.join(f.dir, "clip.webm"));
  assert.equal(
    (await run({ ...f.options, command: "status" })).status,
    "completed",
  );
  assert.equal(
    (await run({ ...f.options, command: "cancel" })).status,
    "cancelled",
  );
});

test("packaged jobs client completes the HTTP contract", async (t) => {
  const { createServer } = await import("node:http");
  const { GuideJobsClient } = await import("../src/jobs-client.mjs");
  const f = await fixture(t);
  let status = "uploading";
  let uploaded = false;
  let creates = 0;
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer fixture-token");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let value;
    if (req.url === "/v1/me")
      value = { userId: "service:codee", tenantId: "fixture" };
    else if (req.url === "/v1/jobs") {
      assert.match(req.headers["idempotency-key"], /^job:[a-f0-9]{64}$/);
      assert.equal(JSON.parse(Buffer.concat(chunks)).type, "render");
      creates++;
      value = { id: "job" };
    } else if (req.url === "/v1/jobs/job/clips/one") {
      assert.equal(req.method, "PUT");
      assert.equal(Buffer.concat(chunks).toString(), "clip");
      uploaded = true;
      value = { status };
    } else if (req.url === "/v1/jobs/job/start") {
      assert.ok(uploaded);
      status = "completed";
      value = { status };
    } else if (req.url.startsWith("/v1/jobs/job/artifacts/")) {
      res.end("fixture-media");
      return;
    } else if (req.url === "/v1/jobs/job") value = { id: "job", status };
    else {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(value));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const api = new GuideJobsClient({ origin, token: "fixture-token" });
  const options = { ...f.options, api, origin, command: "run" };
  const result = await run(options);
  await run(options);
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execute = promisify(execFile);
  const cli = fileURLToPath(new URL("../bin/video-agent.mjs", import.meta.url));
  const envFile = path.join(f.dir, "service.env");
  await writeFile(
    envFile,
    `VIDEO_GUIDES_API_ORIGIN=${origin}\nVIDEO_GUIDES_API_TOKEN=fixture-token\n`,
  );
  const env = { ...process.env };
  delete env.VIDEO_GUIDES_API_ORIGIN;
  delete env.VIDEO_GUIDES_API_TOKEN;
  const receipt = f.options.statePath;
  const runResult = await execute(
    process.execPath,
    [
      cli,
      "jobs",
      "run",
      f.options.manifestPath,
      "--receipt",
      receipt,
      "--env-file",
      envFile,
    ],
    { env },
  );
  assert.equal(JSON.parse(runResult.stdout).status, "completed");
  const statusResult = await execute(
    process.execPath,
    [cli, "jobs", "status", "--receipt", receipt, "--env-file", envFile],
    { env },
  );
  assert.equal(JSON.parse(statusResult.stdout).status, "completed");
  await assert.rejects(
    execute(
      process.execPath,
      [
        cli,
        "jobs",
        "run",
        f.options.manifestPath,
        "--receipt",
        receipt,
        "--env-file",
        envFile,
        "--dry-run",
      ],
      { env },
    ),
    /Unsupported jobs option/,
  );

  assert.equal(creates, 1);
  assert.equal(
    await readFile(path.join(result.artifacts, "guide.mp4"), "utf8"),
    "fixture-media",
  );
});

test("uncertain start response resumes the existing completed job", async (t) => {
  const f = await fixture(t);
  f.api.start = async () => {
    f.calls.push(["start"]);
    f.setStatus("completed");
    throw Error("lost start response");
  };
  await assert.rejects(
    run({ ...f.options, command: "run" }),
    /lost start response/,
  );
  const result = await run({ ...f.options, command: "run" });
  assert.equal(result.status, "completed");
  assert.deepEqual(
    f.calls.map((c) => c[0]),
    ["create", "upload", "start"],
  );
});

test("presentation flags are bound to the effective request fingerprint before paid jobs", async (t) => {
  const f = await fixture(t);
  const { prepare } = await import("../src/remote-jobs.mjs");
  const plain = await prepare(f.options.manifestPath);
  const styled = await prepare(f.options.manifestPath, {
    preset: "tiktok",
    style: "social",
    music: { id: "spark-pop", revision: 1 },
  });
  assert.notEqual(plain.fingerprint, styled.fingerprint);
  assert.equal(styled.manifest.input.presentation.preset, "tiktok");
  await assert.rejects(prepare(f.options.manifestPath, { focusX: 5 }), /Focus/);
});

test("screenshot jobs download text/image bundle instead of video artifacts", async (t) => {
  const f = await fixture(t);
  const status = f.api.status;
  const names = [];
  f.api.status = async () => ({ ...(await status()), mode: "screenshots" });
  f.api.artifact = async (id, name) => {
    names.push(name);
    return new Response(name);
  };
  const result = await run({ ...f.options, command: "run" });
  assert.deepEqual(names, ["guide.md", "guide.zip", "guide.manifest.json"]);
  assert.ok(
    (await readFile(path.join(result.artifacts, "guide.zip"), "utf8")).includes(
      "guide.zip",
    ),
  );
});
