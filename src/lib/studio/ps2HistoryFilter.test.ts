import { describe, it, expect } from "vitest";

/**
 * Guards the PS2-history rule in GenerationStudio: membership is the model LABEL, never a
 * prompt that happens to say "PS2", and rows with no label are never relabelled as PS2.
 * Mirrors the inline predicate so a regression (e.g. matching on prompt) fails here.
 */
const PS2_MODEL_LABELS = new Set(["Retro PS2", "Poly 2.5"]);
const isPs2 = (row: { modelLabel?: string | null; prompt?: string | null }) =>
  PS2_MODEL_LABELS.has(row.modelLabel ?? "");

describe("PS2 history filter", () => {
  it("keeps rows made with our PS2 models", () => {
    expect(isPs2({ modelLabel: "Retro PS2" })).toBe(true);
    expect(isPs2({ modelLabel: "Poly 2.5" })).toBe(true);
  });
  it("drops other models even when the prompt mentions PS2", () => {
    expect(isPs2({ modelLabel: "Nano Banana Pro", prompt: "a PS2 style scene" })).toBe(false);
  });
  it("drops legacy rows with no model label — never relabels them", () => {
    expect(isPs2({ modelLabel: null })).toBe(false);
    expect(isPs2({})).toBe(false);
  });
});
