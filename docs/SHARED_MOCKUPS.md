# Shared mockup library

Reusable prototype UI belongs in the FuseBase Video Agent Catalog `mockups/<id>/src`,
with a sibling `mockup.json`. Scenarios, narration and recording adapters remain
under `guides/`. This is an asset library for authorized catalog users, not public
web hosting. Do not copy private data into a mockup or claim it is a live product.

```json
{
  "schemaVersion": 1,
  "id": "morning-table",
  "revision": 1,
  "directory": "src",
  "entry": "index.html"
}
```

The scenario declares `"mockup": {"id":"morning-table","revision":1}`.
Additional manifest metadata can describe fixtures, reset instructions and origin.
The runtime directory must remain inside its package. CLI resolves only the
explicit library root and exact ID/revision; it does not fetch remote HTML.

```sh
video-agent mockups inspect morning-table --mockup-library /path/to/catalog/mockups
video-agent scenarios sync /path/to/catalog/guides/morning-table \
  --mockup-library /path/to/catalog/mockups --collection morning-table --offline
```

Inspection returns the local runtime directory, entry and manifest metadata; it
executes nothing. Serve that directory on loopback with a trusted static server
or the guide's reviewed recording adapter. The record command's adapter contract
is unchanged. A complete recording still needs reviewed actions and expected
results, browser dependencies and fixture preparation.

Offline sync validates and bundles without login/upload. Remove `--offline` only
for an authorized account sync. The existing addon protocol receives runtime files
inline per selected scenario. Bundles are not deduplicated across scenarios:
existing 100 files / 2 MiB per mockup and 3 MiB per collection limits still apply.
Stage a small scenario selection when many scenarios share a large mockup.
Do not increase upload limits merely to include an entire catalog.

Legacy `video-guides.collection.json` inline `mockups` directories remain supported.
A scenario cannot select both a shared and a legacy inline mockup. Missing library,
revision mismatches, escaping paths and symlink assets fail before upload.

Fixture entries are descriptive; CLI does not rewrite them. Use a staging copy
for per-run data, or a reviewed new asset revision and deliberate consumer updates.
Pin the catalog commit for reproduction. Never edit a shared runtime silently to
customize one guide. This change does not add server recipe registration, public
hosting or an addon library browser.

## What users get

The private catalog in `video-guides-catalog` stays private. Product scenarios
(FuseBase, Web Studio, Recast, Lead, Scout) are drafts and are not part of the
public package.

A user keeps their own catalog locally, in the layout described in
[Public catalogs](PUBLIC_CATALOG.md).
