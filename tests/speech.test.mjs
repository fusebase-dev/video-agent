import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  azureDefaultProfile,
  defaultProfile,
  fingerprint,
  generate,
  generateElevenLabs,
  pcmToWav,
  normalizeTranscript,
  resolveRequest,
} from "../src/speech.mjs";

function fakeSocket({
  transcript = "Open this hint.",
  status = "completed",
  audio = true,
} = {}) {
  return class extends EventEmitter {
    constructor() {
      super();
      queueMicrotask(() =>
        this.emit("message", JSON.stringify({ type: "session.created" })),
      );
    }
    send(payload) {
      const event = JSON.parse(payload);
      if (event.type === "session.update") {
        queueMicrotask(() =>
          this.emit("message", JSON.stringify({ type: "session.updated" })),
        );
      }
      if (event.type === "response.create") {
        queueMicrotask(() => {
          if (audio)
            this.emit(
              "message",
              JSON.stringify({
                type: "response.output_audio.delta",
                delta: Buffer.alloc(4800).toString("base64"),
              }),
            );
          this.emit(
            "message",
            JSON.stringify({
              type: "response.output_audio_transcript.delta",
              delta: transcript,
            }),
          );
          this.emit(
            "message",
            JSON.stringify({ type: "response.done", response: { status } }),
          );
        });
      }
    }
    close() {}
    terminate() {}
  };
}
const request = {
  endpoint: "https://example.openai.azure.com",
  deployment: "voice",
  narration: "Open this hint.",
  language: "en",
  voice: "marin",
  instructions: "Warm delivery.",
};

test("writes a valid mono 24kHz WAV preserving every PCM byte", () => {
  const pcm = Buffer.from([1, 2, 3, 4]);
  const wav = pcmToWav(pcm);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.deepEqual(wav.subarray(44), pcm);
  assert.throws(() => pcmToWav(Buffer.from([1])), /Invalid/);
});
test("accepts punctuation/case differences but detects omitted words", () => {
  assert.equal(
    normalizeTranscript("You’re READY!"),
    normalizeTranscript("you're ready."),
  );
  assert.notEqual(
    normalizeTranscript("Do not save."),
    normalizeTranscript("Do save."),
  );
});
test("accepts only completed audio matching the supplied script", async () => {
  const result = await generate(request, "test-only", fakeSocket());
  assert.equal(result.duration, 0.1);
  assert.equal(result.audio.length, 4844);
});
test("rejects added narration instead of publishing misleading captions", async () => {
  await assert.rejects(
    generate(
      request,
      "test-only",
      fakeSocket({ transcript: "Sure! Open this hint." }),
    ),
    /differs/,
  );
});
test("rejects incomplete and empty responses", async () => {
  await assert.rejects(
    generate(request, "test-only", fakeSocket({ status: "incomplete" })),
    /incomplete/,
  );
  await assert.rejects(
    generate(request, "test-only", fakeSocket({ audio: false })),
    /empty/,
  );
});

test("uses matching speech offline but invalidates cache on changed script or damaged audio", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-speech-cache-"));
  try {
    const input = path.join(root, "request.json");
    const output = path.join(root, "voice.wav");
    const narration = "Open this hint.";
    const audio = pcmToWav(Buffer.alloc(9600));
    fs.writeFileSync(
      input,
      JSON.stringify({
        provider: "azure-realtime",
        narration,
        endpoint: request.endpoint,
        deployment: request.deployment,
      }),
    );
    fs.writeFileSync(output, audio);
    fs.writeFileSync(
      `${output}.speech.json`,
      JSON.stringify({
        fingerprint: fingerprint({
          ...azureDefaultProfile,
          narration,
          endpoint: request.endpoint,
          deployment: request.deployment,
        }),
        audioHash: crypto.createHash("sha256").update(audio).digest("hex"),
      }),
    );
    const env = { ...process.env, PATH: "", VG_AZURE_API_KEY: "" };
    for (const key of [
      "VG_AZURE_ENDPOINT",
      "VG_AZURE_DEPLOYMENT",
      "VG_AZURE_RESOURCE",
      "VG_AZURE_RESOURCE_GROUP",
    ])
      delete env[key];
    const run = () =>
      spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("../src/speech.mjs", import.meta.url)),
          input,
          output,
        ],
        { env, encoding: "utf8" },
      );
    const cached = run();
    assert.equal(cached.status, 0, cached.stderr);
    assert.match(cached.stdout, /cached narration/);
    fs.writeFileSync(
      input,
      JSON.stringify({
        provider: "azure-realtime",
        narration: "Save this block.",
        endpoint: request.endpoint,
        deployment: request.deployment,
      }),
    );
    assert.equal(run().status, 1);
    fs.writeFileSync(
      input,
      JSON.stringify({
        provider: "azure-realtime",
        narration,
        endpoint: request.endpoint,
        deployment: request.deployment,
      }),
    );
    audio[44] = 1;
    fs.writeFileSync(output, audio);
    assert.equal(run().status, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function fakeFetch({
  status = 200,
  audio = 9600,
  spoken = "Open this hint.",
  ends,
  body,
} = {}) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url: String(url), init });
    if (status !== 200)
      return new Response(
        JSON.stringify(
          body ?? { detail: { status: "voice_not_found", message: "Missing" } },
        ),
        { status },
      );
    const characters = [...spoken];
    const end = ends ?? characters.map((_, index) => (index + 1) * 0.01);
    return new Response(
      JSON.stringify({
        audio_base64: Buffer.alloc(audio).toString("base64"),
        alignment: {
          characters,
          character_start_times_seconds: end.map((value) => value - 0.01),
          character_end_times_seconds: end,
        },
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-character-count": "15",
        },
      },
    );
  };
  fetcher.calls = calls;
  return fetcher;
}
const elevenRequest = {
  provider: "elevenlabs",
  model: "eleven_v4",
  voice: "AbCdEfGhIjKlMnOpQrSt",
  narration: "Open this hint.",
  language: "en",
};

test("ElevenLabs narration posts the script once and returns 24 kHz WAV", async () => {
  const fetcher = fakeFetch();
  const result = await generateElevenLabs(
    {
      ...elevenRequest,
      voiceSettings: { stability: 0.5, similarityBoost: 0.8 },
      seed: 7,
    },
    "test-only",
    fetcher,
  );
  assert.equal(fetcher.calls.length, 1);
  const { url, init } = fetcher.calls[0];
  assert.equal(
    url,
    "https://api.elevenlabs.io/v1/text-to-speech/AbCdEfGhIjKlMnOpQrSt/with-timestamps?output_format=pcm_24000",
  );
  assert.equal(init.method, "POST");
  assert.equal(init.headers["xi-api-key"], "test-only");
  assert.deepEqual(JSON.parse(init.body), {
    text: "Open this hint.",
    model_id: "eleven_v4",
    voice_settings: { stability: 0.5, similarity_boost: 0.8 },
    seed: 7,
  });
  assert.equal(result.duration, 0.2);
  assert.equal(result.audio.readUInt32LE(24), 24000);
  assert.equal(result.audio.length, 9644);
  assert.equal(result.transcript, "Open this hint.");
  assert.equal(result.usage.characters, 15);
  const withoutHeader = await generateElevenLabs(
    elevenRequest,
    "test-only",
    async (...args) => {
      const response = await fakeFetch()(...args);
      response.headers.delete("x-character-count");
      return response;
    },
  );
  assert.equal(withoutHeader.usage.characters, elevenRequest.narration.length);
});
test("ElevenLabs narration must align with the whole script", async () => {
  await assert.rejects(
    generateElevenLabs(
      elevenRequest,
      "test-only",
      fakeFetch({ spoken: "Open the hint." }),
    ),
    /differs/,
  );
  await assert.rejects(
    generateElevenLabs(
      elevenRequest,
      "test-only",
      fakeFetch({ spoken: "Open this" }),
    ),
    /differs/,
  );
  await assert.doesNotReject(
    generateElevenLabs(
      { ...elevenRequest, narration: "[confident] Open this hint." },
      "test-only",
      fakeFetch(),
    ),
  );
});
test("ElevenLabs rejects empty audio and alignment beyond the audio", async () => {
  await assert.rejects(
    generateElevenLabs(elevenRequest, "test-only", fakeFetch({ audio: 0 })),
    /empty/,
  );
  await assert.rejects(
    generateElevenLabs(
      elevenRequest,
      "test-only",
      fakeFetch({ ends: [...elevenRequest.narration].map(() => 5) }),
    ),
    /does not fit/,
  );
});
test("ElevenLabs errors report status and code, never the credential", async () => {
  await assert.rejects(
    generateElevenLabs(
      elevenRequest,
      "secret-test-key",
      fakeFetch({
        status: 401,
        body: { detail: { status: "invalid_api_key" } },
      }),
    ),
    (error) =>
      /HTTP 401 \(invalid_api_key\)/.test(error.message) &&
      !error.message.includes("secret-test-key"),
  );
});
test("narration defaults to ElevenLabs; Azure is selected explicitly", () => {
  const narration = "Open this hint.";
  const chosen = resolveRequest({ narration }, {});
  assert.equal(chosen.provider, "elevenlabs");
  assert.equal(chosen.model, "eleven_v4");
  assert.equal(chosen.voice, defaultProfile.voice);
  assert.equal(
    resolveRequest(
      { narration },
      { VG_ELEVENLABS_VOICE_ID: "ZyXwVuTsRqPoNmLkJiHg" },
    ).voice,
    "ZyXwVuTsRqPoNmLkJiHg",
  );
  const azure = resolveRequest({ provider: "azure-realtime", narration }, {});
  assert.equal(azure.voice, "marin");
  assert.equal(azure.instructions, azureDefaultProfile.instructions);
  assert.throws(
    () => resolveRequest({ provider: "say", narration }, {}),
    /not generated/,
  );
});
test("ElevenLabs uses matching cached speech without a key or network", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vg-eleven-cache-"));
  try {
    const input = path.join(root, "request.json");
    const output = path.join(root, "voice.wav");
    const supplied = {
      provider: "elevenlabs",
      voice: "AbCdEfGhIjKlMnOpQrSt",
      narration: "Open this hint.",
    };
    const audio = pcmToWav(Buffer.alloc(9600));
    fs.writeFileSync(input, JSON.stringify(supplied));
    fs.writeFileSync(output, audio);
    fs.writeFileSync(
      `${output}.speech.json`,
      JSON.stringify({
        fingerprint: fingerprint(resolveRequest(supplied, {})),
        audioHash: crypto.createHash("sha256").update(audio).digest("hex"),
      }),
    );
    const env = { ...process.env, PATH: "" };
    for (const key of [
      "ELEVENLABS_API_KEY",
      "VG_ELEVENLABS_API_KEY",
      "VG_ELEVENLABS_VOICE_ID",
      "VG_ELEVENLABS_MODEL",
    ])
      delete env[key];
    const run = () =>
      spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("../src/speech.mjs", import.meta.url)),
          input,
          output,
        ],
        { env, encoding: "utf8" },
      );
    const cached = run();
    assert.equal(cached.status, 0, cached.stderr);
    assert.match(cached.stdout, /cached narration/);
    fs.writeFileSync(
      input,
      JSON.stringify({ ...supplied, narration: "Save this block." }),
    );
    const changed = run();
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /ElevenLabs credential unavailable/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
