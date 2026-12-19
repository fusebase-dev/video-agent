import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

export async function generateAudioAsset({
  kind,
  prompt,
  seconds,
  output,
  key,
  fetcher = fetch,
}) {
  if (!["music", "effect"].includes(kind))
    throw Error("Audio kind must be music or effect");
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 1000)
    throw Error("Provide an audio prompt of up to 1000 characters");
  if (
    !Number.isFinite(seconds) ||
    seconds < (kind === "music" ? 3 : 0.5) ||
    seconds > (kind === "music" ? 60 : 5)
  )
    throw Error(
      "Duration must be 3–60 seconds for music or 0.5–5 seconds for effects",
    );
  if (!output || path.extname(output).toLowerCase() !== ".mp3")
    throw Error("Audio output must be an .mp3 file");
  if (!key) throw Error("Set ELEVENLABS_API_KEY or VG_ELEVENLABS_API_KEY");
  await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true });
  const handle = await fs.open(output, "wx", 0o600);
  let completed = false;
  try {
    const body =
      kind === "music"
        ? {
            prompt,
            music_length_ms: Math.round(seconds * 1000),
            force_instrumental: true,
          }
        : {
            text: prompt,
            duration_seconds: seconds,
            model_id: "eleven_text_to_sound_v3",
          };
    const response = await fetcher(
      `https://api.elevenlabs.io/v1/${kind === "music" ? "music" : "sound-generation"}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: {
          "xi-api-key": key,
          "content-type": "application/json",
          accept: "audio/mpeg",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180000),
      },
    );
    if (!response.ok)
      throw Error(
        `ElevenLabs ${kind} request failed (HTTP ${response.status}); check permissions and account limits`,
      );
    const bytes = Buffer.from(await response.arrayBuffer());
    if (
      bytes.length < 256 ||
      bytes.length > 20 * 1024 * 1024 ||
      !(response.headers.get("content-type") || "")
        .toLowerCase()
        .startsWith("audio/")
    )
      throw Error("ElevenLabs returned an invalid audio response");
    await handle.writeFile(bytes);
    completed = true;
    return {
      kind,
      file: path.resolve(output),
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      requestedSeconds: seconds,
    };
  } finally {
    await handle.close();
    if (!completed) await fs.rm(output, { force: true });
  }
}
