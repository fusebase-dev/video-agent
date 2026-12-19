import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

function choose(settings, env) {
  const result = spawnSync(
    "python3",
    [
      "-c",
      `import json, sys\nsys.path.insert(0, "src")\nimport render\nprint(render.choose_provider(json.loads(sys.argv[1]), json.loads(sys.argv[2])))`,
      JSON.stringify(settings),
      JSON.stringify(env),
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("ElevenLabs is used only when a key is set and the plan names no provider", () => {
  assert.equal(choose({}, { ELEVENLABS_API_KEY: "key" }), "elevenlabs");
  assert.equal(choose({}, { VG_ELEVENLABS_API_KEY: "key" }), "elevenlabs");
  assert.equal(choose({}, {}), "system");
  assert.equal(choose({}, { ELEVENLABS_API_KEY: "  " }), "system");
  assert.equal(
    choose({ provider: "azure-realtime" }, { ELEVENLABS_API_KEY: "key" }),
    "azure-realtime",
  );
  assert.equal(choose({ provider: "file" }, {}), "file");
});
