import test from "node:test";
import assert from "node:assert/strict";
import { validateStyle } from "../config.mjs";
test("graphics reject out-of-time, offscreen and caption-overlapping callouts", () => {
  const box = { start: 0, duration: 1, x: 5, y: 10, width: 20, height: 20 };
  assert.equal(validateStyle({ callouts: [box] }, 2).callouts.length, 1);
  for (const change of [
    { start: 2 },
    { y: 80 },
    { x: 95 },
    { duration: -1 },
    { x: NaN },
  ])
    assert.throws(() =>
      validateStyle({ callouts: [{ ...box, ...change }] }, 2),
    );
  assert.throws(() => validateStyle({ accent: "url(secret)" }, 2));
  assert.throws(() => validateStyle({ code: "execute()" }, 2));
});
