# Mockups and demo accounts

Implemented locally on 2026-10-28; not yet deployed or verified against a live
product. The addon **Settings → Demo library** stores versioned HTML mockups,
imports isolated demo-account sessions and registers mockup-only recording
scenarios. **Background guides** runs them using the existing jobs API.

## HTML mockups

Upload a self-contained folder, with an HTML entry point. Allowed files: HTML,
CSS, JS, JSON, PNG/JPEG/SVG/WebP and WOFF2. Maximum: 100 files and 2 MiB decoded
per version, 20 versions per account. Relative filenames must be unique and may
not contain traversal. Uploads are immutable: a new upload gets a new ID and
SHA-256 content revision; scenarios pin both. Delete an unused version explicitly.
Do not upload customer data or secrets. Assets are stored in PostgreSQL as ordinary
content, not in the credential vault.

The folder can be authored manually or produced by another AI agent. Automatic
mockup generation in this addon's chat is not implemented. ZIP archives, builds,
package installation, server-side code and external/CDN dependencies are not
executed. Bundle their browser assets first.

No public hosting is needed. The worker serves files by intercepting requests to
an actor-specific synthetic HTTPS origin. It blocks external requests, network
connections, forms, workers, embedded frames, popups, downloads and service workers.
Uploaded JS runs only inside sandboxed Chromium. It has no API bindings, Gate
credentials, demo-account sessions or access to the host filesystem. Every run
uses fresh browser contexts; localStorage/cookies reset. Different mockup actors
have independent state, not a shared application backend. A visible **Prototype**
badge identifies their footage. This records a prototype, not verified product
behavior. A browser sandbox is one layer: keep existing worker network/resource
isolation and do not disable Chromium sandboxing.

After uploading, download a scenario starter. Replace target/expected accessible
names with the real mockup controls. Upload the edited JSON under **Mockup
scenarios**, then choose it in **Background guides**. Scenario uploads are
immutable and limited to 30 per account. Their IDs start with `demo-`.

```json
{
  "title": "Review two views",
  "actors": [
    {
      "id": "manager",
      "label": "Manager",
      "mockup": { "id": "ASSET_UUID", "revision": "CONTENT_SHA256" }
    },
    {
      "id": "client",
      "label": "Client",
      "mockup": { "id": "ASSET_UUID", "revision": "CONTENT_SHA256" }
    }
  ],
  "steps": [
    {
      "id": "manager-overview",
      "actor": "manager",
      "title": "Manager overview",
      "action": "observe",
      "target": { "role": "heading", "name": "Launch overview" },
      "expected": { "role": "heading", "name": "Launch overview" },
      "narration": "First, review the manager's launch overview."
    }
  ]
}
```

## Demo accounts and authorization

Use dedicated accounts with test data. Import requires explicit confirmation.
A Playwright storage-state file holds cookies and localStorage; treat it as a
credential. There is no password store or automatic login/MFA/CAPTCHA solver.
For an interactive login in a fresh browser, run from the repository after
installing authoring dependencies and its pinned Chromium:

```sh
node authoring/scripts/demo-login.mjs https://your-demo.example.com output/demo-session.json
```

If nginx requires HTTP Basic authentication before the page loads, pass that
gate only for this process. These values are not written into the session file:

```sh
VG_DEMO_BASIC_USER='user' VG_DEMO_BASIC_PASSWORD='secret' \
  node authoring/scripts/demo-login.mjs https://your-demo.example.com output/demo-session.json
```

Set both variables or neither. If they are absent from the shell, the helper reads those two names from the repository `.env` and does not print them. Sign in manually, including any MFA, then press Enter in the terminal. The helper
writes a new private file (`0600`, existing files refused). Import it with an
account label and the same website origin in **Demo library → Demo accounts**.
Remove the local file when no longer needed. The helper never attaches to your
normal Chrome. It deliberately retains only exact-host cookies and exact-origin
localStorage; cross-subdomain SSO, sessionStorage and IndexedDB are not supported.

Session secrets are AES-256-GCM encrypted in PostgreSQL using the existing
Gate connection encryption key outside the database (`VG_GATE_ENCRYPTION_KEY` or
its private persistent-volume key file). The encrypted envelope also binds its
owner and origin. Back up that key separately from database backups and restrict
both. Losing it requires reconnecting sessions. Gate publishing tokens are a
separate credential type and cannot be used as product-browser sessions.

Retention is 1–7 days (default 1), up to 20 saved sessions per account. Expiry is
checked at job creation and again at execution. The API process deletes expired
rows at startup and once per minute; expired sessions are unusable even before
cleanup. Deletion immediately prevents future/queued runs, but does not revoke
the website's session or stop a browser that already loaded it. Stop that job
separately and use the product's own revoke control if needed. Backups have their
own retention policy.

Only session metadata is listed. Secrets are never returned by the API, sent to
AI, put in recipe/job JSON, exported with scenarios or written to recording logs.
The coordinator hydrates them at execution time into a private subprocess stdin
pipe. The recording worker and actor's browser context hold them only in memory.
Browser diagnostic errors are sanitized before writing private worker logs.
Page pixels remain the author's responsibility: do not display account settings,
credentials or real personal data in a recording.

## Several users and windows

A recipe supports 1–5 actors. Each has an isolated `BrowserContext` and page; the
step's `actor` selects the page. Switching back keeps that actor's cookies and
page state within the job. Footage shows a label when multiple actors are used.
This switches recorded website views without focusing OS windows or moving the
system pointer. It does not record browser chrome, desktop apps or a tiled
multi-window view.

Live website recipes remain operator-owned in `VG_RECORDING_RECIPES_FILE`, with
explicit tenant/user scopes and HTTPS origin allowlists. User uploads cannot add
arbitrary live destinations to the worker. Add actors instead of the legacy
single `url`; old recipes remain valid:

```json
{
  "id": "team-demo",
  "title": "Manager and client",
  "scopes": [{ "tenantId": "TENANT", "userId": "USER" }],
  "actors": [
    {
      "id": "manager",
      "label": "Manager",
      "url": "https://your-demo.example.com/",
      "loginCheck": { "role": "heading", "name": "Manager dashboard" }
    },
    {
      "id": "client",
      "label": "Client",
      "url": "https://your-demo.example.com/",
      "loginCheck": { "role": "heading", "name": "Client dashboard" }
    }
  ],
  "steps": [
    {
      "id": "review",
      "actor": "manager",
      "title": "Manager dashboard",
      "action": "observe",
      "target": { "role": "heading", "name": "Manager dashboard" },
      "expected": { "role": "heading", "name": "Manager dashboard" },
      "narration": "Review the dashboard as the manager."
    }
  ]
}
```

In Background guides, select a saved account for each session-enabled actor. A
session must have the same owner and exact website origin. A visible `loginCheck`
is required before authenticated recording; a missing check fails the job before
speech. A recipe may pin an optional `sessionId`, but never cookies/passwords.
New jobs can override that reference with their own scoped `sessions` map:

```json
{
  "type": "record",
  "recipeId": "team-demo",
  "mode": "silent",
  "sessions": {
    "manager": "MANAGER_SESSION_UUID",
    "client": "CLIENT_SESSION_UUID"
  }
}
```

Actions remain `observe`, `scroll` and `click`, 1–30 steps, 12,000 narration
characters. Every step checks a real visible expected result. A common live
backend can share application data between actors; independent mockups cannot.

## API and rollout

All demo resources require the existing personal authoring session, exact
account scoping and allowed addon origin. Jobs-only service tokens cannot manage
the library. Their scoped registered job recipes remain usable as before.

- `GET /v1/demos`: own asset-version, session-metadata and scenario lists.
- `POST /v1/demos/assets`: `{title, entry, files:[{path,base64}]}`.
- `POST /v1/demos/sessions`: `{title,origin,storageState,days,demoAccountConfirmed:true}`.
- `POST /v1/demos/recipes`: the mockup-only scenario shape above.
- `DELETE /v1/demos/{assets|sessions|recipes}/:id`: owned resource deletion.
- Existing jobs recipes/start/status/events/cancel/download routes are retained.

Additive tables are in `authoring/apps/api/schema.sql`; apply only through the
normal project CI migration/deployment path. No shared live database or cluster
was changed during implementation. Local tests use disposable PostgreSQL and
sandboxed Chromium fixtures, not live product accounts or paid speech. Existing
presentation videos do not demonstrate these additions and need a new capture.
