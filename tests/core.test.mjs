import { catalogueEntry } from "../src/index.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { validateDocument, recordScenario, renderPlan } from "../src/index.mjs";
async function fixture(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-guides-test-"));
  try {
    await fn(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
const plan = {
  schemaVersion: 1,
  guideId: "demo",
  videoId: "basic",
  title: "Demo",
  scenes: [
    { kind: "card", chapterId: "start", title: "Start", narration: "Hello." },
  ],
};
test("rejects malformed plans and duplicate chapter IDs before rendering", async () =>
  fixture(async (root) => {
    const file = path.join(root, "plan.json");
    const write = (data) => fs.writeFile(file, JSON.stringify(data));
    await write(plan);
    assert.equal((await validateDocument(file)).guideId, "demo");
    await write({ ...plan, scenes: [...plan.scenes, ...plan.scenes] });
    await assert.rejects(validateDocument(file), /Duplicate chapterId/);
    await write({ ...plan, scenes: [{ ...plan.scenes[0], narration: "   " }] });
    await assert.rejects(validateDocument(file), /whitespace/);
    await write({ ...plan, speech: { apiKey: "never-accept-credentials" } });
    await assert.rejects(validateDocument(file), /additional properties/);
  }));
test("resolves assets beside plan and rejects missing audio and reversed trims", async () =>
  fixture(async (root) => {
    await fs.writeFile(path.join(root, "clip.webm"), "fixture");
    const file = path.join(root, "plan.json");
    const scene = {
      chapterId: "start",
      video: "clip.webm",
      narration: "Hello.",
      start: 2,
      end: 1,
    };
    await fs.writeFile(file, JSON.stringify({ ...plan, scenes: [scene] }));
    await assert.rejects(validateDocument(file), /Invalid trim/);
    delete scene.start;
    delete scene.end;
    await fs.writeFile(
      file,
      JSON.stringify({
        ...plan,
        speech: { provider: "file" },
        scenes: [scene],
      }),
    );
    await assert.rejects(validateDocument(file), /requires scene.audio/);
  }));
test("rejects scenario mismatch before invoking external tools", async () =>
  fixture(async (root) => {
    const file = path.join(root, "plan.json"),
      scenarioFile = path.join(root, "scenario.json");
    await fs.writeFile(file, JSON.stringify(plan));
    await fs.writeFile(
      scenarioFile,
      JSON.stringify({
        schemaVersion: 1,
        id: "x",
        revision: 1,
        guideId: "other",
        videoId: "basic",
        title: "Demo",
        goal: "Demo",
        steps: [
          {
            id: "start",
            chapterId: "start",
            intent: "Start",
            action: "Open",
            expected: "Open",
            narration: "Hello.",
          },
        ],
      }),
    );
    await assert.rejects(
      renderPlan(file, path.join(root, "video.mp4"), {
        scenario: scenarioFile,
      }),
      /does not match/,
    );
  }));
test("recording refuses a failed postcondition and never writes a successful run", async () =>
  fixture(async (root) => {
    const scenario = {
      schemaVersion: 1,
      id: "x",
      revision: 1,
      guideId: "demo",
      videoId: "basic",
      title: "Demo",
      goal: "Demo",
      steps: [
        {
          id: "start",
          chapterId: "start",
          intent: "Start",
          action: "Open",
          expected: "Open",
          narration: "Hello.",
        },
      ],
    };
    await fs.writeFile(
      path.join(root, "scenario.json"),
      JSON.stringify(scenario),
    );
    await fs.writeFile(path.join(root, "inputs.json"), "{}");
    await fs.writeFile(
      path.join(root, "adapter.mjs"),
      "export async function record() { return { steps: [{ id: 'start', status: 'failed' }] }; }",
    );
    await fs.writeFile(
      path.join(root, "run.json"),
      JSON.stringify({ status: "old-success" }),
    );
    await assert.rejects(
      recordScenario(path.join(root, "scenario.json"), {
        adapter: path.join(root, "adapter.mjs"),
        inputs: path.join(root, "inputs.json"),
        outputDirectory: root,
      }),
      /verify every/,
    );
    await assert.rejects(fs.access(path.join(root, "run.json")));
  }));

test("profile credentials are rejected before a resolved plan is written", async () =>
  fixture(async (root) => {
    const file = path.join(root, "plan.json"),
      profile = path.join(root, "profile.json"),
      output = path.join(root, "video.mp4");
    await fs.writeFile(file, JSON.stringify(plan));
    await fs.writeFile(profile, JSON.stringify({ apiKey: "not-a-real-key" }));
    await assert.rejects(
      renderPlan(file, output, { profile }),
      /additional properties/,
    );
    await assert.rejects(
      fs.access(path.join(root, "video.resolved-plan.json")),
    );
  }));
test("catalogue maps immutable filenames without dropping semantic chapter IDs", () => {
  const manifest = {
    videoId: "basic",
    title: "Demo",
    scenarioId: "demo",
    language: "en",
    chapters: [{ id: "save", title: "Save", startSeconds: 12.4 }],
    artifacts: [
      { role: "video", file: "demo.v2.mp4" },
      { role: "poster", file: "demo.v2.jpg" },
      { role: "captions", file: "demo.v2.vtt" },
    ],
  };
  const entry = catalogueEntry(manifest, "https://cdn.example/how-to/");
  assert.equal(entry.src, "https://cdn.example/how-to/demo.v2.mp4");
  assert.equal(entry.chapters[0].id, "save");
  assert.equal(entry.recordingScenarioId, "demo");
  assert.throws(() => catalogueEntry(manifest, "http://cdn.example/"), /HTTPS/);
});
