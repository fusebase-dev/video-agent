# Local 3D clips

Run `video-agent motion scene.json --output output/reveal.mp4` from an installed CLI, or use `node bin/video-agent.mjs motion scene.json --output output/reveal.mp4` in the repository. This creates a silent H.264 clip at 30 fps. Use 2–450 frames and a new filename. FFmpeg and ffprobe must be available. Runs are local and require trusted dependencies and local inputs. Do not expose this command to untrusted job submissions.

## Blender laptop

```json
{ "engine": "blender", "image": "screen.png", "frames": 135, "direction": "in" }
```

Use a 16:9 PNG relative to the JSON file. Extract the first visible frame of your demo for an entrance and the last for an exit. Set direction to "out" to pull back from the full screen. The bundled Blender script creates the geometry, lighting and camera path. It renders a still screen texture and temporary transparent PNGs, then composites them onto a gradient at 1280×720. The exported MP4 is opaque.

Use Blender on PATH or set BLENDER_BIN to its executable. Alternatively, for the tested Python route on Apple silicon, run the following from the repository root.

```sh
uv venv --python 3.11 output/bpy
uv pip install --python output/bpy/bin/python bpy==4.3.0 'numpy<2'
export VG_BPY_PYTHON="$PWD/output/bpy/bin/python"
```

## Open Scenes (experimental)

```json
{
  "engine": "open-scenes",
  "scene": "03-forest-house",
  "start": 0,
  "frames": 90
}
```

Set VG_OPEN_SCENES to the absolute path of a reviewed [Open Scenes](https://github.com/egeozin/open-scenes) checkout. Prepare the scene and its browser dependencies separately. Use the full directory name and a start time in seconds. Test the upstream harness first. Its clip command may start a persistent local director. The adapter only captures an existing scene. It does not reconstruct a scene from an image or install models.

For Highland (`03-forest-house`), use the dedicated WebGPU renderer. The generic clip harness in upstream d02d4e1 requests textures that do not exist for this scene. Install Playwright in the calling project, install Chrome and use Node 22. Start the trusted director in a separate terminal and stop it after capture. Use the same PORT in both terminals (default 8731).

```sh
cd "$VG_OPEN_SCENES"
node scripts/fetch_assets.mjs 03-forest-house
HOST=127.0.0.1 node server/director.mjs
```

With the above spec the CLI captures the Highland canvas at 1600×900, hides controls and advances the simulation in 1/30 second steps. For this live scene, start is an extra warm-up of 0–5 seconds, not a UTC timestamp. The scene may vary between runs. Reuse an approved clip when exact continuity matters.

For other scenes use a dedicated checkout. The harness clears score/clip_tmp. The adapter refuses a nonempty directory and locks the scene for cooperating CLI runs. Never run the upstream capture concurrently. After an interruption inspect scratch files and .video-guides-clip.lock before manual cleanup. Check rights to textures and scene assets before distribution.

## Assembly

Reference the rendered MP4 as a normal plan scene's video with a unique chapterId, title and narration. Use a separate scene for the browser clip. Reuse unchanged MP4s on later edits. Run the normal render command with --preset landscape, then verify the final export and inspect both cuts. Rebuild captions and chapter starts from the new timeline. Keep demo outcomes distinct from real product actions. No automatic uploads or paid speech requests occur during motion generation.

For a property reveal, use the same property throughout. Extract a clean frame from the environment clip for the listing, then use the listing screenshot as the laptop texture. Match the property name, currency, address, gallery and narration. Check both ends of the camera move and its midpoint. The soft reflection follows camera yaw and clears the display at full-screen scale.

## Build a 20–24 second promo

Decide what the viewer should do before recording. Use one action, such as booking a test drive. The timings below are editing targets. Use measured durations in the final chapter index.

| Time     | Picture                           | Production step                                                               |
| -------- | --------------------------------- | ----------------------------------------------------------------------------- |
| 0–5 s    | A coupe follows a mountain road.  | Render a custom scene separately. Use the last frame for the dealership hero. |
| 5–8.5 s  | The same car appears on a laptop. | Capture the clean homepage at 16:9. Render a 105-frame entrance.              |
| 8.5–18 s | A visitor picks a day and time.   | Record the browser and verify the booking summary in the prototype.           |
| 18–20 s  | The confirmed time stays visible. | Hold on the result until narration finishes. Skip branded outros by default.  |

For a property tour, use a short exterior shot, a gallery and a viewing request. Vista House uses a moving crop of a villa photograph. The Highland demo uses a live environment. Keep the building consistent across shots.

From the repository root, with the prepared screenshot at output/home.png and the dependencies above installed, run the following.

```sh
node bin/video-agent.mjs --help
printf '%s\n' '{"engine":"blender","image":"home.png","frames":105,"direction":"in"}' > output/entrance.json
node bin/video-agent.mjs motion output/entrance.json --output output/entrance.mp4
```

Add this scene to a [render plan](../schemas/plan.schema.json) in output/. Supply the audio file yourself and select file speech in the plan. Then run the render and verification commands below.

```json
{
  "chapterId": "showroom",
  "title": "Meet the Vela GT",
  "video": "entrance.mp4",
  "narration": "Meet the Vela GT at Summit Motors.",
  "audio": "showroom.wav",
  "narrationStart": 0.22
}
```

```sh
node bin/video-agent.mjs render output/plan.json --preset landscape --output output/promo.mp4
node bin/video-agent.mjs verify output/promo.mp4
```

Set `"speech": {"provider": "file"}` at plan level for existing WAVs. For authorized ElevenLabs generation use one voice and model throughout. Reuse unchanged lines. Check transcript, alignment, speech peaks and the transition between engine sound and narration. Review the final cuts and captions by eye and listen before publication. Keep intermediate media, receipts and final files outside Git.
