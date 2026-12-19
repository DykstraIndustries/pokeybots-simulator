import { describe, expect, it } from "vitest";
import { hintForCursorWord, wordAtCursor } from "../src/ui/sandboxHints";
import { generateAutonomousCpp, makeVisualStep } from "../src/auto/visual";

describe("sandbox hints", () => {
  it("finds the keyword under the cursor", () => {
    const src = "if (s.since_ms < 1000) c.park_arm = true;";
    expect(wordAtCursor(src, src.indexOf("since_ms") + 2)).toBe("since_ms");
    expect(hintForCursorWord("since_ms")?.title).toBe("s.since_ms");
    expect(hintForCursorWord("park_arm")?.title).toBe("c.park_arm");
    expect(hintForCursorWord("BS_CUT")?.title).toBe("s.batt / BS_CUT");
    expect(hintForCursorWord("nope")).toBeNull();
  });

  it("writes independent left and right speeds from a visual step", () => {
    const step = makeVisualStep("arc", 800);
    step.left = 500;
    step.right = 200;
    const generated = generateAutonomousCpp([step]);
    expect(generated).toContain("c.left = 500;");
    expect(generated).toContain("c.right = 200;");
  });
});
