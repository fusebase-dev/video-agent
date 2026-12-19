# Video formats, social styling and music

These are explicit CLI/jobs options, not new addon editor controls. Existing
commands without options retain 1440×960 guide output and no background music.
No publishing or paid generation is triggered by listing presets/music.

## Select a format and style

```sh
video-agent presets list
video-agent music list --mood upbeat
video-agent music generate spark-pop --output output/spark-pop.wav
video-agent render plan.json --output output/short.mp4 \
  --preset tiktok --style social --music spark-pop --music-revision 1

video-agent jobs run request.json --receipt output/job.json --env-file .env \
  --preset reels --style social --music night-bounce --music-revision 1
```

Custom licensed library tracks are resolved by server jobs. Local rendering uses
the built-in beds (or a trusted, already materialized internal musicAsset); it
does not download arbitrary track URLs.

For remote library selection, `music list --server https://video-guides.thefusebase.com
--env-file .env` uses the dedicated jobs token. Listing does not make a render job.
Remote run flags are included in the effective input fingerprint: repeat the same
flags when resuming with a receipt. Changing them requires a new attempt/receipt.

| Preset                 | Export            | Safe top/bottom |
| ---------------------- | ----------------- | --------------- |
| legacy (default)       | 1440×960, 25 fps  | 6% / 6%         |
| landscape              | 1920×1080, 30 fps | 6% / 10%        |
| vertical-short, shorts | 1080×1920, 30 fps | 10% / 20%       |
| tiktok, reels          | 1080×1920, 30 fps | 12% / 22%       |
| square                 | 1080×1080, 30 fps | 8% / 14%        |

Platform presets are conservative composition defaults, not a claim about every
platform's changing duration, upload or advertising rules. Safe zones apply to
our overlays; inspect footage to make sure its own controls remain visible.

`guide` preserves the plain presentation. `social` adds a top chapter label,
chapter progress bar, brief per-scene fades and short burned caption cues.
Caption timing remains estimated from narration, not word-level forced alignment.
VTT is still exported, but social captions are burned and cannot be hidden.
These bounded FFmpeg effects work on the shared worker; the optional Remotion
pass remains separate and subject to its existing commercial-license rollout
requirement. No AI camera tracking, beat-driven cuts, visual invention, extra
intro duration or external composition code is introduced.

The default `--fit contain` keeps the full source visible, potentially with bars.
Use `--fit cover --focus-x 0.5 --focus-y 0.5` only when intentional cropping is
acceptable. Focus coordinates are fixed normalized positions, not pointer
tracking. Existing footage cannot become a readable vertical UI simply by
changing its dimensions. Record responsive UI at the target viewport where
possible; server record jobs use the selected preset viewport. Local product
adapters must set their viewport explicitly. Review each output separately.

## Plan and jobs contract

The same object can be stored as `presentation` in a local plan or jobs `input`:

```json
{
  "preset": "tiktok",
  "style": "social",
  "fit": "contain",
  "focusX": 0.5,
  "focusY": 0.5,
  "music": { "id": "spark-pop", "revision": 1, "gain": 0.14, "duck": true }
}
```

Music loops/trims to the final measured duration, fades at the ends and ducks
under narration. Gain is bounded to 0–0.5; default 0.14. The output manifest pins
track ID, revision and the actual WAV SHA-256, alongside output artifact hashes.
Original speech inputs/captions/chapters are preserved. A captions-only job can
still have music when explicitly requested; music is not synthesized narration.
No music is added implicitly. A track/rights/byte failure stops before speech.

## Starter tracks

Three deterministic, original synthesized beds contain no third-party samples:
Spark Pop (124 BPM, upbeat electronic), Night Bounce (132 BPM, energetic house),
Soft Focus (90 BPM, calm lo-fi). These are short looping starter beds, not songs
from TikTok charts and not imitations of named artists. `music generate` writes
an inspectable WAV; existing different output bytes are not overwritten.
Original metadata is packaged with the CLI and service; no extra API key is needed.
Automatic trend ingestion is not added.

## Generate ElevenLabs audio locally

Use explicit paid requests to create reviewable MP3 assets. The prompt is sent
to ElevenLabs; never include sensitive content. Music is forced instrumental
and limited to 3–60 seconds per request; effects are limited to 0.5–5 seconds.
The command does not retry, overwrite existing output, publish, or automatically
add the generated asset to a video or server library.

```sh
video-agent audio generate --kind music --seconds 12 --prompt "Warm, restrained instrumental background for a product tutorial, no vocals" --output output/bed.mp3 --env-file .env
video-agent audio generate --kind effect --seconds 0.7 --prompt "Subtle airy transition whoosh, no voice" --output output/transition.mp3 --env-file .env
```

Use music sparingly beneath narration, duck it when speaking, and reserve effects
for meaningful transitions. Review loudness, speech intelligibility and rights
for each intended distribution channel. Existing render music selection uses
registered WAV assets; these generated MP3s require conversion and an explicit
trusted asset workflow. Timed effect mixing is not yet supported by the renderer.

TikTok's Commercial Music Library is platform-oriented. Do not extract its songs
into a universal music service without the required rights. To use a charted
platform song, add it in that platform's licensed publishing flow or import a
separately licensed original with sufficient scope. Source:
https://ads.us.tiktok.com/resources/help/article/commercial-music-library

## Service library: PostgreSQL metadata and S3 WAVs

The normal CI migration creates `guide_authoring.music_tracks`. Authenticated
users/service tokens can read `GET /v1/music` and `GET /v1/presets`. No user API
can upload, enable, replace or delete global tracks. An operator imports an
approved immutable WAV with source and license metadata:

```sh
# Existing dedicated authoring DB and existing approved private S3 bucket.
# Run in the operator/backend environment, not on Codee.
node authoring/apps/api/manage.mjs music-import track.json track.wav
```

Configure `VG_MUSIC_BUCKET` and AWS workload credentials scoped to that bucket's
`music/` prefix (GetObject for workers; conditional PutObject for the importer).
Use existing storage; this change creates no bucket, IAM role, policy or secret.
No live DB migration or S3 import was executed during implementation.

```json
{
  "id": "approved-track",
  "revision": 1,
  "title": "Approved track",
  "mood": "upbeat",
  "genre": "electronic",
  "bpm": 124,
  "sha256": "<actual 64-character lowercase WAV SHA-256>",
  "key": "music/approved-track/1/<same-sha256>.wav",
  "sourceUrl": "https://publisher.example/track",
  "license": {
    "name": "Operator-verified commercial synchronization license",
    "url": "https://publisher.example/license",
    "commercial": true,
    "platforms": ["all"]
  }
}
```

Supported licensed scopes: all, tiktok, instagram, youtube. A restricted track
must match the explicit platform preset; generic presets require all-platform
rights. This is an operator attestation/allowlist, not automated legal analysis.
Use a new revision for different bytes/metadata; IDs and revisions are immutable.
The service returns metadata, never S3 credentials or arbitrary download URLs.
It reads only its configured bucket/key, bounds WAVs to 32 MiB, and verifies SHA.
Jobs recheck availability before worker execution. Disabled/unavailable tracks
cannot begin queued generation; running exports are not retroactively revoked.
Ambiguous import outcomes need operator inspection before retry; there is no
blind overwrite. Store music, not raw bytes, in PostgreSQL.

## Verification and rollout

Offline tests cover legacy compatibility, format validation, actual 9:16
H.264/AAC output, music mix, caption/manifests, receipt fingerprints and an
isolated PostgreSQL/S3-mock library. Real external music licensing, S3/IAM access,
platform uploads and a production media library require operator setup and a
separate live acceptance run. Merge/build/install the CLI and deploy backend via
existing GitLab CI before asking Codee to use these new options.

## Experimental creative styles

`video-agent styles list` lists `social-native`, `creator-clean`, and `bold-hook`.
Use `--style social --style-preset social-native` with `render` or `jobs run`.
These presets currently change accent color and caption size; they do not edit
shots or generate a hook. Existing `social` without a style preset is unchanged.

`video-agent styles brief --style-preset social-native --prompt "Show the result first"`
returns a structured brief for a human or agent. The prompt is not sent to an AI
and does not automatically alter the rendered video. Review the storyboard and
prepare real outcome footage before rendering. Fixed cover cropping can hide UI;
use a responsive vertical capture or manually inspect every shot.

For local `social-native` and `bold-hook` renders, a scene may specify a normalized
`focus: {"x":0,"y":0.72,"width":0.55,"height":0.26}` rectangle. The output
keeps a full-frame overview and shows this region separately at larger scale.
Choose rectangles from observed footage and review each scene; there is no cursor
tracking or automatic selection. Remote jobs do not yet preserve scene focus.

`video-agent styles plan PLAN.json --style-preset bold-hook --prompt "..." --output proposal.json --env-file .env` sends the prompt, title and scene text to the configured Azure deployment (`VG_AUTHORING_AZURE_ENDPOINT`, `VG_AUTHORING_AZURE_DEPLOYMENT`, `AZURE_OPENAI_API_KEY`). It makes one paid AI request and writes a validated **review-only proposal**. It does not send footage, infer actual UI coordinates, modify the plan or render automatically. Check every suggestion against the footage before applying edits.

## Scene motion (local render)

A clip scene may opt in to a side entrance and exit, a slight rotation, and a
manual focus zoom. `motion` does not perform browser actions or draw a cursor.
Record actual interactions using the adapter and verify the outcome; include
any cursor/click visualization in the recording. The transition rotates on an
expanded canvas to avoid clipping corners. Blank frames in source recordings
must be trimmed before rendering.

```json
{
  "chapterId": "show-portal",
  "video": "portal.webm",
  "narration": "Open the client portal.",
  "motion": {
    "transition": "slide-left",
    "transitionDuration": 0.48,
    "rotation": 0.11,
    "zoom": {
      "x": 0.3,
      "y": 0.48,
      "scale": 1.28,
      "start": 0.8,
      "duration": 1.2
    }
  }
}
```

`transition` is `none`, `slide-left`, or `slide-right`; duration is seconds,
rotation is radians, and zoom coordinates are normalized. Zoom intentionally
crops the frame and stays at its final scale until the scene ends. Captions
are an estimate, not forced alignment. Inspect the target, captions, first and
last frames and both sides of each transition. This contract is currently for
local CLI plan rendering and uploaded-clip remote render jobs; beat-synchronized editing
is not implemented. Remote recording recipes do not propagate per-scene motion. See `.agents/skills/video-agent-social/SKILL.md`.

## Desktop guide in a vertical frame

Use `--preset tiktok --style social --style-preset desktop-guide` (also with
`reels` or `shorts`) for a single uncropped desktop recording centered in the
vertical frame. The plan title is the persistent headline; burned narration cues
are below the browser. Add `kind: "card"` scenes for short vertical interstitials,
and put a verified result first when the footage supports it. Text in a desktop
screen can still be small on phones: review at actual device size. Do not imply
that a platform supports interactive zoom during playback without checking.
Existing framing and other presets remain available.
