# Repository scenario sync

Implemented 2026-10-28. CLI source files remain the source of truth. A user-owned library in the FuseBase Video Agent PostgreSQL database stores original documents, immutable imported versions and optional self-contained HTML bundles. Each imported scenario has an ordinary editable authoring project; the extension's **My scenarios** page opens that same project with AI chat. This is not a Fusebase note and does not create public links.

## CLI

```sh
video-agent login --env-file /path/to/.env
video-agent scenarios sync ./docs/product-demo --collection scout --env-file /path/to/.env --dry-run
video-agent scenarios sync ./docs/product-demo --collection scout --env-file /path/to/.env
video-agent scenarios list
```

Use `GATE_DEV_TOKEN` for the default dev backend, or `GATE_TOKEN` for an explicitly selected server. Select the origin with `--server` or `VG_SERVER_URL`. Changing servers requires a session for the new origin. `--org` resolves tokens spanning multiple organizations. Login exchanges the Gate token through `/v1/auth/fusebase` and saves the expiring FuseBase Video Agent session locally. The file uses mode 0600 on POSIX and a Windows access list limited to the current account. Use the default location `~/.config/video-guides/connection.json` or override it with `--config` or `VG_CONFIG_FILE`. The raw Gate token stays in your env file. It is encrypted on the backend by the existing connection mechanism.

A session can be renewed from the env token on the next command after expiry. Keep dev/prod tokens distinct. The extension must connect to the same backend, organization and user; it has its own expiring session. CLI login does not change Chrome storage.

`--offline` validates and lists the exact local import without contacting any service. `--dry-run` authenticates and previews server changes/conflicts but writes no scenario/project rows. Normal sync is atomic for the collection batch: any conflict prevents all changes. Repeating unchanged source is a no-op. A changed document or mockup requires an increased document `revision`; browser edits, pending AI proposals or active AI runs block overwriting changed working copies. No force-overwrite flag is provided. Use the editor’s Export scenario command to preserve browser edits in the source file. Export keeps the original guide/video/chapter IDs and extra metadata and increases the source revision. Sync can acknowledge that exact working copy as the new baseline; it still refuses differing edits. Removing a file locally does not delete the account copy.

## Portable source contract

Version 1 uses the existing `schemas/scenario.schema.json`: stable `id`, `revision`, `guideId`, `videoId`, title, goal and steps with stable `id`/`chapterId`, intent, action, expected and narration. Original extra metadata such as `capture` is retained losslessly in the library. The working project maps intent to step title and keeps the original alongside it; editor exports merge edits back onto the portable source, preserving semantic IDs and metadata. Download **source** returns the imported original, not unmerged browser edits.

Folder discovery includes only `*.scenario.json`, skips symlinks, hidden directories, `node_modules`, `output` and `dist`. Limit: 100 scenarios per request / 200 per account, 50 steps per scenario, 256 KiB per source file, 3 MiB for an entire upload. Credentials/browser sessions are rejected as structured scenario fields; do not put secrets in narrative text either. Only explicit manifest entries upload assets; adjacent source code and arbitrary files are not uploaded.

Optional `video-guides.collection.json` in the chosen root:

```json
{
  "collection": "scout",
  "mockups": {
    "scout-release-status": {
      "directory": "mockups/release-status",
      "entry": "index.html"
    }
  }
}
```

Each mockup directory must be inside that root. It uses the existing demo bundle contract: 1–100 local HTML/CSS/JS/JSON/image/WOFF2 files, total up to 2 MiB; no symlinks or traversal. Assets live in the library's JSON bundle and version history, scoped to the owner. Download bundle recovers the original JSON plus base64 assets. They are not executed or sent to AI during sync. Browser sessions and authentication are separate demo-library resources and never travel inside scenario bundles.

A synced narrative is a plan, not an executable browser adapter. Opening it does not start dry run, AI, capture or publication. To execute it, supply observed website actions or a trusted product adapter/compatible registered recipe. HTML assets alone do not translate prose into clicks.

## Local repository convenience

`npm run scenarios:sync -- --offline` and `npm run scenarios:sync -- --dry-run` load the repository `.env`, using `VG_SCENARIO_SOURCE`, `VG_SCENARIO_COLLECTION` and `VG_CONFIG_FILE`. `npm run scenarios:sync` applies the import once the backend is deployed. These convenience settings are local and ignored; they are not bundled in the CLI package.

## Deployment and evidence

The backend needs this API version and the explicit `schema.sql` migration, applied by the project's existing GitLab pipeline. Startup never applies migrations. No manual shared-PG or cluster change is part of local setup. A 404 sync endpoint means the deployed backend is older; do not fall back to unversioned project writes.

Isolated integration tests cover real CLI login/sync against temporary PostgreSQL, original metadata, tenant isolation, dry runs, no-op imports, atomic conflict rollback and version history. Local source validation is separate from live synchronization; do not label unuploaded scenarios as account-visible.
