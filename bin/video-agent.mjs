#!/usr/bin/env node
import {
  captureDesktop,
  desktopDevices,
  desktopReport,
  markDesktopEvent,
} from "../src/desktop-capture.mjs";
import { webinarBrief } from "../src/webinar-brief.mjs";
import { saveStyleProposal } from "../src/style-ai.mjs";
import { buildScreenshotGuide } from "../src/screenshot-guide.mjs";
import { musicList, synthesizeBed } from "../src/music.mjs";
import { generateAudioAsset } from "../src/audio-generation.mjs";
import { presets, stylePresets } from "../src/presentation.mjs";
import { resolveMockup } from "../src/scenario-sync.mjs";
import {
  login,
  syncScenarios,
  listScenarios,
} from "../src/scenario-client.mjs";
import { run as runRemoteJob, GuideError } from "../src/remote-jobs.mjs";
import { GuideJobsClient } from "../src/jobs-client.mjs";
import { loadEnvFile } from "node:process";
import { publishFusebase } from "../src/publish-fusebase.mjs";
import fs from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  validateDocument,
  renderPlan,
  recordScenario,
  verifyMedia,
  synthesizeFile,
  doctor,
  catalogueEntry,
} from "../src/index.mjs";
import { publishManifest } from "../src/publish.mjs";
import { installSkill, skillFile } from "../src/skill.mjs";
const help = `video-agent — FuseBase Video Agent: narrated product walkthroughs
  doctor
  motion SCENE.json --output CLIP.mp4  (local Blender or Open Scenes)
  skill path
  skill install   (copy the agent skill into this project)
  webinar brief SCENARIO.json  (presentation and product operator checklist)
  webinar devices|capture|mark|report  (local macOS screen recording)
  desktop devices
  desktop capture --device INDEX --output CLIP.mp4 --events EVENTS.jsonl
  desktop mark --events EVENTS.jsonl --event wait-start|wait-end --id ID
  desktop report --events EVENTS.jsonl [--threshold SECONDS]
  presets list
  styles list
  styles brief --style-preset NAME [--prompt TEXT]
  styles plan PLAN.json --style-preset NAME --prompt TEXT --output PROPOSAL.json [--env-file FILE]
  music generate ID --output TRACK.wav [--music-revision 1]
  music list [--mood upbeat] [--server ORIGIN --env-file FILE]
  audio generate --kind music|effect --prompt TEXT --seconds N --output FILE.mp3 [--env-file FILE]
  jobs run REQUEST.json --receipt JOB.json [--server ORIGIN] [--env-file FILE]
  jobs status|events|cancel --receipt JOB.json [--server ORIGIN] [--env-file FILE]
  login [--env-file FILE] [--server ORIGIN] [--org ID] [--config FILE]
  scenarios sync DIRECTORY [--mockup-library DIRECTORY] [--collection NAME] [--env-file FILE] [--dry-run | --offline]
  scenarios list [--server ORIGIN] [--config FILE]
  mockups inspect ID --mockup-library DIRECTORY
  catalogue MANIFEST.json --base-url HTTPS_CDN_DIRECTORY
  validate PLAN.json
  brief SCENARIO.json
  speech REQUEST.json --output AUDIO.wav
  record SCENARIO.json --adapter MODULE.mjs --inputs INPUTS.json --output DIRECTORY
  screenshots PLAN.json --output DIRECTORY
  render PLAN.json --output VIDEO.mp4 [--preset landscape|shorts|tiktok|reels|square] [--style guide|social] [--music ID] [--profile PROFILE.json] [--scenario SCENARIO.json] [--force]
  verify VIDEO.mp4
  publish-fusebase VIDEO.mp4|GUIDE.manifest.json [--title TITLE] [--description FILE.md] [--org ID] [--workspace ID] [--folder ID] [--env-file FILE] [--receipt FILE] [--dry-run]
  publish MANIFEST.json --bucket BUCKET --region REGION [--prefix how-to/] [--aws-profile NAME] [--base-url HTTPS_CDN_DIRECTORY] [--origin APP_ORIGIN] [--dry-run] [--resume]
Remote jobs explicitly upload source clips for generation. Only publish commands upload finished media to a publishing destination. They do not enable public sharing or change bucket policies.`;
try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      device: { type: "string" },
      region: { type: "string" },
      "hide-cursor": { type: "boolean" },
      events: { type: "string" },
      event: { type: "string" },
      id: { type: "string" },
      threshold: { type: "string" },
      server: { type: "string" },
      config: { type: "string" },
      collection: { type: "string" },
      "mockup-library": { type: "string" },
      offline: { type: "boolean" },
      title: { type: "string" },
      description: { type: "string" },
      org: { type: "string" },
      workspace: { type: "string" },
      folder: { type: "string" },
      "env-file": { type: "string" },
      receipt: { type: "string" },
      "base-url": { type: "string" },
      bucket: { type: "string" },
      prefix: { type: "string" },
      region: { type: "string" },
      "aws-profile": { type: "string" },
      origin: { type: "string" },
      "dry-run": { type: "boolean" },
      resume: { type: "boolean" },
      output: { type: "string" },
      profile: { type: "string" },
      preset: { type: "string" },
      style: { type: "string" },
      "style-preset": { type: "string" },
      prompt: { type: "string" },
      kind: { type: "string" },
      seconds: { type: "string" },
      fit: { type: "string" },
      music: { type: "string" },
      mood: { type: "string" },
      "music-revision": { type: "string" },
      "music-volume": { type: "string" },
      "focus-x": { type: "string" },
      "focus-y": { type: "string" },
      scenario: { type: "string" },
      adapter: { type: "string" },
      inputs: { type: "string" },
      force: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  const [rawCommand, file] = positionals;
  const command = rawCommand === "webinar" ? "desktop" : rawCommand;
  const need = (key) => {
    if (!values[key]) throw new Error(`--${key} is required`);
    return values[key];
  };
  if (values.help || !command) console.log(help);
  else if (command === "motion") {
    const { renderMotion } = await import("../src/motion-clip.mjs");
    console.log(JSON.stringify(await renderMotion(file, need("output"))));
  } else if (command === "audio" && file === "generate") {
    if (values["env-file"]) loadEnvFile(values["env-file"]);
    console.log(
      JSON.stringify(
        await generateAudioAsset({
          kind: need("kind"),
          prompt: need("prompt"),
          seconds: Number(need("seconds")),
          output: need("output"),
          key:
            process.env.ELEVENLABS_API_KEY || process.env.VG_ELEVENLABS_API_KEY,
        }),
        null,
        2,
      ),
    );
  } else if (
    command === "desktop" &&
    file === "brief" &&
    positionals.length === 3
  ) {
    console.log(JSON.stringify(await webinarBrief(positionals[2]), null, 2));
  } else if (command === "desktop" && file === "devices") {
    console.log(desktopDevices({ ffmpeg: process.env.VG_FFMPEG || "ffmpeg" }));
  } else if (command === "desktop" && file === "capture")
    console.log(
      JSON.stringify(
        await captureDesktop({
          device: need("device"),
          region: values.region,
          cursor: !values["hide-cursor"],
          output: need("output"),
          events: need("events"),
        }),
        null,
        2,
      ),
    );
  else if (command === "desktop" && file === "mark")
    console.log(
      JSON.stringify(
        await markDesktopEvent(need("events"), need("event"), need("id")),
        null,
        2,
      ),
    );
  else if (command === "desktop" && file === "report")
    console.log(
      JSON.stringify(
        await desktopReport(need("events"), Number(values.threshold ?? 5)),
        null,
        2,
      ),
    );
  else if (
    command === "mockups" &&
    file === "inspect" &&
    positionals.length === 3
  )
    console.log(
      JSON.stringify(
        await resolveMockup(need("mockup-library"), { id: positionals[2] }),
        null,
        2,
      ),
    );
  else if (command === "styles" && file === "list")
    console.log(JSON.stringify(stylePresets, null, 2));
  else if (command === "styles" && file === "plan") {
    if (positionals.length !== 3) throw Error("Supply a plan path.");
    if (values["env-file"]) loadEnvFile(values["env-file"]);
    console.log(
      JSON.stringify(
        await saveStyleProposal(positionals[2], need("output"), {
          prompt: need("prompt"),
          preset: need("style-preset"),
        }),
        null,
        2,
      ),
    );
  } else if (command === "styles" && file === "brief") {
    const preset = need("style-preset");
    if (!Object.hasOwn(stylePresets, preset))
      throw Error("Unknown style preset");
    console.log(
      JSON.stringify(
        {
          preset,
          instructions: stylePresets[preset].description,
          userPrompt: values.prompt || "",
          rules: [
            "Show a real outcome early",
            "Use real product UI for instructional shots",
            "Keep captions concise and inside safe areas",
            "Do not invent product facts",
          ],
        },
        null,
        2,
      ),
    );
  } else if (command === "skill" && file === "path") console.log(skillFile());
  else if (command === "skill" && file === "install")
    console.log((await installSkill(process.cwd())).join("\n"));
  else if (command === "presets" && file === "list")
    console.log(JSON.stringify(presets, null, 2));
  else if (
    command === "music" &&
    file === "generate" &&
    positionals.length === 3
  ) {
    console.log(
      JSON.stringify(
        await synthesizeBed(
          positionals[2],
          Number(values["music-revision"] ?? 1),
          need("output"),
        ),
        null,
        2,
      ),
    );
  } else if (command === "music" && file === "list") {
    if (values["env-file"]) loadEnvFile(values["env-file"]);
    if (values.server || process.env.VIDEO_GUIDES_API_ORIGIN) {
      const api = new GuideJobsClient({
        origin: values.server ?? process.env.VIDEO_GUIDES_API_ORIGIN,
        token: process.env.VIDEO_GUIDES_API_TOKEN,
      });
      console.log(
        JSON.stringify(
          await (
            await api.request(
              "/v1/music" +
                (values.mood ? "?mood=" + encodeURIComponent(values.mood) : ""),
            )
          ).json(),
          null,
          2,
        ),
      );
    } else
      console.log(JSON.stringify({ tracks: musicList(values.mood) }, null, 2));
  } else if (command === "doctor")
    console.log(JSON.stringify(await doctor(), null, 2));
  else if (command === "login" || command === "scenarios") {
    if (values["env-file"]) loadEnvFile(values["env-file"]);
    const options = { ...values, dryRun: values["dry-run"] };
    let result;
    if (command === "login" && positionals.length === 1)
      result = await login(options);
    else if (file === "sync" && positionals.length === 3)
      result = await syncScenarios(positionals[2], options);
    else if (file === "list" && positionals.length === 2)
      result = await listScenarios(options);
    else throw Error(help);
    console.log(JSON.stringify(result, null, 2));
  } else if (command === "jobs") {
    for (const key of Object.keys(values))
      if (
        ![
          "server",
          "env-file",
          "receipt",
          ...(file === "run"
            ? [
                "preset",
                "style",
                "style-preset",
                "fit",
                "music",
                "music-revision",
                "music-volume",
                "focus-x",
                "focus-y",
              ]
            : []),
        ].includes(key)
      )
        throw Error(`Unsupported jobs option: --${key}`);
    if (values["env-file"]) loadEnvFile(values["env-file"]);
    if (
      !["run", "status", "events", "cancel"].includes(file) ||
      (file === "run" ? positionals.length !== 3 : positionals.length !== 2)
    )
      throw Error(help);
    const origin = values.server || process.env.VIDEO_GUIDES_API_ORIGIN;
    const token = process.env.VIDEO_GUIDES_API_TOKEN;
    if (!origin || !token)
      throw Error("Set VIDEO_GUIDES_API_ORIGIN and VIDEO_GUIDES_API_TOKEN.");
    const api = new GuideJobsClient({ origin, token });
    try {
      const result = await runRemoteJob({
        command: file,
        presentationOverrides: {
          ...(values.preset ? { preset: values.preset } : {}),
          ...(values.style ? { style: values.style } : {}),
          ...(values["style-preset"]
            ? { stylePreset: values["style-preset"] }
            : {}),
          ...(values.fit ? { fit: values.fit } : {}),
          ...(values["focus-x"] !== undefined
            ? { focusX: Number(values["focus-x"]) }
            : {}),
          ...(values["focus-y"] !== undefined
            ? { focusY: Number(values["focus-y"]) }
            : {}),
          ...(values.music
            ? {
                music: {
                  id: values.music,
                  revision: Number(values["music-revision"] ?? 1),
                  ...(values["music-volume"] !== undefined
                    ? { gain: Number(values["music-volume"]) }
                    : {}),
                },
              }
            : {}),
        },
        manifestPath: positionals[2],
        statePath: need("receipt"),
        api,
        origin: api.origin,
        log: (line) => console.error(line),
      });
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      if (error instanceof GuideError) throw error;
      throw Error(
        `Remote job failed${error.status ? " (HTTP " + error.status + ")" : ""}. Inspect the receipt and job status before retrying.`,
      );
    }
  } else if (!file || positionals.length !== 2) throw new Error(help);
  else if (command === "publish-fusebase") {
    if (values["env-file"]) loadEnvFile(values["env-file"]);
    console.log(
      JSON.stringify(
        await publishFusebase(file, {
          ...values,
          baseUrl: values["base-url"],
          dryRun: values["dry-run"],
        }),
        null,
        2,
      ),
    );
  } else if (command === "publish")
    console.log(
      JSON.stringify(
        await publishManifest(file, {
          bucket: need("bucket"),
          prefix: values.prefix,
          region:
            values.region ||
            process.env.AWS_REGION ||
            process.env.AWS_DEFAULT_REGION,
          awsProfile: values["aws-profile"],
          baseUrl: values["base-url"],
          origin: values.origin,
          dryRun: values["dry-run"],
          resume: values.resume,
        }),
        null,
        2,
      ),
    );
  else if (command === "catalogue")
    console.log(
      JSON.stringify(
        catalogueEntry(
          JSON.parse(await fs.readFile(file, "utf8")),
          need("base-url"),
        ),
        null,
        2,
      ),
    );
  else if (command === "validate") {
    await validateDocument(file);
    console.log("Plan is valid");
  } else if (command === "brief")
    console.log(
      JSON.stringify(await validateDocument(file, "scenario"), null, 2),
    );
  else if (command === "speech")
    await synthesizeFile(
      JSON.parse(await fs.readFile(file, "utf8")),
      need("output"),
    );
  else if (command === "screenshots")
    console.log(
      JSON.stringify(await buildScreenshotGuide(file, need("output")), null, 2),
    );
  else if (command === "render")
    console.log(
      JSON.stringify(
        await renderPlan(file, need("output"), {
          ...values,
          stylePreset: values["style-preset"],
          musicRevision: values["music-revision"],
          musicVolume: values["music-volume"],
          focusX: values["focus-x"],
          focusY: values["focus-y"],
        }),
        null,
        2,
      ),
    );
  else if (command === "verify")
    console.log(JSON.stringify(await verifyMedia(file), null, 2));
  else if (command === "record")
    console.log(
      JSON.stringify(
        await recordScenario(file, {
          adapter: need("adapter"),
          inputs: need("inputs"),
          outputDirectory: need("output"),
          onProgress: (event) => {
            const stage =
              event.stage ?? event.activeStages?.join(", ") ?? "record";
            const duration = (
              (event.durationMs ?? event.elapsedMs) / 1000
            ).toFixed(1);
            console.error(
              `[record ${event.event}] ${stage} ${duration}s${event.status ? ` ${event.status}` : ""}`,
            );
          },
        }),
        null,
        2,
      ),
    );
  else throw new Error(`Unknown command: ${command}\n${help}`);
} catch (error) {
  if (error.result) console.error(JSON.stringify(error.result, null, 2));
  console.error(error.message);
  process.exitCode = 1;
}
