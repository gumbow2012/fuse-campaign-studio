import { describe, expect, it } from "vitest";
import { claimHeld, decideAfterVerdict, parseQaVerdict, qaKeys } from "./qa-claim";

const keys = qaKeys("store_level");
const base = { previous: {}, claimed: {}, keys, requestId: "req-1", maxRetries: 4, label: "Shot 04a" };

describe("qa verdict parsing", () => {
  it("accepts a fenced json reply", () => {
    expect(parseQaVerdict('```json\n{"pass":true,"correction":""}\n```')).toEqual({ pass: true, correction: "" });
  });

  it("rejects the wrong shape rather than guessing", () => {
    expect(() => parseQaVerdict('{"pass":"yes","correction":""}')).toThrow(/invalid JSON/);
    expect(() => parseQaVerdict('{"correction":"x"}')).toThrow(/invalid JSON/);
    expect(() => parseQaVerdict("not json")).toThrow();
  });

  it("caps a runaway correction", () => {
    expect(parseQaVerdict(JSON.stringify({ pass: false, correction: "x".repeat(5000) })).correction).toHaveLength(1000);
  });
});

describe("single-flight claim", () => {
  it("stands down while another worker's claim is warm", () => {
    expect(claimHeld({ [keys.claim]: "c", [keys.claimedAt]: 1_000 }, keys, 1_000 + 60_000)).toBe(true);
  });

  it("takes over once the claim has expired", () => {
    expect(claimHeld({ [keys.claim]: "c", [keys.claimedAt]: 1_000 }, keys, 1_000 + 200_000)).toBe(false);
  });

  it("proceeds when there is no claim, or the timestamp is junk", () => {
    expect(claimHeld({}, keys, 5_000)).toBe(false);
    expect(claimHeld({ [keys.claim]: "c", [keys.claimedAt]: "nonsense" }, keys, 5_000)).toBe(false);
  });
});

describe("verdict decisions", () => {
  it("passes a clean frame and releases the claim", () => {
    const d = decideAfterVerdict({ ...base, verdict: { pass: true, correction: "" } });
    expect(d.action).toBe("pass");
    expect(d.payload[keys.claim]).toBeNull();
  });

  it("retries a bad frame and banks the correction", () => {
    const d = decideAfterVerdict({ ...base, verdict: { pass: false, correction: "hat is floating" } });
    expect(d.action).toBe("retry");
    expect(d.payload[keys.retries]).toBe(1);
    expect(d.payload[keys.corrections]).toEqual(["hat is floating"]);
  });

  it("never drops an earlier correction when a later one arrives", () => {
    const d = decideAfterVerdict({
      ...base,
      previous: { [keys.retries]: 1, [keys.corrections]: ["hat is floating"] },
      verdict: { pass: false, correction: "wrong room" },
    });
    expect(d.payload[keys.corrections]).toEqual(["hat is floating", "wrong room"]);
    expect(d.payload[keys.retries]).toBe(2);
  });

  it("records the superseded request so a late worker cannot spend the retry", () => {
    const d = decideAfterVerdict({
      ...base,
      previous: { superseded_request_ids: ["req-0"] },
      verdict: { pass: false, correction: "x" },
    });
    expect(d.payload.superseded_request_ids).toEqual(["req-0", "req-1"]);
  });

  it("gives up at the retry ceiling instead of burning credits forever", () => {
    const d = decideAfterVerdict({
      ...base,
      previous: { [keys.retries]: 4 },
      verdict: { pass: false, correction: "still wrong" },
    });
    expect(d.action).toBe("fail");
    if (d.action === "fail") expect(d.reason).toContain("Shot 04a");
  });

  it("keeps recipes in separate payload namespaces", () => {
    expect(qaKeys("store_level").claim).not.toBe(qaKeys("brand_drop").claim);
  });
});
