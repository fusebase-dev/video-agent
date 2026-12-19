# Browser Extension and CLI: Guide Authoring Architecture and Delivery Plan

Historical target architecture, initially proposed on 2026-10-24. This document mixes implemented and future phases; it is not the current release inventory. See [current addon capabilities](ADDON_CAPABILITIES.md) and [self-presentation scenarios](ADDON_SELF_PRESENTATION.md). Hosted backend deployment and Notes v3 publication now have implementations; voice conversation and OAuth remain planned.
Date: 2026-10-24.  
Primary clients: existing CLI and browser extension. Future client: desktop application.

## 1. Product decisions

Build a browser extension that lets a user install, sign in, describe or demonstrate a workflow, review an AI-produced guide, and publish a video, a Fusebase Notes v3 document, or both. Normal extension onboarding requires no Node, Python, FFmpeg, Playwright or native helper installation.

The existing generator remains the media engine. The extension and a new authoring service sit above its exported APIs and current file contracts. The CLI remains independently usable.

Two input experiences:

- **Describe it:** text, documents, images, reference video and voice conversation become an editable semantic scenario.
- **Show it:** an intentional screen recording or screenshots plus an interaction log become an editable scenario with source evidence.

Two execution paths:

- **Use my recording:** trim, annotate, narrate and assemble the actual captured material.
- **Record it in the current UI:** treat the demonstration as a reference, adapt the semantic scenario and record new authorized actions through a separate Playwright worker.

A reference video does not prove that its workflow succeeds in the target UI. Missing steps and uncertain interpretations are proposed for review, never silently presented as completed actions.

Distribution baseline: Chrome Web Store, Manifest V3. Verify Edge separately. Firefox and Safari require separate capture/lifecycle adapters; support is not implied by a Chromium release.

## 2. Existing foundation and compatibility

Verified in this repository:

| Component             | Existing behavior                                                                          | Additive integration                                                   |
| --------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `bin/video-agent.mjs` | Thin CLI over ESM library                                                                  | Preserve current commands and flags                                    |
| `src/index.mjs`       | Validation, recording, rendering, verification, runtime preflight and catalogue conversion | Invoke from trusted workers                                            |
| `src/speech.mjs`      | Narration generation and accepted-audio cache                                              | Keep current defaults and explicit retry behavior                      |
| `src/render.py`       | FFmpeg composition                                                                         | Reuse in media workers                                                 |
| `src/publish.mjs`     | Explicit immutable S3 publication, integrity checks and resumable report                   | Wrap existing behavior; add other publishers outside core              |
| Scenario schema v1    | Semantic steps with required guide/video/chapter identities                                | Compile compatible video projections from approved authoring revisions |
| Plan schema v1        | Strict clip/card scene inputs                                                              | Preprocess richer assets, then emit supported fields only              |
| Recording adapter     | Trusted ESM code and per-step verified results                                             | Register pinned product-owned adapters on capture workers              |
| Container             | Render runtime without browser/HTTP server/queue                                           | Add separate API and browser-worker deployments                        |

Preservation rules:

- No new required setup, changed flags or schema-v1 fields for existing CLI consumers.
- Keep guide/video/step/chapter IDs stable; measure chapter times from each final video.
- Introduce a separate guide-bundle manifest for mixed documents. Keep video manifests unchanged.
- Existing `publish` continues to mean S3 upload of the declared video triplet. New destinations initially belong to a companion package/CLI.
- Product scenarios, executable adapters, auth and fixtures stay in consuming product repositories. Never import product application internals into reusable core.
- Customer JSON is data, not an executable adapter. No customer-supplied ESM runs on shared workers.
- A render-only run remains distinct from a fresh verified product recording.
- Existing curated npm artifacts must not acquire extension/server dependencies or private assets.

See [integration contracts](INTEGRATION.md), [recording rules](RECORDING.md) and [release rules](RELEASING.md).

## 3. System topology and server requirement

```mermaid
flowchart LR
    CLI[Existing local CLI] --> CORE[Existing generator library]
    EXT[Extension panel and editor] --> API[Guide API and AI orchestration]
    EXT --> CAP[Offscreen recorder and scoped content script]
    CAP --> OBJ[Private media storage]
    API --> DB[Scenarios, chat, metadata, durable jobs]
    API --> AI[AI provider adapters]
    API --> JOB[Job dispatcher]
    JOB --> MEDIA[Analysis and render workers]
    JOB --> PW[Isolated Playwright workers]
    MEDIA --> CORE
    PW --> CORE
    CORE --> OBJ
    API --> PUB[Destination publishers]
    PUB --> GATE[Fusebase Gate: Notes v3 and files]
    PUB --> S3[S3 and CDN]
    PUB --> YT[YouTube]
    DESK[Future desktop client] -.-> API
    DESK -.-> CORE
```

**Server infrastructure is required for the intended install-and-use experience.** Browser APIs can capture locally, but shared scenario storage, AI credentials, long-running analysis/rendering, destination credentials and resumable jobs need a trusted backend.

Minimum production components:

1. Guide API: authentication, project/chat APIs, upload authorization, streamed events, voice-session initialization and publication intents.
2. PostgreSQL: tenant-scoped scenarios/revisions, messages, asset metadata, jobs/events, connection references and publication receipts.
3. Private object storage: captures, attachments, intermediate media and outputs, with separate source/publication retention classes.
4. Durable job dispatch: start with a proven PostgreSQL-backed queue with leases/heartbeats after a focused compatibility spike. Redis is not required initially.
5. Media worker: safe document extraction, transcription coordination, screenshots, FFmpeg and existing generator runtime.
6. Browser worker when automated re-recording ships: pinned Playwright, ephemeral job environments and restricted egress.
7. Secret store, destination OAuth callbacks, quotas, monitoring, backups and retention cleanup.

Start with one application codebase, one database and separate API/media-worker processes. These are logical boundaries, not a requirement for many microservices. Keep browser execution isolated from broad publication credentials. Reuse existing platform services where approved; this document does not assert that suitable login, queue or browser-pool capabilities already exist.

The normal path needs no native host. A future optional companion can run local rendering/Playwright, but requires another installation and cannot satisfy store-only onboarding. Local draft editing and capture can work offline; synced history, cloud AI and publishing cannot. Provide export/recovery before local storage fills.

## 4. Extension components and permissions

| Surface               | Responsibilities                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Toolbar action        | Open panel; explicit start/stop entry points; visible recording state                     |
| Side panel            | AI chat, attachments, voice controls, live steps and job cards                            |
| Full extension tab    | Scenario library, step editor, annotations, timeline, preview and publishing              |
| MV3 service worker    | Message routing, permission/auth coordination, recorder creation and state reconciliation |
| Offscreen document    | Active media streams, MediaRecorder, audio routing and chunk persistence                  |
| Scoped content script | Sanitized semantic events and optional non-interactive pointer/click overlays             |
| IndexedDB             | Recoverable drafts, pending events and bounded binary capture spool                       |

Do not put durable job truth, recorder lifetime or long uploads solely in the service worker: it may stop/restart. Closing the panel must not stop a recording owned by the offscreen context. Voice initially belongs to a dedicated call/editor page; closing that owner ends the call explicitly. Persistent offscreen voice is a separate tested enhancement.

Use React + TypeScript and shared authoring components. Prefer a small Vite-based extension build with an MV3 build adapter, selected in the spike. Keep extension tooling outside the renderer dependencies.

The initial capture pilot deliberately uses packaged ES modules and native DOM components without a build or new dependencies. Shared React/TypeScript UI and build tooling remain a later implementation choice for the AI/editor phases; neither is required to load this pilot.

Initial permissions: `sidePanel`, `storage`, `activeTab`, `scripting`, `tabCapture`, `offscreen`; `identity` if the chosen login flow needs it. Declare fixed API/upload origins and request optional site permissions only when needed. A `desktopCapture` alternative is a separate permission decision if required by the tested screen/window flow.

Avoid all-site access by default. Explain cross-origin permission loss and that changing tabs does not transfer recording automatically. Validate message sender/origin/frame, payload size and ownership. Restrict privileged storage from content-script access.

Bundle executable code, chat components and styles. No remote scripts, `eval`, downloaded adapters or AI-generated page scripts. MV3 policy also restricts interpreters of complex remotely supplied commands. The default extension observes and captures; server-driven automation runs in the isolated worker. Future client-side automation requires its own store-policy and security review.

## 5. Capture versus Playwright

| Capability           | User demonstration                            | Fresh automated recording                           |
| -------------------- | --------------------------------------------- | --------------------------------------------------- |
| Runs in              | User's existing browser                       | Separate local/remote browser worker                |
| Capture engine       | Browser media APIs + MediaRecorder            | Existing Playwright adapter contract                |
| Authentication       | User's current session, without cookie export | Separate explicit worker login/fixture setup        |
| Step discovery       | Events, frames, transcript and manual markers | Semantic scenario plus fresh target observations    |
| Verification         | Observed facts and author review              | Adapter assertions and private evidence             |
| New UI               | Supplies intent/reference                     | Locates current targets and executes actual actions |
| Desktop applications | Pixels/audio from chosen window/screen        | Not supported by browser Playwright adapters        |

### Tab, window and screen recording

Default to current-tab capture after an explicit user action. Obtain a stream ID and consume it in an offscreen document. Chrome documents this service-worker/offscreen pattern starting at version 116; choose a tested browser minimum rather than assuming the API floor is sufficient.

For a window or screen, use `getDisplayMedia` with the browser source chooser. Verify user-activation requirements and recorder ownership in the spike. If the tested flow cannot transfer ownership to offscreen, use a persistent recorder page. An ephemeral popup is unsuitable for long recording.

Microphone is a separate source/permission. System/tab audio varies by browser, OS and selected surface; display the tracks actually acquired. A screen recording provides pixels, not access to another application's DOM. Cross-origin frames, browser-internal pages and unpermitted origins degrade to pixels/manual markers or remain unavailable; show those limitations.

Recording setup includes source, video+log versus screenshots+log, microphone mode, privacy exclusions and AI-upload consent. Show countdown, elapsed time, active source, pause, stop, next-step marker and upload/local state. Pause both media and event collection. If pause implementation restarts the recorder, index separate segments explicitly.

Opening a side panel can resize the target viewport. Configure it before recording and capture dimensions/device scale; avoid opening or resizing it mid-scene. Offer compact controls or a separate editor tab.

### Session log and privacy

Log only an explicit capture session:

- Click, scroll, navigation, focus, sanitized change summaries and manual step markers.
- Target role/name candidates, frame identity and element/viewport rectangles where permitted.
- Frame/screenshot references and commentary timestamps.
- Separate observed facts, AI inference and author-confirmed expected outcomes.

Do not collect passwords, cookies, auth headers, full keystroke streams, arbitrary network payloads or unrestricted DOM dumps. Replace sensitive input values with intent descriptions/placeholders. Omit URL query/fragment values unless allowlisted. A click log is neither a reliable executable scenario nor proof of success.

Screenshot-only mode can create a written guide or proposed replay scenario. It cannot supply authentic motion footage; label slideshow output accordingly or request a fresh video capture.

### Durability and timeline

Persist binary chunks incrementally in IndexedDB with sequence numbers/checksums; keep only small metadata in extension storage. Upload directly using scoped signed URLs and acknowledged checkpoints. Support duplicates, out-of-order arrivals, expiring URLs, disconnection and backpressure.

MediaRecorder timeslice blobs are not assumed individually decodable. Save initialization/segment metadata and reconstruct/remux streams on the worker. A browser crash may lose the latest unflushed segment; recover persisted data honestly, without claiming seamless resumption.

Use a monotonic capture timeline with explicit mappings between segment presentation time, events, audio, frames and pause intervals. Independent wall clocks are insufficient. Stop visibly on spool failure/quota exhaustion and preserve downloadable data.

## 6. Chat, attachments and voice

### UI library

Preferred candidate: **assistant-ui**, with React chat primitives, attachment adapters, tool cards and voice adapter interfaces. Keep persistence, jobs, approvals and domain state in our service. assistant-ui Cloud is not required. AI SDK can be a transport implementation, not the persisted domain model.

Validate a pinned version inside the packaged extension for CSP, bundle size, markdown sanitization, custom cards, accessibility, reconnect and attachments. Keep an app-owned runtime boundary so replacing a library does not require migrating guide/chat records.

Current assistant-ui realtime voice docs restrict attachments/edits during an active call. Initially offer an explicit end-call-and-attach transition, or implement an independent concurrent attachment channel with tested persistence. A stock component must not be assumed to cover every requested voice/attachment combination.

### Messages and live status

Persist structured parts: text, asset reference, source citation, scenario diff, step preview, job card, approval, error and voice transcript. Cards allow preview, inspect, apply, cancel and retry where appropriate.

Show activity such as “Reading document”, “Extracting steps”, “Preparing narration” or “Rendering scene 3 of 8”. This is a summary of actual work, not private model reasoning. Do not expose chain-of-thought or invent percentages. A generic working indicator is acceptable when no finer signal exists.

Chat responses and long-running jobs have separate lifetimes. Job cards keep updating after a reply finishes and restore after reopening the extension. Proposed AI edits are reviewable diffs. Chat completion never silently publishes a guide or authorizes changes to a live product.

### Recognition pipeline

| Input        | Processing                                                                                          | Result                                           |
| ------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| TXT/Markdown | Encoding/text normalization                                                                         | Source-linked text                               |
| Images       | Dimensions, OCR/vision, selected regions                                                            | Preview and source-linked labels                 |
| PDF          | Text extraction; page rendering/OCR where needed                                                    | Page-aware excerpts and extraction report        |
| DOCX         | Sandboxed structured extraction and embedded-media handling                                         | Headings, paragraphs, tables and supported media |
| Audio        | Timestamped transcription                                                                           | Editable transcript                              |
| Video        | Probe, transcript, keyframes/change frames and event alignment; optional native-video model adapter | Proposed steps linked to time ranges/frames      |

Define a supported allowlist and configured limits. Corrupt, encrypted or unsupported files produce actionable errors. Never execute macros or treat attachment/page instructions as agent authority. Model capability routing must not assume that every provider accepts raw video or all document formats.

Lifecycle: `selected → uploading → uploaded → validating → extracting → ready`, with failed/cancelled states. A message may reference a processing asset, but the assistant must show that it is waiting. Retry extraction without re-upload. Store asset IDs rather than expiring URLs.

“Like this video, in the new UI” means analyze reference → propose semantic scenario → choose target/environment → resolve current UI → approve execution scope → record real actions → verify → compose. Never replay historical coordinates or manufacture target-success footage.

### Voice conversation

Provide bidirectional realtime conversation and separate push-to-talk dictation. States: disconnected, connecting, listening, speaking, muted, reconnecting and error. Include interrupt, mute and end-call controls. Persist final transcripts into the same thread using stable transcript IDs; interim text remains provisional.

Prefer WebRTC with short-lived server-minted session credentials or a trusted server-mediated handshake. Keep provider keys/destination tokens on the backend. Use a provider adapter; the current Azure narration deployment does not establish browser voice availability. Verify the actual account/region/deployment before choosing the production provider and model.

A voice model may propose work, but backend authorization, quotas and publication approvals remain authoritative. Short-lived client credentials alone do not enforce tool permissions/cost. Use server-side controls where supported, end abandoned calls and reconcile usage.

Keep microphone commentary, source audio and assistant speech as separate tracks/modes. Prevent assistant output from feeding its own microphone input or appearing unintentionally in the published guide. Default final narration comes from the approved script. Test routing, echo cancellation and headphones; intentional mixing must be explicit.

## 7. Domain model and scenario storage

Source of truth: an app-owned **GuideDocument**, independent of chat and video manifest. A guide can be text-only, video-only or mixed and contain multiple videos.

| Entity                    | Purpose                                                                         |
| ------------------------- | ------------------------------------------------------------------------------- |
| Project                   | Tenant, owner/members, title, defaults and destination preferences              |
| GuideDocumentRevision     | Immutable structured guide with stable section/step IDs                         |
| ScenarioRevision          | Goal, prerequisites, actions, expected outcomes, narration and execution policy |
| CaptureSession            | Mode, segments, sanitized events, evidence, permission gaps and provenance      |
| Asset                     | Private storage key, checksum, MIME, dimensions/duration and retention          |
| AnnotationRevision        | Crop, arrow, highlight, label and blur/redaction data for a frame               |
| Thread/Message            | Persistent conversation and structured parts                                    |
| Job/Attempt/Event         | Pinned inputs, leases, progress, retries and failures                           |
| Connection                | Owner/scope and secret-store reference                                          |
| PublicationIntent/Receipt | Approved revision, audience/destination, remote IDs and reconciliation          |

Every lookup and asset read/write checks authenticated tenant/project access. IDs do not grant access. Personal and explicitly shared templates use viewer/editor/publisher roles. Library functions: search, tags, duplicate, revision history and export/import. Credentials/browser state never become scenario content.

Autosave recoverable drafts; commit immutable revisions for approvals/jobs. Use optimistic concurrency. Offline edits reconnect as a new draft/fork on conflict rather than overwriting another author. IndexedDB is a cache/spool, not the sole copy of synced scenarios. Extension sync storage is not suitable for authoritative chat/media.

Conceptual contract, to be formalized and validated during implementation:

```ts
type GuideDocument = {
  schemaVersion: 1;
  guideId: string;
  revision: number;
  outputMode: "video" | "document" | "mixed";
  title: string;
  language: string;
  sections: Array<{
    id: string;
    title: string;
    scenarioStepIds: string[];
    blocks: Array<
      | { type: "markdown"; text: string }
      | {
          type: "image";
          assetId: string;
          alt: string;
          annotationRevision?: number;
        }
      | {
          type: "video";
          videoId: string;
          assetId: string;
          captionAssetId?: string;
        }
    >;
  }>;
};
```

Actual schemas must include source references/provenance. Validate AI output semantically and structurally. Compile scenario-v1/plan-v1 only for actual video outputs; text-only guides need no fake video ID. Materialize media into server-selected job paths; reject traversal, arbitrary local paths and executable adapters in user payloads.

Existing CLI users can continue keeping scenarios in Git. A companion cloud-authoring CLI can import/export approved revisions without changing local commands.

## 8. Mixed-guide assembly and Notes v3

### Composition

1. Approve scenario and output mode.
2. Resolve per-step evidence from capture, screenshots or fresh execution.
3. Propose concise instructional text/narration with source references.
4. Select frames; store editable annotation vectors in normalized image coordinates.
5. Render deterministic derivatives with arrows, highlights, crops and redactions. Retain transformation metadata.
6. Render full videos and optional independent step clips with measured timing.
7. Compile ordered text, images, clips, alt text, prerequisites and expected results.
8. Preview the exact revision before export/publication.

Annotation composition is new worker/editor functionality outside the current renderer. For video overlays, preprocess compatible clips before compiling plan-v1; do not introduce unsupported schema fields.

Sensitive-field filtering does not redact video pixels. Prefer excluding/pausing before capture. If sensitive content was recorded, keep raw sources private and verify redaction across derivatives/transcripts before AI transfer or export according to the selected privacy policy. A DOM overlay is not a universal redaction guarantee for cross-frame/window capture.

A new guide-bundle manifest references Markdown, derivative images, existing video manifests/captions and publication receipts. It excludes private chat, raw captures, browser state and internal evidence by default.

### Confirmed integration contracts

Read-only Gate discovery on 2026-10-24 confirmed these operations and SDK mirrors in `@fusebase/fusebase-gate-sdk`, client `NotesApi`:

| Operation                            | Relevant contract                                                                                         |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `createWorkspaceMarkdownNote`        | `orgId`, `workspaceId`, `body: { title, markdown?, parentId? }`                                           |
| `getWorkspaceMarkdownNote`           | Stored Markdown and current revision                                                                      |
| `updateWorkspaceMarkdownNoteContent` | `body: { markdown, revision }`; stale revisions conflict; MCP also has preview/explicit-confirm semantics |
| `addWorkspaceMarkdownNoteAttachment` | `body: { storedFileUUID, alt? }`; canonical URL/snippet and resulting revision                            |
| `shareWorkspaceMarkdownNote`         | Optional `body: { accessControl, password }`; returns `share.urls.ui`, `rendered`, `raw`                  |
| `unshareWorkspaceMarkdownNote`       | Revokes the share                                                                                         |

Capabilities include `notes.markdown.read`, `notes.markdown.write`, `files.write` and separate `notes.share.manage`. Gate documents `notes_markdown` and `notes_markdown_share` feature requirements. Contracts do not prove rollout/permissions for every environment.

Local frontend inspection confirms inline video players for canonical root-relative `/box/attachment/...` links with supported video extensions, in the Notes v3 editor and shared viewer. Absolute external MP4 links remain links in the shared viewer. Reuse attachment snippets; do not invent `::video` or assume S3 URLs embed automatically.

Evidence files outside this package, inspected but not imported:

- `nx-frontend/libs/shared/markdown-viewer/src/lib/video-attachment.ts`
- `nx-frontend/libs/shared/markdown-viewer/src/lib/markdown-viewer.tsx`
- `nx-frontend/libs/pages/webnotes-client/src/lib/widgets/note/markdown-note-editor/video-attachment.ts`

The inspected basic player has no WebVTT-track or guide-chapter integration. Rich captions/chapters in Notes need a separate player contract/enhancement. Initially offer transcript and caption attachment alongside inline video, with this limitation visible. Generator subtitle timing is currently estimated, not forced alignment.

### Fusebase publication sequence

Use a backend adapter with user-scoped/delegated authorization. The current developer MCP connection is not the customer login design, and a broad service token must not enter the extension.

1. Discover real organization/workspace/folder IDs. Show destination/audience.
2. Create an unshared v3 note; journal returned ID/revision immediately.
3. Upload approved derivatives through Gate files lifecycle. Bytes go directly to returned storage URLs with exactly the returned headers. Multipart completion returns `storedFileUUID`.
4. Attach through the v3 operation; persist canonical snippets/URLs and latest revisions after each success.
5. Assemble final interleaved Markdown and update with the latest revision. Re-read/reconcile conflicts; never force-overwrite human edits.
6. Read back and verify placement/playback/access in the actual Notes viewer.
7. Share after explicit audience confirmation; return actual Gate URLs.

Attachments append content, so interleaving requires an intentional final reorder/update. Persist every remote ID. A timeout after create/attach is ambiguous: reconcile before retry, not duplicate creation. Check whether the API exposes a reconciliation key; otherwise provide manual recovery.

Sharing details: omitting password clears an existing password; re-sharing after revocation revives the same link. Model keep/change/remove password explicitly, avoid unnecessary share updates and explain reactivation. A restricted note does not protect an already-public CDN object. Review media and note audiences independently.

## 9. Publication adapters

Private working storage and external publication destinations are separate. Uploading source media for analysis is not publishing a guide; S3 upload does not imply public access.

Proposed authoring-layer interface:

```ts
interface GuidePublisher {
  capabilities(): {
    document: boolean;
    video: boolean;
    images: boolean;
    captions: boolean;
    sharing: boolean;
    resumable: boolean;
  };
  prepare(request: PublicationRequest): Promise<PublicationPreview>;
  publish(approvedIntent: PublicationIntent): Promise<PublicationReceipt>;
  reconcile(receiptId: string): Promise<PublicationReceipt>;
}
```

These are proposed internal APIs, not existing Gate tool names. Options remain destination-specific; do not pretend every provider is S3-compatible.

| Destination  | Scope                                                             | Boundary                                                 |
| ------------ | ----------------------------------------------------------------- | -------------------------------------------------------- |
| Local export | Markdown/assets/manifests download                                | No external write                                        |
| Fusebase     | Mixed Notes v3 guide, attachments, optional share                 | Workspace authorization, canonical paths and revisions   |
| S3           | Existing video triplet uploader; companion for extra guide assets | Preserve current three-artifact uploader unchanged       |
| YouTube      | Video, title/description, selected channel and visibility         | OAuth, resumable transfer, processing/playback readiness |
| GCS/others   | Future adapter                                                    | No implementation in current delivery                    |

YouTube requires user-authorized channel connection, minimal scopes, server-side refresh credentials, disconnect/revocation and quota handling. Set visibility explicitly, private by default in our UI. Persist resumable handles/video IDs; reconcile before retrying and wait for processing before claiming playback readiness. Captions/thumbnail uploads are separate capabilities. Verify current project restrictions, OAuth verification and quotas before launch.

Approval binds content revision/hash, selected assets, account/destination and visibility. Changing any of these invalidates approval. Partial success remains visible per destination; retrying one does not republish the others. No automatic deletion or rollback of externally visible content.

## 10. Proposed APIs and durable jobs

These are Guide application API areas, not invented Gate routes:

| Area               | Operations                                                                         |
| ------------------ | ---------------------------------------------------------------------------------- |
| Identity           | Browser login handoff, current user, tenant selection, logout                      |
| Projects/scenarios | List, create draft, patch with base revision, commit, duplicate, import/export     |
| Threads            | History, send, stream, cancel assistant run                                        |
| Assets             | Init/resume upload, acknowledge parts, finalize, extraction state, authorized read |
| Captures           | Start metadata session, append segments/events, seal, recover persisted data       |
| Jobs               | Prepare/start, snapshot, event replay by cursor, cancel, eligible stage retry      |
| Voice              | Initialize session, trusted controls, finalize transcript/usage                    |
| Connections        | Connect/disconnect, discover allowed targets                                       |
| Publications       | Prepare preview, approve exact intent, execute, reconcile receipt                  |

Use SSE for chat/job events and WebRTC for voice. Events carry stable ID, sequence, project/job IDs, type, timestamp and validated payload. Deduplicate at-least-once delivery. On reconnect fetch snapshot and replay after cursor. Durable state must not exist only in a token stream.

Event examples: `attachment.ready`, `scenario.patch.proposed`, `capture.sealed`, `job.stage.started`, `job.stage.progress`, `job.stage.failed`, `artifact.ready`, `publication.awaiting-approval`, `publication.completed`.

Lifecycle: queued → running → succeeded/failed/cancelled, plus waiting-for-input/approval when necessary. Stages: ingest → analyze → plan → optional capture → compose → synthesize → render → verify → review. Publishing is a separate approved job. Text-only guides skip media stages; review is not automatic worker approval.

Pin guide/scenario revision, asset hashes, adapter/image revision, environment policy and renderer version. Use immutable attempts, job leases, heartbeats and deadlines. Cancellation stops child processes/prevents later stages, but cannot undo completed remote actions.

Retry policy:

- Transport: bounded backoff, checkpoints and deduplication.
- AI: distinguish safe transport recovery from new paid generation; cap spend and never silently change voice/provider.
- Render: isolated workspace and existing lock/cache rules.
- Product capture: stop after ambiguous mutating action/timeout; no automatic replay.
- Publish: reconcile remote state before writing again. Internal intent IDs do not imply provider idempotency.

## 11. Authentication, privacy and operations

Login is a prerequisite spike. Prefer a supported authorization-code flow with PKCE, validated state and allowlisted redirects. If the platform lacks extension support, add a first-party one-time browser handoff. Do not scrape org cookies or present a feature-service token as user identity. Keep provider credentials off the client; use short-lived app sessions and a reviewed refresh/session design.

Remote capture has separate ephemeral browser auth. It does not inherit the user's existing browser session. Interactive worker login or an optional local companion are explicit flows. Restrict arbitrary target URLs, private-network/metadata access and browser-worker egress. Mutating product scenarios require a selected safe fixture/environment and explicit scope; generated steps alone do not authorize execution.

Sources/chat/captures default private. Provide project deletion, source-retention choices, scenario export and account disconnect. Explain that published YouTube/CDN/Fusebase copies have separate lifecycles. Do not log secrets, signed URLs, file bodies or microphone content unnecessarily. Audit external writes and authorization decisions.

Apply tenant limits to capture duration/size, video analysis/OCR, concurrent renders, browser time, voice minutes and publications. Show usage estimates where reliable; limits/prices are configuration decisions, not assumptions. End abandoned calls and reconcile costs.

Store release needs privacy disclosure for screen/microphone/AI transfer, least-privilege permissions, account deletion and bundled executable code. No silent background monitoring. Cleanup jobs do not implicitly delete published destinations.

## 12. Proposed repository boundaries

Keep current package layout and exports. Add an isolated authoring area with separate release/dependency boundaries:

```text
video-guides/
  bin/ src/ schemas/ tests/          # unchanged renderer and CLI
  docs/EXTENSION_ARCHITECTURE_PLAN.md
  authoring/                        # proposed, not yet created
    apps/extension/                 # MV3 shell, recorder, content scripts
    apps/api/                       # auth, domain APIs, orchestration
    apps/worker/                    # media jobs using the renderer
    packages/contracts/             # guide/capture/message/job schemas
    packages/client/                # API client
    packages/ui/                    # chat, editor, preview
    packages/compiler/              # authoring -> current scenarios/plans
    packages/publishers/            # Fusebase, S3 wrapper, YouTube
    packages/cli/                   # additive cloud authoring companion
```

Select workspace tooling during the spike. Exclude new code from existing renderer release artifacts. Register product adapters as pinned trusted artifacts from their own repositories. Desktop later reuses client/contracts/UI and optionally wraps the local generator.

## 13. Delivery phases and acceptance gates

### Implemented AI authoring pilot

A separate `authoring` package now provides PostgreSQL-backed personal projects, chat history, revision checks, hashed API-token authentication, private text/image attachments and a streaming Responses provider adapter. The extension packages assistant-ui locally, displays proposed scenarios for explicit acceptance, supports manual step editing and exports semantic scenarios or applies approved narration to local clips. Video bytes are not uploaded by this integration. See [setup and verification](../authoring/README.md).

Personal API tokens are developer/self-hosted authentication, not Fusebase SSO. PostgreSQL/API/browser behavior is verified against isolated local fixtures; real provider availability/recognition quality still requires configured credentials. No hosted infrastructure or live product resources were changed. This pilot is not a completed store-ready service or the full phase-1 gate.

### Implemented demonstration/replay pilot

An opt-in top-level action journal and editor/library entry point now lead to a dedicated AI Replay page. It samples up to eight local video frames, requests a structured proposal from the existing AI backend, validates references against observed actions, presents an editable review and records a fresh pass in the user's authenticated browser. Every click requires confirmation; input values are entered manually. Unique target/label/path checks and reviewed visible-text assertions stop failed runs. Waiting for click confirmation is paused out of the recording; fresh clips retain narration and feed the existing server assembly path. See [behavior, limits and verification](../authoring/README.md#ai-demonstration-analysis-and-fresh-browser-replay).

This is a controlled DOM replay pilot with sampled-frame analysis, not unrestricted autonomous browser control or continuous video understanding. It does not complete the general capture-worker, selector-repair or multi-origin workflow architecture below. Verification separates real local execution/assembly from one live Azure analysis of synthetic content.

### Implemented server assembly pilot

The recording editor now offers **Build guide** with explicit consent to upload completed clips. Authenticated server jobs accept bounded WebM uploads and invoke the reusable generator in a separate timed process. Users download MP4, WebVTT and a chapter manifest, preview the video and recover the latest result after reopening the editor. Source recordings and the optional CLI bundle remain available locally. Captions-only mode is usable without speech credentials; narrated mode requires an explicit server speech profile and key. No Azure CLI key discovery or paid automatic retry is used by this path. One renderer runs at a time; jobs persist in private owner-scoped storage, expire after 24 hours and are reclaimed lazily. See [limits, deployment configuration and recovery](../authoring/README.md#build-a-finished-guide-without-installing-the-cli).

Real Chromium integration verifies upload consent, actual WebM upload, offline server rendering, authenticated MP4/VTT downloads, playback and result restoration after editor reload. Hosted deployment, scheduled cleanup and multi-worker orchestration remain future work. This does not complete the full phase-1 gate.

### Implemented recording pilot

The first increment provides a Manifest V3 panel, offscreen tab recorder, pause/resume, independent step clips, IndexedDB persistence, navigation markers without URLs, a local recording library/editor and CLI-compatible ZIP export. Chromium streaming WebM duration is finalized in the extension. Interrupted sessions expose raw recovery without a ready render plan. See [installation and verification](../authoring/apps/extension/README.md).

Real Chromium integration verification covers UI closure, navigation, pause/resume, worker restart, download/decoding, offline rendering with the existing CLI, competing editor writes, recorder loss and browser restart. Test capture permission is granted through a Chromium test flag; native toolbar/side-panel invocation remains a manual release check. A renderer float-formatting fix was needed for near-zero FFmpeg padding; existing CLI/file contracts are unchanged.

This is not completion of the cloud/AI phase-0 or phase-1 gates below.

All requested functions are part of the target. Deliver incrementally; a phase is not evidence that later features have shipped.

| Phase                     | Deliverables                                                                                                          | Acceptance gate                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Feasibility/contracts  | Packaged MV3 capture/voice spike, login, chat-library test, Gate media proof, provider capabilities                   | Navigation/panel-close capture survives; persisted chunks recover; unchanged CLI renders; authorized Notes fixture shows actual attached video |
| 1. First guide            | Onboarding, scenario storage/library, typed chat, text/image/PDF/DOCX ingestion, tab video+log, render/preview/export | Fresh install needs no local runtime; history survives restart; failed stages recover; CLI remains usable                                      |
| 2. Voice/reference inputs | Duplex/dictation, transcripts, audio/video analysis, screenshots+log, window/screen capture                           | Active-call attachment behavior clear; audio isolation works; uncertain steps reviewed; unsupported capture tracks visible                     |
| 3. Mixed guides/Fusebase  | Guide editor, annotated screenshots, step clips, Markdown bundle, Notes v3 export/share                               | Editor/shared viewer show ordered text/images/videos; revision conflicts and partial writes recover; restricted access verified                |
| 4. Destinations           | S3 wrapper, mixed-asset publishing, YouTube OAuth/resumable upload/processing                                         | Exact revision/audience approval; independent partial recovery; actual playback checked                                                        |
| 5. New UI recording       | Trusted product adapters, isolated Playwright and current-target resolution                                           | Reference becomes reviewed scenario; target actions really run; expected results/evidence retained; ambiguous mutations stop                   |
| Later                     | Desktop/local companion, GCS, wider browser support, richer Notes caption/chapter integration                         | Separate capability tests; existing CLI/scenarios require no migration                                                                         |

### Implementation backlog

| ID  | Work                                                   | Dependencies          | Done when                                                    |
| --- | ------------------------------------------------------ | --------------------- | ------------------------------------------------------------ |
| A01 | ADRs: capture, auth, storage, schemas and chat library | Phase 0               | Tested decisions/fallbacks documented                        |
| A02 | Guide/capture/message/job contracts                    | A01                   | Versioned text-only, mixed and multi-video fixtures validate |
| A03 | Extension shell, panel/editor, permissions             | A01                   | Packaged build works without remote code                     |
| A04 | Recorder, spool, remux, upload checkpoints             | A02–A03               | Navigation/interrupt/recovery tests produce decodable output |
| A05 | Interaction collector/privacy                          | A03                   | Sensitive fields omitted; capture gaps visible               |
| A06 | Tenant auth and asset access                           | A01                   | Cross-tenant/project access fails closed                     |
| A07 | Scenario library, revisions/offline drafts             | A02, A06              | Restart/conflict/reconnect preserve work                     |
| A08 | Attachment extraction/status                           | A02, A06              | Supported files parse with citations; errors actionable      |
| A09 | Chat runtime and durable job cards                     | A07–A08               | Reconnect restores history/jobs without duplicate actions    |
| A10 | Voice adapters/transcripts/controls                    | A06, A09              | Duplex, interrupt, mute, close and usage reconciliation pass |
| A11 | Reference video to scenario diff                       | A08–A09               | Steps cite evidence or remain marked uncertain               |
| A12 | Queue, media worker and v1 compiler                    | A02, A06              | Current generator renders; cancellation is bounded           |
| A13 | Preview/captions/chapters/scene edits                  | A12                   | Revision and verification scope remain explicit              |
| A14 | Editable annotations/derivatives                       | A04, A11              | Coordinates/redactions match exports                         |
| A15 | Guide-bundle compiler/document preview                 | A13–A14               | Ordering and stable links survive text/mixed export          |
| A16 | Fusebase publisher/journal                             | A06, A15              | Partial create/attach/update/share reconciles                |
| A17 | S3 wrapper/extra-assets publisher                      | A12, A15              | Existing triplet/immutable contract preserved                |
| A18 | YouTube OAuth/upload/processing                        | A06, A13              | Explicit channel/visibility; retry avoids duplicates         |
| A19 | Isolated browser worker/product adapter                | A11–A12               | Fresh UI execution and assertions verified                   |
| A20 | Release/operations/compatibility                       | Applicable work above | Each shipped capability passes its gate                      |

Do not estimate delivery dates until phase 0 establishes auth and capture/integration reliability. Automated replay can proceed in parallel with mixed-guide implementation once its prerequisites are satisfied.

## 14. Verification

Implementation requires meaningful contract/integration checks:

- Existing generator: `npm test`; relevant media/record/publish integration tests, packaging dry-run and format checks when affected.
- Compiler: compatible v1 validation, stable identities, no synthetic recording evidence for text-only/imported guides.
- Extension: real packaged Chromium, navigation, origin permission loss, tab close, service-worker restart, closed panel, pause, expired upload URL, missing/duplicate chunks and full local storage.
- Media: actual track availability, audio isolation, timeline mapping, decodable remux, pointer/overlays and visual/audio review of representative exports.
- AI: source-grounded extraction, uncertain/missing steps, malicious attachment instructions and mismatched target UI.
- Jobs: duplicate delivery, lost leases, worker death, cancellation and cursor replay do not duplicate mutating capture/publication.
- Security: tenant isolation, sender/frame validation, path traversal, restricted egress and redaction on every derivative.
- Fusebase: authorized fixtures only for create/attach/reorder/update/share; verify editor/shared viewer, revision conflicts, passwords and attachment audience. Investigation never mutates production.
- YouTube/S3: mocked failures first, then explicitly authorized test destinations; processing/playback and MIME/Range/CORS where relevant.
- UX: install → sign in → record/import → revise → export without terminal; keyboard/accessibility paths and reviewable expensive/external actions.

## 15. Open decisions

1. Supported first-party extension login/delegation to Gate; the developer MCP connection is not a substitute.
2. Approved hosting/database/object-storage/queue reuse and region.
3. Actual chat/vision/document/transcription/voice deployment capabilities; preserve narration defaults until validated.
4. Product limits, source retention and usage economics.
5. Initial personal versus team audience; schema supports both, admin/invitation UX can be phased.
6. Whether native Notes captions/chapters are required initially or inline video plus transcript/caption file is sufficient pending player work.
7. First product adapter and safe fixture for reference-to-new-UI acceptance.
8. Store publisher/YouTube project and authorized verification accounts.

These decisions do not block this architecture document. No infrastructure creation, cloud write, note creation, account connection or store release is authorized by the document itself.

## 16. Evidence and primary sources

Repository facts: README, CLI/library, v1 schemas, integration/recording/release docs and the Notes frontend files listed above. Gate facts: read-only bootstrap/prompt/schema discovery on 2026-10-24 (`notes` v1.12.0, `files` v1.17.1). No business resources were created/modified. Re-discover schemas before implementation.

External sources checked on 2026-10-24:

- [Chrome recording and screen capture](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture): tab/offscreen and screen/window patterns.
- [Chrome offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen): recording context/lifecycle.
- [Chrome side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel): authoring surface.
- [MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements): bundled code and remote-logic restrictions.
- [assistant-ui attachments](https://www.assistant-ui.com/docs/guides/attachments): UI/runtime adapters; processing remains app-owned.
- [assistant-ui realtime voice](https://www.assistant-ui.com/docs/guides/voice): duplex/dictation, transcript persistence and active-call restrictions.
- [OpenAI WebRTC voice](https://developers.openai.com/api/docs/guides/voice-webrtc): trusted initialization/short-lived credentials; pin actual provider API at implementation.
- [YouTube resumable uploads](https://developers.google.com/youtube/data/guides/using_resumable_upload_protocol): recovery protocol.
- [YouTube video insert](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert): metadata/visibility; verify launch-time restrictions.
