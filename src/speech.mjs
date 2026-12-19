import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import WebSocket from "ws";

const directory = path.dirname(fileURLToPath(import.meta.url));
function readProfile(name, { optional = false } = {}) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(directory, "../profiles", name), "utf8"),
    );
  } catch (error) {
    if (optional && error.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Default narration is ElevenLabs. A source checkout carries the FuseBase
 * voice profile; published packages carry only the generic profile, whose
 * voice comes from a supplied profile or VG_ELEVENLABS_VOICE_ID.
 */
export const defaultProfile = readProfile("elevenlabs-v4.json");
/** Azure narration is opt-in: select it with provider "azure-realtime". */
export const azureDefaultProfile = readProfile("marin-lively.json");
export const ELEVENLABS_ORIGIN = "https://api.elevenlabs.io";

export function normalizeTranscript(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** ElevenLabs audio tags such as [confident] direct delivery and are not spoken. */
export function withoutAudioTags(text) {
  return text.replace(/\[[^\]\n]{1,40}\]/g, " ");
}

export function pcmToWav(pcm) {
  if (!pcm.length || pcm.length % 2)
    throw new Error("Invalid 16-bit PCM audio");
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function fingerprint(request) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(request))
    .digest("hex");
}

/** One deliberate Azure narration response. No retries, fallback, or credential logging. */
export function generate(request, credential, Socket = WebSocket) {
  return new Promise((resolve, reject) => {
    const url = new URL("/openai/v1/realtime", request.endpoint);
    url.protocol = "wss:";
    url.searchParams.set("model", request.deployment);
    const socket = new Socket(url, { headers: { "api-key": credential } });
    const chunks = [];
    let transcript = "";
    let finished = false;
    let configured = false;
    const timer = setTimeout(
      () => fail(new Error("Azure narration timed out")),
      90000,
    );
    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.terminate();
      reject(error);
    }
    const send = (event) => socket.send(JSON.stringify(event));
    socket.on("error", () =>
      fail(new Error("Azure narration connection failed")),
    );
    socket.on("unexpected-response", (_req, response) => {
      response.resume();
      fail(new Error(`Azure narration HTTP ${response.statusCode}`));
    });
    socket.on("close", () => {
      if (!finished)
        fail(new Error("Azure narration closed before completion"));
    });
    socket.on("message", (bytes) => {
      let event;
      try {
        event = JSON.parse(bytes.toString());
      } catch {
        return;
      }
      if (event.type === "error") {
        fail(
          new Error(`Azure narration error: ${event.error?.code ?? "unknown"}`),
        );
      } else if (event.type === "session.created") {
        send({
          type: "session.update",
          session: {
            type: "realtime",
            instructions: request.instructions,
            output_modalities: ["audio"],
            audio: {
              input: { turn_detection: null },
              output: {
                voice: request.voice,
                format: { type: "audio/pcm", rate: 24000 },
              },
            },
          },
        });
      } else if (event.type === "session.updated" && !configured) {
        configured = true;
        send({
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: `Narrate only this script, verbatim, in ${request.language}:\n${request.narration}`,
              },
            ],
          },
        });
        send({
          type: "response.create",
          response: {
            output_modalities: ["audio"],
            max_output_tokens: 4096,
          },
        });
      } else if (event.type === "response.output_audio.delta") {
        chunks.push(Buffer.from(event.delta, "base64"));
      } else if (event.type === "response.output_audio_transcript.delta") {
        transcript += event.delta;
      } else if (event.type === "response.done") {
        const pcm = Buffer.concat(chunks);
        if (event.response?.status !== "completed" || pcm.length < 4800) {
          fail(new Error("Azure narration is incomplete or empty"));
        } else if (
          normalizeTranscript(transcript) !==
          normalizeTranscript(request.narration)
        ) {
          fail(
            new Error(
              "Azure narration differs from the script; inspect and regenerate this scene",
            ),
          );
        } else {
          finished = true;
          clearTimeout(timer);
          socket.close();
          resolve({
            audio: pcmToWav(pcm),
            transcript,
            duration: pcm.length / 48000,
            usage: event.response.usage,
          });
        }
      }
    });
  });
}

function elevenLabsVoiceSettings(settings) {
  if (!settings) return undefined;
  const mapped = {
    stability: settings.stability,
    similarity_boost: settings.similarityBoost,
    style: settings.style,
    speed: settings.speed,
    use_speaker_boost: settings.useSpeakerBoost,
  };
  for (const key of Object.keys(mapped))
    if (mapped[key] === undefined) delete mapped[key];
  return Object.keys(mapped).length ? mapped : undefined;
}

/**
 * One deliberate ElevenLabs narration request. No retries, fallback voice or
 * model, or credential logging. ElevenLabs returns no independent transcript,
 * so the character alignment it returns for the script must cover the whole
 * script and fit inside the returned audio.
 */
export async function generateElevenLabs(request, credential, fetcher = fetch) {
  const url = new URL(
    `/v1/text-to-speech/${encodeURIComponent(request.voice)}/with-timestamps`,
    ELEVENLABS_ORIGIN,
  );
  url.searchParams.set("output_format", "pcm_24000");
  const voiceSettings = elevenLabsVoiceSettings(request.voiceSettings);
  let response;
  try {
    response = await fetcher(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(120000),
      headers: {
        "xi-api-key": credential,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        text: request.narration,
        model_id: request.model,
        ...(voiceSettings ? { voice_settings: voiceSettings } : {}),
        ...(request.seed !== undefined ? { seed: request.seed } : {}),
      }),
    });
  } catch {
    throw new Error("ElevenLabs narration connection failed");
  }
  if (!response.ok) {
    let code;
    try {
      const problem = await response.json();
      code = problem?.detail?.status ?? problem?.detail?.code;
    } catch {
      // No JSON error body.
    }
    throw new Error(
      `ElevenLabs narration HTTP ${response.status}${typeof code === "string" ? ` (${code.slice(0, 60)})` : ""}`,
    );
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("ElevenLabs narration returned an unreadable response");
  }
  const pcm = Buffer.from(result?.audio_base64 ?? "", "base64");
  if (pcm.length < 4800 || pcm.length % 2)
    throw new Error("ElevenLabs narration is incomplete or empty");
  const characters = result.alignment?.characters;
  const ends = result.alignment?.character_end_times_seconds;
  if (
    !Array.isArray(characters) ||
    !Array.isArray(ends) ||
    !characters.length ||
    characters.length !== ends.length
  )
    throw new Error(
      "ElevenLabs narration has no alignment; inspect and regenerate this scene",
    );
  const aligned = characters.join("");
  if (
    normalizeTranscript(withoutAudioTags(aligned)) !==
    normalizeTranscript(withoutAudioTags(request.narration))
  )
    throw new Error(
      "ElevenLabs narration differs from the script; inspect and regenerate this scene",
    );
  const duration = pcm.length / 48000;
  const spokenEnd = Math.max(...ends.map(Number));
  if (!(spokenEnd > 0) || spokenEnd > duration + 0.5)
    throw new Error("ElevenLabs alignment does not fit the returned audio");
  const header = response.headers?.get?.("x-character-count");
  const charged = header ? Number(header) : Number.NaN;
  return {
    audio: pcmToWav(pcm),
    transcript: aligned,
    duration,
    alignment: { characters: characters.length, spokenEnd },
    usage: {
      characters: Number.isFinite(charged) ? charged : request.narration.length,
    },
  };
}

/** Merge a request with its provider defaults and explicit environment overrides. */
export function resolveRequest(supplied, env = process.env) {
  const provider = supplied.provider ?? defaultProfile.provider;
  if (provider === "azure-realtime") {
    const request = { ...azureDefaultProfile, ...supplied };
    request.endpoint = env.VG_AZURE_ENDPOINT || request.endpoint;
    request.deployment = env.VG_AZURE_DEPLOYMENT || request.deployment;
    request.resource = env.VG_AZURE_RESOURCE || request.resource;
    request.resourceGroup =
      env.VG_AZURE_RESOURCE_GROUP || request.resourceGroup;
    return request;
  }
  if (provider === "elevenlabs") {
    const request = { ...defaultProfile, ...supplied, provider };
    request.voice = env.VG_ELEVENLABS_VOICE_ID || request.voice;
    request.model = env.VG_ELEVENLABS_MODEL || request.model;
    return request;
  }
  throw new Error(
    `Speech provider ${provider} is not generated by speech.mjs; use elevenlabs or azure-realtime`,
  );
}

function azureCredential(request) {
  const configured = process.env.VG_AZURE_API_KEY;
  if (configured) return configured;
  try {
    return execFileSync(
      "az",
      [
        "cognitiveservices",
        "account",
        "keys",
        "list",
        "--name",
        request.resource,
        "--resource-group",
        request.resourceGroup,
        "--query",
        "key1",
        "-o",
        "tsv",
      ],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 30000,
      },
    ).trim();
  } catch {
    throw new Error(
      "Azure credential unavailable; sign in to az or set VG_AZURE_API_KEY",
    );
  }
}

export async function synthesizeFile(supplied, output) {
  const request = resolveRequest(supplied);
  if (!request.narration?.trim()) throw new Error("Narration is required");
  if (request.provider === "azure-realtime") {
    if (!request.endpoint || !request.deployment)
      throw new Error(
        "Configure VG_AZURE_ENDPOINT and VG_AZURE_DEPLOYMENT, or supply a speech profile",
      );
    const endpoint = new URL(request.endpoint);
    if (
      endpoint.protocol !== "https:" ||
      !/\.(openai\.azure\.com|services\.ai\.azure\.com)$/.test(
        endpoint.hostname,
      )
    ) {
      throw new Error("Use an HTTPS Azure OpenAI endpoint");
    }
  } else {
    if (!/^[A-Za-z0-9]{10,40}$/.test(request.voice ?? ""))
      throw new Error(
        "Set an ElevenLabs voice ID in the speech profile or VG_ELEVENLABS_VOICE_ID",
      );
    if (!/^[a-z0-9_]{3,60}$/.test(request.model ?? ""))
      throw new Error("Set an ElevenLabs model ID such as eleven_v4");
  }
  const hash = fingerprint(request);
  const metadataPath = `${output}.speech.json`;
  if (fs.existsSync(output) && fs.existsSync(metadataPath)) {
    const cached = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
    const audio = fs.readFileSync(output);
    if (
      cached.fingerprint === hash &&
      audio.length > 4844 &&
      cached.audioHash ===
        crypto.createHash("sha256").update(audio).digest("hex")
    ) {
      console.log("Using cached narration");
      return;
    }
  }
  let result;
  if (request.provider === "azure-realtime") {
    const credential = azureCredential(request);
    if (!credential) throw new Error("Azure credential is empty");
    result = await generate(request, credential);
  } else {
    const credential = (
      process.env.VG_ELEVENLABS_API_KEY || process.env.ELEVENLABS_API_KEY
    )?.trim();
    if (!credential)
      throw new Error(
        "ElevenLabs credential unavailable; set ELEVENLABS_API_KEY (or VG_ELEVENLABS_API_KEY)",
      );
    result = await generateElevenLabs(request, credential);
  }
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  fs.writeFileSync(output, result.audio);
  fs.writeFileSync(
    metadataPath,
    JSON.stringify(
      {
        fingerprint: hash,
        audioHash: crypto
          .createHash("sha256")
          .update(result.audio)
          .digest("hex"),
        profile: request.id,
        provider: request.provider,
        model: request.model,
        ...(request.provider === "azure-realtime"
          ? { deployment: request.deployment }
          : {}),
        voice: request.voice,
        ...(request.label ? { label: request.label } : {}),
        language: request.language,
        ...(request.instructions ? { instructions: request.instructions } : {}),
        ...(request.voiceSettings
          ? { voiceSettings: request.voiceSettings }
          : {}),
        transcript: result.transcript,
        ...(result.alignment ? { alignment: result.alignment } : {}),
        duration: result.duration,
        usage: result.usage,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    `Generated ${result.duration.toFixed(2)}s narration (${request.label ?? request.voice})`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const [input, output] = process.argv.slice(2);
  Promise.resolve()
    .then(() => {
      if (!input || !output)
        throw new Error("Usage: node speech.mjs REQUEST.json OUTPUT.wav");
      return synthesizeFile(JSON.parse(fs.readFileSync(input, "utf8")), output);
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
