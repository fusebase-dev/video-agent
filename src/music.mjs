import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
export const builtinMusic = [
  {
    id: "spark-pop",
    revision: 1,
    title: "Spark Pop",
    bpm: 124,
    mood: "upbeat",
    genre: "electronic",
    root: 261.63,
  },
  {
    id: "night-bounce",
    revision: 1,
    title: "Night Bounce",
    bpm: 132,
    mood: "energetic",
    genre: "house",
    root: 220,
  },
  {
    id: "soft-focus",
    revision: 1,
    title: "Soft Focus",
    bpm: 90,
    mood: "calm",
    genre: "lofi",
    root: 174.61,
  },
].map((t) => ({
  ...t,
  source: "procedural-original",
  rights: "project-original-no-third-party-samples",
  platforms: ["all"],
  charted: false,
}));
export function musicList(mood) {
  return builtinMusic
    .filter((t) => !mood || t.mood === mood)
    .map(({ root, ...t }) => t);
}
// Deterministic original loop; no downloaded samples, vocals or imitated artist.
export async function synthesizeBed(id, revision, file) {
  const track = builtinMusic.find(
    (t) => t.id === id && t.revision === revision,
  );
  if (!track) throw Error("Unknown built-in music ID/revision");
  const rate = 24000,
    beat = 60 / track.bpm,
    seconds = beat * 16,
    n = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(36 + n * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate,
      phase = t % beat,
      index = Math.floor(t / beat),
      chord = [0, -3, -5, -2][Math.floor(index / 4) % 4];
    const root = track.root * 2 ** (chord / 12),
      note = [0, 7, 12, 7, 3, 7, 10, 7][Math.floor(t / (beat / 2)) % 8];
    const pluck = t % (beat / 2),
      kick =
        0.28 *
        Math.sin(2 * Math.PI * (48 * phase + 5 * (1 - Math.exp(-phase * 28)))) *
        Math.exp(-phase * 14);
    const noise = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    const hat =
      ((noise - Math.floor(noise)) * 2 - 1) * 0.045 * Math.exp(-pluck * 95);
    const bass =
      0.12 *
      Math.sin(((2 * Math.PI * root) / 4) * t) *
      Math.min(1, phase * 50) *
      Math.exp(-phase * 2);
    const lead =
      0.075 *
      Math.sin(2 * Math.PI * root * 2 ** (note / 12) * t) *
      Math.exp(-pluck * 12);
    const fade = Math.min(1, t / 0.02, (seconds - t) / 0.02);
    const sample = Math.max(
      -0.95,
      Math.min(0.95, (kick + hat + bass + lead) * fade),
    );
    wav.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  await fs.mkdir(path.dirname(path.resolve(file)), { recursive: true });
  try {
    const existing = await fs.readFile(file);
    if (!existing.equals(wav))
      throw Error(
        "Music output exists with different bytes; choose a new filename.",
      );
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await fs.writeFile(file, wav, { mode: 0o600, flag: "wx" });
  }
  return {
    id,
    revision,
    sha256: createHash("sha256").update(wav).digest("hex"),
    file,
  };
}
