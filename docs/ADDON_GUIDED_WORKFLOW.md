# Guided addon workspace

Implemented and locally verified on 2026-10-28. Deployment and refreshed product
footage are separate; existing tours show the previous UI.

## Entry and navigation

The side panel starts with three sources: **Record a demonstration**, **Use an
existing video**, and **Start with an idea**. Recording setup opens only when
chosen (or when a recording/rehearsal is active). Capture source, explicit click
journal consent and Start recording remain visible; the optional title is under
Title & recording options. Journal capture is still opt-in, not silently enabled.

Local recordings appear under **My guides**. **Continue guide** opens the existing
recording editor, preserving IDs and original clips. A successful Stop provides a
review link. Saved plans, background recording and demo people/assets remain
available under a secondary resources disclosure and Settings.

Uploaded videos and ideas open the existing AI planning workspace with the right
entry context; they do not silently select the previous project. Creating the
new draft, uploading evidence and sending it to AI remain explicit actions. A
plan without footage explains how to record/link clips or choose a registered
server scenario. It does not promise execution of arbitrary uploaded-video plans.

## Source → Plan → Video → Publish

The recording editor shows one stage at a time. Stage changes update the URL so
reload restores the current stage; editing fields retain their values when
switching stages. No stage transition uploads media or publishes a note.

1. **Source:** original clip preview, title/language and an explicit result choice.
   **Use my recording** keeps the footage and adds approved narration/captions.
   **Re-record with AI** requires a tab demonstration with a click journal; the
   unavailable option has a visible explanation. Window/screen captures remain
   useful as original footage. Recording identity and privacy limits are retained.
2. **Plan:** selectable clip steps, one editable step at a time. Narration and title
   are prominent; action/expected-result/uncertainty fields are disclosed on demand.
   **Refine the plan with AI** opens the existing consented scenario workspace.
   Its proposed/accepted scenario and explicit clip application rules are unchanged.
   When that workspace is open, duplicate local clip fields are hidden until it is
   closed. An applied scenario must be reloaded before continuing. Re-record mode
   routes to the existing reviewed analysis/replay controller; executable selectors
   are never inferred from manual semantic edits.
3. **Video:** review narration mode and explicitly approve uploading clips/script.
   Existing server assembly, status recovery and downloadable artifacts are retained.
   **Preview video** loads the result without forcing a download, with native captions
   for narrated builds. A completed result offers **Create new version** as a secondary
   action and **Continue to Publish**. Editing the plan invalidates publication of that
   result until another build completes; this is also checked after reload.
4. **Publish:** destination selection, note preview, explicit upload/publication and
   separate audience/password/share consent. Before a video is ready, a prerequisite
   callout links back to Video. No public access or media upload is enabled by navigation.

Local Save and source-file/recovery controls remain accessible outside the stage
panels. Unchanged saves do not create artificial edit revisions. Interrupted
recordings retain raw recovery; live recordings stay read-only. Existing title,
language, clip IDs, optimistic concurrency and private-export contracts are retained.

Connection changes stop new requests using the old account in the open editor.
A visible Reload guide action reconnects the UI. Background work already authorized
is not cancelled automatically, and website changes are not rolled back.

## Visual system

Use compact workspace chrome, subdued stage labels and a single prominent next
action. Shared cards use 16px padding (previously 24px), fields/buttons use a 36px
baseline, and touch controls retain a 44px minimum. Desktop Source uses metadata
beside footage; Plan uses a step list beside the selected clip. Small screens stack
these areas without horizontal overflow. Existing automatic/light/dark settings
apply to all pages. The planning workspace also uses tighter spacing and places
AI beside its structured step editor; no timeline editor or Remotion dependency
was introduced.

## Verification

`npm --prefix authoring run test:guided:browser` exercises the real extension with
local media and intercepted APIs: source selection, stage navigation, editing across
steps, explicit upload, preview without download, publication/share consent, outdated
build rejection, persisted status and account changes. Existing chat/Gate integration
uses a disposable database and real local media assembly. Capture/export/recovery,
AI naming and appearance regressions are checked by their existing browser suites.
These checks do not use user Chrome, live Gate, paid AI/speech or shared PostgreSQL.
