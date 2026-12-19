# Remote jobs through the CLI

`video-agent jobs` calls the shared authoring service. It never silently switches
local `record` or `render` to server execution. Node.js 22+ and an installed CLI
build containing these commands are sufficient; remote generation needs no local
FFmpeg, Python, Chromium, Azure keys or source checkout.

## Connection

Set `VIDEO_GUIDES_API_ORIGIN` and a dedicated `VIDEO_GUIDES_API_TOKEN` in the
service environment, or supply an operator-owned file with `--env-file`.
`--server` overrides the origin. HTTPS is required outside localhost. Service
identities use the jobs API only; a personal Gate token is not a jobs token.

```sh
video-agent jobs run request.json --receipt output/job.json --env-file .env
video-agent jobs status --receipt output/job.json --env-file .env
video-agent jobs events --receipt output/job.json --env-file .env
video-agent jobs cancel --receipt output/job.json --env-file .env
```

Progress goes to stderr; stdout contains the final JSON result. `run` submits or
resumes, uploads declared clips, starts, waits at most twenty minutes and saves
MP4, VTT and chapter manifest beside the receipt. A timeout leaves the server job
running. Status/events/cancel need only the receipt, even while a run is waiting.

## Request

A caller supplies a stable `requestId`, an explicit attempt name and the existing
[jobs API](SERVICE_API.md) input. Request IDs are caller-defined, not Jira-specific.

```json
{
  "requestId": "guide-request-123",
  "attempt": "review-1",
  "input": {
    "type": "record",
    "recipeId": "operator-registered-recipe",
    "mode": "narrated"
  }
}
```

Fresh recording requires a registered, authorized recipe and any necessary demo
sessions. Arbitrary website/code URLs are not executable scenarios. Optional
`input.sessions` maps actor IDs to stored session IDs, not raw credentials.

To assemble existing verified footage, use a render input:

```json
{
  "requestId": "guide-request-123",
  "attempt": "review-1",
  "input": {
    "type": "render",
    "mode": "narrated",
    "guideId": "getting-started",
    "videoId": "walkthrough",
    "title": "Getting started",
    "language": "en",
    "scenes": [
      {
        "chapterId": "open-project",
        "title": "Open your project",
        "narration": "Open your project.",
        "bytes": 123456
      }
    ]
  },
  "clips": { "open-project": "clips/open-project.webm" }
}
```

Clip paths are relative to the request. Set exact byte sizes; clips are hashed
before submission and checked again before upload. Render-only work is not fresh
UI capture. Existing server limits and permissions still apply.

## Recovery and publication

Keep the same request, attempt and receipt to resume. The private receipt binds
input/clip hashes, origin and identity; the idempotency key recovers a lost create
response. A receipt lock prevents concurrent uploads/start; inspect a stale lock
before manually removing it. No paid job is recreated after failure/cancellation.

An upload can arrive without its acknowledgement reaching the caller. A pending
upload stops resume while the job still accepts uploads; ask an operator to
inspect it. Do not clear the marker or interpret an arbitrary 409 as success.
A deliberate new paid attempt requires a new attempt value and receipt.

Download artifacts before their 24-hour expiry. Publication is a separate explicit
operation through `publish-fusebase` (verified REST configuration) or connected
Gate MCP tools. The production MCP endpoint is
`https://gate-mcp.thefusebase.com/mcp`; it is not a REST `VG_GATE_BASE_URL`.
Never derive a REST base by stripping `/mcp`. Check final media and expected UI
outcomes before publication; a valid MP4 does not verify product success.

## Presentation and music

`jobs run` accepts `--preset`, `--style`, `--fit`, normalized focus coordinates and pinned `--music`/`--music-revision`/`--music-volume`. They become part of the request fingerprint; repeat them on resume. They are not accepted by status/events/cancel. See [social video and music](SOCIAL_VIDEO_AND_MUSIC.md).

Screenshot-only guide builds use `mode: "screenshots"` with the existing render
or record job type. Results expose that mode and provide Markdown, PNGs, manifest
and ZIP instead of video/captions. See [screenshot guides](SCREENSHOT_GUIDES.md)
for frame selection, annotations, publication and limits.
