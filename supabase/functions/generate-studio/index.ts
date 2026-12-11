import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  resolveDisplayUrls,
  resolveExecutionUrl,
  resolveExecutionUrls,
} from "../_shared/asset-access.ts";

import {
  corsHeaders,
  createAdminClient,
  errorMessage,
  json,
  getUserRoles,
  requireUser,
} from "../_shared/supabase-admin.ts";
import {
  clampSeedanceDuration,
  getFalPricing,
  getFalQueueResult,
  getFalQueueStatus,
  getVideoModel,
  IMAGE_MODELS,
  referenceToVideoEndpoint,
  submitFalJob,
  submitSeedanceReferenceVideoJob,
  submitVideoJob,
  buildImageModelInput,
  getImageModel,
  textToVideoEndpoint,
  VERTICAL_VIDEO_ASPECT_RATIO,
  videoFallbackUsdPerSecond,
  seedanceUsd,
  FAL_USD_PER_IMAGE,
  RETRO_EQUIP_IMAGE_ENDPOINT,
  providerVideoKey,
} from "../_shared/fal.ts";
import {
  toPublicGenerationFailure,
} from "../_shared/generation-failure.ts";
import { buildRetroPrompt, isRetroAspect, RETRO_SIZES } from "../_shared/retro-engine.ts";
import { getRetroEquipStyleGuide } from "../_shared/retro-equip-guide.ts";
import { buildPolyPrompt, gradeRetroClip } from "../_shared/retro-motion.ts";

/**
 * Generation Studio: standalone prompt-to-image / prompt-to-video generations.
 * Fully additive — never touches execution_jobs, execution_steps, node_runs,
 * the shared executor or the paid runner. Results live in `studio_generations`.
 */

const USD_PER_CREDIT = 0.098;

/**
 * What one Retro PS2 image costs the user. Set explicitly rather than derived via creditsFromUsd:
 * that rule charges ceil($0.055 / 0.098) = 1 credit, and a credit sells for $0.0375-0.05 in a
 * pack, so the system-wide rule would sell a $0.055 image below cost. 4 credits is roughly
 * $0.15-0.20 of revenue against $0.055 of provider cost.
 *
 * KADE'S CALL — this is the one number in the build that is a business decision, and it is a
 * one-line change. The old template path charged 210 credits for the same image.
 */
const RETRO_IMAGE_CREDITS = 4;
/**
 * Poly 2.5's reference cap for the CUSTOMER. The provider allows 30 images; our style anchor is
 * always image 1, so 29 are the user's. Keep this derived from the provider limit, not typed
 * twice: the limit itself lives in _shared/video-reference.ts.
 */
const POLY_MAX_USER_REFERENCES = 29;
const IMAGE_FALLBACK_USD = 0.15;

type AdminClient = ReturnType<typeof createAdminClient>;

function creditsFromUsd(usd: number | null | undefined) {
  if (!usd || !Number.isFinite(usd) || usd <= 0) return null;
  return Math.max(1, Math.ceil(usd / USD_PER_CREDIT));
}

/** Race-safe: only the caller that flips credits_refunded false->true refunds. */
async function refundStudioCreditsIfNeeded(admin: AdminClient, generationId: string) {
  const { data } = await admin
    .from("studio_generations")
    .update({ credits_refunded: true })
    .eq("id", generationId)
    .eq("credits_refunded", false)
    .gt("charged_credits", 0)
    .select("user_id, charged_credits")
    .maybeSingle();
  if (!data) return;
  await admin.rpc("apply_credit_transaction", {
    p_user_id: data.user_id,
    p_amount: data.charged_credits,
    p_type: "refund",
    p_description: `Image Studio refund (${generationId})`,
    p_template_id: null,
    p_project_id: null,
    p_step_id: null,
  });
}

async function estimateUsd(args: {
  endpointId: string;
  seconds?: number | null;
  fallbackUsdPerSecond?: number | null;
  fallbackFlatUsd?: number | null;
  /** Seedance only: output resolution and the length of any input video (both change the token bill). */
  resolution?: string | null;
  inputVideoSeconds?: number | null;
}) {
  if (args.endpointId.includes("seedance") && args.seconds) {
    // Never below the model's known per-second rate (Seedance 2.5 runs above 2.0's token price).
    return Math.max(
      seedanceUsd({ resolution: args.resolution, outputSeconds: Number(args.seconds), inputVideoSeconds: args.inputVideoSeconds }),
      Number(((args.fallbackUsdPerSecond ?? 0) * Number(args.seconds)).toFixed(4)),
    );
  }
  try {
    const pricing = await getFalPricing(args.endpointId);
    if (pricing) {
      const unit = String(pricing.unit ?? "").toLowerCase();
      const quantity = unit.includes("second") ? Math.max(1, Number(args.seconds ?? 5)) : 1;
      return Number((pricing.unit_price * quantity).toFixed(6));
    }
  } catch (_error) {
    // fall through to static fallbacks below
  }

  if (args.fallbackUsdPerSecond && args.seconds) {
    return Number((args.fallbackUsdPerSecond * args.seconds).toFixed(6));
  }
  return args.fallbackFlatUsd ?? null;
}

function extractOutput(payload: unknown): { url: string; type: "image" | "video" } | null {
  const data = (payload as any)?.data ?? payload;
  if (!data) return null;

  const videoUrl = data?.video?.url ?? data?.videos?.[0]?.url ??
    (typeof data?.video === "string" ? data.video : null);
  if (videoUrl) return { url: String(videoUrl), type: "video" };

  const imageUrl = data?.images?.[0]?.url ?? data?.image?.url ?? data?.output?.url;
  if (imageUrl) return { url: String(imageUrl), type: "image" };

  return null;
}

/**
 * Failure paths only: ask fal for the terminal result so validation errors
 * (e.g. a 422 with a `detail` array naming the rejected field) end up in error_log
 * instead of a bare "Unexpected status code: 422".
 */
async function providerFailureDetail(row: any): Promise<string | null> {
  if (!row?.provider_model || !row?.provider_request_id) return null;
  try {
    const result = await getFalQueueResult(row.provider_model, row.provider_request_id);
    if (!result) return null;
    const detail = (result as any)?.detail ?? (result as any)?.error ?? result;
    try {
      return typeof detail === "string" ? detail : JSON.stringify(detail);
    } catch {
      return String(detail);
    }
  } catch (error) {
    // describeFalError already embeds the fal status + response body here.
    return errorMessage(error);
  }
}

/** Bare provider codes carry no diagnostic value on their own; enrich them. */
function combineFailureMessage(base: string, detail: string | null) {
  const trimmed = (detail ?? "").trim();
  if (!trimmed || base.includes(trimmed)) return base.slice(0, 10000);
  return `${base}\n\nProvider detail: ${trimmed}`.slice(0, 10000);
}

/**
 * P0 failure taxonomy: customers NEVER receive raw provider/moderation text.
 * Failed rows expose `publicFailure` (classified, polished copy) to everyone;
 * the raw provider detail travels separately as `providerFailure` and is only
 * assembled for privileged (admin/dev) callers.
 */
/**
 * What the customer should see this generation was made with: our model's name.
 *
 * `provider_model` is the raw fal endpoint — "openai/gpt-image-2.6/sunburst/edit". Showing it
 * named our supplier on screen and told anyone which endpoint to go buy directly. The endpoint
 * is real and still returned to privileged accounts, who need it to debug.
 */
function generationModelLabel(row: any): string | null {
  const payload = row?.input_payload ?? {};
  const imageKey = typeof payload.image_model === "string" ? payload.image_model : "";
  const videoKey = typeof payload.video_model === "string" ? payload.video_model : "";
  const image = (IMAGE_MODELS as Record<string, { label: string } | undefined>)[imageKey];
  if (image) return image.label;
  if (videoKey) {
    try {
      return getVideoModel(videoKey).label;
    } catch {
      /* unknown key: fall through */
    }
  }
  return null;
}

function serializeGeneration(row: any, privileged = false) {
  const failed = row.status === "failed";
  const rawError = failed ? (row.error_log ?? null) : null;
  const publicFailure = failed
    ? toPublicGenerationFailure({ rawError, provider: row.provider_model ?? null })
    : null;

  return {
    id: row.id,
    status: row.status as "queued" | "running" | "complete" | "failed",
    kind: row.kind ?? null,
    prompt: row.prompt ?? null,
    outputUrl: row.output_url ?? null,
    previewUrl: row.preview_url ?? null,
    posterUrl: row.poster_url ?? null,
    outputType: row.output_type ?? null,

    publicFailure,
    estimatedCredits: row.estimated_credits ?? null,
    estimatedCostUsd: row.estimated_cost_usd ? Number(row.estimated_cost_usd) : null,
    // Supplier endpoint for privileged accounts only; everyone else gets our model name.
    providerModel: privileged ? (row.provider_model ?? null) : null,
    modelLabel: generationModelLabel(row),
    requestId: row.provider_request_id ?? null,
    inputPayload: row.input_payload ?? null,
    favorited: row.favorited === true,
    // Null for everything we do not grade, which is still almost everything. The UI must treat
    // "no grade" and "failed the grade" as different states: a missing grade means we did not
    // look, not that the clip is fine.
    quality: row.quality ?? null,
    createdAt: row.created_at ?? null,
    completedAt: row.completed_at ?? null,
    ...(privileged
      ? {
          providerFailure: failed
            ? {
                rawError,
                provider: row.provider_model ?? null,
                requestId: row.provider_request_id ?? null,
                endpoint: row.provider_model ?? null,
              }
            : null,
        }
      : {}),
  };
}

/**
 * Asset access hardening: fuse-assets media is delivered to the browser as
 * short-lived signed URLs. Provider (fal) URLs pass through unchanged, and
 * stored DB values stay canonical (signing happens at response time only).
 */
async function signGenerationMedia<T extends Record<string, any>>(
  admin: any,
  item: T,
): Promise<T> {
  if (!item) return item;
  const [outputUrl, previewUrl, posterUrl] = await resolveDisplayUrls(admin, [
    item.outputUrl ?? null,
    item.previewUrl ?? null,
    item.posterUrl ?? null,
  ]);
  return { ...item, outputUrl, previewUrl, posterUrl };
}

const signGenerationMediaList = <T extends Record<string, any>>(admin: any, items: T[]) =>
  Promise.all((items ?? []).map((item) => signGenerationMedia(admin, item)));

/**
 * GS-PERF1: gallery list reads select ONLY these columns — never input_payload,
 * never error_log, never full prompt bodies or reference arrays.
 */
const LIST_SELECT =
  "id, status, kind, prompt, output_url, output_type, preview_url, poster_url, estimated_credits, estimated_cost_usd, provider_model, favorited, created_at, completed_at";


function truncatePrompt(prompt: unknown, max = 160): string | null {
  const text = String(prompt ?? "").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/** Lightweight per-row shape for the gallery list. Heavy fields stay in `detail`. */
function serializeGenerationListItem(row: any) {
  return {
    id: row.id,
    status: row.status as "queued" | "running" | "complete" | "failed",
    kind: row.kind ?? null,
    promptPreview: truncatePrompt(row.prompt),
    outputUrl: row.output_url ?? null,
    previewUrl: (row.preview_url ?? null) as string | null,
    posterUrl: (row.poster_url ?? null) as string | null,
    outputType: row.output_type ?? null,
    estimatedCredits: row.estimated_credits ?? null,
    estimatedCostUsd: row.estimated_cost_usd ? Number(row.estimated_cost_usd) : null,
    providerModel: null,
    modelLabel: generationModelLabel(row),
    favorited: row.favorited === true,
    createdAt: row.created_at ?? null,
    completedAt: row.completed_at ?? null,
  };
}

/**
 * GS-PERF6: small gallery preview for completed IMAGE generations.
 * The master `output_url` is never touched or re-encoded — this only writes a
 * separate 480px JPEG into fuse-assets and fills `preview_url`.
 * Fully best-effort: it must never throw, never block, never affect credits.
 */
const PREVIEW_BUCKET = "fuse-assets";
const PREVIEW_MAX_EDGE = 480;

async function generatePreviewThumbnail(admin: AdminClient, row: any): Promise<boolean> {
  try {
    if (!row?.id) return false;
    if (row.status !== "complete") return false;
    if ((row.output_type ?? "image") !== "image") return false;
    const source = String(row.output_url ?? "").trim();
    if (!source) return false;
    if (row.preview_url) return false;

    const { default: Image } = await import(
      "https://deno.land/x/imagescript@1.2.17/mod.ts"
    );

    const res = await fetch(source);
    if (!res.ok) return false;
    const bytes = new Uint8Array(await res.arrayBuffer());

    const decoded = await Image.decode(bytes);
    const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const resized = scale < 1 ? decoded.resize(width, height) : decoded;
    const jpeg = await resized.encodeJPEG(80);

    const path = `studio/previews/${row.id}.jpg`;
    const { error: uploadError } = await admin.storage
      .from(PREVIEW_BUCKET)
      .upload(path, jpeg, { contentType: "image/jpeg", upsert: true });
    if (uploadError) {
      console.error("preview upload failed:", uploadError.message);
      return false;
    }

    const { data: pub } = admin.storage.from(PREVIEW_BUCKET).getPublicUrl(path);
    const previewUrl = pub?.publicUrl;
    if (!previewUrl) return false;

    await admin
      .from("studio_generations")
      .update({ preview_url: previewUrl })
      .eq("id", row.id)
      .is("preview_url", null);

    return true;
  } catch (error) {
    console.error("generatePreviewThumbnail failed:", errorMessage(error));
    return false;
  }
}


/**
 * AUTO-REROLL IS OFF, DELIBERATELY. Read this before turning it on.
 *
 * A Poly clip costs $2.37. A reroll is a second clip, so somebody pays for it: either the
 * customer is charged twice for one request (unacceptable — they asked for one clip) or we
 * absorb it, and credits already recover only about half of provider cost, so every absorbed
 * reroll deepens that. Which way that goes is a pricing decision and pricing is Kade's call,
 * not something this file should settle by default. So the default is grade-only: we tell the
 * customer what we found and let THEM spend the second $2.37 if they want it.
 */
const POLY_AUTO_REROLL = false;

/**
 * Below this the clip is called a miss.
 *
 * 70 is ABOVE THE GRADER'S OBSERVED RANGE and that is a known problem, left in place only
 * because nothing customer-facing reads this verdict (see SHOW_QUALITY_NOTICE in
 * GenerationStudio.tsx). Across 33 grader calls on 2026-12-07 no clip scored above 73 and most
 * landed between 55 and 67 — the judge itself reported "compressed evaluation ratings toward
 * scale center" — so at 70 nearly everything fails, including the two clips good enough to put
 * on the Originals preview page. Re-anchor this to the grader's real distribution when the
 * grader is made to discriminate; raising or lowering it now would only move noise around.
 */
const POLY_PASS_SCORE = 70;

/**
 * Grades a finished Poly clip and writes the verdict to `quality`.
 *
 * WHY THIS EXISTS. Measured 2026-12-06 on 8 first-pass clips: after the text-to-video drift fix,
 * 6 of 8 held the PS2 look to the final frame and 2 did not — they smoothed into a modern render
 * in the last second. The two failures are not a missing instruction: POLY_TEXT_ONLY_STYLE
 * already says "Every surface carries a texture ... not untextured geometry" and already names
 * flat-shaded and untextured-mannequin by name. The model ignored a rule that is there, so more
 * prompt is the wrong lever. retro-engine grades its clips on exactly this and rerolls; the
 * Studio's Poly path did neither, which is where the remaining quarter of the failures lived.
 *
 * WHY IT CANNOT FAIL THE ROW. The customer has already been charged and already has a file. A
 * grader that is down, rate-limited or confused must change nothing — so every path here returns
 * quietly and the row keeps its `complete` status and its output_url. Same discipline as
 * generatePreviewThumbnail above.
 *
 * WHAT THE GRADER IS SHOWN. Image 1 is our style anchor, the same still the generator is shown.
 * It is fine to show it to the JUDGE even on the text-to-video path where it is deliberately
 * withheld from the GENERATOR: withholding it there stops our dressing room appearing in the
 * customer's clip, which is a generation concern. The judge is only being asked "does this match
 * that renderer", and needs the renderer in front of it to answer.
 *
 * No opening frame is passed, because Poly in the Studio has none — the anchor is a style
 * reference, not frame zero. gradeRetroClip's no-opening branch judges scene_preserved against
 * the requested scene instead, which is the only ground truth a text-to-video clip has.
 *
 * No motion either: the customer writes their own camera move inside their prompt, so there is
 * no move from our vocabulary to check against. Passing a default would grade the clip against a
 * camera move nobody asked for.
 */
async function gradePolyClip(admin: AdminClient, row: any): Promise<void> {
  try {
    if (!row?.id) return;
    if (row.status !== "complete") return;
    if (row.quality) return; // already graded; never pay Gemini twice for one clip
    if ((row.output_type ?? "") !== "video") return;
    // input_payload.video_model is set for every Poly video, on both the multi-reference and the
    // text-to-video path. provider_model is Seedance's endpoint and is shared with plain
    // Seedance generations, so it cannot be the test.
    if (row.input_payload?.video_model !== "poly-2.5") return;

    const clipUrl = String(row.output_url ?? "").trim();
    if (!clipUrl) return;

    const anchorUrl = await getRetroEquipStyleGuide(admin);
    if (!anchorUrl) return;

    // row.prompt is the customer's own scene. row.input_payload.prompt is the fully built prompt
    // with our style block prepended — grading against that would ask the judge to check our
    // instructions against themselves.
    const grade = await gradeRetroClip(admin, {
      clipUrl,
      anchorUrl,
      scene: String(row.prompt ?? "").slice(0, 2000),
      motion: null,
      passScore: POLY_PASS_SCORE,
    });

    if (!grade.graded) return; // grader unreachable: leave quality NULL rather than record a lie

    await admin
      .from("studio_generations")
      .update({
        quality: {
          graded_at: new Date().toISOString(),
          grader: "poly-2.5/clip",
          pass: grade.pass,
          score: grade.score,
          worst_geometry: grade.worst_geometry,
          worst_texture: grade.worst_texture,
          worst_lighting: grade.worst_lighting,
          drifts: grade.drifts,
          drift_description: grade.drift_description,
          drift_starts_at_fraction: grade.drift_starts_at_fraction,
          scene_preserved: grade.scene_preserved,
          scene_change_description: grade.scene_change_description,
          final_moment_description: grade.final_moment_description,
          violations: grade.violations,
          note: grade.note,
          auto_reroll: POLY_AUTO_REROLL,
        },
      })
      .eq("id", row.id);

    console.log(JSON.stringify({
      at: "gradePolyClip",
      generationId: row.id,
      pass: grade.pass,
      score: grade.score,
      drifts: grade.drifts,
      scene_preserved: grade.scene_preserved,
      violations: grade.violations.length,
    }));
  } catch (error) {
    // Never surfaces. The clip is already delivered and already paid for.
    console.error("gradePolyClip failed:", errorMessage(error));
  }
}


type StartInput = {
  kind?: string;
  model?: string;
  prompt?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  imageUrls?: string[];
  duration?: number | string;
  resolution?: string;
  /** gpt-image-2 only. */
  quality?: string;
  /** seedream-v4 ("1K" | "2K" | "4K") or seedream-v5-flash ("1K" | "1.5K" | "2K"). */
  imageSize?: string;
  generateAudio?: boolean;
  aspectRatio?: string;
};

const MAX_REFERENCE_IMAGES = 15;

/** Reference URLs in REF order — REF 1 becomes image 1 for the model. */
function collectImageUrls(input: StartInput) {
  const raw = [
    ...(Array.isArray(input.imageUrls) ? input.imageUrls : []),
    input.startImageUrl,
    input.endImageUrl,
  ];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const entry of raw) {
    const url = String(entry ?? "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  const videoModel = input.kind === "video" ? getVideoModel(input.model) : null;
  const maxReferences = videoModel && providerVideoKey(videoModel) === "seedance-2.5"
    ? (videoModel.key === "poly-2.5" ? POLY_MAX_USER_REFERENCES : 30)
    : MAX_REFERENCE_IMAGES;
  if (urls.length > maxReferences) {
    throw new Error(`This model accepts at most ${maxReferences} reference images; received ${urls.length}. Remove extra references before generating.`);
  }
  return urls;
}

function requestedAspect(value: unknown) {
  const raw = String(value ?? "").trim();
  return raw && raw.toLowerCase() !== "auto" ? raw : null;
}

/**
 * Charges the generation BEFORE the provider submit. Throws INSUFFICIENT_CREDITS
 * so the caller never submits an unpaid generation. Admin/dev are not charged.
 */
async function chargeStudioCredits(
  admin: AdminClient,
  args: {
    generationId: string;
    userId: string;
    privileged: boolean;
    estimatedCostUsd: number | null;
    kind: string;
    /** Charge this many credits instead of deriving them from provider cost. */
    creditsOverride?: number | null;
  },
) {
  const credits = args.creditsOverride ?? creditsFromUsd(args.estimatedCostUsd) ?? 0;
  if (args.privileged || credits <= 0) return;

  const { error: creditError } = await admin.rpc("apply_credit_transaction", {
    p_user_id: args.userId,
    p_amount: -credits,
    p_type: "run_template",
    p_description: `Image Studio ${args.kind}`,
    p_template_id: null,
    p_project_id: null,
    p_step_id: null,
  });
  if (creditError) {
    await admin
      .from("studio_generations")
      .update({
        status: "failed",
        error_log: "INSUFFICIENT_CREDITS",
        completed_at: new Date().toISOString(),
      })
      .eq("id", args.generationId);
    throw new Error("INSUFFICIENT_CREDITS");
  }

  await admin
    .from("studio_generations")
    .update({ charged_credits: credits })
    .eq("id", args.generationId);
}

async function startGeneration(
  admin: AdminClient,
  args: { input: StartInput; userId: string; privileged?: boolean },
) {
  const input = args.input;
  const kind = input.kind === "video" ? "video" : "image";
  const prompt = String(input.prompt ?? "").trim();
  const referenceUrls = collectImageUrls(input);
  const endFrameUrl = String(input.endImageUrl ?? "").trim() || undefined;
  const anchoredSeedance25 = kind === "video" && providerVideoKey(getVideoModel(input.model)) === "seedance-2.5" && Boolean(endFrameUrl);
  // An explicit Seedance end image must never become its implicit starting frame.
  const startReferences = anchoredSeedance25
    ? collectImageUrls({ ...input, endImageUrl: undefined })
    : referenceUrls;
  const startImageUrl = String(input.startImageUrl ?? "").trim() || startReferences[0] || "";

  if (anchoredSeedance25) {
    if (!startImageUrl) throw new Error("Seedance 2.5 end-frame generation requires a starting image");
    if (referenceUrls.some((url) => url !== startImageUrl && url !== endFrameUrl)) {
      throw new Error("Seedance 2.5 start/end-frame generation accepts only the starting and ending images; remove other references");
    }
  }

  // References are optional: a prompt alone drives text-to-image / text-to-video.
  if (!prompt) throw new Error("Add a prompt before generating");

  const webhookBase =
    `${Deno.env.get("SUPABASE_URL")}/functions/v1/generate-studio?callback=1&generationId=`;

  const { data: inserted, error: insertError } = await admin
    .from("studio_generations")
    .insert({
      user_id: args.userId,
      status: "queued",
      kind,
      provider: "fal",
      prompt,
    })
    .select("*")
    .single();
  if (insertError || !inserted) {
    throw new Error(insertError?.message ?? "Could not start the generation");
  }

  const webhookUrl = `${webhookBase}${encodeURIComponent(inserted.id)}`;

  /**
   * Provider boundary only: fuse-assets inputs are handed to the provider as
   * long-lived (6h) signed URLs. Stored payloads keep canonical values, and
   * external (fal) URLs pass through unchanged.
   */
  const providerReferenceUrls = (await resolveExecutionUrls(admin, referenceUrls)) as string[];
  const providerStartImageUrl = startImageUrl
    ? ((await resolveExecutionUrl(admin, startImageUrl)) as string)
    : startImageUrl;

  try {
    if (kind === "image") {
      const aspect = requestedAspect(input.aspectRatio);
      const imageModel = getImageModel(input.model);
      const isRetro = imageModel.key === "retro-ps2";

      /**
       * Retro PS2 does not go through buildImageModelInput: the whole model is the prompt we
       * wrap around the user's words plus the approved frame as reference image 1. Measured at
       * 100% first-pass over 30 prompts, so there is no grade-and-reroll on this path — it adds
       * ~15s to every generation to catch something that currently never fires. The user gets a
       * reroll button instead, which costs the same but only when a human actually wants it.
       */
      if (isRetro) {
        const retroAspect = isRetroAspect(aspect) ? aspect : "9:16";
        // hasReferences must match what actually goes into image_urls below, or the prompt
        // names a picture the call never sends and the model fills it in from the anchor.
        const { prompt: retroPrompt, removed } = buildRetroPrompt(prompt, {
          hasReferences: referenceUrls.length > 0,
        });
        /**
         * One stored anchor, deliberately — the category anchor pool was built, deployed behind
         * an A/B flag on `retro-engine`, and MEASURED NOT TO WORK on 2026-12-06.
         *
         * The idea was that sending one reference frame to every prompt homogenises the output,
         * so a category-matched anchor should buy visual variety. 12 fresh prompts (not the
         * benchmark ones — the pool's keyword table was written while looking at those) through
         * both arms, one image each.
         *
         * Run 1 said no effect, but that run was not worth anything: the keyword table only
         * knew the words in the 30 benchmark prompts, so it sent a quarter of the fresh ones to
         * the `street` default and never once picked food, interior or storefront. That measured
         * the fallback, not the idea. The table was widened to 12/12 reachable (locked by a test)
         * and the pool arm re-run.
         *
         *   pool v2  12/12 pass, median 69 | dHash spread 28.89, RGB spread 29.62
         *   single   12/12 pass, median 69 | dHash spread 29.74, RGB spread 28.60
         *
         * Permutation test, 20000 relabellings of the 24 images: dHash delta -0.85 p = 0.331,
         * RGB delta +1.02 p = 0.931. With the router working the gaps got SMALLER, not larger.
         *
         * So it buys nothing measurable. The pool code stays in
         * `_shared/retro-anchors.ts` and stays reachable on `retro-engine` so the result can be
         * re-tested cheaply against a different generator, but the customer-facing path does not
         * take an unmeasured change to a path that is 30/30. Do not re-add it here without a
         * measurement that clears p < 0.05.
         */
        const styleGuideUrl = await getRetroEquipStyleGuide(admin);
        const endpointId = RETRO_EQUIP_IMAGE_ENDPOINT;
        const estimatedCostUsd = FAL_USD_PER_IMAGE[endpointId] ?? 0.055;

        await chargeStudioCredits(admin, {
          generationId: inserted.id,
          userId: args.userId,
          privileged: args.privileged === true,
          estimatedCostUsd,
          kind,
          creditsOverride: RETRO_IMAGE_CREDITS,
        });

        const falInput = {
          prompt: retroPrompt,
          image_urls: [styleGuideUrl, ...referenceUrls],
          image_size: RETRO_SIZES[retroAspect],
          quality: "high",
          output_format: "png",
        };
        const requestId = await submitFalJob(endpointId, {
          ...falInput,
          image_urls: [styleGuideUrl, ...providerReferenceUrls],
        }, webhookUrl);

        const { data: updated } = await admin
          .from("studio_generations")
          .update({
            status: "running",
            provider_model: endpointId,
            provider_request_id: requestId,
            estimated_cost_usd: estimatedCostUsd,
            estimated_credits: RETRO_IMAGE_CREDITS,
            input_payload: {
              ...falInput,
              /**
               * The customer's own references only. falInput.image_urls leads with our style
               * anchor, and the Studio renders this array as "References used" — so storing it
               * verbatim showed every customer a thumbnail of our internal anchor labelled
               * REF 1. Keep the anchor under its own key for debugging, out of the list.
               */
              image_urls: referenceUrls,
              retro_style_guide_url: styleGuideUrl,
              image_model: imageModel.key,
              retro_aspect: retroAspect,
              retro_stripped_conflicts: removed,
            },
          })
          .eq("id", inserted.id)
          .select("*")
          .single();

        return serializeGeneration(updated ?? inserted, args.privileged === true);
      }

      const built = buildImageModelInput(imageModel.key, {
        prompt,
        imageUrls: referenceUrls,
        aspectRatio: aspect,
        resolution: imageModel.paramKind === "resolution" ? input.resolution : undefined,
        quality: imageModel.paramKind === "quality" ? input.quality : undefined,
        imageSize: imageModel.paramKind === "image_size" ? input.imageSize : undefined,
      });
      const endpointId = built.endpointId;

      const estimatedCostUsd = await estimateUsd({
        endpointId,
        fallbackFlatUsd: imageModel.fallbackFlatUsd ?? IMAGE_FALLBACK_USD,
      });

      await chargeStudioCredits(admin, {
        generationId: inserted.id,
        userId: args.userId,
        privileged: args.privileged === true,
        estimatedCostUsd,
        kind,
      });

      const falInput = built.input;
      const providerFalInput: Record<string, unknown> = { ...falInput };
      if (Array.isArray((falInput as any).image_urls)) {
        providerFalInput.image_urls = providerReferenceUrls;
      }
      if (typeof (falInput as any).image_url === "string" && providerReferenceUrls[0]) {
        providerFalInput.image_url = providerReferenceUrls[0];
      }

      const requestId = await submitFalJob(endpointId, providerFalInput, webhookUrl);

      const { data: updated } = await admin
        .from("studio_generations")
        .update({
          status: "running",
          provider_model: endpointId,
          provider_request_id: requestId,
          estimated_cost_usd: estimatedCostUsd,
          estimated_credits: creditsFromUsd(estimatedCostUsd),
          input_payload: {
            ...falInput,
            image_model: imageModel.key,
            image_param_kind: imageModel.paramKind,
            [`requested_${imageModel.paramKind}`]: built.requestedOption,
            [`submitted_${imageModel.paramKind}`]: built.submittedOption,
          },
        })
        .eq("id", inserted.id)
        .select("*")
        .single();

      return serializeGeneration(updated ?? inserted, args.privileged === true);
    }


    const videoModel = getVideoModel(input.model);
    const duration = clampSeedanceDuration(input.duration ?? 5, videoModel);
    const generateAudio = videoModel.supportsAudio ? input.generateAudio !== false : null;
    // Only forward params the selected model supports; everything else is dropped.
    // Truthfulness: a resolution is only accepted for models that have the
    // field, and an unsupported value is rejected instead of silently clamped.
    const requestedVideoResolution = String(input.resolution ?? "").trim().toLowerCase();
    if (requestedVideoResolution && !videoModel.resolutions?.length) {
      throw new Error(`${videoModel.label} has no resolution setting — its output is provider-fixed`);
    }
    if (
      requestedVideoResolution && videoModel.resolutions?.length &&
      !videoModel.resolutions.includes(requestedVideoResolution)
    ) {
      throw new Error(
        `${videoModel.label} cannot render ${requestedVideoResolution.toUpperCase()} — supported: ${
          videoModel.resolutions.map((value) => value.toUpperCase()).join(", ")
        }`,
      );
    }
    const resolution = videoModel.resolutions?.length
      ? (requestedVideoResolution || "720p")
      : null;
    const aspect = requestedAspect(input.aspectRatio);
    const aspectRatio = videoModel.fixedAspect
      ? videoModel.fixedAspect
      : videoModel.aspectRatios
      ? (aspect && videoModel.aspectRatios.includes(aspect) ? aspect : VERTICAL_VIDEO_ASPECT_RATIO)
      : null;
    /**
     * Poly 2.5 is Seedance 2.5's provider contract with our style on top. Two differences from
     * every other video model, and both have to happen before the endpoint is chosen:
     *
     *   1. the prompt is ours, not the user's raw text (buildPolyPrompt);
     *   2. when the customer sends references, our style anchor is prepended as reference
     *        image 1, spending 1 of the provider's 30 slots and leaving the user 29.
     *
     * The second point used to read "there is ALWAYS at least one reference, so Poly never takes
     * the text-to-video path". That stopped being true the moment the anchor became conditional
     * on `hasReferences` (see below): with no customer references there is no anchor either, and
     * `textToVideo` on the next page is exactly `!polyStyleGuideUrl`. The anchor is withheld on
     * that path on purpose — as the only image in view it got COPIED, putting our dressing room
     * on screen — so text-to-video is a real, live Poly path, not an impossible one.
     */
    const isPoly = videoModel.key === "poly-2.5";
    let polyPrompt: string | null = null;
    let polyStripped: string[] = [];
    let polyStyleGuideUrl: string | null = null;
    let polyBrands: string[] = [];
    if (isPoly) {
      /**
       * `hasReferences` has to be decided BEFORE the prompt is built, and it has to be the same
       * condition that decides `polyStyleGuideUrl` below. Measured 2026-12-06: it was not. The
       * prompt always described "reference image 1", and with no user references no images were
       * sent at all, so four clips in eight drifted off-style. Both now read the one expression.
       */
      const hasReferences = providerReferenceUrls.length > 0;
      const built = buildPolyPrompt(prompt, { hasReferences });
      polyPrompt = built.prompt;
      polyStripped = built.removed;
      polyBrands = built.brands;
      /**
       * The anchor only goes in when the user sent at least one reference of their own. The
       * reference-to-video endpoint needs two images minimum, so an anchor alone cannot use it
       * — and the image-to-video endpoint would make the anchor the literal opening frame,
       * which puts our dressing room on screen. With no references Poly is text-to-video and
       * carries the style in the prompt alone.
       */
      polyStyleGuideUrl = hasReferences ? await getRetroEquipStyleGuide(admin) : null;
      if (providerReferenceUrls.length > POLY_MAX_USER_REFERENCES) {
        throw new Error(
          `Poly 2.5 takes up to ${POLY_MAX_USER_REFERENCES} reference images (one slot is our style anchor) \u2014 you sent ${providerReferenceUrls.length}`,
        );
      }
    }
    const videoPrompt = polyPrompt ?? prompt;
    const textToVideo = isPoly ? !polyStyleGuideUrl : !startImageUrl;
    /**
     * Multi-reference Seedance must go to the reference-to-video endpoint —
     * the image-to-video endpoint only accepts a single image_url, so REF 2..N
     * were silently dropped. Reference order is preserved as given.
     * Explicit Seedance 2.5 start/end anchors instead use image-to-video.
     */
    const multiReference = (isPoly && !textToVideo) ||
      (!textToVideo && !anchoredSeedance25 && videoModel.supportsMultiReference === true && referenceUrls.length >= 2);

    let endpointId = textToVideo
      ? textToVideoEndpoint(videoModel.endpointId)
      : multiReference
      ? referenceToVideoEndpoint(videoModel.key)
      : videoModel.endpointId;

    const estimatedCostUsd = await estimateUsd({
      endpointId,
      seconds: duration,
      fallbackUsdPerSecond: videoFallbackUsdPerSecond(videoModel, generateAudio) ?? null,
      resolution,
    });

    await chargeStudioCredits(admin, {
      generationId: inserted.id,
      userId: args.userId,
      privileged: args.privileged === true,
      estimatedCostUsd,
      kind,
    });

    let requestId: string;
    let payload: Record<string, unknown>;

    if (textToVideo) {
      payload = {
        prompt: videoPrompt,
        duration: String(duration),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(resolution ? { resolution } : {}),
        ...(generateAudio === null ? {} : { generate_audio: generateAudio }),
        ...(videoModel.family === "kling3" ? { cfg_scale: 0.5 } : {}),
      };
      requestId = await submitFalJob(endpointId, payload, webhookUrl);
    } else if (multiReference) {
      const submitted = await submitSeedanceReferenceVideoJob({
        modelKey: videoModel.key,
        prompt: videoPrompt,
        imageUrls: polyStyleGuideUrl ? [polyStyleGuideUrl, ...providerReferenceUrls] : providerReferenceUrls,
        duration,
        ...(resolution ? { resolution } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(generateAudio === null ? {} : { generateAudio }),
        webhookUrl,
      });
      requestId = submitted.requestId;
      endpointId = submitted.endpointId;
      payload = submitted.input;
    } else {
      payload = {
        prompt: videoPrompt,
        init_image: startImageUrl,
        ...(endFrameUrl ? { end_frame_image: endFrameUrl } : {}),
        duration,
        ...(resolution ? { resolution } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(generateAudio === null ? {} : { generate_audio: generateAudio }),
      };
      const providerEndFrameUrl = endFrameUrl
        ? ((await resolveExecutionUrl(admin, endFrameUrl)) as string)
        : endFrameUrl;
      requestId = await submitVideoJob({
        prompt: videoPrompt,
        initImageUrl: providerStartImageUrl,
        ...(providerEndFrameUrl ? { endFrameUrl: providerEndFrameUrl } : {}),
        modelKey: videoModel.key,
        duration,
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(resolution ? { resolution } : {}),
        ...(generateAudio === null ? {} : { generateAudio }),
        webhookUrl,
      });
    }


    const { data: updated } = await admin
      .from("studio_generations")
      .update({
        status: "running",
        provider_model: endpointId,
        provider_request_id: requestId,
        estimated_cost_usd: estimatedCostUsd,
        estimated_credits: creditsFromUsd(estimatedCostUsd),
        input_payload: {
          ...payload,
          video_model: videoModel.key,
          /**
           * The customer's own references only. On Poly 2.5 payload.image_urls leads with our
           * style anchor, and the Studio renders this array as "References used" \u2014 storing it
           * verbatim would show every customer a thumbnail of our internal anchor as REF 1.
           */
          ...(polyStyleGuideUrl
            ? { image_urls: referenceUrls, retro_style_guide_url: polyStyleGuideUrl }
            : {}),
          ...(polyStripped.length ? { retro_stripped_conflicts: polyStripped } : {}),
        },
      })
      .eq("id", inserted.id)
      .select("*")
      .single();

    return serializeGeneration(updated ?? inserted, args.privileged === true);
  } catch (error) {
    const message = errorMessage(error);
    await admin
      .from("studio_generations")
      .update({
        status: "failed",
        error_log: message.slice(0, 10000),
        completed_at: new Date().toISOString(),
      })
      .eq("id", inserted.id);
    await refundStudioCreditsIfNeeded(admin, inserted.id);
    throw error;
  }
}

/**
 * Stability guards for the reconciliation path (production incident):
 * stuck `running` rows whose webhook never landed used to be re-checked on
 * every poll, fanning out an ever-growing pile of hanging provider calls.
 */
const STUCK_AFTER_MS = 20 * 60 * 1000;
// Kling video edits of a 15s clip routinely take 18+ minutes in fal's queue.
const VIDEO_STUCK_AFTER_MS = 45 * 60 * 1000;
const PROVIDER_CALL_TIMEOUT_MS = 10_000;
const MAX_RECONCILE_PER_CALL = 6;

class ProviderTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) =>
      setTimeout(
        () => reject(new ProviderTimeout(`${label} timed out after ${PROVIDER_CALL_TIMEOUT_MS}ms`)),
        PROVIDER_CALL_TIMEOUT_MS,
      )
    ),
  ]);
}

function isInFlight(row: any) {
  return row?.status === "queued" || row?.status === "running";
}

function ageMs(row: any) {
  const created = Date.parse(String(row?.created_at ?? ""));
  return Number.isFinite(created) ? Date.now() - created : 0;
}

function isStuck(row: any) {
  return isInFlight(row) && ageMs(row) > (row?.kind === "video" ? VIDEO_STUCK_AFTER_MS : STUCK_AFTER_MS);
}

/** Terminal-fail an in-flight row that never produced a provider result. */
async function expireGeneration(admin: AdminClient, row: any, privileged = false) {
  const { data: updated } = await admin
    .from("studio_generations")
    .update({
      status: "failed",
      error_log: `Generation timed out (no provider result within ${row?.kind === "video" ? 45 : 20}m)`,
      completed_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .select("*")
    .maybeSingle();
  await refundStudioCreditsIfNeeded(admin, row.id);
  return serializeGeneration(updated ?? { ...row, status: "failed" }, privileged);
}

/** Poll fal for a generation still in flight and persist any terminal result. */
async function syncGeneration(admin: AdminClient, row: any, privileged = false) {
  if (!isInFlight(row)) return serializeGeneration(row, privileged);
  if (isStuck(row)) return await expireGeneration(admin, row, privileged);
  if (!row.provider_request_id || !row.provider_model) {
    return serializeGeneration(row, privileged);
  }

  try {
    const status = await withTimeout(
      getFalQueueStatus(row.provider_model, row.provider_request_id),
      "queue status lookup",
    );
    const normalized = String(status ?? "").toUpperCase();
    if (normalized !== "COMPLETED" && normalized !== "OK") return serializeGeneration(row, privileged);

    const result = await withTimeout(
      getFalQueueResult(row.provider_model, row.provider_request_id),
      "queue result lookup",
    );
    const output = extractOutput(result);
    if (!output) throw new Error("The provider finished without returning a file");

    const { data: updated } = await admin
      .from("studio_generations")
      .update({
        status: "complete",
        output_url: output.url,
        output_type: output.type,
        completed_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .select("*")
      .single();

    // GS-PERF6: best-effort gallery thumbnail (never blocks or fails the row).
    const completed = updated ?? { ...row, status: "complete", output_url: output.url, output_type: output.type };
    if (!completed.preview_url) {
      await generatePreviewThumbnail(admin, completed);
    }
    await gradePolyClip(admin, completed);

    return serializeGeneration(updated ?? row, privileged);

  } catch (error) {
    // A hung/rate-limited provider call must never fail the row or the invocation.
    if (error instanceof ProviderTimeout) return serializeGeneration(row, privileged);

    const message = errorMessage(error);
    const isTransient = /queue status lookup failed|fetch|network|timed out/i.test(message);
    if (isTransient) return serializeGeneration(row, privileged);

    const detail = await providerFailureDetail(row).catch(() => null);

    const { data: updated } = await admin
      .from("studio_generations")
      .update({
        status: "failed",
        error_log: combineFailureMessage(message, detail),
        completed_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .select("*")
      .single();

    await refundStudioCreditsIfNeeded(admin, row.id);

    return serializeGeneration(updated ?? row, privileged);
  }
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  const admin = createAdminClient();
  const url = new URL(req.url);

  // fal webhook callback (no auth; the generation id is the shared secret).
  if (url.searchParams.get("callback") === "1") {
    const generationId = url.searchParams.get("generationId");
    if (!generationId) return json({ error: "Missing generationId" }, 400);

    try {
      const body = await req.json().catch(() => ({})) as {
        request_id?: string;
        status?: string;
        payload?: unknown;
        error?: string;
      };

      const { data: row } = await admin
        .from("studio_generations")
        .select("*")
        .eq("id", generationId)
        .maybeSingle();
      if (!row) return json({ error: "Generation not found" }, 404);
      if (body.request_id && row.provider_request_id && body.request_id !== row.provider_request_id) {
        return json({ error: "Request mismatch" }, 400);
      }
      if (row.status === "complete" || row.status === "failed") return json({ ok: true });

      const output = extractOutput(body.payload);
      const failed = String(body.status ?? "").toUpperCase() === "ERROR" || (!output && !!body.error);

      if (failed || !output) {
        // Let the poller reconcile if the payload was simply unusable.
        if (!body.error && !failed) return json({ ok: true });
        const detail = await providerFailureDetail(row);
        await admin
          .from("studio_generations")
          .update({
            status: "failed",
            error_log: combineFailureMessage(
              String(body.error ?? "Generation failed"),
              detail,
            ),
            completed_at: new Date().toISOString(),
          })
          .eq("id", row.id);
        await refundStudioCreditsIfNeeded(admin, row.id);
        return json({ ok: true });
      }

      await admin
        .from("studio_generations")
        .update({
          status: "complete",
          output_url: output.url,
          output_type: output.type,
          completed_at: new Date().toISOString(),
        })
        .eq("id", row.id);

      // GS-PERF6: best-effort gallery thumbnail; failures are swallowed.
      const completedRow = {
        ...row,
        status: "complete",
        output_url: output.url,
        output_type: output.type,
      };
      if (!row.preview_url) {
        await generatePreviewThumbnail(admin, { ...completedRow, preview_url: null });
      }
      // The webhook usually wins the race to a finished clip, so grading has to live here too —
      // hooking only the poller would leave most Poly clips ungraded. Both call sites guard on
      // `row.quality` already being set, so whichever arrives second is a no-op.
      await gradePolyClip(admin, completedRow);

      return json({ ok: true });

    } catch (error) {
      console.error("generate-studio callback failed:", errorMessage(error));
      return json({ error: errorMessage(error) }, 500);
    }
  }

  try {
    // Open to ANY signed-in user; credits are the gate, not a role.
    const user = await requireUser(req, admin);
    const roles = await getUserRoles(user.id, admin);
    // Raw provider failure detail is assembled ONLY for admin/dev callers.
    const privileged = roles.includes("admin") || roles.includes("dev");
    const body = await req.json().catch(() => ({})) as StartInput & {
      action?: string;
      generationId?: string;
      generationIds?: string[];
      /** `grade` only: re-grade rows that already carry a verdict. */
      force?: boolean;
      limit?: number;
      cursor?: { createdAt?: unknown; id?: unknown };
    };
    const action = body.action ?? (body.generationId ? "status" : "start");

    if (action === "status") {
      if (!body.generationId) throw new Error("generationId is required");
      const { data: row, error } = await admin
        .from("studio_generations")
        .select("*")
        .eq("id", body.generationId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!row) return json({ error: "Generation not found" }, 404);
      return json({
        generation: await signGenerationMedia(admin, await syncGeneration(admin, row, privileged)),
      });
    }

    if (action === "list" || action === "queue") {
      /**
       * GS-PERF1 (P0/P1/P13): the gallery read is a FAST DB READ ONLY.
       * No syncGeneration/FAL calls, no stuck-row expiry, no SELECT * —
       * webhooks are the completion path; `reconcile` is the explicit fallback.
       */
      const limit = Math.min(200, Math.max(1, Number(body.limit ?? 20)));
      /**
       * GS-PERF2: stable keyset cursor. Ordering is (created_at DESC, id DESC);
       * a cursor page keeps only rows strictly after it:
       *   created_at < cursor.createdAt
       *   OR (created_at = cursor.createdAt AND id < cursor.id)
       * PostgREST: or(created_at.lt.<ts>,and(created_at.eq.<ts>,id.lt.<id>))
       * (values URL-encoded — timestamps contain spaces/'+'). Fetch limit+1
       * to detect the next page without a count query.
       */
      const cursorCreatedAt = typeof body.cursor?.createdAt === "string"
        ? body.cursor.createdAt.trim()
        : "";
      const cursorId = typeof body.cursor?.id === "string" ? body.cursor.id.trim() : "";

      let query = admin
        .from("studio_generations")
        .select(LIST_SELECT)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit + 1);

      if (cursorCreatedAt && cursorId) {
        query = query.or(
          `created_at.lt.${cursorCreatedAt},and(created_at.eq.${cursorCreatedAt},id.lt.${cursorId})`,
        );
      }

      const { data: rows, error } = await query;
      if (error) throw new Error(error.message);

      const all = rows ?? [];
      const page = all.slice(0, limit);
      const last = page[page.length - 1] as { created_at?: string; id?: string } | undefined;
      const nextCursor = all.length > limit && last?.created_at && last?.id
        ? { createdAt: String(last.created_at), id: String(last.id) }
        : null;

      return json({
        generations: await signGenerationMediaList(admin, page.map(serializeGenerationListItem)),
        nextCursor,
      });
    }

    if (action === "detail") {
      // Heavy single-row read for the lightbox: full prompt, payload, debug, error.
      if (!body.generationId) throw new Error("generationId is required");
      const { data: row, error } = await admin
        .from("studio_generations")
        .select("*")
        .eq("id", body.generationId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!row) return json({ error: "Generation not found" }, 404);
      return json({ generation: await signGenerationMedia(admin, serializeGeneration(row, privileged)) });
    }

    if (action === "reconcile") {
      /**
       * Missed-webhook safety net ONLY — never invoked by ordinary gallery
       * rendering. Reconciles an explicit id list with bounded concurrency;
       * read-only against providers, never creates jobs (no duplicates).
       */
      const ids = (Array.isArray(body.generationIds) ? body.generationIds : [])
        .map((id) => String(id ?? "").trim())
        .filter(Boolean)
        .slice(0, MAX_RECONCILE_PER_CALL);
      if (!ids.length) throw new Error("generationIds is required");

      const { data: rows, error } = await admin
        .from("studio_generations")
        .select("*")
        .eq("user_id", user.id)
        .in("id", ids);
      if (error) throw new Error(error.message);

      const inFlightRows = (rows ?? []).filter(isInFlight);
      const reconciled = new Map<string, ReturnType<typeof serializeGeneration>>();
      const CONCURRENCY = 3;
      for (let i = 0; i < inFlightRows.length; i += CONCURRENCY) {
        const chunk = inFlightRows.slice(i, i + CONCURRENCY);
        const settled = await Promise.all(chunk.map((row) => syncGeneration(admin, row, privileged)));
        for (const entry of settled) reconciled.set(String(entry.id), entry);
      }

      const generations = await signGenerationMediaList(
        admin,
        (rows ?? []).map((row) => reconciled.get(row.id) ?? serializeGeneration(row, privileged)),
      );
      return json({ generations });
    }

    if (action === "backfill_previews") {
      /** GS-PERF6: admin/dev-only, idempotent thumbnail backfill. */
      if (!privileged) throw new Error("Admin access required");

      const { data: rows, error } = await admin
        .from("studio_generations")
        .select("id, status, output_url, output_type, preview_url")
        .eq("status", "complete")
        .eq("output_type", "image")
        .is("preview_url", null)
        .not("output_url", "is", null)
        .order("created_at", { ascending: false })
        .limit(25);
      if (error) throw new Error(error.message);

      const targets = rows ?? [];
      let processed = 0;
      const CONCURRENCY = 3;
      for (let i = 0; i < targets.length; i += CONCURRENCY) {
        const chunk = targets.slice(i, i + CONCURRENCY);
        const results = await Promise.all(
          chunk.map((row) => generatePreviewThumbnail(admin, row)),
        );
        processed += results.filter(Boolean).length;
      }

      const { count } = await admin
        .from("studio_generations")
        .select("id", { count: "exact", head: true })
        .eq("status", "complete")
        .eq("output_type", "image")
        .is("preview_url", null)
        .not("output_url", "is", null);

      return json({ processed, remaining: count ?? 0 });
    }

    /**
     * Admin/dev-only backfill for `quality`. Grading runs automatically at completion from now
     * on, so this exists for two cases that matter and no others:
     *
     *   1. clips finished BEFORE grading shipped. Eight Poly clips from the 2026-12-06
     *      measurement run are in that state, and they are the only clips whose correct answer
     *      is independently known (hand-graded at the time), so they are how the grader itself
     *      gets checked;
     *   2. a clip whose grade is NULL because the grader was unreachable when it completed.
     *
     * Costs a Gemini call per clip and nothing else — it never touches a video provider, never
     * regenerates and never bills credits, so it cannot quietly spend $2.37. `force` re-grades
     * rows that already have a verdict; without it, gradePolyClip's own guard skips them, so
     * repeated calls are free.
     */
    if (action === "grade") {
      if (!privileged) throw new Error("Admin access required");
      const ids = Array.isArray(body.generationIds)
        ? body.generationIds.map((id) => String(id)).filter(Boolean).slice(0, 25)
        : [];

      let query = admin
        .from("studio_generations")
        .select("*")
        .eq("status", "complete")
        .eq("output_type", "video");
      // No ids means "every ungraded Poly clip", newest first. Explicit ids skip the NULL
      // filter so a named row can be re-graded with force.
      query = ids.length ? query.in("id", ids) : query.is("quality", null);
      const { data: rows, error } = await query
        .order("created_at", { ascending: false })
        .limit(25);
      if (error) throw new Error(error.message);

      const force = body.force === true;
      const targets = (rows ?? []).filter((row: any) => row.input_payload?.video_model === "poly-2.5");
      // Serial, not concurrent: this is a manual backfill of at most 25 rows and the grader
      // reads a whole video per call. Nothing is waiting on it.
      for (const row of targets) {
        await gradePolyClip(admin, force ? { ...row, quality: null } : row);
      }

      const { data: after } = await admin
        .from("studio_generations")
        .select("id, prompt, quality")
        .in("id", targets.map((row: any) => row.id));

      return json({
        requested: targets.length,
        results: (after ?? []).map((row: any) => ({
          id: row.id,
          scene: String(row.prompt ?? "").slice(0, 120),
          quality: row.quality ?? null,
        })),
      });
    }



    if (action === "set_favorite") {
      const generationId = String(body.generationId ?? "").trim();
      if (!generationId) throw new Error("generationId is required");
      const favorited = (body as { favorited?: unknown }).favorited === true;

      const { data: row, error } = await admin
        .from("studio_generations")
        .update({ favorited })
        .eq("id", generationId)
        .eq("user_id", user.id)
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!row) return json({ error: "Generation not found" }, 404);
      return json({ generation: await signGenerationMedia(admin, serializeGeneration(row, privileged)) });
    }

    if (action === "delete") {
      const ids = (Array.isArray(body.generationIds) ? body.generationIds : [body.generationId])
        .map((id) => String(id ?? "").trim())
        .filter(Boolean);
      if (!ids.length) throw new Error("Select at least one asset to delete");

      const { data: rows, error: readError } = await admin
        .from("studio_generations")
        .select("id, output_url")
        .eq("user_id", user.id)
        .in("id", ids);
      if (readError) throw new Error(readError.message);

      // Best-effort: drop any stored file we own; provider-hosted files simply expire.
      const prefix = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/fuse-assets/`;
      const paths = (rows ?? [])
        .map((row) => String(row.output_url ?? ""))
        .filter((url) => url.startsWith(prefix))
        .map((url) => decodeURIComponent(url.slice(prefix.length)));
      if (paths.length) {
        await admin.storage.from("fuse-assets").remove(paths).catch(() => null);
      }

      const { error: deleteError } = await admin
        .from("studio_generations")
        .delete()
        .eq("user_id", user.id)
        .in("id", (rows ?? []).map((row) => row.id));
      if (deleteError) throw new Error(deleteError.message);

      return json({ deleted: (rows ?? []).length });
    }

    if (action !== "start") throw new Error(`Unsupported action: ${action}`);

    const generation = await startGeneration(admin, { input: body, userId: user.id, privileged });
    return json({ generation: await signGenerationMedia(admin, generation) });
  } catch (error) {
    const message = errorMessage(error);
    if (/INSUFFICIENT_CREDITS|Insufficient credits/i.test(message)) {
      return json({ error: "Not enough credits for this generation." }, 402);
    }
    const status = /access required|authorization|Authentication|bearer/i.test(message) ? 401 : 400;
    return json({ error: message }, status);
  }
});
