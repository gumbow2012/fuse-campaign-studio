/**
 * REGRESSION — an authenticated user must NEVER be routed to the
 * account-creation UI. The only path back to /auth is an explicit sign-out.
 */
import { describe, expect, it } from "vitest";
import { buildRetroEntryHref, readRetroEntryPrompt, RETRO_PROMPT_MAX_LENGTH } from "@/lib/retroEntry";
import { resolveIntentDestination, sanitizeReturnTo, DEFAULT_AUTH_DESTINATION } from "@/lib/pendingAuthIntent";
import {
  normalizeOfferState,
  offerDecisionPending,
  hasActivePaidSubscription,
} from "@/lib/onboardingPlanOffer";

describe("post-auth destination", () => {
  it("never resolves to the auth page", () => {
    for (const returnTo of ["/auth", "/auth?mode=signup", "/auth/callback"]) {
      expect(resolveIntentDestination({ returnTo })).toBe(DEFAULT_AUTH_DESTINATION);
    }
  });

  it("keeps a legitimate internal destination", () => {
    expect(resolveIntentDestination({ returnTo: "/app/templates?template=x" })).toBe(
      "/app/templates?template=x",
    );
    expect(resolveIntentDestination({ templateId: "abc" })).toBe("/app/templates?template=abc");
    expect(resolveIntentDestination({})).toBe(DEFAULT_AUTH_DESTINATION);
  });

  it("keeps the full PS2 prompt through signup, including encoded characters", () => {
    const prompt = "夜 🌙 & #? % ".repeat(80).slice(0, RETRO_PROMPT_MAX_LENGTH).trim();
    const signup = new URL(buildRetroEntryHref(prompt, false), "https://fuse-us.com");
    const returnTo = signup.searchParams.get("returnTo");
    expect(signup.searchParams.get("mode")).toBe("signup");
    expect(returnTo).toBe(buildRetroEntryHref(prompt, true));
    expect(returnTo!.length).toBeGreaterThan(512);
    expect(readRetroEntryPrompt(sanitizeReturnTo(returnTo))).toBe(prompt);
  });

  it("limits the long return target exception to bounded PS2 prompts", () => {
    const largeValue = "x".repeat(RETRO_PROMPT_MAX_LENGTH + 1);
    expect(sanitizeReturnTo(`/app/lab/retro?prompt=${largeValue}`)).toBeUndefined();
    expect(sanitizeReturnTo(`/app/lab/retro?other=${largeValue}`)).toBeUndefined();
    expect(sanitizeReturnTo(`/app/lab/retro-extra?prompt=${largeValue}`)).toBeUndefined();
    expect(sanitizeReturnTo(`/app/lab/retro?prompt=${largeValue.slice(1)}&other=1`)).toBeUndefined();
  });

  it("rejects external return targets", () => {
    expect(sanitizeReturnTo("https://evil.example.com")).toBeFalsy();
    expect(sanitizeReturnTo("//evil.example.com")).toBeFalsy();
  });
});

describe("onboarding plan offer decision", () => {
  it("shows only for an explicitly undecided account", () => {
    expect(offerDecisionPending(normalizeOfferState(null))).toBe(true);
    expect(offerDecisionPending(normalizeOfferState("unseen"))).toBe(true);
    // "shown" is terminal for rendering — the modal must never re-pop on a
    // reload or route change once it has been displayed once.
    expect(offerDecisionPending(normalizeOfferState("shown"))).toBe(false);
    for (const decided of ["free", "starter", "capsule", "dismissed"]) {
      expect(offerDecisionPending(normalizeOfferState(decided))).toBe(false);
    }
  });

  it("treats unknown/missing state as undecided but never crashes", () => {
    expect(normalizeOfferState(undefined)).toBe("unseen");
    expect(normalizeOfferState("garbage")).toBe("unseen");
  });

  it("never offers onboarding upgrades to paid members", () => {
    expect(hasActivePaidSubscription("starter", "active")).toBe(true);
    expect(hasActivePaidSubscription("free", null)).toBe(false);
  });
});
