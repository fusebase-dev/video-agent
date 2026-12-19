import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packaged = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../skills/video-agent/SKILL.md",
);

/** Path of the skill shipped with this install. */
export function skillFile() {
  return packaged;
}

/**
 * Copies the public skill into the project folders agents already read.
 * Overwrites those two files and nothing else.
 */
export async function installSkill(root) {
  const source = await fs.readFile(packaged);
  const written = [];
  for (const relative of [
    ".agents/skills/video-agent/SKILL.md",
    ".cursor/skills/video-agent/SKILL.md",
  ]) {
    const destination = path.join(root, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, source);
    written.push(relative);
  }
  return written;
}
