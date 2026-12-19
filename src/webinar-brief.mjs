import { validateDocument } from "./index.mjs";

// This is an operator checklist, not an executable browser automation plan.
export async function webinarBrief(file) {
  const scenario = await validateDocument(file, "scenario");
  const seen = new Set();
  const steps = scenario.steps.map((step, i) => {
    const cue = step.webinar;
    if (!cue || !["presentation", "product"].includes(cue.surface))
      throw Error(
        `Step ${step.id}: webinar.surface must be presentation or product`,
      );
    if (
      cue.surface === "presentation" &&
      (typeof cue.slide !== "string" || !cue.slide.trim())
    )
      throw Error(`Step ${step.id}: presentation steps require a slide label`);
    if (cue.surface === "product" && cue.slide !== undefined)
      throw Error(`Step ${step.id}: product steps cannot declare a slide`);
    seen.add(cue.surface);
    return {
      number: i + 1,
      id: step.id,
      chapterId: step.chapterId,
      surface: cue.surface,
      ...(cue.slide ? { slide: cue.slide } : {}),
      action: step.action,
      expected: step.expected,
      narration: step.narration,
    };
  });
  if (seen.size !== 2)
    throw Error(
      "A presentation webinar requires both presentation and product steps",
    );
  return {
    mode: "presentation-and-product",
    title: scenario.title,
    scenarioId: scenario.id,
    execution: "manual-desktop-agent",
    verified: false,
    steps,
  };
}
