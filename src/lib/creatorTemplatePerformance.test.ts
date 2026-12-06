import { describe, expect, it } from "vitest";
import { ownedTemplatePerformance } from "./creatorTemplatePerformance";
import type { CreatorTemplate } from "@/services/creatorDashboard";

const template: CreatorTemplate = {
  id: "owned", name: "Hat Film", description: null, preview_url: null,
  created_at: null, updated_at: null, review_status: "approved",
};
const row = { template_id: "owned", name: "Hat Film", runs: 42, successfulRuns: 38, lastRunAt: "2026-12-05T12:00:00Z" };

describe("owner-only template performance", () => {
  it("only displays templates from the own portfolio, never another creator's analytics", () => {
    const result = ownedTemplatePerformance([template], [row, { ...row, template_id: "other", runs: 999 }]);
    expect(result.map((item) => item.template.id)).toEqual(["owned"]);
    expect(result[0].totalUses).toBe(42);
  });
  it("surfaces the existing counts and timestamp without money or trend calculations", () => {
    expect(ownedTemplatePerformance([template], [row])[0]).toEqual({
      template, totalUses: 42, successfulUses: 38, lastUsedAt: "2026-12-05T12:00:00Z",
    });
  });
  it("preserves an explicit backend zero", () => {
    expect(ownedTemplatePerformance([template], [{ ...row, runs: 0, successfulRuns: 0 }])[0].totalUses).toBe(0);
  });
  it("does not turn missing analytics into zero uses", () => {
    expect(ownedTemplatePerformance([template], null)[0].totalUses).toBeNull();
    expect(ownedTemplatePerformance([template], [])[0].successfulUses).toBeNull();
  });
  it("rejects invalid counts and timestamps rather than displaying invented values", () => {
    expect(ownedTemplatePerformance([template], [{ ...row, runs: -1, successfulRuns: NaN, lastRunAt: "invalid" }])[0]).toEqual({
      template, totalUses: null, successfulUses: null, lastUsedAt: null,
    });
  });
  it("has no performance cards for an empty owned portfolio", () => {
    expect(ownedTemplatePerformance([], [row])).toEqual([]);
  });
});