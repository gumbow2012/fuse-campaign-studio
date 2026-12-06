import { describe, expect, it } from "vitest";
import { templateDiscoveryBadge, TEMPLATE_NEW_WINDOW_DAYS } from "./templateDiscoveryBadge";

const now = Date.parse("2026-12-06T07:59:00Z");
const day = 24 * 60 * 60 * 1000;
const dateAtAge = (age: number) => ({ created_at: new Date(now - age).toISOString() });

describe("template discovery badge", () => {
  it("uses a 14-day window for recent templates", () => {
    expect(TEMPLATE_NEW_WINDOW_DAYS).toBe(14);
    expect(templateDiscoveryBadge(dateAtAge(13 * day), now)).toBe("new");
  });

  it("includes the exact 14-day boundary but not older templates", () => {
    expect(templateDiscoveryBadge(dateAtAge(14 * day), now)).toBe("new");
    expect(templateDiscoveryBadge(dateAtAge(14 * day + 1), now)).toBeNull();
  });

  it("does not label future dates as new", () => {
    expect(templateDiscoveryBadge(dateAtAge(-1), now)).toBeNull();
  });

  it("does not fabricate a signal for missing or unreadable dates", () => {
    for (const template of [{}, { created_at: null }, { created_at: "" }, { created_at: "invalid" }]) {
      expect(templateDiscoveryBadge(template, now)).toBeNull();
    }
  });

  it("does not treat tags or review status as popularity signals", () => {
    const template = { created_at: "2026-01-01T00:00:00Z", tags: ["trending", "featured"], review_status: "Approved" };
    expect(templateDiscoveryBadge(template, now)).toBeNull();
  });
});