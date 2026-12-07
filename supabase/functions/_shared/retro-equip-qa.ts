/**
 * Retro Outfit Equip — lettering check.
 *
 * Image models misspell product wording and they do it often: of the first two live runs, one
 * turned "REAL INTELLIGENT VALUABLE HUMANS" into "HUMAAS" and the other turned "GOLFEROS
 * ANONIMOS" into "GUEROS ANONIMOS". Both would have shipped to a client as finished art.
 *
 * So after a product shot renders, Gemini reads the wording off the supplied product photo and
 * off the render and compares them character for character. A mismatch sends the step back for
 * ONE resubmit carrying the exact strings; a second miss is let through and flagged, because a
 * loop here spends real money per attempt.
 *
 * Never fails a shot on doubt: a missing key, a network error, bad JSON or low confidence all
 * return "pass". This gate exists to catch a misspelling, not to invent new ways for a run to die.
 */
import { ask } from "./hat-film-qa-gemini.ts";
import type { AdminClient } from "./supabase-admin.ts";

/** Resubmits per shot for misspelled wording. One: each attempt is a paid image. */
export const RETRO_LETTERING_RETRIES = 1;

const SCHEMA = {
  type: "object",
  properties: {
    reference_wording: { type: "array", items: { type: "string" } },
    render_wording: { type: "array", items: { type: "string" } },
    matches: { type: "boolean" },
    confident: { type: "boolean" },
    note: { type: "string" },
  },
  required: ["reference_wording", "render_wording", "matches", "confident"],
} as const;

const PROMPT = [
  "Image 1 is a product photograph. Image 2 is a stylised low-poly render of that same product.",
  "List every piece of readable wording printed, embroidered or woven on the product in image 1, exactly as spelled, one entry per distinct piece of text. Ignore size tags, care labels, wording that belongs to the photo studio rather than the product, and anything you cannot read with certainty.",
  "Then list every piece of readable wording on the product in image 2 the same way.",
  "Set matches to true only if every word you listed from image 1 that is legible in image 2 is spelled identically there. Wording that is simply not visible in image 2, or too small to read, does not make it false — only a word that is present and spelled differently does.",
  "Set confident to false if either image is too unclear to judge.",
].join(" ");

type Verdict = {
  reference_wording?: unknown;
  render_wording?: unknown;
  matches?: unknown;
  confident?: unknown;
  note?: unknown;
};

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];

/**
 * Returns the exact reference wording when the render misspells it, otherwise null (pass).
 * `productUrl` is the supplied product photo, `renderUrl` the generated still.
 */
export async function checkRetroLettering(
  admin: AdminClient,
  args: { productUrl: string; renderUrl: string },
): Promise<
  | { pass: true; why: "error" | "not_confident" | "matched" | "no_reference_wording"; detail?: string; reference_wording?: string[]; render_wording?: string[] }
  | { pass: false; words: string[]; rendered: string[]; note: string }
> {
  let verdict: Verdict;
  try {
    verdict = (await ask(admin, PROMPT, SCHEMA, [args.productUrl, args.renderUrl])) as Verdict;
  } catch (error) {
    return { pass: true, why: "error", detail: String((error as Error)?.message ?? error).slice(0, 200) };
  }

  const words = strings(verdict.reference_wording);
  const rendered = strings(verdict.render_wording);
  const seen = { reference_wording: words, render_wording: rendered };

  if (verdict?.confident !== true) return { pass: true, why: "not_confident", ...seen };
  if (verdict?.matches !== false) return { pass: true, why: "matched", ...seen };
  // A reference photo that hides part of its own wording (a folded sleeve, a turned seam) gives the
  // check nothing to correct against, so there is no honest resubmit to make.
  if (!words.length) return { pass: true, why: "no_reference_wording", ...seen };

  return {
    pass: false,
    words,
    rendered,
    note: typeof verdict.note === "string" ? verdict.note.slice(0, 300) : "",
  };
}

const retriesSoFar = (payload: Record<string, unknown> | null | undefined) =>
  Number((payload ?? {})?.retro_lettering_retries ?? 0);

/**
 * Checks a finished retro product shot and, on a misspelling, resets it to pending for one
 * resubmit. Returns true when it did, meaning the caller must NOT mark the step complete.
 *
 * CAS on the current request id, the same guard the hat provider-refusal retry uses: several
 * workers see the same webhook, and only the one still holding this request id may reset.
 */
export async function retryRetroLettering(
  admin: AdminClient,
  step: {
    id: string;
    input_payload?: Record<string, unknown> | null;
    output_payload?: Record<string, unknown> | null;
  },
  requestId: string,
  renderUrl: string,
): Promise<boolean> {
  const prior = retriesSoFar(step.output_payload);
  if (prior >= RETRO_LETTERING_RETRIES) return false;

  // References are [anchor, product] for a pickup shot, so the product photo is the last one.
  // The equip and close-up shots carry several products at once and are not checked here: with
  // three products in frame there is no single reference to compare against.
  const refs = Array.isArray(step.input_payload?.image_urls) ? step.input_payload!.image_urls as unknown[] : [];
  if (refs.length !== 2) return false;
  const productUrl = refs[1];
  if (typeof productUrl !== "string" || !productUrl) return false;

  const result = await checkRetroLettering(admin, { productUrl, renderUrl });
  if (result.pass) return false;

  const superseded = Array.isArray(step.output_payload?.superseded_request_ids)
    ? step.output_payload!.superseded_request_ids as unknown[]
    : [];

  const { data: reset } = await admin
    .from("execution_steps")
    .update({
      status: "pending",
      provider_request_id: null,
      completed_at: null,
      error_log: null,
      output_payload: {
        ...(step.output_payload ?? {}),
        retro_lettering_retries: prior + 1,
        retro_lettering_words: result.words,
        retro_lettering_note: result.note,
        superseded_request_ids: [...new Set([...superseded, requestId])],
      },
    })
    .eq("id", step.id)
    .eq("provider_request_id", requestId)
    .select("id");

  return (reset ?? []).length === 1;
}
