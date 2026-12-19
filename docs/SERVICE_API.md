# Shared guide generation API

Codee and other services can generate videos on the authoring backend without installing the CLI, FFmpeg, Python or Azure credentials. The API uses the same renderer as the CLI. The CLI and extension's existing `/v1/renders` contract remain supported.

The installed [remote jobs CLI](REMOTE_JOBS_CLI.md) exposes submission, resume, progress, cancellation and artifact download without a source checkout. The authoring Node client remains a compatibility entry point for the same packaged client.

For the proposed end-to-end Jira workflow, scenario ownership, CLI additions and review/publication policy, see the [Codee integration plan](CODEE_INTEGRATION.md). This page describes the existing jobs API; the full Codee workflow is not yet implemented.

## Available workflow

`POST /v1/jobs` creates a **render** job from a title, narration and clip metadata. Upload the WebM clips, explicitly start the job, poll its state, then stream the finished MP4. `mode: narrated` uses the server's configured speech provider; `silent` produces captions without voice. No publication is performed.

Render jobs assemble supplied footage. A separate **record** job type executes an operator-registered scenario in an isolated headless server browser, then renders the clips. See [background recording](BACKGROUND_RECORDING.md) for its account-scoped registry, addon page and limits. Requests cannot submit code, local paths, credentials or arbitrary media/website URLs. The extension's reviewed local AI replay remains independent.

## Authentication

An operator issues a service token on the backend, after explicitly applying the schema migration to the dedicated database:

```sh
node authoring/apps/api/manage.mjs service TENANT codee
```

The command prints a private token once. Save it as `VIDEO_GUIDES_API_TOKEN` in the calling service's secret store. Its identity is `service:codee`; a second service should receive its own identity and token. Service tokens can access `/v1/me`, `/v1/jobs/**`, and read-only `/v1/music` and `/v1/presets`, and cannot read user chats, projects, attachments or the legacy render API. All jobs, uploads, events and artifacts are scoped to both tenant and identity. Tokens are bearer secrets; HTTPS is required outside localhost. Revocation is currently an operator database action against the token hash; there is no public token-management API.

## HTTP contract

| Request                                          | Result                                                    |
| ------------------------------------------------ | --------------------------------------------------------- |
| `POST /v1/jobs` + `Idempotency-Key`              | Create or recover the same job                            |
| `PUT /v1/jobs/:id/clips/:chapterId`              | Upload exact declared bytes, `Content-Type: video/webm`   |
| `POST /v1/jobs/:id/start`                        | Enqueue after all clips are uploaded; safe to repeat      |
| `GET /v1/jobs/:id`                               | State, scene progress and artifact expiration             |
| `GET /v1/jobs/:id/events`                        | Persisted status transitions with timestamps              |
| `POST /v1/jobs/:id/cancel`                       | Cancel pending work or request termination of active work |
| `GET /v1/jobs/:id/artifacts/guide.mp4`           | Stream completed video                                    |
| `GET /v1/jobs/:id/artifacts/guide.vtt`           | Download subtitles                                        |
| `GET /v1/jobs/:id/artifacts/guide.manifest.json` | Download chapter manifest                                 |

Example creation body:

```json
{
  "type": "render",
  "mode": "narrated",
  "guideId": "codee-getting-started",
  "videoId": "walkthrough",
  "title": "Getting started",
  "language": "en",
  "scenes": [
    {
      "chapterId": "open-project",
      "title": "Open your project",
      "narration": "Open your project to get started.",
      "bytes": 123456
    }
  ]
}
```

States: `uploading → queued → running → completed | failed | cancelled`. Cancellation of pending work is immediate; active work is terminated asynchronously. Cancellation cannot undo speech requests already sent to a provider. Artifact requests before completion return 409; artifacts expire after 24 hours (410). A completed job record can outlive its media.

Keep an idempotency key stable across network retries of one logical request. The same identity, key and JSON payload return the same job; a changed payload with the same key returns 409. Failed/cancelled jobs are not retried through that key. A deliberate new attempt requires a new key. Already uploaded clips return 409 when uploaded again; track acknowledgements. Do not automatically interpret every upload 409 as success, because a queued or cancelled job also rejects uploads.

## Node.js client

The dependency-free client is `src/jobs-client.mjs` (`authoring/clients/jobs.mjs` remains a compatibility re-export); it needs Node.js 22+, not the CLI package. It makes no automatic execution retries. A caller can copy/vendor this module until a client package is published.

```js
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { GuideJobsClient } from "./jobs.mjs";

const api = new GuideJobsClient({
  origin: process.env.VIDEO_GUIDES_API_ORIGIN,
  token: process.env.VIDEO_GUIDES_API_TOKEN,
});
const clip = await readFile("open-project.webm");
const job = await api.create(
  {
    mode: "narrated",
    guideId: "codee-getting-started",
    videoId: "walkthrough",
    title: "Getting started",
    language: "en",
    scenes: [
      {
        chapterId: "open-project",
        title: "Open your project",
        narration: "Open your project to get started.",
        bytes: clip.length,
      },
    ],
  },
  "codee-request-123",
);
// Persist job.id in Codee before uploading. On recovery, resume using job status
// and your saved upload acknowledgements instead of blindly uploading twice.
if (job.status === "uploading") {
  await api.upload(job.id, "open-project", clip);
  await api.start(job.id);
}
const result = await api.wait(job.id, {
  onStatus: ({ id, status }) => console.log({ jobId: id, status }),
});
if (result.status !== "completed") throw Error(`Guide ${result.status}`);
const artifact = await api.artifact(job.id);
await pipeline(Readable.fromWeb(artifact.body), createWriteStream("guide.mp4"));
```

A polling timeout only stops waiting; it does not cancel execution. Call `api.cancel(job.id)` explicitly when that is intended. Download responses are streamed and can be forwarded to object storage by the caller.

## Execution and operations

PostgreSQL stores queue state, idempotency hashes and transition events. A session advisory lock serializes queue coordinators; render work runs in a child process using the shared CLI library, with a 15-minute execution limit. Structured process logs contain `component`, `jobId` and status, without narration, secrets or raw provider errors. Status events are available through the API; worker diagnostics remain private server files.

Queued jobs survive process restarts. A job left running after a crash is marked failed at coordinator recovery and is never automatically executed again, avoiding duplicate paid speech calls. Operator investigation precedes a caller's explicit new attempt. Shutdown stops the coordinator and active render processes.

The deployment remains **one API replica with a shared persistent local render volume and Recreate rollout strategy**. Do not scale API replicas or start another `Renders` instance on the same active volume: legacy render recovery and in-memory upload locks assume a single process. The advisory lock protects queued execution, not all filesystem operations. Existing direct addon renders share the renderer capacity; queued service work waits while it is busy.

Existing media bounds apply: 1–30 clips, 200 MiB per build, 12,000 narration characters, 30 minutes of source video, 40 retained builds / 4 GiB reserved uploads per identity. Expired media is reclaimed when creating a new build. Job metadata and events currently need an operator retention policy; no automatic database deletion is enabled.

No dev migration, token issuance or deployment is performed by implementing this API. Follow `DEV_DEPLOYMENT.md` after the required environment approvals.

## Next job types

1. `record`: versioned server-side adapter registry, allowlisted environment, scenario validation, dedicated Playwright worker image, secret references and verified expected results. Adapter code must ship through review/deployment, never in an API request.
2. Object storage for inputs/artifacts and independent queue workers before horizontal scaling.
3. Fusebase Notes v3 assembly and explicit publish jobs for Fusebase, YouTube and S3, with separate credentials and permissions.

## Demo assets and actor sessions

The [demo library](DEMO_LIBRARY.md) adds scoped immutable HTML assets, mockup-only
scenario uploads and encrypted demo browser sessions. Jobs may specify an optional
`sessions` map from actor ID to saved session UUID. Session secrets never enter
job payloads or exports. Operators still register live website destinations. New
tables use the normal CI migration hook; jobs-only tokens cannot manage demo
resources.

## Portable scenario collections

`GET /v1/scenarios` lists the authenticated owner's library. `POST /v1/scenarios/sync` accepts `{schemaVersion:1,collection,items:[{document,mockup?}],dryRun?}`. `GET /v1/scenarios/:collection/:sourceId` returns the original bundle and current project. Sync is atomic; the response distinguishes create/update/unchanged/conflict and `applied`. A conflict returns no writes and is an error for the CLI. Authentication is the same expiring Fusebase session as the addon; tenant and user scope always come from the session. See [SCENARIO_SYNC.md](SCENARIO_SYNC.md) for bounds and compatibility.

## Formats and audio library

Authenticated service identities may also read `/v1/presets` and `/v1/music?mood=upbeat`. Render/record job inputs can include a validated presentation object; the service accepts no arbitrary media URLs or local music paths. See [social video and music](SOCIAL_VIDEO_AND_MUSIC.md) for presets, rights metadata, operator import and rollout limits.

Screenshot-only guide builds use `mode: "screenshots"` with the existing render
or record job type. Results expose that mode and provide Markdown, PNGs, manifest
and ZIP instead of video/captions. See [screenshot guides](SCREENSHOT_GUIDES.md)
for frame selection, annotations, publication and limits.
