/**
 * Generic single-flight QA bookkeeping for graph recipes.
 *
 * Many workers can reach the same completed step at once (every fal webhook,
 * the UI-polled reconciler, a resume hand-off), each holding a stale snapshot.
 * Exactly one of them may spend money on a retry. The claim is a compare-and-set
 * on the step's own payload; this module owns the DECISION half of that so it can
 * be tested without a database.
 *
 * `brand-drop-qa.ts` predates this and still carries its own copy. Fold it in
 * when something else already forces that file to redeploy — not before, because
 * touching it redeploys ten live functions.
 */

export type QaVerdict = { pass: boolean; correction: string };

export type QaKeys = ReturnType<typeof qaKeys>;

export const qaKeys = (prefix: string) => ({
  claim: prefix + "_qa_claim",
  claimedAt: prefix + "_qa_claimed_at",
  verdict: prefix + "_qa",
  retries: prefix + "_qa_retries",
  corrections: prefix + "_corrections",
  superseded: "superseded_request_ids",
});

/** The model's reply is untrusted: shape it or throw. */
export function parseQaVerdict(text: string, maxCorrection = 1000): QaVerdict {
  const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  if (typeof value?.pass !== "boolean" || typeof value?.correction !== "string") {
    throw new Error("The frame check returned invalid JSON.");
  }
  return { pass: value.pass, correction: value.correction.slice(0, maxCorrection) };
}

/** True while another worker's claim is still warm, so this one must stand down. */
export function claimHeld(
  previous: Record<string, unknown>,
  keys: QaKeys,
  nowMs: number,
  ttlMs = 180_000,
): boolean {
  if (!previous[keys.claim]) return false;
  const claimedAt = Number(previous[keys.claimedAt]);
  return Number.isFinite(claimedAt) && nowMs - claimedAt < ttlMs;
}

export type QaDecision =
  | { action: "pass"; payload: Record<string, unknown> }
  | { action: "retry"; payload: Record<string, unknown>; corrections: string[] }
  | { action: "fail"; payload: Record<string, unknown>; reason: string };

/**
 * What to do with a verdict. Corrections accumulate so a later retry cannot
 * undo an earlier fix, and the superseded request id is recorded so a stale
 * worker arriving late cannot spend the frame's remaining retries.
 */
export function decideAfterVerdict(args: {
  previous: Record<string, unknown>;
  claimed: Record<string, unknown>;
  keys: QaKeys;
  verdict: QaVerdict;
  requestId: string;
  maxRetries: number;
  label: string;
}): QaDecision {
  const { previous, claimed, keys, verdict, requestId, maxRetries, label } = args;
  const retries = Number(previous[keys.retries] ?? 0) || 0;
  const settled = { ...claimed, [keys.verdict]: verdict, [keys.retries]: retries, [keys.claim]: null };
  if (verdict.pass) return { action: "pass", payload: settled };
  if (retries >= maxRetries) {
    return {
      action: "fail",
      payload: settled,
      reason: label + " did not pass the brand and style check after automatic corrections: " + verdict.correction,
    };
  }
  const corrections = [
    ...(Array.isArray(previous[keys.corrections]) ? (previous[keys.corrections] as unknown[]) : []),
    verdict.correction,
  ].filter((x): x is string => typeof x === "string" && x.length > 0);
  const superseded = Array.isArray(previous[keys.superseded]) ? (previous[keys.superseded] as unknown[]) : [];
  return {
    action: "retry",
    corrections,
    payload: {
      ...settled,
      [keys.retries]: retries + 1,
      [keys.corrections]: corrections,
      [keys.superseded]: [...superseded, requestId],
    },
  };
}
