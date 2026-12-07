/**
 * The batch money path.
 *
 * Batch size multiplies what one click costs. The failure these guard against is
 * a quote that disagrees with the charge: the user is shown the price of 1 and
 * billed for 4, or quoted 12 runs when the loop only performs 8.
 */
import { describe, expect, it } from "vitest";
import { MAX_BATCH_SIZE, batchTotal, clampBatch } from "@/lib/studio/batchCost";

describe("clampBatch", () => {
  it("never returns less than one run", () => {
    for (const input of [0, -1, -99, 0.4]) expect(clampBatch(input)).toBe(1);
  });

  it("never exceeds the ceiling", () => {
    expect(clampBatch(MAX_BATCH_SIZE)).toBe(MAX_BATCH_SIZE);
    expect(clampBatch(MAX_BATCH_SIZE + 1)).toBe(MAX_BATCH_SIZE);
    expect(clampBatch(10_000)).toBe(MAX_BATCH_SIZE);
  });

  it("survives NaN rather than poisoning a price", () => {
    expect(clampBatch(Number.NaN)).toBe(1);
    expect(clampBatch(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("batchTotal", () => {
  it("multiplies the per-generation figure by the run count", () => {
    expect(batchTotal(3, 1)).toBe(3);
    expect(batchTotal(3, 4)).toBe(12);
    expect(batchTotal(0.27, 4)).toBeCloseTo(1.08, 10);
  });

  it("quotes the clamped count, never the requested one", () => {
    // The loop runs MAX_BATCH_SIZE times, so the price must say MAX_BATCH_SIZE.
    expect(batchTotal(3, 99)).toBe(3 * MAX_BATCH_SIZE);
    expect(batchTotal(3, 0)).toBe(3);
  });

  it("keeps an unknown unit price unknown instead of showing free", () => {
    expect(batchTotal(null, 4)).toBeNull();
  });

  it("treats a genuinely free unit as free, not unknown", () => {
    // Privileged accounts quote 0. That is a real 0 and must not become null.
    expect(batchTotal(0, 4)).toBe(0);
  });

  it("agrees with the count the generate loop will use", () => {
    for (const requested of [1, 2, 4, 8, 12]) {
      expect(batchTotal(5, requested)).toBe(5 * clampBatch(requested));
    }
  });
});
