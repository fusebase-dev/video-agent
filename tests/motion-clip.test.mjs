import test from "node:test";
import assert from "node:assert/strict";
import { validateMotion, renderMotion } from "../src/motion-clip.mjs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const laptop = {
  engine: "blender",
  frames: 90,
  direction: "in",
  image: "screen.png",
};
const scene = {
  engine: "open-scenes",
  scene: "01c-dusk-corner",
  frames: 30,
  start: 0,
};
test("motion accepts bounded clips and rejects user scripts, traversal and invalid timings", () => {
  for (const spec of [laptop, scene, { ...laptop, direction: "out" }])
    validateMotion(spec);
  for (const spec of [
    { ...laptop, script: "example.py" },
    { ...scene, scene: "../a" },
    { ...scene, frames: 500 },
    { ...scene, start: -1 },
    { ...scene, scene: "03-forest-house", start: 6 },
    { ...laptop, direction: "left" },
    { ...laptop, frames: 1.5 },
  ])
    assert.throws(() => validateMotion(spec));
});
test("refuse occupied Open Scenes scratch space and existing outputs", async (t) => {
  const cwd = await fs.mkdtemp(path.join(tmpdir(), "vg-test-"));
  const prev = process.env.VG_OPEN_SCENES;
  t.after(async () => {
    if (prev === undefined) delete process.env.VG_OPEN_SCENES;
    else process.env.VG_OPEN_SCENES = prev;
    await fs.rm(cwd, { recursive: true, force: true });
  });
  process.env.VG_OPEN_SCENES = cwd;
  const file = path.join(cwd, "spec.json"),
    out = path.join(cwd, "out.mp4");
  const dir = path.join(cwd, "scenes", scene.scene, "score", "clip_tmp");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(scene));
  await fs.writeFile(path.join(dir, "private.png"), "keep");
  await assert.rejects(renderMotion(file, out), /not empty/);
  await assert.rejects(renderMotion(file, out), /not empty/);
  assert.equal(
    await fs.readFile(path.join(dir, "private.png"), "utf8"),
    "keep",
  );
  await fs.writeFile(out, "existing");
  await assert.rejects(renderMotion(file, out), /already exists/);
});
