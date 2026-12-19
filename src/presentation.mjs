export const stylePresets = Object.freeze({
  "desktop-guide": {
    label: "Desktop guide",
    accent: "0xB6FF57",
    captionSize: 52,
    description:
      "Full desktop recording, a fixed headline and captions in a vertical frame.",
  },
  "social-native": {
    label: "Social native",
    accent: "0xB6FF57",
    captionSize: 54,
    description: "Fast product-first tutorial with clear semantic captions.",
  },
  "creator-clean": {
    label: "Creator clean",
    accent: "0x76D7FF",
    captionSize: 46,
    description: "Calm creator-led walkthrough with concise captions.",
  },
  "bold-hook": {
    label: "Bold hook",
    accent: "0xFFCC4D",
    captionSize: 60,
    description: "Strong opening, high-contrast type and an explicit payoff.",
  },
});

export const presets = Object.freeze({
  legacy: {
    width: 1440,
    height: 960,
    fps: 25,
    safeTop: 0.06,
    safeBottom: 0.06,
  },
  landscape: {
    width: 1920,
    height: 1080,
    fps: 30,
    safeTop: 0.06,
    safeBottom: 0.1,
  },
  "vertical-short": {
    width: 1080,
    height: 1920,
    fps: 30,
    safeTop: 0.1,
    safeBottom: 0.2,
  },
  shorts: { width: 1080, height: 1920, fps: 30, safeTop: 0.1, safeBottom: 0.2 },
  tiktok: {
    width: 1080,
    height: 1920,
    fps: 30,
    safeTop: 0.12,
    safeBottom: 0.22,
  },
  reels: {
    width: 1080,
    height: 1920,
    fps: 30,
    safeTop: 0.12,
    safeBottom: 0.22,
  },
  square: {
    width: 1080,
    height: 1080,
    fps: 30,
    safeTop: 0.08,
    safeBottom: 0.14,
  },
});
export function presentation(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected presentation options");
  const allowed = [
    "preset",
    "style",
    "fit",
    "focusX",
    "focusY",
    "music",
    "stylePreset",
  ];
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      throw Error("Unknown presentation option: " + key);
  const result = {
    preset: "legacy",
    style: "guide",
    fit: "contain",
    focusX: 0.5,
    focusY: 0.5,
    ...value,
  };
  if (
    typeof result.preset !== "string" ||
    !Object.hasOwn(presets, result.preset)
  )
    throw Error("Unknown video preset");
  if (
    !["guide", "social"].includes(result.style) ||
    !["contain", "cover"].includes(result.fit)
  )
    throw Error("Invalid style or fit");
  for (const key of ["focusX", "focusY"])
    if (!Number.isFinite(result[key]) || result[key] < 0 || result[key] > 1)
      throw Error("Focus must be between 0 and 1");
  if (
    result.stylePreset !== undefined &&
    (typeof result.stylePreset !== "string" ||
      !Object.hasOwn(stylePresets, result.stylePreset) ||
      result.style !== "social")
  )
    throw Error("A known style preset requires social style");
  if (result.music !== undefined) {
    const m = result.music;
    if (
      !m ||
      typeof m !== "object" ||
      Array.isArray(m) ||
      Object.keys(m).some(
        (k) => !["id", "revision", "gain", "duck"].includes(k),
      ) ||
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(m.id ?? "") ||
      !Number.isInteger(m.revision) ||
      m.revision < 1 ||
      (m.gain !== undefined &&
        (!Number.isFinite(m.gain) || m.gain < 0 || m.gain > 0.5)) ||
      (m.duck !== undefined && typeof m.duck !== "boolean")
    )
      throw Error("Pin a valid music ID/revision; gain must be 0–0.5");
    result.music = { gain: 0.14, duck: true, ...m };
  }
  return result;
}

/** Validate bounded scene animation supplied to the renderer or server. */
export function sceneMotion(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid scene motion");
  if (
    Object.keys(value).some(
      (k) =>
        !["transition", "transitionDuration", "rotation", "zoom"].includes(k),
    )
  )
    throw Error("Unknown scene motion option");
  if (
    value.transition !== undefined &&
    !["none", "slide-left", "slide-right"].includes(value.transition)
  )
    throw Error("Invalid scene transition");
  for (const [key, min, max] of [
    ["transitionDuration", 0.15, 1.5],
    ["rotation", 0, 0.2],
  ])
    if (
      value[key] !== undefined &&
      (!Number.isFinite(value[key]) || value[key] < min || value[key] > max)
    )
      throw Error(`Invalid motion ${key}`);
  if (value.zoom !== undefined) {
    const z = value.zoom;
    if (
      !z ||
      typeof z !== "object" ||
      Array.isArray(z) ||
      Object.keys(z).some(
        (k) => !["x", "y", "scale", "start", "duration"].includes(k),
      )
    )
      throw Error("Invalid scene zoom");
    for (const [key, min, max] of [
      ["x", 0, 1],
      ["y", 0, 1],
      ["scale", 1, 2],
      ["start", 0, 1800],
      ["duration", 0.25, 30],
    ])
      if (!Number.isFinite(z[key]) || z[key] < min || z[key] > max)
        throw Error(`Invalid zoom ${key}`);
  }
  return structuredClone(value);
}
