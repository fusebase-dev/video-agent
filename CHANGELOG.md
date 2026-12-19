# Changelog

## 1.1.2 — 2026-12-19

The package homepage is now the GitHub repository. No code changes in the CLI.

## 1.1.1 — 2026-12-19

Updates `ws` to 8.23.4, which is outside the range of the memory exhaustion advisory [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr). The package uses it for Azure Realtime narration. No other changes.

## 1.1.0 — 2026-12-19

The product is now FuseBase Video Agent. The npm package is `@fusebase/video-agent` (before: `@fusebase/video-guides`), the command is `video-agent` and the public source is `fusebase-dev/video-agent`. The `video-guides` command still works as an alias. `skill install` writes to `.agents/skills/video-agent/` and `.cursor/skills/video-agent/`; remove the old `video-guides` skill folders by hand. Service addresses, `VIDEO_GUIDES_*` variables, the saved connection file and the `Video Guides` folder in FuseBase workspaces keep their names.

Adds `video-agent motion` for local Blender laptop shots and prepared Open Scenes clips.

## 1.0.4 — 2026-12-15

Publishes the same public CLI as 1.0.3 after the formatting check that stopped that tag's npm publication.

## 1.0.3 — 2026-12-15

The public package includes the agent skill. macOS CI uses Homebrew `ffmpeg-full` because the default `ffmpeg` formula no longer has `drawtext`. Release archives are built for Windows, macOS and Linux.

## 1.0.2 — 2026-12-15

Narration uses ElevenLabs only when its key is set. With no key, the render uses the machine's speech command. An explicit provider is unchanged.

## 1.0.0 — 2026-12-15

First public npm release of `@fusebase/video-guides` (`latest`).

## 0.2.12 — 2026-11-11

Add reusable social scene transitions and focal zoom for local and uploaded-clip remote renders, AI style proposals, creative presets and a social-video authoring skill. Effects are opt-in and require reviewed footage and focus coordinates.

## Unreleased — 2026-11-04

Add screenshot-only text guides: per-step frame selection and target arrows/highlights, fresh recipe PNG capture without speech/video, Markdown/PNG/ZIP export and native Gate Notes v3 composition. Add `screenshots` CLI and `mode: "screenshots"` remote jobs. Existing video modes remain available.

## Unreleased — 2026-10-28

Make ElevenLabs the default narration provider. Packages ship `profiles/elevenlabs-v4.json`, which needs a voice from a profile or `VG_ELEVENLABS_VOICE_ID`. The key comes from `ELEVENLABS_API_KEY` or `VG_ELEVENLABS_API_KEY`. Generation uses the timestamped endpoint, checks that the returned alignment covers the whole script and fits the audio, caches like Azure and never retries or falls back. Plan speech accepts `provider: "elevenlabs"`, `label`, `voiceSettings` and `seed`.

Narration shorter than three seconds is now loudness-normalized like longer narration: the renderer pads it before `loudnorm`, which left short scenes about 20 dB too quiet.

Azure Marin narration is opt-in through an `azure-realtime` profile. The backend uses the FuseBase ElevenLabs voice once `VG_AUTHORING_ELEVENLABS_API_KEY` is configured, accepts an explicit `VG_AUTHORING_NARRATION_PROFILE(_JSON)`, keeps the Azure speech resource for transcription and pins ElevenLabs voice/model overrides as well as Azure endpoints.

## Unreleased — 2026-10-24

Add Gate-style two-registry npm CI: verified version-tag pipelines publish `@internal/video-guides` to GitLab and `@fusebase/video-guides` to npmjs. Stage curated runtime artifacts without organization-specific Azure settings, scenarios or credentials. Publish automatically after successful checks/builds only from matching version tags; provide offline packaging checks and fail-closed credential/version handling.

## 0.2.0 — 2026-10-23

Add an explicit S3 `publish` command and library subpath using the standard AWS credential chain. Upload only versioned, hash-verified MP4/JPEG/VTT bundles with conditional writes, immutable cache/MIME headers and post-upload S3 checks. Support network-free dry runs, deliberate identical-content resume, private progress reports and optional CDN MIME/Range/CORS checks. Product catalogue updates and bucket configuration remain separate.

## 0.1.0 — 2026-10-23

Extract the Studio renderer and verified Azure Marin lively speech pipeline into an independent ESM library and CLI. Add versioned scenario/plan contracts, runtime preflight, media manifests, explicit prerecorded-audio reuse, real browser capture pilot and catalogue conversion.

Provide recording rules/agent skill, Studio migration example, Astro/Nx/codee integration instructions, a non-root renderer Dockerfile and CI checks. Existing product generators/catalogues are unchanged. Automated product-specific sharing capture, CDN uploads and a hosted job service are outside this initial release.
