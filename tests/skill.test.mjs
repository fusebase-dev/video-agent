import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { installSkill, skillFile } from "../src/skill.mjs";

test("the public skill names no internal host and installs into both agent folders", async () => {
  const text = await fs.readFile(skillFile(), "utf8");
  assert.match(text, /name: video-agent/);
  assert.doesNotMatch(
    text,
    /nimbusweb|dev-thefusebase|Pavel|fusebase-elevenlabs|@internal/i,
  );
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vg-skill-"));
  try {
    const written = await installSkill(root);
    assert.deepEqual(written, [
      ".agents/skills/video-agent/SKILL.md",
      ".cursor/skills/video-agent/SKILL.md",
    ]);
    for (const relative of written)
      assert.equal(await fs.readFile(path.join(root, relative), "utf8"), text);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
