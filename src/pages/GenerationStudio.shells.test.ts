import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The v2 studio shell was deleted on 2026-12-07 and rebuilt the same day. It had to go the
 * first time for one reason: it was a parallel 319-line re-implementation that held only a
 * SUBSET of the controls (references 1 use vs 13, duration 1 vs 10, @elements 0 vs 4,
 * sound 0 vs 2, Recreate 0 vs 1). Kade hit the gap the morning it was promoted to default:
 * "u removed so many features like the add references, recreate, u cant even click on stuff
 * now."
 *
 * The rebuild makes v2 a LAYOUT over `controlStack` — the identical constant the classic
 * rail renders — so parity is structural rather than maintained by hand. These tests exist
 * to keep it that way. They read the source rather than render, because what they are
 * guarding is the SHAPE of the file: the moment someone adds a control to one shell inline,
 * the two can diverge again silently, and nothing about a rendered snapshot would catch it.
 */
const SOURCE = readFileSync(join(__dirname, "GenerationStudio.tsx"), "utf8");

describe("GenerationStudio shells share one set of controls", () => {
  it("defines the control stack exactly once", () => {
    const definitions = SOURCE.match(/^ {2}const controlStack = \(/gm) ?? [];
    expect(definitions).toHaveLength(1);
  });

  it("renders that same control stack in both shells", () => {
    // One in the v2 composer, one in the classic left rail. Two is the whole invariant:
    // fewer means a shell is missing the controls, more means a third shell appeared.
    expect(SOURCE.match(/\{controlStack\}/g) ?? []).toHaveLength(2);
  });

  it("keeps the v2 shell free of its own control implementations", () => {
    const start = SOURCE.indexOf('if (variant === "v2") {');
    expect(start).toBeGreaterThan(-1);
    const v2 = SOURCE.slice(start, SOURCE.indexOf("\n  return (\n    <Shell>", start));

    // These are the controls v2 silently dropped last time. None of them may be rebuilt
    // inside the v2 branch — it must get them by rendering controlStack.
    for (const owned of [
      "MODEL_GROUPS", // the engine picker
      "ASPECT_OPTIONS", // the format menu
      "setQuality", // the quality chips
      "setBatchSize", // batch size — every step is a separate charge
      "addFiles", // add reference
      "setGenerateAudio", // sound
      "setDuration", // motion length
    ]) {
      expect(v2, `v2 re-implements ${owned} instead of using controlStack`).not.toContain(owned);
    }
  });

  it("quotes the price from one variable in both shells", () => {
    // Two Generate buttons exist on purpose (full-width in the rail, inline in the v2 bar),
    // but a batch is real money: both must read the same clamped figure and call the same
    // handler. See src/lib/studio/batchCost.ts for why the arithmetic lives in one place.
    const commits = SOURCE.match(/creditAction\.commit\(buttonCredits, handleGenerate\)/g) ?? [];
    expect(commits).toHaveLength(2);
    expect(SOURCE).not.toMatch(/creditAction\.commit\((?!buttonCredits, handleGenerate\))/);
  });
});
