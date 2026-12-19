import test from "node:test";
import assert from "node:assert/strict";
import { proposeStyle } from "../src/style-ai.mjs";
const plan = {
  guideId: "g",
  videoId: "v",
  title: "Example",
  scenes: [
    { chapterId: "one", narration: "Open settings.", video: "private.webm" },
  ],
};
const env = {
  VG_AUTHORING_AZURE_ENDPOINT: "https://example.openai.azure.com",
  VG_AUTHORING_AZURE_DEPLOYMENT: "model",
  AZURE_OPENAI_API_KEY: "test-key",
};
test("style planning sends limited text to Azure and returns a review-only proposal", async () => {
  let sent;
  const fetcher = async (url, options) => {
    sent = { url, ...options };
    return Response.json({
      output_text: JSON.stringify({
        hook: "Open settings",
        rationale: "Use a quick start",
        scenes: [
          {
            chapterId: "one",
            onScreenText: "OPEN SETTINGS",
            editingNote: "Inspect the UI",
          },
        ],
      }),
      usage: { input_tokens: 10 },
    });
  };
  const result = await proposeStyle(plan, {
    env,
    fetcher,
    prompt: "Fast and playful",
    preset: "bold-hook",
  });
  assert.equal(result.proposal.scenes[0].chapterId, "one");
  assert.equal(result.visualEvidence, "not-provided");
  assert.ok(!sent.body.includes("private.webm"));
});
test("style planning rejects invented chapter IDs and unsafe endpoints", async () => {
  const fetcher = async () =>
    Response.json({
      output_text: JSON.stringify({
        hook: "x",
        rationale: "x",
        scenes: [
          { chapterId: "invented", onScreenText: "x", editingNote: "x" },
        ],
      }),
    });
  await assert.rejects(
    proposeStyle(plan, { env, fetcher, prompt: "x", preset: "bold-hook" }),
    /validation/,
  );
  await assert.rejects(
    proposeStyle(plan, {
      env: { ...env, VG_AUTHORING_AZURE_ENDPOINT: "https://evil.example" },
      fetcher,
      prompt: "x",
      preset: "bold-hook",
    }),
    /Azure/,
  );
});
