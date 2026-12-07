/**
 * The uuid guard on template_performance reads.
 *
 * template_performance.template_id is a uuid column, but every caller hands these
 * functions ApiTemplate.id, which fuseApi sets to the template NAME. PostgREST
 * answered with 400 "invalid input syntax for type uuid" on every home and studio
 * page load, and the surrounding catch swallowed it, so a permanently broken
 * request was invisible. These pin the guard: a name never reaches the table.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const inSpy = vi.fn();
const eqSpy = vi.fn();

vi.mock("@/services/looseTable", () => ({
  looseTable: () => ({
    select: () => ({
      in: (...args: unknown[]) => {
        inSpy(...args);
        return Promise.resolve({ data: [], error: null });
      },
      eq: (...args: unknown[]) => {
        eqSpy(...args);
        return Promise.resolve({ data: [], error: null });
      },
    }),
  }),
}));

import { loadTemplatePerformance, loadTemplatePerformanceRows } from "@/services/templatePerformance";

const UUID = "6ba5cf64-a5f0-449f-a03b-42483295193e";

beforeEach(() => {
  inSpy.mockClear();
  eqSpy.mockClear();
});

describe("loadTemplatePerformance", () => {
  it("never sends a template name to a uuid column", async () => {
    // These are real ApiTemplate.id values from the live catalog.
    await expect(loadTemplatePerformance(["GRILLZZZZ", "Airport Tray Video", "DESERT"]))
      .resolves.toEqual({});
    expect(inSpy).not.toHaveBeenCalled();
  });

  it("still queries when given real uuids", async () => {
    await loadTemplatePerformance([UUID]);
    expect(inSpy).toHaveBeenCalledWith("template_id", [UUID]);
  });

  it("drops only the non-uuid ids from a mixed list", async () => {
    await loadTemplatePerformance([UUID, "DESERT"]);
    expect(inSpy).toHaveBeenCalledWith("template_id", [UUID]);
  });
});

describe("loadTemplatePerformanceRows", () => {
  it("never sends a template name to a uuid column", async () => {
    await expect(loadTemplatePerformanceRows("GRILLZZZZ")).resolves.toEqual([]);
    expect(eqSpy).not.toHaveBeenCalled();
  });

  it("still queries for a real uuid", async () => {
    await loadTemplatePerformanceRows(UUID);
    expect(eqSpy).toHaveBeenCalledWith("template_id", UUID);
  });
});
