export function validateStyle(style, duration) {
  const allowed = new Set(["accent", "callouts"]);
  if (
    !style ||
    typeof style !== "object" ||
    Array.isArray(style) ||
    Object.keys(style).some((key) => !allowed.has(key))
  )
    throw new Error("Style accepts only accent and callouts");
  const accent = style.accent ?? "#65c49a";
  if (!/^#[0-9a-f]{6}$/i.test(accent))
    throw new Error("accent must be a hex color");
  const callouts = style.callouts ?? [];
  if (!Array.isArray(callouts) || callouts.length > 100)
    throw new Error("Expected at most 100 callouts");
  for (const item of callouts) {
    if (
      !item ||
      Object.keys(item).some(
        (key) =>
          !["start", "duration", "x", "y", "width", "height"].includes(key),
      ) ||
      !["start", "duration", "x", "y", "width", "height"].every((key) =>
        Number.isFinite(item[key]),
      ) ||
      item.start < 0 ||
      item.duration <= 0 ||
      item.start + item.duration > duration + 0.001 ||
      item.x < 0 ||
      item.y < 0 ||
      item.width <= 0 ||
      item.height <= 0 ||
      item.x + item.width > 100 ||
      item.y + item.height > 85
    )
      throw new Error(
        "Invalid callout: use seconds and percentage bounds above the caption zone",
      );
  }
  return { accent, callouts };
}
