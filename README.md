# FuseBase Video Agent

Generate narrated instructional videos from real product recordings. One ESM library and CLI runs locally or as an isolated worker. It emits H.264/AAC MP4, a JPEG poster, native WebVTT captions, SRT, measured chapters and a product-independent manifest.

Website: [trusttower.dev-fusebase.site/video-agent](https://trusttower.dev-fusebase.site/video-agent) — install, a first guide, animation and 3D, catalogs and the agent skill.

The initial implementation extracts the proven Studio renderer and Azure speech helper. It does not replace Studio's working generator or deploy changes to any product. A read-only browser adapter demonstrates capture; the Studio pilot contains the AI scenario and an importer for existing verified clips. Product-specific automated sharing actions remain in the product workflow.

## Release archives

GitHub Actions builds one archive per system after the CLI tests pass on that push. A `v*` tag attaches the three files to the [GitHub release](https://github.com/fusebase-dev/video-agent/releases):

| System  | File                                 | Run                 |
| ------- | ------------------------------------ | ------------------- |
| Windows | `video-agent-<version>-windows.zip`  | `video-agent.cmd`   |
| macOS   | `video-agent-<version>-macos.tar.gz` | `./bin/video-agent` |
| Linux   | `video-agent-<version>-linux.tar.gz` | `./bin/video-agent` |

The archive has the CLI and its npm dependencies. It does not include Node.js, Python or FFmpeg: install Node 22, Python 3.10 and a full FFmpeg, unpack, and run `video-agent doctor`. No release is published while that workflow is red. Until then install from npm: `npm install --save-dev @fusebase/video-agent`.

## Local setup

Requires Node 22+, Python 3.10+, FFmpeg with `libx264`, AAC, `drawtext`, `loudnorm` and `tpad`, plus `ffprobe`. The Python renderer uses the standard library. On macOS some minimal FFmpeg builds omit drawtext; select a full build with `VG_FFMPEG`. Fonts are detected on macOS/Linux or set with `VG_FONT`.

```sh
npm ci
node bin/video-agent.mjs doctor
npm test
npm run test:publish
npm run test:media
# Only needed for the example browser adapter / capture test:
npx playwright install chromium
npm run test:record
```

Install the published CLI with `npm install --save-dev @fusebase/video-agent` and run `npx video-agent --help`. For CI, pin a release or a commit of this repository.

## Render a recording

Keep a versioned semantic scenario in the product repository. Capture real UI clips and write a scene plan beside them. Paths are resolved relative to the plan, not the shell's working directory.

```json
{
  "schemaVersion": 1,
  "guideId": "my-guide",
  "videoId": "basic-flow",
  "title": "Getting started",
  "language": "en",
  "subtitles": "track",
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

```sh
node bin/video-agent.mjs validate output/run/plan.json
node --env-file=/absolute/path/to/private/.env bin/video-agent.mjs render output/run/plan.json \
  --output output/run/getting-started.v1.mp4 \
  --profile profiles/elevenlabs-v4.json
node bin/video-agent.mjs verify output/run/getting-started.v1.mp4
```

Use a new versioned output for a new published release. `--force` allows a deliberate local rebuild and reuses valid speech cache; it does not overwrite CDN files. Concurrent renders to the same output are rejected. If interrupted forcibly, inspect the run and remove its `.mp4.lock` directory before retrying. Recording uses an analogous `.record.lock` in the capture directory.

`render` preflights input clips/runtime, generates speech, renders, checks media and writes `*.manifest.json` only on success. A failed rerender does not leave an old success manifest. Internal `*.resolved-plan.json` and `*-assets/` stay local. Do not publish the full output directory.

## Narration

Narration uses **ElevenLabs** when `ELEVENLABS_API_KEY` or `VG_ELEVENLABS_API_KEY` is set and the plan does not name a provider. With no key, the render uses the machine's own speech: macOS `say`, Windows System.Speech, or `espeak` / `espeak-ng`. [profiles/elevenlabs-v4.json](profiles/elevenlabs-v4.json) selects the model; set your own voice with `VG_ELEVENLABS_VOICE_ID` or a profile.

Supply the key as `ELEVENLABS_API_KEY` (or `VG_ELEVENLABS_API_KEY`) in the environment, for example with `node --env-file=/absolute/path/to/private/.env`. Optional overrides are `VG_ELEVENLABS_MODEL`; profiles may also set `voiceSettings` (`stability`, `similarityBoost`, `style`, `speed`, `useSpeakerBoost`) and `seed`. ElevenLabs audio tags such as `[confident]` in narration direct delivery and are not spoken or captioned as words.

Azure narration is opt-in. Select it with a profile whose `provider` is `azure-realtime`. [profiles/marin-lively.json](profiles/marin-lively.json) holds the Marin lively directions. It needs `VG_AZURE_API_KEY` and optionally `VG_AZURE_ENDPOINT` and `VG_AZURE_DEPLOYMENT`. A failure in one provider never falls back to the other.

No credentials are stored in profiles or output metadata. No infrastructure is provisioned.

```sh
node bin/video-agent.mjs speech output/request.json --output output/sample.wav
```

The request contains `narration` and optional profile fields, including `provider`. Azure audio must match the script's normalized transcript. ElevenLabs returns no independent transcript, so its character alignment must cover the whole script and fit inside the returned audio; listen to the result before publishing. Accepted WAVs are cached by request and audio hashes; changed text/voice/direction invalidates the cache. There are no automatic paid retries or provider fallbacks. Narration is AI-generated; disclose this in the published guide.

For existing verified audio, explicitly select `speech.provider: "file"` and set each scene's `audio` path. The renderer cannot verify that externally supplied audio matches the narration: review it. `speech.provider: "say"` or `"system"` forces that machine voice.

## Agent skill

The package ships `skills/video-agent/SKILL.md` for an agent that records or renders a guide. From the project folder:

```sh
npx video-agent skill install
```

That writes the same file to `.agents/skills/video-agent/SKILL.md` and `.cursor/skills/video-agent/SKILL.md`. The skill follows the public CLI and a local catalog. It does not publish a video or open a pull request unless the person asks.

## Capture and product integration

- [Recording rules and AI scenarios](docs/RECORDING.md)
- [Public catalogs](docs/PUBLIC_CATALOG.md) — the folder layout for your own scenarios and mockups. `video-agent skill install` copies the public agent skill into the current project.
- [Current addon capabilities and limitations](docs/ADDON_CAPABILITIES.md)
- [Addon self-presentation videos and versioned scripts](docs/ADDON_SELF_PRESENTATION.md)
- [Adapters, Studio migration, Astro/Nx and codee](docs/INTEGRATION.md)
- [Browser extension and CLI authoring architecture and delivery plan (proposed)](docs/EXTENSION_ARCHITECTURE_PLAN.md)
- [Install the browser recorder](authoring/apps/extension/README.md) — tab/window/screen capture, step markers, local recovery and optional source export.
- [Remote jobs through the CLI](docs/REMOTE_JOBS_CLI.md) — submit/resume, inspect, cancel and download through the shared backend.
- [Production tag deployment](docs/PROD_DEPLOYMENT.md) — protected stable tags, project-only Helm onboarding and rollout verification.
- [Generate guides from Codee and other services](docs/SERVICE_API.md) — persistent job queue, service tokens and a Node.js client without a local CLI.
- [Codee integration plan](docs/CODEE_INTEGRATION.md) — Jira requests, remote CLI jobs, scenario ownership, review notes and phased delivery; proposed workflow and current gaps.
- [Set up AI chat and scenario storage](authoring/README.md) — separate PostgreSQL API, packaged assistant-ui and approved scenario-to-clip mapping.
- [Public agent skill](skills/video-agent/SKILL.md)

```sh
node bin/video-agent.mjs brief examples/studio/share-organization-block.scenario.json
node bin/video-agent.mjs record examples/browser/open-page.scenario.json \
  --adapter examples/browser/adapter.mjs --inputs output/inputs.json --output output/capture
```

The browser pilot accepts `{ "url": "http://localhost:4321", "expectedHeading": "Your visible heading" }`. It only records a verified page overview; it does not fabricate an instructional flow or change product data.

## Container

```sh
docker build -t video-agent:local .
docker run --rm --user "$(id -u):$(id -g)" \
  -v "$PWD/output:/work" video-agent:local doctor
docker run --rm --user "$(id -u):$(id -g)" \
  --env-file /secure/path/video-agent.env \
  -v "$PWD/output:/work" video-agent:local \
  render /work/run/plan.json --output /work/run/tutorial.v1.mp4
```

The base image is a non-root renderer, with Python, full FFmpeg and fonts. It deliberately excludes browsers and Azure CLI: inject speech credentials (`ELEVENLABS_API_KEY`, or Azure keys when an Azure profile is selected), and use a project capture image with Playwright when needed. Only mount the inputs/output needed by that job. The caller owns execution timeouts and resource limits.

## Publish to S3

`publish` is a separate, explicit command. It accepts a renderer manifest, an existing bucket/prefix, AWS region and optional profile/CDN URL. It never creates buckets, changes policies, sets public ACLs, deletes objects or updates a product catalogue.

```sh
# Local validation only: no AWS requests or credential lookup.
node bin/video-agent.mjs publish output/run/tutorial.v1.manifest.json \
  --bucket YOUR_BUCKET --prefix how-to/ --region us-east-1 --dry-run

# Authorized upload, S3 verification and public CDN checks.
node bin/video-agent.mjs publish output/run/tutorial.v1.manifest.json \
  --bucket YOUR_BUCKET --prefix how-to/ --region us-east-1 \
  --aws-profile YOUR_PROFILE \
  --base-url https://your-cdn.example/how-to/ \
  --origin https://your-product.example
```

Credentials use the standard AWS SDK chain: environment (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, optional `AWS_SESSION_TOKEN`), shared profiles/SSO, or a worker IAM role. `--aws-profile` selects a local named profile; `AWS_PROFILE` also works. Region can come from `--region`, `AWS_REGION` or `AWS_DEFAULT_REGION`. Raw credentials are never command-line arguments or manifest/report fields. Containers need no AWS CLI; inject environment credentials, workload identity, or mount the required profile/config files privately.

Only the three declared MP4/JPEG/VTT files are uploaded. Filenames must share an immutable versioned stem, such as `tutorial.v1.*`. Local byte counts and SHA-256 hashes must match the renderer manifest. PUT sends `If-None-Match: *`, SHA-256 checksum, correct MIME and one-year immutable cache headers. Bucket encryption defaults remain in force. S3 checksum/metadata/length/MIME/cache are checked after each upload.

The role needs `s3:PutObject` and `s3:GetObject` for the destination objects, plus `s3:ListBucket` on the bucket so a missing key can return 404 instead of an ambiguous 403. Bucket/KMS policies may require additional permissions. A forbidden HEAD stops the job; it never means the key is free. See [AWS conditional write semantics](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html).

Existing keys are never overwritten. After an interrupted or partially successful upload, inspect the local `*.manifest.publication.json` report and deliberately rerun with `--resume`. Only remote objects matching the expected server SHA-256 checksum/hash metadata, size, MIME and cache headers are reused. Different content always requires a new version. S3 has no atomic three-object commit: partial uploads remain, and the command never deletes them or silently retries writes.

With `--base-url`, the uploader checks the three public URLs' MIME/size and video byte-range support. `--origin` additionally checks CORS on HEAD and range responses for that product origin (including a local HTTP origin when needed). The base URL must include the public directory mapping to the S3 prefix. Without it, only S3 delivery is verified and the report marks CDN checks as not performed. The command does not test browser caption toggling or actual video playback.

A successful publication report contains S3 keys/version IDs and, when CDN checks pass, a Studio-compatible `catalogue` entry with measured chapters. CDN failure fails the command and leaves a failed progress report with no ready catalogue. The original renderer manifest is unchanged. Keep publication reports private and update product catalogue URLs only after the appropriate review/player checks.

For metadata conversion without uploading, `catalogue MANIFEST.json --base-url HTTPS_CDN_DIRECTORY` remains available; it does not verify the CDN or edit a product.

## Docs-only commits

A commit or merge request whose title starts with `docs:` or `docs(scope):` (for
example `docs(addon): note the blur limit`) gets a short pipeline: only the
`check_docs` job runs, with no tests, builds, package uploads or deploys.
`check_docs` fails unless every commit in the push or merge request starts with
`docs:` and every changed file is Markdown (`.md`, `.mdx`) or sits under `docs/`,
`changelog/` or `work/`; it also runs the repository's pinned Prettier on the
changed files. Any code change needs a normal title such as `feat:`, `fix:` or
`ci:`, which runs the full pipeline.

Merging a merge request titled `docs:` also runs only `check_docs` on `main`. For
a merge commit it checks the merged commits and the diff from the first parent, so
code merged under a docs title fails loudly instead of skipping the checks. Tag
pipelines always run everything. To run the full pipeline anyway (for example to
rerun a merge that `check_docs` refused), start it by hand with Run pipeline in
GitLab. The rule lives in `.gitlab-ci.yml` (`.docs_only`) and
`scripts/check-docs-commit.mjs`; agents read it in
[AGENTS.md](AGENTS.md#docs-only-commits).

## Install from npm

```sh
npm install --save-dev @fusebase/video-agent
npx video-agent doctor
```

### Publish a video to Fusebase

```sh
video-agent publish-fusebase output/guide.mp4 \
  --title "Product walkthrough" --description guide.md \
  --env-file /absolute/path/to/private/.env
```

Set `GATE_TOKEN` in the environment or the explicitly selected env file;
`GATE_DEV_TOKEN` is also accepted for development. Existing environment values take
precedence. No env file is loaded implicitly. The Gate URL defaults to development;
set `VG_GATE_BASE_URL` or `--base-url` explicitly for another environment. Credentials
are never CLI arguments or package contents.

The command uploads an MP4 (up to 200 MiB) through Gate multipart upload, creates a
Markdown note and attaches the video using Gate's native attachment operation.
`--org` is required when the token does not identify exactly one organization.
The accessible default workspace is used unless `--workspace` is supplied. Without
`--folder`, a root `Video Guides` folder is reused or created; `--folder default`
selects workspace root. Creating the folder needs `notes.write`; publication also
needs organization/workspace access, markdown read/write and file upload permissions.

Use `--dry-run` to check identity and destination without uploading or creating
anything. A private `VIDEO.mp4.fusebase.json` receipt records progress and returned
note identity/URL. An existing receipt blocks another publication; after a failure,
inspect the recorded stage and existing remote note before deliberately starting a
new publication with a new `--receipt` path. There are no automatic write retries,
public share links, cleanup/deletion, or playback verification. Avoid simultaneous
first-time publications into the same workspace: separate CLI processes do not
serialize folder creation. The existing `publish` command continues to target S3.

Shared catalog prototypes can be inspected and included in selected scenario syncs. See [shared mockups](docs/SHARED_MOCKUPS.md). Existing local mockup configurations remain supported.

For vertical/square exports, social overlays and the shared audio library, see [video formats and music](docs/SOCIAL_VIDEO_AND_MUSIC.md). Legacy exports stay unchanged without explicit options.

For text guides with annotated screenshots, use `video-agent screenshots plan.json
--output DIRECTORY`, or choose Text guide in the addon's Create stage. See
[screenshot capture, ZIP export and Fusebase publication](docs/SCREENSHOT_GUIDES.md).

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, how changes are reviewed and how to report a security problem privately.

## License

Copyright 2026 FuseBase.

Licensed under the [Apache License, Version 2.0](LICENSE).

## Local motion clips

Use [motion clips](docs/MOTION_CLIPS.md) for a Blender laptop reveal or an experimental capture from a prepared Open Scenes scene. Add the clip to the plan before rendering narration and captions.
