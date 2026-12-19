# Illustrated text guides

The same step sequence can produce text + PNG screenshots instead of an MP4.
No speech provider or video encoding is called. Fresh server capture still performs
real website actions and requires the same approved recipe/demo account/fixture.

## Addon

1. Open a completed recording and review its step descriptions in Plan.
2. Optionally open **Screenshot for text guide** on a step. Seek the clip and use
   **Use current frame**, or **Mark target on this frame** then click a target.
   The marker uses a 15% × 10% box with an arrow; reset removes this selection.
   Save edits. The selection is local and does not execute website actions.
3. In **Create**, choose **Text guide — screenshots, no voice**, approve uploading
   the source clips/text and build. Without an explicit selection the last frame
   of each clip is used, without guessed annotations. One clip maps to one step;
   split a long demonstration into useful steps first.
4. Review every image and description. Download the ZIP or continue to Publish.
   The Notes v3 publication uploads native PNG attachments and places an image
   below each step using Gate Markdown. Sharing is a separate explicit action.

Background guides can also choose Text guide for a registered recipe. The worker
captures a PNG after each expected result, highlights that visible result (not a
possibly disappeared pre-click control), and makes no screencast/MP4. Each actor
keeps its isolated session and website restrictions. Background downloads include
the guide ZIP, Markdown and manifest; publication uses the existing render ID.

Arrows/highlights are burned into PNG pixels. They do not redact private content.
Preview source frames carefully. Existing window/screen clips can be converted,
but fresh browser capture remains limited to registered websites/mockups, not
browser chrome or arbitrary desktop applications.

## CLI: local assembly

```sh
video-agent screenshots plan.json --output output/text-guide-v1
video-agent publish-fusebase output/text-guide-v1/guide.manifest.json \
  --base-url https://gate-api.thefusebase.com/api/v1 \
  --org ORG --workspace WORKSPACE --folder FOLDER --env-file .env --dry-run
```

Inspect the destination, then deliberately omit `--dry-run` for authorized
publication. The private env supplies `GATE_TOKEN`. Publication checks PNG hashes,
uses native Gate uploads/attachments, composes step images and verifies note
readback. It does not enable sharing. An existing/uncertain publication receipt
stops writes for inspection; never recreate the note automatically. The Gate MCP
URL is not a REST base. Connected Gate MCP remains an alternative for Codee.

Local assembly needs FFmpeg/ffprobe and Python 3 for the ZIP, not AI keys. The input
has stable `guideId`, `title`, optional `language`, and 1–30 `scenes`. Each scene contains
`chapterId`, `title`, `narration` (the step description), plus either `video` or an
existing `screenshot` path, relative to the input JSON. Optional `screenshotAt`
selects seconds within a video. An optional `annotation` defines normalized
`x`, `y`, `width`, `height` in [0,1], inside the image, and `style`:
`highlight`, `arrow`, or `both` (default). Coordinates are image-relative, not CSS
or desktop coordinates. Local source-frame assembly does not assert that actions
or expected outcomes were executed.

```json
{
  "title": "Open settings",
  "guideId": "settings",
  "scenes": [
    {
      "chapterId": "open-settings",
      "title": "Choose Settings",
      "narration": "Open Settings from the navigation.",
      "video": "open-settings.webm",
      "screenshotAt": 1.2,
      "annotation": {
        "x": 0.1,
        "y": 0.2,
        "width": 0.15,
        "height": 0.1,
        "style": "both"
      }
    }
  ]
}
```

Choose a new output directory. Result: `guide.md`, ordered `step-01.png` etc.,
`guide.manifest.json` with image hashes and evidence scope, and `guide.zip`
containing only these deliverables. No source clips, credentials or logs enter
the ZIP. Limits: 30 steps, 7680×4320 source frames, 32 MiB per PNG, 200 MiB image
export. This is not arbitrary PDF/Word composition or an annotation editor.

## Remote jobs / Codee

Use the normal `jobs run` request/receipt workflow with `input.mode: "screenshots"`.
For `type: "render"`, upload verified WebM clips and supply per-scene screenshot
options. For `type: "record"`, choose an existing account-scoped `recipeId`; the
worker captures real post-step PNGs and derives result annotations automatically.
No raw screenshot paths or executable code can be submitted as a remote recipe.

Completed job/render views include `mode: "screenshots"`. Artifacts are
`guide.md`, `guide.zip`, `guide.manifest.json`, and generated `step-NN.png` files.
The CLI downloads Markdown/ZIP/manifest; extract the ZIP to use PNGs with native
Gate tools or the explicit publication command. The existing render-scoped
publication API works for both formats. Ownership, receipt identity, cancellation,
24-hour expiry and uncertain-write rules are unchanged. Configure music only for
video; screenshot jobs reject it.

Verification on 2026-11-04: offline PNG/ZIP/Markdown and annotation pixels; real
headless fixture actions and screenshot capture; real screenshot worker without
speech configuration; mocked Gate native upload/composition/readback; addon build
and browser preview. No live note publication or live deployment is claimed.
