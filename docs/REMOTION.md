# Remotion visual rendering

Implemented 2026-10-28 as an opt-in, isolated Node package under `motion/`. The existing CLI, addon and backend render remain unchanged. No Remotion code is shipped inside the extension or current curated CLI packages.

## Run

```sh
npm --prefix motion ci --ignore-scripts
npm --prefix motion run render -- output/guide.mp4 --output output/guide.styled.v1.mp4 --style output/style.json
```

Input is an existing verified generator export with `.manifest.json`, `.timing.json`, `.vtt` and `.jpg` sidecars. Paths are relative to the current working directory. Choose a new output basename. The Node API `decorateGuide(input, output, {style})` is available from `motion/render.mjs` for a future worker integration.

```json
{
  "accent": "#65c49a",
  "callouts": [
    { "start": 2, "duration": 1.5, "x": 10, "y": 20, "width": 25, "height": 15 }
  ]
}
```

Times are seconds in the final source timeline; box dimensions are percentages. Boxes must end above the bottom 15% reserved for captions. The trusted composition renders animated chapter labels, a small progress line and timed highlight outlines. It preserves the original aspect ratio without a decorative frame, original audio, chapter timeline and native captions. Rendering is headless. `VG_REMOTION_BROWSER` can select an installed Chromium executable; otherwise Remotion manages its headless browser. `VG_FFMPEG` and `VG_FFPROBE` keep their existing meaning.

Output has MP4, native VTT, timing, regenerated poster, `.motion.json` evidence and a fresh `.manifest.json` with recalculated artifact hashes. Stable guide/video/chapter IDs are preserved; publication state resets to local. Both existing publication commands can consume the new export under their usual explicit authorization and versioned filename rules. No upload happens during rendering.

## Boundaries and rollout

This first integration is an explicit local/library pass, not yet an addon style selector or deployed rendering worker. Standalone animated scenes, charts, intro/outro and transitions that alter duration require an explicit timeline/caption mapping before enabling them. Do not execute user-supplied React/JS on the shared backend; accept validated data for trusted templates only.

The optional package requires a separate dependency install and headless browser runtime. It is deliberately excluded from current CLI package and deployment images until a worker job is wired and verified through project CI. No cluster changes are needed for local use.

All Remotion packages are pinned to the same version, following [official renderer guidance](https://www.remotion.dev/docs/renderer). Check the [commercial license](https://www.remotion.dev/license) for company/service use before rollout. No license purchase or telemetry configuration has been performed.

## Agent use

Use [.agents/skills/video-agent-motion/SKILL.md](../.agents/skills/video-agent-motion/SKILL.md) for styling requests. Test `npm --prefix motion test`, render a short offline fixture, inspect representative frames and verify the final media. Existing recordings need a new styled export; documentation changes do not update old videos.

CI runs the optional package's validation and short offline media fixture in `verify:motion`; it does not deploy or publish Remotion. The pinned transitive Zod override fixes the advisory affecting the upstream dependency tree. Recheck it when upgrading all Remotion packages together.
