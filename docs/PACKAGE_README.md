# FuseBase Video Agent

A Node.js library and CLI for narrated product walkthroughs: real UI recordings, ElevenLabs narration (Azure Marin optional), optional native captions, chapter timings, media verification and explicit S3 publication.

Website: [trusttower.dev-fusebase.site/video-agent](https://trusttower.dev-fusebase.site/video-agent) — install, a first guide, animation and 3D, catalogs and the agent skill.

Formerly `@fusebase/video-guides`. The `video-guides` command still works as an alias.

## Install

```sh
npm install --save-dev @fusebase/video-agent
npx video-agent --help
```

Requirements: Node 22+, Python 3.10+, full FFmpeg with H.264/AAC, drawtext, loudnorm and tpad, and ffprobe. This package does not install system binaries or a browser. Set `VG_PYTHON`, `VG_FFMPEG`, `VG_FFPROBE` or `VG_FONT` when detection is unsuitable for your platform. macOS is verified; native Windows remains unverified.

Per-system archives, when a GitHub release exists, are listed in the repository README: `video-agent-<version>-windows.zip`, `video-agent-<version>-macos.tar.gz` and `video-agent-<version>-linux.tar.gz` on [GitHub Releases](https://github.com/fusebase-dev/video-agent/releases). They still need Node, Python and FFmpeg.

## Agent skill

The package includes `skills/video-agent/SKILL.md`. In the project folder, `npx video-agent skill install` copies it to `.agents/skills/video-agent/` and `.cursor/skills/video-agent/`. The skill describes recording and rendering with this CLI. It does not publish the video.

## Quick start

You need Node 22+, Python 3.10+ and FFmpeg with ffprobe. An [ElevenLabs](https://elevenlabs.io) key is optional: without it, narration uses the machine's speech command. No FuseBase account or service is needed to record and render.

1. Install and check the machine. `doctor` names anything missing and how to install it.

   ```sh
   npm install --save-dev @fusebase/video-agent
   npx video-agent doctor
   ```

2. Put a short screen recording of your product next to a plan, for example `output/run/open.webm` (any clip FFmpeg reads: WebM, MP4, MOV), and write `output/run/plan.json` as in [Render](#render) below.

3. Set the narration key and voice, then render and verify:

   ```sh
   export ELEVENLABS_API_KEY=...         # PowerShell: $env:ELEVENLABS_API_KEY="..."
   export VG_ELEVENLABS_VOICE_ID=...     # a voice from your ElevenLabs library
   npx video-agent validate output/run/plan.json
   npx video-agent render output/run/plan.json --output output/run/guide.v1.mp4
   npx video-agent verify output/run/guide.v1.mp4
   ```

   The result is a narrated MP4 with captions, a poster and a manifest in `output/run/`.

To record the clip with a browser instead of by hand, write an adapter (below) and install Playwright yourself (`npm install --save-dev playwright && npx playwright install chromium`).

FuseBase publication, scenario sync and remote generation are optional. They run only when you call their commands, and they need your own server and token (`--server` or `VG_SERVER_URL`, `GATE_TOKEN`, `VIDEO_GUIDES_API_ORIGIN`).

## Keep scenarios in your project

```text
video-agent/scenarios/    # versioned intent, narration and expected results
video-agent/adapters/     # trusted product-specific UI actions and verification
output/                    # clips, plans and private run evidence; ignore in Git
```

Use your browser tooling or a trusted ESM adapter to record real actions. The generator does not infer a complete tutorial from a URL. A scenario describes what to demonstrate; a resolved plan lists clips to render. Never fake successful product behavior. Move the visible pointer to the target, pause before clicking and preferably show a subtle click marker. Confirm postconditions and inspect the exported framing.

Adapters export `record({ scenario, inputs, outputDirectory })` and return `{ planPath, steps: [{ id, status: "passed", evidence }], limitations: [] }`. Every scenario step must have a verified result. `record` writes a private run report only after all assertions pass. Install your own browser adapter dependencies separately; Playwright is not a runtime dependency of the renderer.

## Render

Example `output/run/plan.json`:

```json
{
  "schemaVersion": 1,
  "guideId": "getting-started",
  "videoId": "basic-flow",
  "title": "Getting started",
  "language": "en",
  "scenes": [
    {
      "chapterId": "open",
      "title": "Open the page",
      "video": "open.webm",
      "narration": "Open the page to get started."
    }
  ]
}
```

Narration uses ElevenLabs `eleven_v4` by default: set `ELEVENLABS_API_KEY` and choose a voice with `VG_ELEVENLABS_VOICE_ID` or a profile containing `"voice"`. To use Azure instead, select a profile with `"provider": "azure-realtime"` and configure your own `VG_AZURE_ENDPOINT`, `VG_AZURE_DEPLOYMENT` and `VG_AZURE_API_KEY`; Marin lively directions are included, and the deployment must support the Azure Realtime API. No voices, cloud deployment, credentials or infrastructure are supplied. Narration is AI-generated and should be disclosed as such. There are no automatic paid retries or provider fallbacks.

```sh
npx video-agent doctor
npx video-agent validate output/run/plan.json
npx video-agent render output/run/plan.json --output output/run/tutorial.v1.mp4
npx video-agent verify output/run/tutorial.v1.mp4
```

Outputs: MP4, JPEG poster, WebVTT, SRT, timing report and a manifest. Caption timing is estimated from narration duration, not forced alignment. The consuming player should enable the separate caption track by default and allow disabling it. Chapters use stable IDs; regenerate numeric times after each edit. Speech cache verifies request/audio hashes. An explicit `speech.provider: "file"` with per-scene `audio` reuses previously verified audio.

## Publish media separately

```sh
npx video-agent publish output/run/tutorial.v1.manifest.json \
  --bucket YOUR_BUCKET --prefix how-to/ --region us-east-1 --dry-run
```

Remove `--dry-run` only for an authorized upload. Use an AWS profile (`--aws-profile`) or standard environment/workload credentials. `--base-url https://your-cdn.example/how-to/` checks CDN MIME/range delivery; `--origin https://your-app.example` checks CORS too. Existing versions are never overwritten. After inspecting a partial run, `--resume` reuses only identical objects. The uploader does not create buckets, change policies or modify product catalogues.

## Library

```js
import { renderPlan, recordScenario } from "@fusebase/video-agent";
import { publishManifest } from "@fusebase/video-agent/publish";

const manifest = await renderPlan(planPath, outputPath);
```

No application accounts, internal scenarios, organization-specific voices or Azure settings, media or credentials are included in either package.

### Fusebase notes

`video-agent publish-fusebase guide.mp4 --title "Guide" --description guide.md --env-file /private/path/.env`
uploads through Gate and creates a note with a native video attachment. Set
`GATE_TOKEN` and set `VG_GATE_BASE_URL` to your Gate REST endpoint. Use `--org`, `--workspace` and
`--folder` to override the accessible default workspace / root Video Guides folder.
`--dry-run` performs reads only. A private `.fusebase.json` receipt prevents duplicate
publication; inspect it and the remote note before retrying a failed write. Public
sharing is never enabled by this command. Maximum MP4 size: 200 MiB.

## Remote generation

Set VIDEO_GUIDES_API_ORIGIN and a dedicated VIDEO_GUIDES_API_TOKEN, then use
`video-agent jobs run request.json --receipt output/job.json --env-file .env`.
Use `jobs status`, `jobs events` or `jobs cancel` with the same receipt. Remote
jobs require only Node.js and the installed CLI; local rendering dependencies
are not needed. The backend must have an authorized recording recipe or receive
verified source clips. Publication is separate. Use the same receipt to resume;
never automatically create another paid attempt after an uncertain result.

For an illustrated text guide, run `video-agent screenshots plan.json --output
DIRECTORY` (local FFmpeg/ffprobe/Python 3), or submit a remote job with
`input.mode: "screenshots"`. The result includes Markdown, PNGs, manifest and ZIP;
no speech or MP4 is generated. Native Gate publication accepts the screenshot
manifest with `publish-fusebase`, an explicit verified REST base and personal Gate
token. Preview with `--dry-run` before an authorized write; no sharing is enabled.

## Make a short product demo

Start with the subject your customer cares about. Show the same vehicle or property on the website, record one complete action, then hold on the confirmation. Label prototypes clearly. Supply prepared clips as plan scenes and use `--preset landscape` for a 16:9 export.

Check `npx video-agent --help` for `motion` before using the optional local 3D workflow. Every version accepts rendered clips. From 1.1.0 the motion command can also render a laptop entrance from a 16:9 PNG with Blender. See the [product page](https://trusttower.dev-fusebase.site/video-agent) for examples.
