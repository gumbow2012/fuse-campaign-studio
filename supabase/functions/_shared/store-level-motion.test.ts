import { describe, expect, it } from "vitest";
import { composeMotionPrompt, motionSlotPrompt, parseMotionSlots } from "./store-level-shots.ts";

describe("Store Level: PS2 motion direction", () => {
  it("never asks for the smooth cinematic motion that broke the first clips", () => {
    const p = composeMotionPrompt({ camera: "dolly_in", subject: "walks toward the door", ambient: "traffic passes" });
    for (const banned of [/animate smoothly/i, /motion blur/i, /depth of field/i, /handheld/i]) {
      expect(p.replace(/No motion blur, no depth of field, no lens flare, no handheld shake, no rack focus\./, ""))
        .not.toMatch(banned);
    }
    expect(p).toMatch(/PLANT on the ground/);
    expect(p).toMatch(/never slides, floats or glides/);
    expect(p).toMatch(/looping walk cycle/);
  });

  it("keeps the PS2 law even when the model returns garbage", () => {
    for (const junk of ["", "not json", "```json\n{}\n```", '{"camera":"crane_swoop"}']) {
      const slots = parseMotionSlots(junk);
      expect(slots.camera).toBe("locked"); // never an invented camera
      expect(composeMotionPrompt(slots)).toMatch(/PlayStation 2 era game/);
    }
  });

  it("accepts only sanctioned cameras, and takes the model's wording when sane", () => {
    const ok = parseMotionSlots('{"camera":"orbit","subject":"turns to face the mirror","ambient":"nothing else moves"}');
    expect(ok.camera).toBe("orbit");
    expect(ok.subject).toBe("turns to face the mirror");
    // A 300-char ramble is not a clause; fall back rather than paste it into the sentence.
    const rant = parseMotionSlots(JSON.stringify({ camera: "locked", subject: "x".repeat(300), ambient: "y" }));
    expect(rant.subject).not.toMatch(/x{300}/);
  });

  it("tells the model the shot's beat and the closed camera list", () => {
    const q = motionSlotPrompt("Hero product pickup");
    expect(q).toMatch(/Hero product pickup/);
    for (const c of ["locked", "dolly_in", "dolly_side", "orbit", "follow"]) expect(q).toMatch(c);
    expect(q).toMatch(/Never say he glides, floats, drifts or slides/);
  });
});
