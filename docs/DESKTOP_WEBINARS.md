# Local desktop webinar pilot

For presenter setup, the full workflow and a ready-to-use agent prompt, see [Recording webinars with a desktop agent](WEBINAR_MANAGER_GUIDE.md).

The operator's desktop agent (Claude, Codex or another tool with OS control) performs the actions. The CLI records the selected screen (macOS, an X11 display on Linux, or the Windows desktop) and later renders approved clips with narration. It does not control apps, check product outcomes, pause/resume, detect AI completion, automatically shorten waits or broadcast a live webinar. No extension or remote worker is needed for recording. Capture supports macOS (AVFoundation, screen index from `desktop devices`) and Linux under X11 (`x11grab`, display such as `:0`, optional `--region WxH+X,Y` to record one window). Wayland sessions are not supported: `x11grab` returns black frames for windows there, which was observed on the test machine. Linux capture was checked on a virtual X11 display (Xvfb `:99`) with a real test window and wait markers. Windows uses FFmpeg `gdigrab` with `--device desktop` (all monitors) and an optional `--region WxH+X,Y` taken from `desktop devices` for one monitor; offsets left of or above the primary monitor are negative. Windows capture is exercised by the GitHub CLI workflow on `windows-latest` (see [releasing](RELEASING.md)); it is not yet checked on a person's machine.

The capture is video-only; microphone and system audio are not recorded. The entire display and native cursor are captured, including notifications and any other windows. The operator must select the correct screen, prepare a public-safe desktop and verify macOS Screen Recording permission. FFmpeg with AVFoundation and libx264, Node 22 and the regular render dependencies are required. Check a short local clip before the full session.

```sh
video-agent webinar devices
video-agent webinar capture --device SCREEN_INDEX --output output/webinar/chapter-01.mp4 --events output/webinar/chapter-01.jsonl
# In another terminal or agent process, after 'Recording ready':
video-agent webinar mark --events output/webinar/chapter-01.jsonl --event wait-start --id publish-site
# Observe the actual result, then:
video-agent webinar mark --events output/webinar/chapter-01.jsonl --event wait-end --id publish-site
# Press q then Enter, or Ctrl-C, in the capture process.
video-agent webinar report --events output/webinar/chapter-01.jsonl --threshold 5
```

Capture and event paths must be new; use one pair per chapter. IDs must be unique lowercase letters, digits and hyphens, and must never contain a prompt, URL or credential. Markers are explicitly sent by the agent, not detected automatically. The report gives approximate wall-clock offsets relative to FFmpeg's first reported encoded frame; verify against video before cutting. A marker says an interval was observed, not that the underlying action succeeded. Interrupted captures can contain incomplete markers and files. Keep source media and logs private under ignored `output/`.

After recording, prepare a normal `plan.json` containing one scene per chosen clip or trim with reviewed narration; run `video-agent validate` then `video-agent render`. Audio is synthesized separately; captions are approximate. Review speech, captions, framing and product results before publication. Keep original clips for chapter re-recording. The CLI does not yet automate restarting a failed chapter or reconstruct timestamps after arbitrary external edits.

The example scenario is `examples/webinar/client-portals.scenario.json`: prepared slides about sites, with a return to the deck between creating a site, changing its theme and opening Internal Space. Waits of about five seconds or longer are marked for a later edit. It does not operate desktop Claude, generate niche organizations or demonstrate a 20–30 minute webinar. The HTML slides used in a local run are ephemeral demonstration assets. A recorded pilot still has to show the real product changes; the scenario file alone is not that recording.

`webinar` is the dedicated command alias for `desktop`; both use the same local recorder. It is not a desktop-control engine: the chosen agent must perform and verify real actions with its available computer-control tools. Pointer movement depends on those tools and the operating system. Do not use synthetic cursor movement as evidence of real interaction.

## Presentation and product mode

Prepare a presentation separately and open it in one browser tab; open the real product in another. The presentation can be a FuseBase site, Google Slides, or another browser-accessible deck. Mark scenario steps with `webinar.surface` as `presentation` or `product`. Presentation steps also need a `webinar.slide` label. Use `video-agent webinar brief examples/webinar/client-portals.scenario.json` to validate the cues and print the agent's ordered checklist. The agent identifies each tab using its actual URL and visible title, verifies the intended slide or product result, and performs the real switch. The CLI neither opens tabs nor advances slides; a successful brief is not proof of recording or product success. The sample describes intended actions, and needs a real presentation and product account before execution.

## FuseBase Presentation template pilot

The published dev template example is [Presentation](https://fusebase-demo-deck.dev-fusebase.site/) with 14 slides. Its navigation has visible Next and Back links and individual slide links. A populated deck made from the template, [FuseBase product demo](https://fusebase-product-demo.dev-fusebase.site/), contains 11 slides including Documents and Sites. Its slide content and URLs are examples that may change; check the current visible page before each action.

### Option: prepare a FuseBase site as the presentation

This is one way to prepare slides, not a prerequisite for recording. Template availability and Studio labels can differ by environment and account.

1. Outline the audience, outcome and major topics. Plan a short introductory slide and a slide before each live product demonstration; prepare public-safe text and visuals.
2. In FuseBase, open **Sites & Portals**, create a site and select **Presentation** from the available templates. Give the new site its own name. If the template is unavailable in that environment, use another suitable presentation rather than modifying the shared example.
3. In Web Studio, adapt the template's slides to the outline using the editor or its AI assistant. Add, remove or reorder slides as needed; give each one a clear title, concise content and a visible way to advance and return. Review any generated claims and visuals.
4. Preview the deck and test its slide navigation, readability and screen dimensions. Decide where each live product segment starts and which slide follows it. Preserve the approved source or a reference to the site alongside the webinar scenario, without storing credentials.
5. If the recording needs a published presentation, publish the site to an appropriate environment and open its address. Check the intended access settings and that the slides load before recording. A draft preview can be used when accessible to the presenter and appropriate for the recording.
6. Open the deck and the product in separate, clearly identifiable browser tabs. Start the recording on the introductory slide, then show the real tab switches and slide advances as described above. Check the finished video, not just the scenario.

For the current FuseBase walkthrough, use the [presentation and product scenario](../examples/webinar/fusebase-presentation-demo.scenario.json) as an example and adapt its narration and steps to the chosen deck and actual product state.

A complete creation scenario is `examples/webinar/fusebase-presentation-demo.scenario.json`. Start on an introductory slide, switch to the FuseBase dev homepage, then alternate the presentation with creating a note, creating a site from a template, adding the note, and publishing and checking the site. Run `video-agent webinar brief examples/webinar/fusebase-presentation-demo.scenario.json` for the ordered checklist. Keep the browser tab strip and pointer visible; capture and continuously review actual tab clicks and slide advances in the final edit. A cut between views does not prove a real switch. Verify the actual note and publication; sharing the note may require separate authorization.

On 2026-11-13, a dev note and site were created, the note was embedded and the published site was checked. The existing edited recording does not reliably show the intended tab switches and must be rerecorded or re-edited before it is used as evidence for this scenario. The revised scenario describes the required next recording; it is not itself verification that the complete edited flow works.
