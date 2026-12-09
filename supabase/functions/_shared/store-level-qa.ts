/**
 * STORE LEVEL — the gate.
 *
 * Beat zero and every still are checked before a single clip is paid for: the
 * per-brand player sheet against the locked one, then each still against that
 * sheet, the supplied logo and the supplied product. Self-serve means nobody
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
import { STORE_LEVEL_CONTEXT, STORE_LEVEL_IDS, stillId, type StoreLevelContext } from "./store-level-graph.ts";
import {
  STORE_LEVEL_RECIPE, STORE_LEVEL_SHOTS,
  storeLevelAvatarCheckPrompt, storeLevelAvatarPrompt, storeLevelCheckPrompt, storeLevelStillPrompt,
} from "./store-level-shots.ts";
import type { createAdminClient } from "./supabase-admin.ts";

type Admin = ReturnType<typeof createAdminClient>;
type QaStep = {
  id: string; job_id?: string; node_id: string; provider_request_id?: string | null;
  input_payload?: Record<string, unknown> | null; output_payload?: Record<string, unknown> | null;
};

const KEYS = qaKeys("store_level");
/**
 * Raised from 3 at Kade's call (2026-12-08) once the gate became per-shot.
 *
 * Under the old all-20 gate a stubborn frame cost the whole reel, so a bigger budget
 * mostly bought more attempts at a run that was going to die anyway. Now a frame that
 * never passes costs only its own clip, so spending more tries on it is worth it — the
 * two real failures on job d97002e7 were both the player drifting off the sheet (locs
 * instead of the cap), exactly the kind of drift a resubmit tends to shake off.
 */
const MAX_RETRIES = 5;

/** Which shot a step belongs to, or null if it is not a Store Level still. */
export function stillAddress(nodeId: string): { shot: number; half: "a" | "b" } | null {
  for (const shot of STORE_LEVEL_SHOTS) {
    for (const half of ["a", "b"] as const) {
      if (stillId(shot.id, half) === nodeId) return { shot: shot.id, half };
    }
  }
  return null;
}

export async function imagePart(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("A frame check image could not be read.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 30 * 1024 * 1024) throw new Error("A frame check image is too large.");
  let raw = "";
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { inlineData: { mimeType: (response.headers.get("content-type") ?? "image/png").split(";")[0], data: btoa(raw) } };
}

/**
 * What differs between checking beat zero and checking a still. Everything else
 * below - the claim, the verdict, the resubmit - is shared on purpose: two copies
 * of this concurrency dance is how a stale worker ends up burning a shot's only
 * retry.
 */
type QaTarget = {
  label: string;
  /** Images Gemini sees, in the order the check prompt names them. */
  geminiRefs: string[];
  checkPrompt: string;
  retryPrompt: (corrections: string[]) => string;
  /** References the resubmit is generated from. */
  retryRefs: string[];
};

function storeLevelTarget(
  context: StoreLevelContext, nodeId: string, outputUrl: string, sent: string[],
): QaTarget | null {
  if (nodeId === STORE_LEVEL_IDS.avatar) {
    // sent is [locked sheet, ...product photos]; the prompt reads the generated
    // sheet second, so it is spliced in rather than appended.
    return {
      label: "Player sheet",
      geminiRefs: [sent[0] ?? "", outputUrl, ...sent.slice(1)].filter(Boolean),
      checkPrompt: storeLevelAvatarCheckPrompt(context.world, context.brand),
      retryPrompt: (corrections) =>
        storeLevelAvatarPrompt(context.world, context.brand)
        + " ALL REQUIRED CORRECTIONS (retain every one): " + corrections.join(" | "),
      retryRefs: sent,
    };
  }

  const address = stillAddress(nodeId);
  if (!address) return null;
  const product = context.world.heroProducts.find((p) => p.shot === address.shot);
  const productUrl = product ? context.imageUrls[context.productNames.indexOf(product.name)] : undefined;
  return {
    label: "Shot " + String(address.shot).padStart(2, "0") + address.half,
    geminiRefs: [sent[0] ?? "", context.logo, outputUrl, ...(productUrl ? [productUrl] : [])].filter(Boolean),
    checkPrompt: storeLevelCheckPrompt(context.world, address.shot, address.half, context.brand),
    retryPrompt: (corrections) =>
      storeLevelStillPrompt(context.world, address.shot, address.half, context.brand, context.description)
      + " ALL REQUIRED CORRECTIONS (retain every one): " + corrections.join(" | "),
    retryRefs: sent,
  };
}

/** Beat zero and every still run through here. Clips never do. */
export async function checkStoreLevelFrame(
  admin: Admin, step: QaStep, requestId: string, outputUrl: string,
): Promise<{ handled: boolean; payload?: Record<string, unknown> }> {
  const checkable = step.node_id === STORE_LEVEL_IDS.avatar || !!stillAddress(step.node_id);
  if (!checkable || !step.job_id) return { handled: false };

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
  // Exactly what the frame was generated from: for a still the avatar sheet, logo,
  // product photos and the start frame on a "b" half; for beat zero the locked sheet
  // and the product photos. The resubmit must send the same set.
  const sent = Array.isArray(step.input_payload?.image_urls)
    ? (step.input_payload!.image_urls as unknown[]).map(String).filter(Boolean)
    : [];
  const target = storeLevelTarget(context, step.node_id, outputUrl, sent);
  if (!target) return { handled: false };
  const label = target.label;

  try {
    const urls = await resolveExecutionUrls(admin, target.geminiRefs) as string[];
    const parts = await Promise.all(urls.map(imagePart));

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) throw new Error("The frame check is not configured.");
    const ai = new GoogleGenAI({ apiKey });
    const prompt = target.checkPrompt;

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
    console.log(JSON.stringify({ store_level: "qa", job: step.job_id, step: step.id, frame: label, action: decision.action, pass: verdict.pass }));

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

    // Same endpoint and same style guide as the first attempt. A retry through the plain
    // image model would come back off-style and fail this very gate again.
    const next = await submitRetroStyledImageJob({
      label: "Store Level " + label,
      prompt: target.retryPrompt(decision.corrections),
      styleGuideUrl: await getRetroEquipStyleGuide(admin),
      imageUrls: await resolveExecutionUrls(
        admin, target.retryRefs.length ? target.retryRefs : target.geminiRefs.slice(0, 2),
      ) as string[],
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
