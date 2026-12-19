# Background server recording

Implemented locally on 2026-10-28. No live deployment is claimed. Local CLI, addon tab/window/screen recording and render-only jobs remain independent.

## User flow

Open **Background guides** from the addon panel. Connect Fusebase in Settings, choose a registered scenario, review its website/actions/narration, choose captions-only or narrated output, and approve **Record in background**. A fresh headless server Chromium records and checks the steps, then uses the existing renderer. It never connects to user Chrome, opens a local window or moves the system pointer. Closing the addon page does not stop the job.

Reopen the page to see the account's latest 30 jobs, progress, logs, cancellation and MP4/VTT/manifest downloads. Stop requests terminate the active process group but cannot undo website actions already performed. No automatic recording/speech retry or publication occurs. Results expire after 24 hours. Status updates are in-page; OS notifications are not part of this increment.

## API

`POST /v1/jobs` with `Idempotency-Key` and:

```json
{ "type": "record", "recipeId": "launch-overview", "mode": "silent" }
```

Creation prepares the job. `POST /v1/jobs/:id/start` queues it without uploads. Existing status/events/cancel/artifact routes apply. `GET /v1/jobs` lists only the caller's jobs; `GET /v1/jobs/recipes` lists scenarios explicitly scoped to that tenant/user. `GuideJobsClient.createRecording`, `recipes` and `list` wrap these operations. Completed status includes a scoped `renderId` for a separate publication-preview request with a personal Fusebase session. Service tokens still cannot publish or access personal projects.

Recording requests accept `type`, `recipeId`, `mode` and optional scoped actor/session references (`sessions`). They cannot contain URLs, selectors, code, local paths or credentials. Missing/ambiguous targets, absent expected results and navigation outside the registered website fail before paid narration generation.

## Operator registration

Set `VG_RECORDING_RECIPES_FILE` to a private JSON file on the backend. An empty registry disables server recording without affecting other features. Entries require exact tenant/user identities from `/v1/me`; wildcards are rejected. Replace placeholders before activation:

```json
[
  {
    "id": "launch-overview",
    "title": "Review the launch tracker",
    "url": "https://your-authorized-demo.example/",
    "assetOrigins": [],
    "scopes": [{ "tenantId": "TENANT_FROM_ME", "userId": "USER_FROM_ME" }],
    "steps": [
      {
        "id": "overview",
        "title": "Review the overview",
        "action": "observe",
        "target": { "role": "heading", "name": "Launch tracker" },
        "expected": { "role": "heading", "name": "Launch tracker" },
        "narration": "Review the product launches in one place."
      }
    ]
  }
]
```

Actions: `observe`, `scroll` (bring the target into view), `click`. Exact accessible role/name targets/results support heading, button, link, tab, checkbox, radio, textbox and region. Use stable lowercase IDs, 1–30 steps and at most 12,000 narration characters. URLs/origins must use HTTPS without credentials/query/hash. Requests outside registered main/asset origins and WebSockets are blocked. Service workers, popups, downloads and dialogs are not accepted. This is trusted operator configuration; register only authorized sites and use deployment network isolation as appropriate.

The backend image installs pinned Chromium and dependencies. It runs as `node` with Chromium sandbox enabled. Do not disable the sandbox to bypass a deployment failure; use a compatible worker environment. Browser children receive an environment allowlist excluding provider keys, Gate tokens and PG credentials. Every job has a fresh context and its own subprocess; profiles and CDP sessions are never reused. The existing coordinator serializes recording/render jobs with addon renders. Cancellation/15-minute timeout terminate the process group. Capture reserves 200 MiB in the existing account quota; recorded media is checked before speech. Private step logs contain IDs/counts/timestamps rather than URLs or page content and are exposed through scoped events.

Supply registry mounts/environment through normal project GitLab CI and project-specific chart/values MR. The demo library adds tables through the normal migration hook; no manual cluster/shared PG mutation is needed. No live registry has been installed during implementation.

## Limits and verification

This route does not convert arbitrary chat plans/uploaded videos into autonomous executions. The [demo library](DEMO_LIBRARY.md) adds encrypted imported demo sessions, HTML mockups and isolated actors. CAPTCHA/MFA must be completed manually before session import; private-network access is not enabled. Server footage contains website pixels, not address bars, the addon panel or desktop apps; local window/screen recording retains those capabilities. Pointer feedback is a website overlay.

Isolated Chromium tests perform real fixture clicks, verify visible outcomes, decode WebM clips and reject missing targets. Isolated PostgreSQL tests cover account scoping, request restrictions, persistent jobs, deduplication, upload-free start, progress and running cancellation with no retry. No live services, paid speech or user Chrome are used. Deployment sandbox validation and a registered authorized product scenario remain prerequisites for dev readiness. Existing self-presentation footage does not demonstrate this route.

CI container note (2026-10-28): the background fixture suite preloads `authoring/tests/fixture-browser.mjs` only when `VG_TEST_FIXTURE_BROWSER=1`. This replaces the sandbox setting for synthetic, network-mocked tests because the Docker runner cannot create user namespaces. The hook is outside the backend image copy paths. No application fallback or deployment sandbox change is introduced; real recording still requires a compatible sandbox-enabled worker.
