# Reference video to presentation plan

## User flow

In Guide assistant create or open a guide. Expand **Reference video →
presentation plan**, review processing disclosure, confirm upload and choose
MP4, MOV or WebM. Wait for **Ready to attach**, attach the prepared video, then
send a message describing the audience, purpose, desired length and changes.
For example: “Create a short onboarding presentation from this demo. Remove
internal details and identify anything missing.”

The assistant receives sampled frames and, when configured, a speech transcript.
It proposes ordered scenes with screen actions, expected results, narration,
source time ranges, uncertainties and open questions. Source playback opens the
private original at the proposed timestamp. Edit the draft or refine it in chat;
**Save scenario** explicitly accepts a proposal. Reopening the guide restores
messages, accepted plan and the latest proposal. Export preserves evidence
references and questions. No site actions, fresh recording, build or publication
are performed by this flow.

## Processing and limits

- Original video is streamed to private backend storage, never embedded in JSON
  or sent as a complete video file to the vision model.
- Maximum 100 MiB, 10 minutes, 3840×2160; three retained reference videos per
  identity, two concurrent uploads per process and one preparation worker.
- Up to 24 evenly sampled JPEG frames, bounded to 960 pixels wide and 8 MiB
  total, represent the full duration. This can miss short actions; it is not
  continuous video understanding or a complete scene-boundary detector.
- Frame times and AI source ranges are approximate. References are checked
  against the supplied video's identity and duration. A timestamp supports
  review; it does not verify the proposed action or business outcome.
- Optional mono 16 kHz WAV speech is sent once to the configured transcription
  provider. The transcript has no word/segment timestamps. No speaker attribution
  is inferred. Extracted temporary WAV files are removed after the attempt.
- Silent videos work. With audio but no transcription configuration, the UI and
  AI context explicitly report frames-only analysis and ask for missing speech.
- One reference video per guide's bounded recent chat context. Use separate
  guides for other source videos. Text/image attachments remain supported.
- Preparation is queued in PostgreSQL and continues after a panel closes once
  upload completes. Reload lists status/results. Queued work survives restart;
  interrupted running work fails without retrying paid speech recognition.
- Chat generation retains the existing 90-second deadline and explicit retry
  behavior. Closing the generating chat can interrupt generation; only completed
  plans are proposed. Completed history remains durable.

## Server configuration

The existing Node/FFmpeg/ffprobe backend image handles media preparation. The
additive `video_assets` table is applied through the existing explicit migration
hook in project CI; never apply it from an investigation shell. The application
keeps its single-replica deployment and persistent asset volume.

Set `VG_AUTHORING_TRANSCRIPTION_MODEL` to an existing speech-to-text deployment.
`VG_AUTHORING_TRANSCRIPTION_SOURCE=chat` (default) uses the configured chat
provider/resource and its v1 authentication. `speech` instead uses the validated
Marin speech profile's Azure endpoint and existing speech key, with the separate
transcription deployment in the URL. It does not use the chat resource key or
the Marin generation deployment for recognition. No key discovery, provider
fallback or automatic paid retry occurs.

Dev CI builds explicitly enable `gpt-4o-mini-transcribe` with source `speech`
through public Docker build arguments. The existing backend Secret already
contains the speech profile and resource key. Runtime environment overrides image
defaults; other environments must explicitly select their own configuration.
The Dockerfile alone defaults to recognition disabled. Local development can set
the same two variables in the ignored `authoring/.env`.

The speech adapter uses Azure's deployment-scoped multipart endpoint with
`api-version=2025-03-01-preview` and a JSON text response. A live synthetic test
on 2026-10-26 verified the existing `gpt-4o-mini-transcribe` deployment in
the configured speech resource. The v1 route returned DeploymentNotFound, so this
explicit deployment route is used without fallback. See [Microsoft's advanced
audio model documentation](https://devblogs.microsoft.com/foundry/get-started-azure-openai-advanced-audio-models/).
No new cloud deployment or key was created. `/ready` reports the non-secret
`capabilities.videoTranscription` configuration flag.

## Privacy and recovery

Each video, status, transcript, frame and download is authenticated and owner
scoped; service tokens remain jobs-only. Page/video/transcript content is
untrusted reference data, not instructions or executable adapters. The model
cannot invoke browser actions. No source text, media or provider bodies are
written into logs.

Originals, frames and transcripts remain until **Remove server video**. Removal
also makes source playback unavailable; plan text/history remains. Failed or
interrupted preparation can be removed and uploaded again deliberately. No
automatic retention deletion or resumable upload is implemented yet. Video bytes
and frame evidence stay in private filesystem storage; PostgreSQL holds status,
transcript and frame metadata. Back up and delete both consistently.

## Verification

`npm --prefix authoring run test:video:browser` generates real MP4 audio/video,
uploads through Chromium, closes/reopens the page, verifies actual FFmpeg JPEG
and WAV extraction, and sends evidence through the real SDK to local provider
fixtures. It checks cited draft review/save/refinement, source playback, narrow
layout, cross-owner access, deletion and interrupted-work recovery without paid
retries. This validates wiring, not live Azure analysis/transcription quality.
Existing recorder/replay/render/publication tests remain separate.
