# Integration contracts

## Package boundaries

`src/index.mjs` exports validation, render, record, probe/verify, runtime preflight and catalogue conversion. `src/speech.mjs` owns narration. `src/render.py` owns FFmpeg composition. Schemas and voice defaults are package resources resolved relative to the installed package, so consumers do not depend on the current working directory or Studio source.

A product owns scenarios, adapters, auth/fixtures, guide text and catalogue/routing. No product application code is imported into the generator. The CLI is a thin wrapper over the same library. ESM consumers can call `renderPlan(planPath, outputPath, { profile, scenario })` or `recordScenario(scenarioPath, options)`.

A validated optional `--scenario` enforces guide/video identity and exact chapter order. Keep narration and product assertions reviewed: schema validation cannot prove that actions occurred.

## Adapter contract

A trusted ESM module exports:

```js
export async function record({ scenario, inputs, outputDirectory }) {
  // Open the real product, perform authorized actions, record clips,
  // and verify each step's expected result. Write plan.json beside clips.
  return {
    planPath: "plan.json",
    steps: [{ id: "overview", status: "passed", evidence: "overview.png" }],
    limitations: [],
  };
}
```

The runner rejects incomplete/failed step results or a plan with different identity/chapter order. Successful recording writes a private `run.json`; rendering is a separate stage. Adapter code is trusted executable project code, not a sandbox for arbitrary users. JSON scenarios are data, not JavaScript to eval. Inputs may include internal URLs but must not contain credentials; use environment variables and a private browser storage-state file instead. The example uses `VG_BROWSER_STORAGE_STATE` without copying its contents into evidence.

Core does not pick locators or authorize product actions. [examples/browser/adapter.mjs](../examples/browser/adapter.mjs) is an executable read-only capture pilot; replace it with a reviewed product adapter for actual multi-step flows. Playwright is a development dependency, not a required renderer runtime dependency.

## Studio migration pilot

Studio's existing workflow remains operational during extraction. The copied revision-5 sharing scenario preserves its stable IDs and product assertions. Import an existing verified recording plan:

```sh
node examples/studio/import-plan.mjs \
  ../sites-codex/output/playwright/howto-v3/plan.json \
  output/studio/plan.json \
  ../sites-codex/output/playwright/howto-v3/share-organization-block.v3-assets
node bin/video-agent.mjs validate output/studio/plan.json
node bin/video-agent.mjs render output/studio/plan.json \
  --scenario examples/studio/share-organization-block.scenario.json \
  --output output/studio/share-organization-block.pilot.mp4
```

The optional third importer argument supplies accepted existing scene WAVs, so this pilot makes no Azure requests or UI changes. Without it, supply a configured speech profile to render. This imports real clips and audio; it is not a fresh sharing/AI adaptation run. Studio's renderer and product catalogue are not switched automatically. Once migration is approved, Studio can pin this package and replace its duplicate scripts with CLI calls while retaining scenarios and publication rules in the product repository.

## website-astro and nx-frontend

Use a local dependency during development and a pinned commit/release in CI. Each repository should own `video-agent/scenarios/`, adapters and a script invoking the package. Add `output/` and browser-state artifacts to its ignore rules before recording. Start the target application normally; the generator does not build or deploy it.

The browser pilot can record a read-only overview of either application by URL and expected accessible heading. A useful instructional scenario still needs a chosen user task, reviewed narration, current locators and observable postconditions. Do not claim support for an unimplemented flow merely because Chromium can load its page.

## codee worker

codee is an orchestrator, not the renderer's dependency. Use its existing job/task mechanism to invoke a pinned renderer image or CLI. A job should identify scenario revision, application commit, adapter commit, authorized environment/fixture inputs and output prefix. Keep credentials in its secret store.

Recommended stages: prepare authorized fixture → record → render → verify/review → publish. Retry only a failed stage deliberately; do not rerun a mutating UI flow after an ambiguous timeout. Use a fresh output directory per job, an execution timeout and CPU/memory limits. Capture exit status and keep the full internal run evidence private. A renderer manifest says `product: not-checked-by-renderer`; codee must retain recording assertions separately.

The provided Docker image includes only runtime dependencies. Capture requires a separate image with the product adapter and pinned Playwright/browser dependencies, or a trusted local capture worker. Do not run untrusted adapters in a shared worker with broad Azure/S3/product access. The shared backend now provides the durable jobs HTTP API for remote render clients; see [service API](SERVICE_API.md). Interactive addon users connect through Fusebase and can explicitly publish a finished guide into Notes v3 and share it; see [addon settings and publishing](ADDON_SETTINGS_AND_PUBLISHING.md). Product-specific autonomous server capture and untrusted adapters are not enabled. Explicit S3 upload remains available through the separate `publish` command.

Example invocation from Python:

```python
subprocess.run(
    ["video-agent", "render", plan_path, "--output", video_path],
    check=True,
    timeout=900,
    env=job_environment,
)
```

Pass arguments as an array, never interpolate an AI-provided shell command. Pre-resolve environment-specific paths and let a failed exit fail the job.

## Manifest and publishing

Each render produces `*.manifest.json` with stable guide/video IDs, scenario revision when supplied, actual media duration, chapter starts, artifact filenames/bytes/SHA-256 and verification scope. The manifest contains no public CDN URLs until the consuming publisher chooses an approved destination.

`catalogueEntry(manifest, httpsBaseUrl)` or CLI `catalogue` maps MP4/JPEG/VTT to Studio-compatible video fields. Metadata conversion alone does not prove that objects were uploaded or that CDN headers work. The consuming project can invoke `publish` (see README) to upload new immutable version keys and verify S3 plus optional CDN MIME/CORS/Range. It must still review content, test player captions/seeks and update its catalogue. Product discovery flags, org permissions, public routes and multi-video guide composition remain product concerns.

## Explicit uploader API

```js
import { publishManifest } from "@fusebase/video-agent/publish";
const publication = await publishManifest(manifestPath, {
  bucket: "existing-guides-bucket",
  prefix: "how-to/",
  region: "us-east-1",
  awsProfile: "local-profile", // omit for worker IAM-role/environment credentials
  baseUrl: "https://your-cdn.example/how-to/",
  origin: "https://your-product.example",
});
```

The uploader receives configuration, not raw access keys. Use `dryRun: true` for local validation without AWS calls, and `resume: true` only to continue a reviewed partial run. It does not grant publication authorization by itself. Product catalogue changes and their deployment remain on the consuming project's side.

## Recording runtime diagnostics

Every `recordScenario` invocation that acquires its output lock writes unique
`record-<runId>.jsonl` and `record-<runId>.summary.json` files in its output directory.
The JSONL journal is appended during the run, including a heartbeat every 10 seconds.
The summary contains total wall time, stage durations and the ten slowest spans.
Failed runs retain diagnostics but never create a successful `run.json`. Earlier
journals are preserved when an output directory is reused. A process killed forcibly
can leave a partial JSONL journal without a summary; it can also leave the existing
record lock, which must only be removed after confirming no recording is active.

Successful results and `run.json` include `diagnostics` with both paths. The CLI
prints progress to stderr; stdout remains its JSON result. Library consumers can
pass an optional `onProgress(event)` observer (observer exceptions are ignored).
This covers the **record** command; speech and render are separate commands and
are not included in these timings.

Existing adapters work unchanged, but their internal work appears as one
`adapter.record` span. For useful per-step diagnostics, opt into the optional
`timing` context argument:

```js
export async function record({ scenario, inputs, outputDirectory, timing }) {
  const span = timing?.span ?? (async (_name, operation) => operation());
  await span("step.overview.ready", () =>
    heading.waitFor({ state: "visible" }),
  );
  await span("step.overview.reading-pause", () => page.waitForTimeout(1500));
  await span("capture.finalize", () => page.screencast.stop());
  // Return the usual verified steps and planPath.
}
```

Use constant machine identifiers (`A-Z`, `a-z`, digits, `_`, `.`, `-`, max 80
characters), never input values, URLs, narration, selectors or credentials. The
runner logs no input payloads, exception messages or operation return values;
adapters remain responsible for their own console output. Log files are private
runtime evidence, not publication artifacts. Spans may nest or overlap, so do not
sum their durations. All asynchronous spans must be awaited before the adapter
returns. The portable browser example instruments launch, navigation, readiness,
evidence, its deliberate reading pause, clip finalization and browser shutdown.

Start optimization with the slowest specific spans: distinguish intentional
on-screen reading time from readiness waits, browser startup and video flushing.
Replace unnecessary fixed readiness delays with observable conditions in the
product adapter; do not shorten demonstration pacing or retry mutations merely
to make a run faster. No capture speed or paid generation behavior changes are
made by enabling diagnostics.
