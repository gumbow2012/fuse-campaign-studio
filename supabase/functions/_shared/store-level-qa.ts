/**
 * STORE LEVEL — the gate.
 *
 * Every still is checked against the locked player sheet, the supplied logo and
 * the supplied product before a single clip is paid for. Self-serve means nobody
 * is watching the run, so this is the only thing standing between a customer and
 * a charge for twenty frames of the wrong character.
 *
 * Concurrency rules live in `qa-claim.ts`; this file is the Gemini call and the
 * database half.
 */
import { GoogleGenAI } from "npm:@google/genai";
import { resolveExecutionUrls } from "./asset-access.ts";
import { submitRetroStyledImageJob } from "./fal.ts";
import { getRetroEquipStyleGuide } from "./retro-equip-guide.ts";
import { claimHeld, decideAfterVerdict, parseQaVerdict, qaKeys } from "./qa-claim.ts";
import { STORE_LEVEL_CONTEXT, stillId, type StoreLevelContext } from "./store-level-graph.ts";
import { STORE_LEVEL_RECIPE, STORE_LEVEL_SHOTS, storeLevelCheckPrompt, storeLevelStillPrompt } from "./store-level-shots.ts";
import type { createAdminClient } from "./supabase-admin.ts";

type Admin = ReturnType<typeof createAdminClient>;
type QaStep = {
  id: string; job_id?: string; node_id: string; provider_request_id?: string | null;
  input_payload?: Record<string, unknown> | null; output_payload?: Record<string, unknown> | null;
};

const KEYS = qaKeys("store_level");
const MAX_RETRIES = 3;

/** Which shot a step belongs to, or null if it is not a Store Level still. */
export function stillAddress(nodeId: string): { shot: number; half: "a" | "b" } | null {
  for (const shot of STORE_LEVEL_SHOTS) {
    for (const half of ["a", "b"] as const) {
      if (stillId(shot.id, half) === nodeId) return { shot: shot.id, half };
    }
  }
  return null;
}

async function imagePart(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("A frame check image could not be read.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 30 * 1024 * 1024) throw new Error("A frame check image is too large.");
  let raw = "";
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { inlineData: { mimeType: (response.headers.get("content-type") ?? "image/png").split(";")[0], data: btoa(raw) } };
}

export async function checkStoreLevelStill(
  admin: Admin, step: QaStep, requestId: string, outputUrl: string,
): Promise<{ handled: boolean; payload?: Record<string, unknown> }> {
  const address = stillAddress(step.node_id);
  if (!address || !step.job_id) return { handled: false };

  const { data: job, error: jobError } = await admin
    .from("execution_jobs").select("input_payload").eq("id", step.job_id).single();
  const context = job?.input_payload?.[STORE_LEVEL_CONTEXT] as StoreLevelContext | undefined;
  if (jobError || context?.recipe !== STORE_LEVEL_RECIPE) throw new Error("The store analysis is unavailable.");

  const previous = step.output_payload ?? {};
  if (claimHeld(previous, KEYS, Date.now())) return { handled: true };

  // Compare-and-set: exactly one worker may act on this completed frame.
  const claim = crypto.randomUUID();
  const oldClaim = previous[KEYS.claim];
  let query = admin.from("execution_steps")
    .update({ output_payload: { ...previous, [KEYS.claim]: claim, [KEYS.claimedAt]: Date.now() } })
    .eq("id", step.id).eq("status", "running").eq("provider_request_id", requestId);
  query = oldClaim
    ? query.eq("output_payload->>" + KEYS.claim, String(oldClaim))
    : query.is("output_payload->>" + KEYS.claim, null);
  const { data: won, error: claimError } = await query.select("id").maybeSingle();
  if (claimError) throw new Error(claimError.message);
  if (!won) return { handled: true };

  const claimed = { ...previous, [KEYS.claim]: claim, [KEYS.claimedAt]: Date.now() };
  const label = "Shot " + String(address.shot).padStart(2, "0") + address.half;

  try {
    const product = context.world.heroProducts.find((p) => p.shot === address.shot);
    const productUrl = product ? context.imageUrls[context.productNames.indexOf(product.name)] : undefined;
    // Exactly what the frame was generated from: avatar sheet, logo, product photos,
    // and the start frame on a "b" half. The resubmit must send the same set.
    const sent = Array.isArray(step.input_payload?.image_urls)
      ? (step.input_payload!.image_urls as unknown[]).map(String).filter(Boolean)
      : [];
    const refs = [
      sent[0] ?? "",
      context.logo,
      outputUrl,
      ...(productUrl ? [productUrl] : []),
    ].filter(Boolean);
    const urls = await resolveExecutionUrls(admin, refs) as string[];
    const parts = await Promise.all(urls.map(imagePart));

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) throw new Error("The frame check is not configured.");
    const ai = new GoogleGenAI({ apiKey });
    const prompt = storeLevelCheckPrompt(context.world, address.shot, address.half, context.brand);

    let verdict: ReturnType<typeof parseQaVerdict> | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const analysis = await ai.models.generateContent({
          model: Deno.env.get("GEMINI_ANALYSIS_MODEL")?.trim() || "gemini-3.6-flash",
          contents: [{ role: "user", parts: [{ text: prompt }, ...parts] }],
          config: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" } },
        });
        verdict = parseQaVerdict(analysis.text ?? "");
        break;
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }
    if (!verdict) throw new Error("The frame check returned no result.");

    const decision = decideAfterVerdict({ previous, claimed, keys: KEYS, verdict, requestId, maxRetries: MAX_RETRIES, label });
    console.log(JSON.stringify({ store_level: "qa", job: step.job_id, step: step.id, shot: label, action: decision.action, pass: verdict.pass }));

    if (decision.action === "pass") return { handled: false, payload: decision.payload };

    if (decision.action === "fail") {
      await admin.from("execution_steps")
        .update({ status: "failed", completed_at: new Date().toISOString(), error_log: decision.reason, output_payload: decision.payload })
        .eq("id", step.id).eq("provider_request_id", requestId);
      return { handled: true };
    }

    // Release the request id first, so a crash here cannot leave a step wedged.
    const { error: resetError } = await admin.from("execution_steps")
      .update({ provider_request_id: null, output_payload: decision.payload })
      .eq("id", step.id).eq("provider_request_id", requestId).eq("output_payload->>" + KEYS.claim, claim);
    if (resetError) throw new Error(resetError.message);

    const retryPrompt = storeLevelStillPrompt(context.world, address.shot, address.half, context.brand, context.description)
      + " ALL REQUIRED CORRECTIONS (retain every one): " + decision.corrections.join(" | ");
    // Same endpoint and same style guide as the first attempt. A retry through the plain
    // image model would come back off-style and fail this very gate again.
    const next = await submitRetroStyledImageJob({
      label: "Store Level shot " + label,
      prompt: retryPrompt,
      styleGuideUrl: await getRetroEquipStyleGuide(admin),
      imageUrls: await resolveExecutionUrls(admin, sent.length ? sent : refs.slice(0, 2)) as string[],
      webhookUrl: Deno.env.get("SUPABASE_URL") + "/functions/v1/fal-webhook?jobId="
        + encodeURIComponent(step.job_id) + "&stepId=" + encodeURIComponent(step.id),
    });
    await admin.from("execution_steps")
      .update({ provider_request_id: next, started_at: new Date().toISOString(), output_payload: { ...decision.payload, requestId: next, status: "queued" } })
      .eq("id", step.id).is("provider_request_id", null);
    return { handled: true };
  } catch (error) {
    await admin.from("execution_steps").update({
      status: "failed", completed_at: new Date().toISOString(),
      error_log: "The frame check failed: " + (error instanceof Error ? error.message : String(error)),
      output_payload: { ...claimed, [KEYS.claim]: null },
    }).eq("id", step.id);
    return { handled: true };
  }
}
