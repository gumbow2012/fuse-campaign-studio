import { createAdminClient, logAuditEvent } from "./supabase-admin.ts";
import { resolveExecutionUrl, resolveExecutionUrls, resolveRequiredVideoUrls } from "./asset-access.ts";
import { assertVideoReferenceRoute, referenceMediaType } from "./video-reference.ts";
import { applySourceEditFinishing, shouldFinishSourceEdit, type SourceEditFinishing } from "./source-edit-finishing.ts";
import {
  FAL_USD_PER_IMAGE,
  getFalPricing,
  getFalQueueResult,
  getFalQueueStatus,
  getFalRequestTelemetry,
  IMAGE_MODEL,
  VIDEO_MODEL,
  getVideoModel,
  clampSeedanceDuration,
  videoFallbackUsdPerSecond,
  buildVideoModelInput,
  VERTICAL_VIDEO_ASPECT_RATIO,
  normalizeVideoDuration,
  submitImageJob,
  submitRetroEquipImageJob,
  submitRetroStyledImageJob,
  RETRO_EQUIP_IMAGE_ENDPOINT,
  submitVideoJob,
  submitKlingVideoEditJob,
  submitSeedanceReferenceVideoJob, providerVideoKey} from "./fal.ts";
import { RETRO_EQUIP_RECIPE, retroEquipPrompt, retroEquipShot, retroLetteringCorrection } from "./retro-equip-graph.ts";
import { retryRetroLettering } from "./retro-equip-qa.ts";
import { getRetroEquipStyleGuide } from "./retro-equip-guide.ts";
import { finishRetroEquipPng, RetroEquipFrameError } from "./retro-equip-hud.ts";
import { refundRegenCreditsIfNeeded } from "./regeneration-run.ts";
import { readStoredRunEconomics } from "./creatorSurcharge.ts";
import {
  consumeFreeVideoEntitlementForJob,
  isFreeFirstVideoPayload,
  restoreFreeVideoEntitlementForJob,
} from "./free-video.ts";
import { sortEdgesByExecutionOrder, targetParamOrder } from "./edge-order.ts";

import { fillInputPlaceholders, isPromptNode, resolveNodePrompt } from "./prompt-nodes.ts";
import { ensureHatFilmContext, hatFilmPrompt, hatFilmStillInputs } from "./hat-film-runtime.ts";
import { hatFilmCorrection, hatFilmGateBeforeClip, loadQa } from "./hat-film-qa-gemini.ts";
import { QA_CLAIM_MS } from "./hat-film-qa.ts";
import { HAT_FILM_ASSEMBLY_KEY, emptyAssembly } from "./hat-film-assembly.ts";
import { HAT_FILM_CONTEXT_KEY } from "./hat-film-recipe.ts";
import { BRAND_DROP_IDS, BRAND_DROP_RECIPE, brandDropContextForJob } from "./brand-drop.ts";
import { brandDropStillPrompt, brandDropFrameUrls } from "./brand-drop-storyboard.ts";
import { checkBrandDropStill } from "./brand-drop-qa.ts";
import { STORE_LEVEL_CONTEXT, storeLevelContextForJob } from "./store-level-graph.ts";
import { STORE_LEVEL_SHOTS, storeLevelImageStep } from "./store-level-shots.ts";
import { storeLevelClipPrompt } from "./store-level-motion.ts";
import { checkStoreLevelFrame, stillAddress } from "./store-level-qa.ts";
import { probeMp4 as probeBrandDropMp4 } from "./mp4-source-audio-finish.ts";
import { buildIdentityLockedPrompt } from "./identity-lock.ts";
import {
  CAST_RUNTIME_KEY,
  castAuditMetadata,
  parseCastRuntime,
  resolveTemplateCast,
  type CastRuntime,
} from "./cast.ts";

/* ============ Seedance multi-reference (additive, isolated) ============ */

/** Provider cap: Seedance reference-to-video accepts up to 9 reference images. */
const SEEDANCE_MAX_REFERENCE_IMAGES = 9;

/**
 * True only when the node is EXPLICITLY configured for multi-reference
 * (prompt_config.video_mode === "multi_reference"), its model is a Seedance
 * reference-capable model, AND the step resolved 2+ images or a source video.
 * Without the explicit flag we always fall through to the single-image path.
 */
function isSeedanceMultiReferenceRequest(node: NodeRow, resolvedImageInputs: string[], resolvedVideoInputs: string[] = []) {
  if (node.prompt_config?.video_mode !== "multi_reference") return false;
  const model = getVideoModel(node.prompt_config?.video_model);
  if (model.family !== "seedance" || !model.supportsMultiReference) return false;
  return resolvedVideoInputs.length > 0 || (resolvedImageInputs ?? []).filter(Boolean).length >= 2;
}

/** Submits the known-good Seedance reference-to-video job for one video step. */
async function runSeedanceMultiReference(admin: AdminClient, args: {
  jobId: string;
  step: StepRow;
  node: NodeRow;
  prompt: string;
  imageUrls: string[];
  videoUrls: string[];
}) {
  const { node, step } = args;
  const model = getVideoModel(node.prompt_config?.video_model);
  const duration = clampSeedanceDuration(node.prompt_config?.duration, model);
  const resolution = model.resolutions?.includes(String(node.prompt_config?.resolution ?? "").toLowerCase())
    ? String(node.prompt_config?.resolution).toLowerCase()
    : "1080p";
  const aspectRatio = model.aspectRatios?.includes(String(node.prompt_config?.aspect_ratio ?? ""))
    ? String(node.prompt_config?.aspect_ratio)
    : VERTICAL_VIDEO_ASPECT_RATIO;
  const generateAudio = node.prompt_config?.generate_audio !== false;

  // Source-driven reconstruction must keep every approved visual reference.
  const maxReferenceImages = providerVideoKey(model) === "seedance-2.5" ? 30 : SEEDANCE_MAX_REFERENCE_IMAGES;
  const requestedImages = (args.imageUrls ?? []).filter(Boolean);
  if (args.videoUrls.length && requestedImages.length > maxReferenceImages) {
    throw new Error(`Choose at most ${maxReferenceImages} reference images for source-video reconstruction`);
  }
  const sentImages = requestedImages.slice(0, maxReferenceImages);
  const droppedImages = requestedImages.slice(maxReferenceImages);
  const capNote = droppedImages.length
    ? `${node.name}: ${requestedImages.length} reference images supplied, but ${model.label} reference-to-video accepts ${maxReferenceImages}. The last ${droppedImages.length} were not sent.`
    : null;
  if (capNote) console.warn(capNote);

  const { requestId, endpointId, input } = await submitSeedanceReferenceVideoJob({
    modelKey: model.key,
    prompt: args.prompt,
    imageUrls: sentImages,
    videoUrls: args.videoUrls,
    duration,
    resolution,
    aspectRatio,
    generateAudio,
    highQuality: node.prompt_config?.recipe === BRAND_DROP_RECIPE,
    webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/fal-webhook?jobId=${encodeURIComponent(args.jobId)}&stepId=${encodeURIComponent(step.id)}`,
  });


  const costEstimate = await getStepCostEstimate(
    endpointId,
    { ...(node.prompt_config ?? {}), duration },
    {
      fallbackUsdPerSecond: videoFallbackUsdPerSecond(model, generateAudio),
      seconds: duration,
    },
  );

  await admin
    .from("execution_steps")
    .update({
      provider_model: endpointId,
      provider_request_id: requestId,
      input_payload: {
        ...(step.input_payload ?? {}),
        ...input,
        video_model: model.key,
        multi_reference: true,
        reference_image_count: sentImages.length,
        reference_video_count: args.videoUrls.length,
        ...(capNote
          ? { reference_images_dropped: droppedImages.length, reference_cap_note: capNote }
          : {}),
      },
      output_payload: {
        requestId,
        status: "queued",
        ...(capNote ? { note: capNote } : {}),
        telemetry: {
          estimatedCostUsd: costEstimate?.estimatedCostUsd ?? null,
          billingUnit: costEstimate?.unit ?? null,
          billingQuantity: costEstimate?.quantity ?? null,
          unitPriceUsd: costEstimate?.unitPriceUsd ?? null,
          currency: costEstimate?.currency ?? null,
        },
      },
    })
    .eq("id", step.id);

  return requestId;
}

type NodeRow = {
  id: string;
  name: string;
  node_type: "user_input" | "image_gen" | "video_gen";
  prompt_config: Record<string, unknown> | null;
  default_asset_id: string | null;
};

type EdgeRow = {
  id?: string;
  source_node_id: string;
  target_node_id: string;
  mapping_logic: { target_param?: string; edge_order?: number; sort_order?: number } | null;
};

type StepRow = {
  id: string;
  job_id?: string;
  node_id: string;
  status: string;
  provider_model?: string | null;
  provider_request_id: string | null;
  output_asset_id: string | null;
  input_payload?: Record<string, unknown> | null;
  output_payload?: Record<string, unknown> | null;
  error_log?: string | null;
  started_at?: string | null;
  nodes?: {
    name?: string | null;
    node_type?: string | null;
    prompt_config?: Record<string, unknown> | null;
  } | null;
  assets?: { supabase_storage_url?: string | null } | null;
};

type AssetRow = {
  id: string;
  supabase_storage_url: string;
  asset_type: string;
  metadata: Record<string, unknown> | null;
};

type ResolvedOutput = {
  assetId?: string;
  url: string;
  type: "image" | "video";
};

type AdminClient = ReturnType<typeof createAdminClient>;

export const PAPARAZZI_VERSION_ID = "34239a27-27ed-4b1f-8fc9-6a0f1e1ac778";

function refundDescription(jobId: string) {
  return `Refund template run credits (${jobId})`;
}

export async function refundJobCreditsIfNeeded(
  admin: AdminClient,
  args: {
    jobId: string;
    reason: string;
    requestId?: string | null;
  },
) {
  const { data: job, error: jobError } = await admin
    .from("execution_jobs")
    .select("id, user_id, template_id")
    .eq("id", args.jobId)
    .maybeSingle();
  if (jobError) throw new Error(jobError.message);
  if (!job?.user_id) {
    return { refunded: false, reason: "no_user" as const };
  }

  const refundDesc = refundDescription(args.jobId);
  const { data: existingRefund, error: existingRefundError } = await admin
    .from("credit_ledger")
    .select("id")
    .eq("user_id", job.user_id)
    .eq("type", "refund")
    .eq("description", refundDesc)
    .maybeSingle();
  if (existingRefundError) throw new Error(existingRefundError.message);
  if (existingRefund?.id) {
    return { refunded: false, reason: "already_refunded" as const };
  }

  const { data: debitRows, error: debitError } = await admin
    .from("credit_ledger")
    .select("id, amount, description")
    .eq("user_id", job.user_id)
    .eq("type", "run_template")
    .lt("amount", 0)
    .ilike("description", `%(${args.jobId})`)
    .order("created_at", { ascending: true })
    .limit(1);
  if (debitError) throw new Error(debitError.message);

  const debit = debitRows?.[0];
  if (!debit) {
    return { refunded: false, reason: "no_debit_found" as const };
  }

  const refundAmount = Math.abs(Number(debit.amount ?? 0));
  if (!refundAmount) {
    return { refunded: false, reason: "invalid_debit_amount" as const };
  }

  const { data: refundRows, error: refundError } = await admin.rpc("apply_credit_transaction", {
    p_user_id: job.user_id,
    p_amount: refundAmount,
    p_type: "refund",
    p_description: refundDesc,
    p_template_id: job.template_id,
    p_project_id: null,
    p_step_id: null,
  });
  if (refundError) {
    // Unique index credit_ledger_refund_description_key (migration
    // 20261214000000) makes a concurrent second refund for the same job a
    // no-op instead of a double credit. The losing writer lands here.
    if ((refundError as { code?: string }).code === "23505") {
      return { refunded: false, reason: "already_refunded" as const };
    }
    throw new Error(refundError.message);
  }

  const refundRow = Array.isArray(refundRows) ? refundRows[0] : null;
  await logAuditEvent({
    eventType: "template.run.refunded",
    message: `Refunded ${refundAmount} credits for failed template run.`,
    source: "template-runner",
    requestId: args.requestId ?? null,
    jobId: job.id,
    templateId: job.template_id,
    metadata: {
      refund_amount: refundAmount,
      refund_ledger_id: refundRow?.ledger_id ?? null,
      refund_reason: args.reason,
      original_ledger_id: debit.id,
      original_description: debit.description ?? null,
    },
  }, admin);

  await reverseCreatorEarningForJob(admin, {
    jobId: args.jobId,
    reason: args.reason,
    requestId: args.requestId ?? null,
  });

  return { refunded: true, amount: refundAmount, ledgerId: refundRow?.ledger_id ?? null };
}

/**
 * P5C — create the ONE immutable creator earning for a successful customer run.
 * Idempotent via the UNIQUE constraint on `creator_earnings.campaign_run_id`.
 * Never throws: earnings must never break a completed run.
 */
export async function createCreatorEarningForJob(
  admin: AdminClient,
  args: { jobId: string; requestId?: string | null },
) {
  try {
    const { data: job } = await admin
      .from("execution_jobs")
      .select("id, user_id, template_id, status, input_payload")
      .eq("id", args.jobId)
      .maybeSingle();
    if (!job || job.status !== "complete" || !job.user_id) return { created: false };

    // F2G — promotional free first video runs never generate a creator royalty.
    if (isFreeFirstVideoPayload((job as any).input_payload)) return { created: false };

    const economics = readStoredRunEconomics((job as any).input_payload);
    if (!economics) return { created: false };
    if (economics.creator_id === job.user_id) return { created: false };
    if (economics.creator_earning_cents <= 0) return { created: false };

    const availableAt = new Date(Date.now() + economics.payout_hold_days * 86_400_000).toISOString();

    const { error } = await admin.from("creator_earnings").insert({
      campaign_run_id: job.id,
      creator_id: economics.creator_id,
      customer_id: job.user_id,
      template_id: job.template_id,
      base_run_credits: economics.base_run_credits,
      marketplace_surcharge_credits: economics.surcharge_credits,
      total_customer_credits: economics.total_customer_credits,
      creator_share_bps: economics.creator_share_bps,
      fuse_share_bps: economics.fuse_share_bps,
      creator_royalty_target_cents: economics.royalty_cents,
      creator_earning_cents: economics.creator_earning_cents,
      fuse_marketplace_revenue_cents: economics.fuse_marketplace_revenue_cents,
      economics_version: economics.economics_version,
      status: "pending",
      available_at: availableAt,
    });
    if (error) {
      // Duplicate = already recorded for this run; anything else is logged only.
      if (!/duplicate key|unique/i.test(error.message)) {
        console.error(`[creator-earnings] insert failed for job ${args.jobId}: ${error.message}`);
      }
      return { created: false };
    }

    await logAuditEvent({
      eventType: "creator.earning.created",
      message: `Recorded creator earning of ${economics.creator_earning_cents} cents.`,
      source: "template-runner",
      requestId: args.requestId ?? null,
      jobId: job.id,
      templateId: job.template_id,
      metadata: { ...economics },
    }, admin);

    return { created: true };
  } catch (error) {
    console.error(`[creator-earnings] unexpected failure: ${error instanceof Error ? error.message : error}`);
    return { created: false };
  }
}

/**
 * P5C — reverse a pending/available earning when the customer is refunded.
 * PAID earnings are never mutated; they are logged for manual reconciliation.
 */
export async function reverseCreatorEarningForJob(
  admin: AdminClient,
  args: { jobId: string; reason: string; requestId?: string | null },
) {
  try {
    const { data: earning } = await admin
      .from("creator_earnings")
      .select("id, status, creator_id, creator_earning_cents")
      .eq("campaign_run_id", args.jobId)
      .maybeSingle();
    if (!earning) return { reversed: false };

    const status = String((earning as any).status ?? "");
    if (status === "reversed") return { reversed: false };

    if (status === "paid") {
      await logAuditEvent({
        eventType: "creator.earning.reversal_blocked",
        message: "Customer run refunded after the creator earning was already paid out.",
        source: "template-runner",
        requestId: args.requestId ?? null,
        jobId: args.jobId,
        metadata: {
          earning_id: (earning as any).id,
          creator_id: (earning as any).creator_id,
          creator_earning_cents: (earning as any).creator_earning_cents,
          refund_reason: args.reason,
        },
      }, admin);
      return { reversed: false, blocked: true };
    }

    const { error } = await admin
      .from("creator_earnings")
      .update({
        status: "reversed",
        reversed_at: new Date().toISOString(),
        reversal_reason: args.reason.slice(0, 500),
      })
      .eq("id", (earning as any).id)
      .neq("status", "paid");
    if (error) {
      console.error(`[creator-earnings] reversal failed for job ${args.jobId}: ${error.message}`);
      return { reversed: false };
    }

    await logAuditEvent({
      eventType: "creator.earning.reversed",
      message: "Reversed creator earning after customer refund.",
      source: "template-runner",
      requestId: args.requestId ?? null,
      jobId: args.jobId,
      metadata: {
        earning_id: (earning as any).id,
        creator_id: (earning as any).creator_id,
        creator_earning_cents: (earning as any).creator_earning_cents,
        refund_reason: args.reason,
      },
    }, admin);

    return { reversed: true };
  } catch (error) {
    console.error(`[creator-earnings] unexpected reversal failure: ${error instanceof Error ? error.message : error}`);
    return { reversed: false };
  }
}

export function parseOutputExposed(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value === "true";
  return null;
}

function extractProviderDetail(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = extractProviderDetail(item);
      if (nested) return nested;
    }
    return null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return extractProviderDetail(
      record.detail ??
        record.error ??
        record.message ??
        record.msg ??
        null,
    );
  }
  return String(value);
}

function normalizeProviderError(error: unknown) {
  if (error instanceof Error) {
    const detailMatch = error.message.match(/"detail":"([^"]+)"/);
    if (detailMatch?.[1]) {
      return {
        message: detailMatch[1],
        rawPayload: { detail: detailMatch[1] },
      };
    }

    return {
      message: error.message,
      rawPayload: { detail: error.message },
    };
  }

  const message = String(error);
  return {
    message,
    rawPayload: { detail: message },
  };
}

export function collectDeliverableOutputs(steps: StepRow[], outputExposureByNodeId: Map<string, boolean | null>) {
  const completed = steps.filter((step: any) => step.output_asset_id && step.assets?.supabase_storage_url);
  const hasExplicitFlags = completed.some((step) => outputExposureByNodeId.get(step.node_id) !== null);

  const deliverables = completed
    .filter((step) => !hasExplicitFlags || outputExposureByNodeId.get(step.node_id) === true)
    .sort((a: any, b: any) => {
      const aPrompt = a.nodes?.prompt_config ?? {};
      const bPrompt = b.nodes?.prompt_config ?? {};
      const aOrder = Number(aPrompt.output_order ?? aPrompt.sort_order ?? Number.MAX_SAFE_INTEGER);
      const bOrder = Number(bPrompt.output_order ?? bPrompt.sort_order ?? Number.MAX_SAFE_INTEGER);

      if (aOrder !== bOrder) return aOrder - bOrder;
      return String(a.node_id).localeCompare(String(b.node_id));
    });

  return deliverables
    .map((step: any, index: number) => ({
      outputNumber: index + 1,
      stepId: step.id,
      nodeId: step.node_id,
      label: step.nodes?.name ?? "Output",
      type: step.nodes?.node_type === "video_gen" ? "video" : "image",
      url: step.assets.supabase_storage_url,
    }));
}

export async function loadOutputExposureByNodeId(
  admin: AdminClient,
  nodeIds: string[],
) {
  const uniqueNodeIds = [...new Set(nodeIds.filter(Boolean))];
  if (!uniqueNodeIds.length) return new Map<string, boolean | null>();

  const { data: outputNodes, error } = await admin
    .from("nodes")
    .select("id, prompt_config")
    .in("id", uniqueNodeIds);

  if (error) throw new Error(error.message);

  return new Map(
    (outputNodes ?? []).map((node: any) => [node.id, parseOutputExposed(node.prompt_config?.output_exposed)]),
  );
}

function isStepReady(
  step: StepRow,
  incomingEdges: EdgeRow[],
  resolved: Map<string, ResolvedOutput>,
  skippedInputs: Set<string> = new Set(),
) {
  return incomingEdges.length > 0 &&
    incomingEdges.some((edge) => resolved.has(edge.source_node_id)) &&
    incomingEdges.every((edge) => resolved.has(edge.source_node_id) || skippedInputs.has(edge.source_node_id));
}

function pickPassthroughValue(entries: Array<[string, ResolvedOutput]>) {
  return [...entries]
    .sort(([a], [b]) => targetParamOrder(a) - targetParamOrder(b))
    .at(-1)?.[1] ?? null;
}

function isoDiffMs(start?: string | null, end?: string | null) {
  if (!start || !end) return null;
  return Math.max(0, new Date(end).getTime() - new Date(start).getTime());
}

function getNodeReferenceAsset(node: NodeRow, assetMap: Map<string, AssetRow>) {
  if (!node.default_asset_id) return null;
  const asset = assetMap.get(node.default_asset_id);
  if (!asset?.supabase_storage_url) return null;
  return {
    assetId: asset.id,
    url: asset.supabase_storage_url,
    type: referenceMediaType(asset.asset_type, node.prompt_config),
  };
}

function estimateBillingQuantity(args: {
  endpointId: string;
  unit: string;
  promptConfig?: Record<string, unknown> | null;
}) {
  const unit = args.unit.toLowerCase();
  if (unit.includes("image")) {
    return Number(args.promptConfig?.num_images ?? 1);
  }
  if (unit.includes("second")) {
    if (args.endpointId.includes("seedance")) {
      const seconds = Number(args.promptConfig?.duration ?? 5);
      return Number.isFinite(seconds) && seconds > 0 ? seconds : 5;
    }
    return normalizeVideoDuration(args.promptConfig?.duration);
  }
  return 1;
}

function videoDuration(value: unknown) {
  return normalizeVideoDuration(value);
}

async function getStepCostEstimate(
  endpointId: string,
  promptConfig?: Record<string, unknown> | null,
  fallback?: { fallbackUsdPerSecond?: number; seconds?: number },
) {
  const perImage = FAL_USD_PER_IMAGE[endpointId];
  if (perImage) {
    const quantity = Number(promptConfig?.num_images ?? 1) || 1;
    return {
      endpointId,
      unit: "image",
      unitPriceUsd: perImage,
      quantity,
      estimatedCostUsd: Number((perImage * quantity).toFixed(6)),
      currency: "USD",
    };
  }

  try {
    const pricing = await getFalPricing(endpointId);
    if (!pricing) {
      if (fallback?.fallbackUsdPerSecond && fallback.seconds) {
        return {
          endpointId,
          unit: "second",
          unitPriceUsd: fallback.fallbackUsdPerSecond,
          quantity: fallback.seconds,
          estimatedCostUsd: Number((fallback.fallbackUsdPerSecond * fallback.seconds).toFixed(6)),
          currency: "USD",
        };
      }
      return null;
    }

    const quantity = estimateBillingQuantity({
      endpointId,
      unit: pricing.unit,
      promptConfig,
    });

    return {
      endpointId,
      unit: pricing.unit,
      unitPriceUsd: pricing.unit_price,
      quantity,
      estimatedCostUsd: Number((pricing.unit_price * quantity).toFixed(6)),
      currency: pricing.currency,
    };
  } catch {
    if (fallback?.fallbackUsdPerSecond && fallback.seconds) {
      return {
        endpointId,
        unit: "second",
        unitPriceUsd: fallback.fallbackUsdPerSecond,
        quantity: fallback.seconds,
        estimatedCostUsd: Number((fallback.fallbackUsdPerSecond * fallback.seconds).toFixed(6)),
        currency: "USD",
      };
    }
    return null;
  }
}


export async function uploadRemoteAsset(admin: AdminClient, args: {
  jobId: string;
  stepId: string;
  kind: "image" | "video";
  sourceUrl: string;
  metadata?: Record<string, unknown>;
  /** Source-edit finishing context (gated inside; other routes pass through). */
  finish?: { inputPayload?: Record<string, unknown> | null; nodeId?: string | null };
}): Promise<AssetRow & { finishing?: SourceEditFinishing | null }> {
  const gated = args.kind === "video" && !!args.finish && shouldFinishSourceEdit(args.finish.inputPayload);
  const response = await fetch(args.sourceUrl);
  if (!response.ok) throw new Error(`Failed to fetch generated ${args.kind}: ${response.status}`);

  let contentType = response.headers.get("content-type") ??
    (args.kind === "video" ? "video/mp4" : "image/png");
  let bytes = new Uint8Array(await response.arrayBuffer());
  const retroShot = args.kind === "image" ? retroEquipShot(args.finish?.inputPayload?.retro_equip as Record<string, unknown> | undefined) : undefined;
  if (retroShot) {
    bytes = await finishRetroEquipPng(bytes, retroShot);
    contentType = "image/png";
  }
  if (args.kind === "video" && args.finish?.nodeId === BRAND_DROP_IDS.film) {
    const probe = probeBrandDropMp4(bytes);
    if (probe.width !== 1080 || probe.height !== 1920 || Math.abs(probe.duration_ms - 30000) > 250 || !probe.has_audio || Math.abs(probe.audio_duration_ms - probe.duration_ms) > 250) {
      const message = "Brand Drop output did not pass the 1080p, 30-second native-audio check.";
      await admin.from("execution_steps").update({ status: "failed", error_log: message, completed_at: new Date().toISOString(), output_payload: { sourceUrl: args.sourceUrl, probe } }).eq("id", args.stepId);
      await finalizeJobIfTerminal(admin, args.jobId);
      throw new Error(message);
    }
  }
  let finishing: SourceEditFinishing | null = null;
  if (gated) {
    const result = await applySourceEditFinishing(admin, {
      inputPayload: args.finish!.inputPayload,
      nodeId: args.finish!.nodeId,
      providerUrl: args.sourceUrl,
      generated: bytes,
    });
    bytes = result.bytes;
    finishing = result.finishing;
    if (finishing?.status === "finished") contentType = "video/mp4";
  }
  const extension = contentType.includes("mp4")
    ? "mp4"
    : contentType.includes("webm")
    ? "webm"
    : contentType.includes("jpeg")
    ? "jpg"
    : "png";
  const storagePath = `system/jobs/${args.jobId}/${args.stepId}.${extension}`;

  const { error: uploadError } = await admin.storage
    .from("fuse-assets")
    .upload(storagePath, bytes, {
      upsert: true,
      contentType,
    });
  if (uploadError) throw new Error(uploadError.message);

  const publicUrl =
    `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/fuse-assets/${storagePath}`;

  const { data: asset, error: assetError } = await admin
    .from("assets")
    .insert({
      supabase_storage_url: publicUrl,
      asset_type: args.kind === "video" ? "generated_video" : "generated_image",
      metadata: finishing ? { ...(args.metadata ?? {}), source_edit_finishing: finishing } : args.metadata ?? {},
    })
    .select()
    .single();
  if (assetError || !asset) throw new Error(assetError?.message ?? "Failed to insert asset row");

  return { ...(asset as AssetRow), finishing };
}

export async function refreshJobProgress(admin: AdminClient, jobId: string) {
  const { data: steps, error } = await admin
    .from("execution_steps")
    .select("status")
    .eq("job_id", jobId);
  if (error || !steps?.length) return;

  const total = steps.length;
  const completed = steps.filter((step) => step.status === "complete").length;
  const failed = steps.some((step) => step.status === "failed");
  const active = steps.some((step) => step.status === "running");
  const progress = failed ? 0 : Math.min(95, Math.floor((completed / total) * 100));

  await admin
    .from("execution_jobs")
    .update({
      status: failed ? "failed" : active ? "running" : "queued",
      progress,
    })
    .eq("id", jobId);
}

export async function failAsyncStep(admin: AdminClient, step: StepRow, errorMessage: string) {
  const completedAt = new Date().toISOString();

  await admin
    .from("execution_steps")
    .update({
      status: "failed",
      error_log: errorMessage,
      completed_at: completedAt,
      execution_time_ms: step.started_at ? Math.max(0, new Date(completedAt).getTime() - new Date(step.started_at).getTime()) : null,
    })
    .eq("id", step.id);
}

async function resetInterruptedSubmissionStep(admin: AdminClient, step: StepRow, detail: string) {
  await admin
    .from("execution_steps")
    .update({
      status: "pending",
      provider: null,
      provider_model: null,
      provider_request_id: null,
      started_at: null,
      completed_at: null,
      execution_time_ms: null,
      error_log: null,
      output_payload: {
        ...(step.output_payload ?? {}),
        rawPayload: { detail },
      },
    })
    .eq("id", step.id);
}

async function failJob(
  admin: AdminClient,
  jobId: string,
  errorMessage: string,
) {
  const completedAt = new Date().toISOString();
  const { data: steps, error } = await admin
    .from("execution_steps")
    .select("id, status, started_at, output_payload, error_log")
    .eq("job_id", jobId);
  if (error) throw new Error(error.message);

  const staleSteps = (steps ?? []).filter((step: any) => step.status !== "complete" && step.status !== "failed");
  for (const step of staleSteps) {
    const executionTimeMs = step.started_at
      ? Math.max(0, new Date(completedAt).getTime() - new Date(step.started_at).getTime())
      : null;

    await admin
      .from("execution_steps")
      .update({
        status: "failed",
        error_log: step.error_log ?? errorMessage,
        completed_at: completedAt,
        execution_time_ms: executionTimeMs,
        output_payload: {
          ...(step.output_payload ?? {}),
          rawPayload: {
            detail: step.error_log ?? errorMessage,
          },
        },
      })
      .eq("id", step.id);
  }

  await admin
    .from("execution_jobs")
    .update({
      status: "failed",
      progress: 0,
      error_log: errorMessage,
      completed_at: completedAt,
    })
    .eq("id", jobId);

  await refundJobCreditsIfNeeded(admin, {
    jobId,
    reason: errorMessage,
  });

  // TR7 — a failed regeneration must not keep the user's credits. Scoped to
  // regen debits only (type rerun_step + regen marker), never the run debit.
  try {
    await refundRegenCreditsIfNeeded(admin, { jobId, reason: errorMessage });
  } catch (error) {
    console.error("regen refund failed:", error instanceof Error ? error.message : String(error));
  }

  // F2 — a failed free first video is NOT consumed: reserved -> available.
  await restoreFreeVideoEntitlementForJob(admin, jobId);
}

async function completeBlankPromptStep(
  admin: AdminClient,
  args: {
    jobId: string;
    stepId: string;
    node: NodeRow;
    params: Map<string, ResolvedOutput>;
  },
) {
  const passthrough = pickPassthroughValue([...args.params.entries()]);
  const completedAt = new Date().toISOString();

  if (!passthrough) {
    await admin
      .from("execution_steps")
      .update({
        status: "complete",
        completed_at: completedAt,
        execution_time_ms: 0,
        error_log: null,
        output_payload: {
          status: "skipped",
          rawPayload: {
            detail: "Skipped blank-prompt internal node",
          },
        },
      })
      .eq("id", args.stepId);
    return null;
  }

  let outputAssetId = passthrough.assetId ?? null;
  let outputUrl = passthrough.url;

  if (!outputAssetId) {
    const uploaded = await uploadRemoteAsset(admin, {
      jobId: args.jobId,
      stepId: args.stepId,
      kind: passthrough.type,
      sourceUrl: passthrough.url,
      metadata: {
        nodeId: args.node.id,
        nodeName: args.node.name,
        passthrough: true,
      },
    });
    outputAssetId = uploaded.id;
    outputUrl = uploaded.supabase_storage_url;
  }

  await admin
    .from("execution_steps")
    .update({
      status: "complete",
      output_asset_id: outputAssetId,
      completed_at: completedAt,
      execution_time_ms: 0,
      error_log: null,
      output_payload: {
        status: "passthrough",
        outputUrl,
        rawPayload: {
          detail: "Passed through blank-prompt internal node",
        },
      },
    })
    .eq("id", args.stepId);

  return {
    assetId: outputAssetId,
    url: outputUrl,
    type: passthrough.type,
  } satisfies ResolvedOutput;
}

async function completeOrphanExecutionStep(
  admin: AdminClient,
  step: StepRow,
  node: NodeRow,
) {
  const completedAt = new Date().toISOString();

  await admin
    .from("execution_steps")
    .update({
      status: "complete",
      completed_at: completedAt,
      execution_time_ms: 0,
      error_log: null,
      output_payload: {
        ...(step.output_payload ?? {}),
        status: "skipped",
        rawPayload: {
          detail: "Skipped orphan execution node with no incoming edges",
        },
      },
    })
    .eq("id", step.id);

  await logAuditEvent({
    eventType: "template.run.skipped_orphan_node",
    message: `Skipped orphan execution node ${node.name}.`,
    source: "template-runner",
    jobId: step.job_id ?? null,
    metadata: {
      node_id: node.id,
      node_name: node.name,
      node_type: node.node_type,
    },
  }, admin);
}

export async function completeAsyncStep(
  admin: AdminClient,
  step: StepRow,
  requestId: string,
  args: { outputUrl: string; kind: "image" | "video" },
) {
  if (!step.job_id) throw new Error("Step job_id is required");
  if (args.kind === "image") {
    const check = await checkBrandDropStill(admin, step, requestId, args.outputUrl);
    if (check.handled) { await finalizeJobIfTerminal(admin, step.job_id); return; }
    if (check.payload) step.output_payload = check.payload;
    const storeCheck = await checkStoreLevelFrame(admin, step, requestId, args.outputUrl);
    if (storeCheck.handled) { await finalizeJobIfTerminal(admin, step.job_id); return; }
    if (storeCheck.payload) step.output_payload = storeCheck.payload;
  }

  const falTelemetry = step.provider_model
    ? await getFalRequestTelemetry(step.provider_model, requestId).catch(() => null)
    : null;
  const completedAt = new Date().toISOString();
  const executionTimeMs = step.started_at
    ? Math.max(0, new Date(completedAt).getTime() - new Date(step.started_at).getTime())
    : null;

  let asset: Awaited<ReturnType<typeof uploadRemoteAsset>>;
  try {
    asset = await uploadRemoteAsset(admin, {
      jobId: step.job_id,
      stepId: step.id,
      kind: args.kind,
      sourceUrl: args.outputUrl,
      metadata: {
        nodeId: step.node_id,
        nodeName: step.nodes?.name ?? "Output",
        falRequestId: requestId,
      },
      finish: { inputPayload: step.input_payload ?? null, nodeId: step.node_id },
    });
  } catch (error) {
    if (!(error instanceof RetroEquipFrameError)) throw error;
    await failAsyncStep(admin, step, error.message);
    await finalizeJobIfTerminal(admin, step.job_id);
    return false;
  }

  // Lettering gate: a retro product shot that misspells the product's own wording goes back for
  // one resubmit instead of completing. Runs after the upload so the HUD-finished frame is what
  // gets judged, and only for retro steps — every other template reaches the write untouched.
  if (
    args.kind === "image" &&
    retroEquipShot(step.input_payload?.retro_equip as Record<string, unknown> | undefined) &&
    await retryRetroLettering(admin, step, requestId, args.outputUrl)
  ) {
    return false;
  }

  await admin
    .from("execution_steps")
    .update({
      status: "complete",
      output_asset_id: asset.id,
      completed_at: completedAt,
      execution_time_ms: executionTimeMs,
      error_log: null,
      output_payload: {
        ...(step.output_payload ?? {}),
        requestId,
        sourceUrl: args.outputUrl,
        outputUrl: asset.supabase_storage_url,
        ...(asset.finishing ? { providerOutputUrl: args.outputUrl, sourceEditFinishing: asset.finishing } : {}),
        telemetry: {
          ...((step.output_payload as any)?.telemetry ?? {}),
          executionTimeMs,
          falDurationSeconds: falTelemetry?.duration ?? null,
          falStartedAt: falTelemetry?.started_at ?? null,
          falEndedAt: falTelemetry?.ended_at ?? null,
          falSentAt: falTelemetry?.sent_at ?? null,
        },
      },
    })
    .eq("id", step.id);
}

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

export async function reconcileRunningSteps(admin: AdminClient, jobId: string) {
  const { data: runningSteps, error } = await admin
    .from("execution_steps")
    .select("id, job_id, node_id, status, provider_model, provider_request_id, started_at, input_payload, output_payload, nodes!execution_steps_node_id_fkey(name, node_type)")
    .eq("job_id", jobId)
    .eq("status", "running");
  if (error) return;
  if (!runningSteps?.length) {
    await finalizeJobIfTerminal(admin, jobId);
    return;
  }

  let shouldResume = false;
  const { data: jobRow } = await admin.from("execution_jobs").select("input_payload").eq("id", jobId).maybeSingle();
  const isHatFilm = Boolean((jobRow as any)?.input_payload?.[HAT_FILM_CONTEXT_KEY]);
  const isBrandDrop = Boolean((jobRow as any)?.input_payload?.__brand_drop_context);
  const isStoreLevel = Boolean((jobRow as any)?.input_payload?.[STORE_LEVEL_CONTEXT]);
  // Hat: a clip waiting on its product check is "running" with no request id on purpose; only a
  // clip stuck past the check claim is treated as interrupted (the gate decides who submits it).
  const interruptedAfterMs = isHatFilm || isStoreLevel || (jobRow as any)?.input_payload?.__brand_drop_context ? QA_CLAIM_MS : 20_000;
  // Hat: a provider refusal seen here (result lookup / failed status) gets the same bounded resubmit.
  const hatRefusal = async (step: StepRow, detail: string) =>
    isHatFilm && !!step.provider_request_id && await retryHatProviderRefusal(admin, step as any, step.provider_request_id, detail);

  for (const rawStep of runningSteps as StepRow[]) {
    if (isBrandDrop && rawStep.output_payload?.brand_drop_qa_claim && Date.now()-Number(rawStep.output_payload.brand_drop_qa_claimed_at)<180000) continue;
    if (isStoreLevel && rawStep.output_payload?.store_level_qa_claim && Date.now()-Number(rawStep.output_payload.store_level_qa_claimed_at)<180000) continue;
    if (!rawStep.provider_request_id) {
      const startedAt = rawStep.started_at ? new Date(rawStep.started_at).getTime() : null;
      const stalledMs = startedAt ? Date.now() - startedAt : 0;
      if (startedAt && stalledMs >= (rawStep.provider_model === RETRO_EQUIP_IMAGE_ENDPOINT ? 120_000 : interruptedAfterMs)) {
        await resetInterruptedSubmissionStep(
          admin,
          rawStep,
          "Recovered interrupted submission before provider request creation",
        );
        shouldResume = true;
      }
      continue;
    }

    if (!rawStep.provider_model) continue;

    let queueStatus: string | null = null;
    try {
      queueStatus = await getFalQueueStatus(rawStep.provider_model, rawStep.provider_request_id);
    } catch (error) {
      const normalized = normalizeProviderError(error);
      if (await hatRefusal(rawStep, normalized.message)) { shouldResume = true; continue; }
      await admin
        .from("execution_steps")
        .update({
          status: "failed",
          error_log: normalized.message,
          completed_at: new Date().toISOString(),
          execution_time_ms: rawStep.started_at
            ? Math.max(0, Date.now() - new Date(rawStep.started_at).getTime())
            : null,
          output_payload: {
            ...(rawStep.output_payload ?? {}),
            rawPayload: normalized.rawPayload,
          },
        })
        .eq("id", rawStep.id);
      continue;
    }

    const normalizedStatus = String(queueStatus ?? "").toUpperCase();
    if (!normalizedStatus) continue;
    if(isBrandDrop && rawStep.nodes?.node_type==="video_gen") {
      await admin.from("execution_steps").update({output_payload:{...(rawStep.output_payload??{}),provider_queue_status:normalizedStatus,provider_checked_at:new Date().toISOString()}})
        .eq("id",rawStep.id).eq("status","running").eq("provider_request_id",rawStep.provider_request_id);
    }
    if (
      normalizedStatus.includes("IN_QUEUE") ||
      normalizedStatus.includes("IN_PROGRESS") ||
      normalizedStatus.includes("RUNNING")
    ) {
      continue;
    }

    if (normalizedStatus.includes("COMPLETED")) {
      let payload: any;
      try {
        payload = await getFalQueueResult(rawStep.provider_model, rawStep.provider_request_id);
      } catch (error) {
        const normalized = normalizeProviderError(error);
        if (await hatRefusal(rawStep, normalized.message)) { shouldResume = true; continue; }
        await admin
          .from("execution_steps")
          .update({
            status: "failed",
            error_log: normalized.message,
            completed_at: new Date().toISOString(),
            execution_time_ms: rawStep.started_at
              ? Math.max(0, Date.now() - new Date(rawStep.started_at).getTime())
              : null,
            output_payload: {
              ...(rawStep.output_payload ?? {}),
              rawPayload: normalized.rawPayload,
            },
          })
          .eq("id", rawStep.id);
        continue;
      }
      const videoUrl = (payload as any)?.video?.url;
      const imageUrl = (payload as any)?.images?.[0]?.url ?? (payload as any)?.image?.url;
      const outputUrl = videoUrl ?? imageUrl;
      if (!outputUrl) {
        await failAsyncStep(admin, rawStep, "fal completed without an output URL");
        continue;
      }

      if (isBrandDrop && !videoUrl && typeof EdgeRuntime !== "undefined") {
        const requestId=rawStep.provider_request_id;
        EdgeRuntime.waitUntil((async()=>{
          await completeAsyncStep(admin,rawStep,requestId,{outputUrl,kind:"image"});
          await runGraphJob(admin,jobId);
        })().catch(error=>console.error("Storyboard background reconciliation failed",error)));
        // One recovery per poll bounds image memory and keeps status responses fast.
        break;
      }
      const completed = await completeAsyncStep(admin, rawStep, rawStep.provider_request_id, {
        outputUrl,
        kind: videoUrl ? "video" : "image",
      });
      if (completed !== false) shouldResume = true;
      continue;
    }

    if (normalizedStatus.includes("FAIL")) {
      if (await hatRefusal(rawStep, `fal job failed (${normalizedStatus})`)) { shouldResume = true; continue; }
      await failAsyncStep(admin, rawStep, `fal job failed (${normalizedStatus})`);
    }
  }

  if (shouldResume) {
    await runGraphJob(admin, jobId);
    return;
  }

  await finalizeJobIfTerminal(admin, jobId);
}

export async function finalizeJobIfTerminal(admin: AdminClient, jobId: string) {
  const { data: steps, error } = await admin
    .from("execution_steps")
    .select("id, status, node_id, output_asset_id, output_payload, error_log, nodes!execution_steps_node_id_fkey(name, node_type), assets!execution_steps_output_asset_id_fkey(supabase_storage_url)")
    .eq("job_id", jobId);
  if (error || !steps) throw new Error(error?.message ?? "Failed to load step state");

  const failedStep = steps.find((step: any) => step.status === "failed");
  if (failedStep) {
    const providerDetail = extractProviderDetail(failedStep.output_payload?.rawPayload?.detail) ??
      extractProviderDetail(failedStep.output_payload?.rawPayload) ??
      failedStep.error_log ??
      `Step failed: ${failedStep.nodes?.name ?? failedStep.id}`;
    await failJob(admin, jobId, providerDetail);
    return;
  }

  const incomplete = steps.some((step: any) => step.status !== "complete");
  if (incomplete) {
    const hasRunning = steps.some((step: any) => step.status === "running");
    const hasPending = steps.some((step: any) => step.status === "pending");
    if (!hasRunning && hasPending) {
      await runGraphJob(admin, jobId);
      return;
    }
    await refreshJobProgress(admin, jobId);
    return;
  }

  const outputExposureByNodeId = await loadOutputExposureByNodeId(
    admin,
    (steps as StepRow[]).map((step) => step.node_id),
  );
  const outputs = collectDeliverableOutputs(steps as StepRow[], outputExposureByNodeId);

  const telemetry = (steps ?? []).reduce((acc: Record<string, unknown>, step: any) => {
    const stepTelemetry = step.output_payload?.telemetry;
    if (!stepTelemetry || !step.nodes?.name) return acc;
    acc[step.nodes.name] = stepTelemetry;
    return acc;
  }, {});

  // Hat Brand Film: merge outputs atomically so concurrent QA/assembly state is never
  // overwritten by a stale copy; seed the assembly state only if it is absent.
  // Every other template keeps the original whole-payload replacement.
  const { data: jobRow } = await admin
    .from("execution_jobs")
    .select("input_payload")
    .eq("id", jobId)
    .maybeSingle();
  const isHatFilm = Boolean((jobRow as any)?.input_payload?.[HAT_FILM_CONTEXT_KEY]);

  if (isHatFilm) {
    const merged = await admin.rpc("patch_job_result_payload", { p_job_id: jobId, p_patch: { outputs, telemetry } });
    if (merged.error) throw new Error(`Hat film finalize failed: ${merged.error.message}`);
    await admin.rpc("patch_job_result_payload", {
      p_job_id: jobId,
      p_patch: { [HAT_FILM_ASSEMBLY_KEY]: emptyAssembly() },
      p_guard_key: HAT_FILM_ASSEMBLY_KEY,
      p_guards: [{ op: "key_absent" }],
    });
    await admin
      .from("execution_jobs")
      .update({ status: "complete", progress: 100, completed_at: new Date().toISOString(), error_log: null })
      .eq("id", jobId);
  } else {
    await admin
      .from("execution_jobs")
      .update({
        status: "complete",
        progress: 100,
        completed_at: new Date().toISOString(),
        result_payload: { outputs, telemetry },
        error_log: null,
      })
      .eq("id", jobId);
  }

  // P5C — one immutable creator earning per successful monetized customer run.
  await createCreatorEarningForJob(admin, { jobId });

  // F2 — a completed free first video burns the entitlement (reserved -> consumed).
  await consumeFreeVideoEntitlementForJob(admin, jobId);
}

/** Hat Brand Film provider-retry bookkeeping that must survive a resubmit's output_payload write. */
function hatRetryState(step: { output_payload?: Record<string, unknown> | null }) {
  const p = (step.output_payload ?? {}) as Record<string, unknown>;
  return {
    ...(p.hat_provider_retries != null ? { hat_provider_retries: p.hat_provider_retries } : {}),
    ...(Array.isArray(p.superseded_request_ids) ? { superseded_request_ids: p.superseded_request_ids } : {}),
  };
}
const hatProviderRetryFor = (step: any) => Number(step?.output_payload?.hat_provider_retries ?? 0);

/**
 * Same hazard as hatRetryState: a resubmit REPLACES output_payload, so the lettering retry count
 * and the exact wording the correction needs have to be carried across by hand. Lose them and the
 * gate re-fires on the new render with a fresh counter — an unbounded loop of paid images.
 */
function retroRetryState(step: { output_payload?: Record<string, unknown> | null }) {
  const p = (step.output_payload ?? {}) as Record<string, unknown>;
  return {
    ...(p.retro_lettering_retries != null ? { retro_lettering_retries: p.retro_lettering_retries } : {}),
    ...(Array.isArray(p.retro_lettering_words) ? { retro_lettering_words: p.retro_lettering_words } : {}),
    ...(p.retro_lettering_note != null ? { retro_lettering_note: p.retro_lettering_note } : {}),
  };
}

/** Provider-refusal resubmits per Hat Brand Film still/clip before the shot fails. */
export const HAT_PROVIDER_RETRIES = 2;

/**
 * Hat Brand Film: provider refusals are intermittent (same inputs succeed on resubmit), so a refused
 * still/clip goes back to pending, bounded by HAT_PROVIDER_RETRIES. CAS on the current request id; the
 * old id is recorded so its late callbacks are ignored. Used by the webhook AND the reconciler, so a
 * refusal is retried whichever path sees it first. Caller has already confirmed this is a Hat run.
 */
export async function retryHatProviderRefusal(
  admin: AdminClient,
  step: { id: string; output_payload?: Record<string, unknown> | null; nodes?: { node_type?: string } | null },
  requestId: string,
  providerError: string,
): Promise<boolean> {
  const nodeType = step.nodes?.node_type;
  const priorRetries = hatProviderRetryFor(step);
  if (!(nodeType === "image_gen" || nodeType === "video_gen") || priorRetries >= HAT_PROVIDER_RETRIES) return false;
  const prior = Array.isArray((step.output_payload as any)?.superseded_request_ids) ? (step.output_payload as any).superseded_request_ids : [];
  const { data: reset } = await admin
    .from("execution_steps")
    .update({
      status: "pending",
      provider_request_id: null,
      completed_at: null,
      error_log: null,
      output_payload: {
        ...(step.output_payload ?? {}),
        hat_provider_retries: priorRetries + 1,
        last_provider_error: providerError.slice(0, 300),
        superseded_request_ids: [...new Set([...prior, requestId])],
      },
    })
    .eq("id", step.id)
    .eq("provider_request_id", requestId)
    .select("id");
  return (reset ?? []).length === 1;
}

/** Hat Brand Film: a failed/canceled run must never submit more paid work. */
async function hatJobStopped(admin: AdminClient, jobId: string) {
  const { data } = await admin.from("execution_jobs").select("status").eq("id", jobId).maybeSingle();
  return !data || ["failed", "canceled", "cancelled", "complete"].includes(String((data as any).status));
}


/** Max time one invocation sleeps waiting on another worker's QA claim (edge wall-clock safety). */
const HAT_WAIT_BUDGET_MS = 120_000;

/**
 * Re-invokes the run in a fresh edge invocation using the existing runner-code resume
 * path. Best effort: if it cannot hand off, the stale-run reconciler still closes the run
 * out (as partial — never a false Ready).
 */
async function handOffHatFilmJob(jobId: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const code = Deno.env.get("LAB_RUNNER_CODE")?.trim();
  if (!url || !code) {
    console.warn("[hat-film] cannot hand off waiting run (missing runner code)", jobId);
    return;
  }
  // The fresh invocation gets its own wait budget; at most two links cover a 3-minute claim.
  await fetch(`${url}/functions/v1/resume-template-job`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-runner-code": code },
    body: JSON.stringify({ jobId }),
  }).catch((error) => console.warn("[hat-film] hand-off failed", jobId, String(error)));
}

export async function runGraphJob(admin: AdminClient, jobId: string) {
  const { data: job, error: jobError } = await admin
    .from("execution_jobs")
    .select("id, version_id, input_payload")
    .eq("id", jobId)
    .single();
  if (jobError || !job) throw new Error(jobError?.message ?? "Job not found");

  const { data: nodes, error: nodeError } = await admin
    .from("nodes")
    .select("id, name, node_type, prompt_config, default_asset_id")
    .eq("version_id", job.version_id);
  if (nodeError || !nodes) throw new Error(nodeError?.message ?? "Failed to load nodes");

  const { data: edges, error: edgeError } = await admin
    .from("edges")
    .select("id, source_node_id, target_node_id, mapping_logic")
    .eq("version_id", job.version_id);
  if (edgeError || !edges) throw new Error(edgeError?.message ?? "Failed to load edges");

  const { data: steps, error: stepError } = await admin
    .from("execution_steps")
    .select("id, job_id, node_id, status, provider_request_id, output_asset_id, output_payload, assets!execution_steps_output_asset_id_fkey(supabase_storage_url)")
    .eq("job_id", job.id);
  if (stepError || !steps) throw new Error(stepError?.message ?? "Failed to load steps");

  const isRetroEquip = (nodes as NodeRow[]).some((node) => retroEquipShot(node.prompt_config));
  let retroGuideUrl: string | undefined;
  if (isRetroEquip && steps.some((step) => step.status === "failed")) {
    await finalizeJobIfTerminal(admin, job.id);
    return;
  }

  const assetIds = [
    ...new Set([
      ...nodes.map((node: any) => node.default_asset_id).filter(Boolean),
      ...(steps as StepRow[]).map((step) => step.output_asset_id).filter(Boolean),
    ]),
  ] as string[];
  const { data: assets } = assetIds.length
    ? await admin.from("assets").select("id, supabase_storage_url, asset_type, metadata").in("id", assetIds)
    : { data: [] as AssetRow[] };

  const nodeMap = new Map((nodes as NodeRow[]).map((node) => [node.id, node]));
  const assetMap = new Map((assets ?? []).map((asset) => [asset.id, asset as AssetRow]));
  const incomingByTarget = new Map<string, EdgeRow[]>();
  const promptEdgesByTarget = new Map<string, EdgeRow[]>();
  const nodeIdsWithOutgoingEdges = new Set<string>();

  for (const edge of edges as EdgeRow[]) {
    // Prompt-node edges carry text, not assets — keep them out of dependency resolution.
    if (isPromptNode(nodeMap.get(edge.source_node_id))) {
      const promptList = promptEdgesByTarget.get(edge.target_node_id) ?? [];
      promptList.push(edge);
      promptEdgesByTarget.set(edge.target_node_id, promptList);
      continue;
    }
    nodeIdsWithOutgoingEdges.add(edge.source_node_id);
    const list = incomingByTarget.get(edge.target_node_id) ?? [];
    list.push(edge);
    incomingByTarget.set(edge.target_node_id, list);
  }

  const resolved = new Map<string, ResolvedOutput>();
  /** Optional uploads the customer left empty and that carry no fallback image: their references are simply omitted. */
  const skippedInputs = new Set<string>();
  const jobInputs = (job.input_payload ?? {}) as Record<string, string>;
  // Hat Brand Film (opt-in by node metadata): one immutable compiled context per run.
  const hatFilm = await ensureHatFilmContext(admin, job as any, nodes as any);
  const brandDrop = brandDropContextForJob(job as any, nodes as any);
  const storeLevel = storeLevelContextForJob(job as any, nodes as any);

  /**
   * FT10 — cast is OFF unless the run persisted a cast runtime. Legacy jobs skip
   * this entirely (no extra query, no behavior change).
   */
  const castRuntime: CastRuntime | null = parseCastRuntime((job.input_payload as any)?.[CAST_RUNTIME_KEY]);
  let castConfigValue: unknown = null;
  if (castRuntime) {
    const { data: castVersion, error: castVersionError } = await admin
      .from("template_versions")
      .select("cast_config")
      .eq("id", job.version_id)
      .single();
    if (castVersionError) throw new Error(castVersionError.message);
    castConfigValue = (castVersion as any)?.cast_config ?? null;
  }


  for (const node of nodes as NodeRow[]) {
    if (node.node_type !== "user_input") continue;
    const editorMode = typeof node.prompt_config?.editor_mode === "string"
      ? node.prompt_config.editor_mode
      : null;
    const explicitUrl = node.prompt_config?.outfit_swap_role === "source_video"
      ? undefined : jobInputs[node.id] ?? jobInputs[node.name];
    const isHiddenWorkflowPlaceholder =
      node.prompt_config?.weavy_exposed === false &&
      editorMode === "reference" &&
      !node.default_asset_id &&
      !explicitUrl;
    if (isHiddenWorkflowPlaceholder && node.prompt_config?.required !== true) continue;
    if (!nodeIdsWithOutgoingEdges.has(node.id)) continue;

    if (explicitUrl) {
      resolved.set(node.id, { url: explicitUrl, type: referenceMediaType(undefined, node.prompt_config) });
      continue;
    }

    if (node.default_asset_id) {
      const asset = assetMap.get(node.default_asset_id);
      if (asset?.supabase_storage_url) {
        resolved.set(node.id, { assetId: asset.id, url: asset.supabase_storage_url, type: referenceMediaType(asset.asset_type, node.prompt_config) });
        continue;
      }
    }

    if (node.prompt_config?.required === false || node.prompt_config?.optional === true) {
      skippedInputs.add(node.id);
      continue;
    }
    throw new Error(`Missing input for node ${node.name}`);
  }

  for (const step of steps as StepRow[]) {
    if (step.status !== "complete" || !step.output_asset_id) continue;
    const asset = assetMap.get(step.output_asset_id);
    if (!asset?.supabase_storage_url) continue;
    const node = nodeMap.get(step.node_id);
    if (!node) continue;

    resolved.set(step.node_id, {
      assetId: asset.id,
      url: asset.supabase_storage_url,
      type: node.node_type === "video_gen" ? "video" : "image",
    });
  }

  // Check locked source inputs before any paid image steps can start.
  for (const node of nodes as NodeRow[]) {
    if (node.prompt_config?.requires_source_video !== true) continue;
    const sources = (incomingByTarget.get(node.id) ?? [])
      .map((edge) => resolved.get(edge.source_node_id))
      .filter((value): value is ResolvedOutput => value?.type === "video");
    const model = getVideoModel(node.prompt_config?.video_model);
    // The fourth argument must be passed here too: without it the source-clip
    // edit route was judged by the multi-reference rule and every run failed at
    // progress 0 with "Video references require a Seedance multi-reference step".
    assertVideoReferenceRoute(node.prompt_config, sources.length,
      model.family === "seedance" && !!model.supportsMultiReference,
      model.family === "kling_v2v");
    await resolveRequiredVideoUrls(admin, sources.map((source) => source.url));
  }

  await admin.from("execution_jobs").update({ status: "running", progress: 10 }).eq("id", job.id);

  const mutableSteps = [...(steps as StepRow[])];
  if (hatFilm) {
    // A Hat clip left "running" with no provider request was abandoned mid-check (the
    // worker died). Re-gate it: the QA claim serializes checks and the gate's
    // clip_submitted_by marker guarantees a single submission.
    for (const step of mutableSteps) {
      const n = nodeMap.get(step.node_id) as any;
      if (step.status === "running" && !step.provider_request_id && n?.prompt_config?.hat_film_stage === "clip") step.status = "pending";
    }
  }
  // Hat Brand Film: clip steps whose product check is held by another worker. They are
  // skipped (never re-gated in a tight loop) until that claim expires; see below.
  const hatWaiting = new Map<string, number>();
  let hatWaitedMs = 0;

  while (true) {
    const pendingSteps = mutableSteps.filter((step) => step.status === "pending");
    if (!pendingSteps.length) break;

    const orphanSteps = pendingSteps.filter((step) => {
      const node = nodeMap.get(step.node_id);
      return node?.node_type !== "user_input" && !(incomingByTarget.get(step.node_id)?.length);
    });
    if (orphanSteps.length) {
      for (const step of orphanSteps) {
        const node = nodeMap.get(step.node_id);
        if (!node) continue;
        await completeOrphanExecutionStep(admin, step, node);
        step.status = "complete";
      }
      await refreshJobProgress(admin, job.id);
      continue;
    }

    const readySteps = pendingSteps.filter((step) =>
      !hatWaiting.has(step.id) && isStepReady(step, incomingByTarget.get(step.node_id) ?? [], resolved, skippedInputs)
    );

    if (!readySteps.length) {
      const hasAsyncRunning = mutableSteps.some((step) => step.status === "running" && (step.provider_request_id || isRetroEquip));
      if (hasAsyncRunning) {
        // A later provider callback re-runs the graph and re-gates any waiting clip.
        await refreshJobProgress(admin, job.id);
        return;
      }
      if (hatWaiting.size) {
        // Nothing else will wake this run: wait (bounded) for the other worker's claim to
        // expire, then re-gate. If that is longer than this invocation can safely sleep,
        // hand the run to a fresh invocation instead of leaving it wedged.
        const wakeAt = Math.min(...hatWaiting.values()) + 1_000;
        const sleepMs = Math.max(1_000, wakeAt - Date.now());
        if (hatWaitedMs + sleepMs > HAT_WAIT_BUDGET_MS) {
          await refreshJobProgress(admin, job.id);
          await handOffHatFilmJob(job.id);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, sleepMs));
        hatWaitedMs += sleepMs;
        hatWaiting.clear();
        continue;
      }
      throw new Error("No executable steps remain");
    }

    for (const step of readySteps) {
      const node = nodeMap.get(step.node_id);
      if (!node) throw new Error(`Node missing for step ${step.id}`);
      // An earlier step in this pass can reset an input (Hat still retry); re-check, don't crash.
      if (step.status !== "pending" || !isStepReady(step, incomingByTarget.get(step.node_id) ?? [], resolved, skippedInputs)) continue;
      if (hatFilm && (node.node_type === "image_gen" || node.node_type === "video_gen") && await hatJobStopped(admin, job.id)) return;

      const incoming = sortEdgesByExecutionOrder(incomingByTarget.get(step.node_id) ?? []);

      const params = new Map<string, ResolvedOutput>();
      let orderedParamEntries: Array<[string, ResolvedOutput]> = [];
      for (const edge of incoming) {
        const param = edge.mapping_logic?.target_param ?? "image";
        const value = resolved.get(edge.source_node_id);
        if (value) {
          params.set(param, value);
          orderedParamEntries.push([param, value]);
        }
      }

      // FT10 — SINGLE cast integration point. Identity no-op without cast runtime.
      // MODE A adds 0 provider calls and 0 credits: it only swaps one existing
      // reference-conditioning input on the admin-designated target node.
      const castResult = resolveTemplateCast<ResolvedOutput>({
        nodeId: node.id,
        inputs: orderedParamEntries,
        castConfigValue,
        runtime: castRuntime,
        makeValue: (url, previous) => ({ ...previous, assetId: undefined, url }),
      });
      orderedParamEntries = castResult.inputs;
      for (const [key, value] of orderedParamEntries) params.set(key, value);
      const castAudit = castAuditMetadata(castResult.applied);

      /**
       * IDENTITY-LOCK — additive prompt strengthening, gated strictly on
       * (cast active && THIS node is the cast target && this node generates).
       * castResult.applied is non-null only on the cast target node.
       */
      const identityLocked = Boolean(castResult.applied) &&
        (node.node_type === "image_gen" || node.node_type === "video_gen");
      const lockPrompt = <T,>(value: T): T =>
        identityLocked && typeof value === "string" && value.trim()
          ? (buildIdentityLockedPrompt(value) as unknown as T)
          : value;


      const retroShot = node.node_type === "image_gen" ? retroEquipShot(node.prompt_config) : undefined;
      if (brandDrop || storeLevel || retroShot) {
        const {data: claimed, error: claimError} = await admin.from("execution_steps").update({status:"running",started_at:new Date().toISOString()})
          .eq("id",step.id).eq("status","pending").select("id").maybeSingle();
        if (claimError) throw new Error(claimError.message);
        if (!claimed) { step.status = "running"; continue; }
      }
      const startedAt = step.status === "running" ? step.started_at : new Date().toISOString();

      await admin
        .from("execution_steps")
        .update({
          status: "running",
          started_at: startedAt ?? undefined,
          provider: "fal",
          provider_model: node.node_type === "video_gen"
            ? getVideoModel(node.prompt_config?.video_model).endpointId
            : (retroShot || storeLevel) ? RETRO_EQUIP_IMAGE_ENDPOINT : IMAGE_MODEL,
          input_payload: Object.fromEntries(
            orderedParamEntries.map(([key, value]) => [key, value.url]),
          ),
        })
        .eq("id", step.id);

      step.status = "running";
      step.started_at = startedAt ?? step.started_at ?? null;

      if (node.node_type === "image_gen") {
        try {
          const hatStill = hatFilmPrompt(hatFilm, node as any);
          const hatCorrection = hatStill ? await hatFilmCorrection(admin, job.id, (node as any).prompt_config?.hat_film_shot) : null;
          const brandStill = brandDrop ? brandDropStillPrompt(brandDrop, Number(node.prompt_config?.brand_drop_shot)) : null;
          // Store Level: one helper decides the prompt AND which product photos ride along.
          const storeStep = storeLevel ? storeLevelImageStep(storeLevel, node.prompt_config) : null;
          const storeStill = storeStep?.prompt ?? null;
          const retroWords = Array.isArray(step.output_payload?.retro_lettering_words)
            ? (step.output_payload!.retro_lettering_words as unknown[]).filter((w): w is string => typeof w === "string")
            : [];
          const prompt = (retroShot ? `${retroEquipPrompt(retroShot)}${retroLetteringCorrection(retroWords)}` : null) ?? storeStill ?? brandStill ?? (hatStill ? (hatCorrection ? `${hatStill} ${hatCorrection}` : hatStill) : null) ??
            lockPrompt(fillInputPlaceholders(resolveNodePrompt(node, promptEdgesByTarget.get(node.id) ?? [], nodeMap), jobInputs, nodeMap as any));
          const referenceAsset = getNodeReferenceAsset(node, assetMap);
          if (referenceAsset?.type === "video" || orderedParamEntries.some(([, value]) => value.type === "video")) {
            throw new Error(`${node.name} accepts images only; connect the source video to the Seedance step`);
          }
          const orderedInputs = orderedParamEntries
            .map(([, value]) => value.url)
            .filter(Boolean);
          if (brandStill && !orderedInputs[0]) throw new Error("Fixed storyboard reference is missing.");
          const effectiveInputs = (retroShot ? orderedInputs : null) ?? (storeStep ? [...orderedInputs, ...storeStep.productPhotos] : null) ?? (brandStill && brandDrop ? [orderedInputs[0], ...brandDrop.imageUrls] : null) ?? hatFilmStillInputs(hatFilm, node as any, nodes as any, (id) => resolved.get(id)?.url) ??
            (referenceAsset ? [referenceAsset.url, ...orderedInputs] : orderedInputs);

          if (!prompt) {
            const passthrough = await completeBlankPromptStep(admin, {
              jobId: job.id,
              stepId: step.id,
              node,
              params,
            });

            if (passthrough) {
              resolved.set(step.node_id, passthrough);
            }

            step.status = "complete";
            await refreshJobProgress(admin, job.id);
            continue;
          }

          const costEstimate = await getStepCostEstimate(retroShot || storeStep ? RETRO_EQUIP_IMAGE_ENDPOINT : IMAGE_MODEL, node.prompt_config);

          if (!effectiveInputs.length) {
            throw new Error(
              `${node.name} needs at least one incoming image. Connect a user upload, hidden guide, or prior image output before running this step.`,
            );
          }

          await admin
            .from("execution_steps")
            .update({
              input_payload: {
                ...(referenceAsset ? { reference_image: referenceAsset.url } : {}),
                ...Object.fromEntries(orderedParamEntries.map(([key, value]) => [key, value.url])),
                image_urls: effectiveInputs,
                ...(retroShot ? { retro_equip: { recipe: RETRO_EQUIP_RECIPE, retro_equip_shot: retroShot.key } } : {}),
              },
            })
            .eq("id", step.id);

          // Provider boundary: sign fuse-assets inputs (6h TTL). External
          // (fal) URLs pass through unchanged. Stored values are untouched.
          const providerImageUrls = (await resolveExecutionUrls(admin, effectiveInputs)) as string[];

          const imageRequest = {
            prompt,
            imageUrls: providerImageUrls,
            webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/fal-webhook?jobId=${encodeURIComponent(job.id)}&stepId=${encodeURIComponent(step.id)}`,
          };
          const requestId = retroShot
            ? await submitRetroEquipImageJob({
              shot: retroShot,
              styleGuideUrl: retroGuideUrl ??= await getRetroEquipStyleGuide(admin),
              imageUrls: imageRequest.imageUrls,
              webhookUrl: imageRequest.webhookUrl,
            })
            // The PS2 look is the locked style text plus the anchor frame as reference 1.
            // Sent through submitImageJob instead, Store Level renders as a modern 3D ad.
            : storeStep
            ? await submitRetroStyledImageJob({
              label: storeStep.label,
              prompt: storeStep.prompt,
              styleGuideUrl: retroGuideUrl ??= await getRetroEquipStyleGuide(admin),
              imageUrls: imageRequest.imageUrls,
              webhookUrl: imageRequest.webhookUrl,
            })
            : await submitImageJob({
              ...imageRequest,
              aspectRatio: String(node.prompt_config?.aspect_ratio ?? "9:16"),
              resolution: node.prompt_config?.resolution as string | undefined,
            });

          const recordSubmission = admin
            .from("execution_steps")
            .update({
              provider_request_id: requestId,
              output_payload: {
                requestId,
                status: "queued",
                ...castAudit,
                ...hatRetryState(step),
                ...retroRetryState(step),
                telemetry: {
                  estimatedCostUsd: costEstimate?.estimatedCostUsd ?? null,
                  billingUnit: costEstimate?.unit ?? null,
                  billingQuantity: costEstimate?.quantity ?? null,
                  unitPriceUsd: costEstimate?.unitPriceUsd ?? null,
                  currency: costEstimate?.currency ?? null,
                },
              },
            })
            .eq("id", step.id);
          await (retroShot || storeStep ? recordSubmission.eq("status", "running") : recordSubmission);

          step.provider_request_id = requestId;
        } catch (error) {
          const normalized = normalizeProviderError(error);
          await admin
            .from("execution_steps")
            .update({
              status: "failed",
              error_log: normalized.message,
              completed_at: new Date().toISOString(),
              execution_time_ms: step.started_at
                ? Math.max(0, Date.now() - new Date(step.started_at).getTime())
                : null,
              output_payload: {
                ...(step.output_payload ?? {}),
                rawPayload: normalized.rawPayload,
              },
            })
            .eq("id", step.id);
          await finalizeJobIfTerminal(admin, job.id);
          return;
        }
      } else if (node.node_type === "video_gen") {
        try {
          const initImageUrl = params.get("init_image")?.url ??
            params.get("start_frame_image")?.url ??
            [...params.values()][0]?.url;
          const endFrameUrl = params.get("end_frame_image")?.url;

          // Store Level: the direction is written from THIS shot's own two frames.
          // It used to be one sentence shared by all ten clips, and that sentence asked
          // for "smooth" animation and "one continuous camera move" — so Kling delivered
          // a cinematic dolly with the player sliding, no foot plants, no walk cycle.
          // The frames look like a PS2 game; the clips looked like AI video of one.
          // Must sit below the frame urls: there is nothing to look at above them.
          const storeShotId = Number(node.prompt_config?.store_level_shot);
          const storeMotion = storeLevel && Number.isFinite(storeShotId)
            ? await storeLevelClipPrompt(
              admin,
              STORE_LEVEL_SHOTS.find((s) => s.id === storeShotId)?.beat ?? node.name,
              [initImageUrl, endFrameUrl],
            )
            : null;
          if (storeMotion) {
            console.log(JSON.stringify({
              store_level: "motion", job: job.id, step: step.id, shot: storeShotId,
              camera: storeMotion.camera, source: storeMotion.source,
            }));
          }
          const prompt = storeMotion?.prompt ?? brandDrop?.prompt ?? hatFilmPrompt(hatFilm, node as any) ??
            lockPrompt(fillInputPlaceholders(resolveNodePrompt(node, promptEdgesByTarget.get(node.id) ?? [], nodeMap), jobInputs, nodeMap as any));

          // Hat Brand Film: automatic product check of the still BEFORE animation.
          // A clip back from a provider-refusal resubmit already passed its product check and was
          // handed to exactly one worker (the webhook CAS-reset it); it skips the gate.
          const hatProviderRetry = Number((step as any).output_payload?.hat_provider_retries ?? 0) > 0;
          if (hatFilm && (node as any).prompt_config?.hat_film_stage === "clip" && !hatProviderRetry) {
            const shotId = String((node as any).prompt_config.hat_film_shot);
            const stillNode = nodes.find((n: any) => n.prompt_config?.hat_film_shot === shotId && n.prompt_config?.hat_film_stage === "still");
            const stillStep = stillNode ? mutableSteps.find((s) => s.node_id === stillNode.id) : undefined;
            const stillRequestId = stillStep?.provider_request_id ?? null;
            // The gate records the rejected request id as superseded (durably, CAS) before we resubmit.
            const gate = await hatFilmGateBeforeClip(admin, { jobId: job.id, ctx: hatFilm, shotId, stillUrl: initImageUrl, stillRequestId });
            console.log(JSON.stringify({ hat: "clip_gate", job: job.id, shot: shotId, step: step.id, still: stillRequestId, action: gate.action }));
            if (gate.action === "skip") {
              // Another worker was already told to animate this shot; never submit twice.
              continue;
            }
            if (gate.action === "wait") {
              // Another worker owns this shot's check and normally submits the clip itself.
              // Put the step back to pending (only if nothing was submitted) so a later
              // invocation can re-gate it if that worker dies; re-gate here after the claim.
              await admin.from("execution_steps").update({ status: "pending" })
                .eq("id", step.id).is("provider_request_id", null);
              step.status = "pending";
              hatWaiting.set(step.id, gate.until ? Date.parse(gate.until) : Date.now() + QA_CLAIM_MS);
              continue;
            }
            if (gate.action === "retry") {
              if (!stillNode || !stillStep) throw new Error(`NEEDS_REVIEW: ${shotId} still step missing for retry`);
              let reset = admin.from("execution_steps").update({
                status: "pending", provider_request_id: null, output_asset_id: null, completed_at: null, error_log: null,
                output_payload: { hat_film_qa_retry: true, superseded_request_id: stillRequestId },
              }).eq("id", stillStep.id);
              reset = stillRequestId ? reset.eq("provider_request_id", stillRequestId) : reset.is("provider_request_id", null);
              const { error: resetError } = await reset;
              if (resetError) throw new Error(`Retry reset failed: ${resetError.message}`);
              stillStep.status = "pending";
              stillStep.provider_request_id = null;
              resolved.delete(stillNode.id);
              await admin.from("execution_steps").update({ status: "pending" }).eq("id", step.id);
              step.status = "pending";
              continue;
            }
            if (gate.action === "needs_review") throw new Error(`NEEDS_REVIEW: ${shotId} — ${gate.reason}`);
          }

          if (!prompt) {
            const passthrough = await completeBlankPromptStep(admin, {
              jobId: job.id,
              stepId: step.id,
              node,
              params,
            });

            if (passthrough) {
              resolved.set(step.node_id, passthrough);
            }

            step.status = "complete";
            await refreshJobProgress(admin, job.id);
            continue;
          }

          // Keep media types separate at the provider boundary.
          const resolvedImageInputs = brandDrop ? brandDropFrameUrls(orderedParamEntries) : orderedParamEntries
            .filter(([, value]) => value.type === "image")
            .map(([, value]) => value.url)
            .filter(Boolean);
          const resolvedVideoInputs = orderedParamEntries
            .filter(([, value]) => value.type === "video")
            .map(([, value]) => value.url).filter(Boolean);
          if (brandDrop && resolvedImageInputs.length !== 20) throw new Error("All 20 rebranded storyboard frames must finish before animation.");
          if (storeLevel) {
            // A clip waits on ITS OWN two frames, never on the whole reel.
            //
            // The all-20 version of this check did not just waste work, it caused the
            // failure. A clip becomes ready the moment its own start/end frames resolve,
            // because that is what the graph edges wire it to. On the first full run
            // (job d97002e7) clip 01 was ready while eight other stills were still
            // retrying, reached this line, and THREW — failing the job and killing those
            // eight in flight. Twelve good stills and all ten clips were lost to two bad
            // frames in one shot. Scoped to the shot, the condition is one the edges
            // already guarantee, so it can only fire on a real inconsistency.
            const shot = Number(node.prompt_config?.store_level_shot);
            if (!Number.isFinite(shot)) throw new Error(`${node.name} has no Store Level shot number.`);
            const { data: frames, error: framesError } = await admin
              .from("execution_steps")
              .select("node_id,status,output_payload")
              .eq("job_id", job.id);
            if (framesError) throw new Error(framesError.message);
            // By shot address, not by node type: the per-brand avatar is an image_gen
            // step too, and counting it made the gate demand a QA verdict for a frame
            // that never gets one — every clip would have thrown here forever.
            const mine = (frames ?? []).filter((f: any) => stillAddress(f.node_id)?.shot === shot);
            if (mine.length !== 2) throw new Error(`Shot ${shot} needs both of its frames before animation.`);
            const unready = mine.filter((f: any) => f.status !== "complete" || f.output_payload?.store_level_qa?.pass !== true);
            if (unready.length) {
              throw new Error(`Shot ${shot}: both frames must pass the character and brand check before animation; `
                + unready.length + " have not.");
            }
          }
          if (brandDrop) {
            const {data: checkedFrames,error: checkError}=await admin.from("execution_steps").select("node_id,status,output_payload").eq("job_id",job.id);
            if(checkError) throw new Error(checkError.message);
            const checked=(checkedFrames??[]).filter((s:any)=>s.node_id!==node.id);
            if(checked.length!==20 || checked.some((s:any)=>s.status!=="complete" || s.output_payload?.brand_drop_qa?.pass!==true)) throw new Error("All 20 storyboard frames must pass the brand and composition check before animation.");
          }
          const referenceModel = getVideoModel(node.prompt_config?.video_model);
          assertVideoReferenceRoute(node.prompt_config, resolvedVideoInputs.length,
            referenceModel.family === "seedance" && !!referenceModel.supportsMultiReference,
            referenceModel.family === "kling_v2v");

          // Source-video editing route (Kling O3 Pro video-to-video edit).
          // Validated before any submit; duration/resolution/generate_audio are
          // never sent and keep_audio owns the original soundtrack.
          if (referenceModel.family === "kling_v2v") {
            if (!resolvedVideoInputs.length) {
              throw new Error(`${node.name} edits a source clip, so it needs its source video reference`);
            }
            const sourceMeta = (node.prompt_config?.source_video ?? {}) as Record<string, unknown>;
            const sourceSeconds = Number(sourceMeta.duration ?? node.prompt_config?.duration ?? 0) || null;
            const editCostEstimate = await getStepCostEstimate(
              referenceModel.endpointId,
              node.prompt_config,
              {
                fallbackUsdPerSecond: referenceModel.fallbackUsdPerSecond,
                seconds: sourceSeconds ?? 5,
              },
            );
            const signedSourceVideo = (await resolveRequiredVideoUrls(admin, resolvedVideoInputs.slice(0, 1)))[0];
            const { requestId: editRequestId, endpointId: editEndpointId, input: editInput } =
              await submitKlingVideoEditJob({
                prompt,
                videoUrl: signedSourceVideo,
                imageUrls: (await resolveExecutionUrls(admin, resolvedImageInputs)) as string[],
                keepAudio: node.prompt_config?.keep_source_audio !== false,
                sourceDurationSec: sourceSeconds,
                sourceWidth: Number(sourceMeta.width) || null,
                sourceHeight: Number(sourceMeta.height) || null,
                webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/fal-webhook?jobId=${encodeURIComponent(job.id)}&stepId=${encodeURIComponent(step.id)}`,
              });

            await admin
              .from("execution_steps")
              .update({
                provider_request_id: editRequestId,
                provider_model: editEndpointId,
                input_payload: {
                  ...(step.input_payload ?? {}),
                  ...editInput,
                  // Canonical (unsigned) references are stored, never tokens.
                  video_url: resolvedVideoInputs[0],
                  ...(resolvedImageInputs.length ? { image_urls: resolvedImageInputs } : {}),
                  video_model: referenceModel.key,
                  source_video_edit: true,
                },
                output_payload: {
                  requestId: editRequestId,
                  status: "queued",
                  ...castAudit,
                  telemetry: {
                    estimatedCostUsd: editCostEstimate?.estimatedCostUsd ?? null,
                    billingUnit: editCostEstimate?.unit ?? null,
                    billingQuantity: editCostEstimate?.quantity ?? null,
                    unitPriceUsd: editCostEstimate?.unitPriceUsd ?? null,
                    currency: editCostEstimate?.currency ?? null,
                  },
                },
              })
              .eq("id", step.id);

            step.provider_request_id = editRequestId;
            await refreshJobProgress(admin, job.id);
            continue;
          }
          if (isSeedanceMultiReferenceRequest(node, resolvedImageInputs, resolvedVideoInputs)) {
            const multiRefRequestId = await runSeedanceMultiReference(admin, {
              jobId: job.id,
              step,
              node,
              prompt,
              // Provider boundary signing (6h TTL); external URLs unchanged.
              imageUrls: (await resolveExecutionUrls(admin, resolvedImageInputs)) as string[],
              videoUrls: await resolveRequiredVideoUrls(admin, resolvedVideoInputs),
            });

            step.provider_request_id = multiRefRequestId;
            await refreshJobProgress(admin, job.id);
            continue;
          }

          if (!initImageUrl) throw new Error(`Missing init image for ${node.name}`);

          const videoModel = getVideoModel(node.prompt_config?.video_model);
          const isKlingModel = videoModel.family === "kling";
          const isKling3Model = videoModel.family === "kling3";
          const effectiveDuration = isKlingModel
            ? videoDuration(node.prompt_config?.duration)
            : clampSeedanceDuration(
              node.prompt_config?.duration ?? (isKling3Model ? 5 : undefined),
              videoModel,
            );
          const effectiveAspect = isKlingModel || isKling3Model
            ? VERTICAL_VIDEO_ASPECT_RATIO
            : (videoModel.aspectRatios?.includes(String(node.prompt_config?.aspect_ratio ?? ""))
              ? String(node.prompt_config?.aspect_ratio)
              : VERTICAL_VIDEO_ASPECT_RATIO);
          const effectiveResolution = isKlingModel || isKling3Model
            ? null
            : (videoModel.resolutions?.includes(String(node.prompt_config?.resolution ?? ""))
              ? String(node.prompt_config?.resolution)
              : "720p");
          const effectiveGenerateAudio = isKlingModel
            ? null
            : node.prompt_config?.generate_audio !== false;

          const costEstimate = await getStepCostEstimate(
            videoModel.endpointId,
            isKlingModel ? node.prompt_config : { ...(node.prompt_config ?? {}), duration: effectiveDuration },
            isKlingModel
              ? undefined
              : {
                fallbackUsdPerSecond: videoFallbackUsdPerSecond(videoModel, effectiveGenerateAudio),
                seconds: effectiveDuration,
              },
          );

          // Provider boundary: sign fuse-assets inputs (6h TTL). External
          // (fal) URLs pass through unchanged. Stored values are untouched.
          const providerInitImageUrl = (await resolveExecutionUrl(admin, initImageUrl)) as string;
          const providerEndFrameUrl = endFrameUrl
            ? ((await resolveExecutionUrl(admin, endFrameUrl)) as string)
            : endFrameUrl;

          // Hat Brand Film hard rule, whatever path got here: only a passed, current still is animated.
          if (hatFilm && (node as any).prompt_config?.hat_film_stage === "clip") {
            const shotId = String((node as any).prompt_config.hat_film_shot);
            const stillNode = nodes.find((n: any) => n.prompt_config?.hat_film_shot === shotId && n.prompt_config?.hat_film_stage === "still");
            const { data: stillRow } = stillNode
              ? await admin.from("execution_steps").select("status, provider_request_id").eq("job_id", job.id).eq("node_id", stillNode.id).maybeSingle()
              : { data: null };
            const { qa } = await loadQa(admin, job.id);
            const shotQa = qa.shots[shotId];
            const stillId = (stillRow as any)?.provider_request_id ?? null;
            console.log(JSON.stringify({ hat: "clip_rule", job: job.id, shot: shotId, step: step.id, qa: shotQa?.status ?? null, still: (stillRow as any)?.status ?? null, stillId }));
            if (shotQa?.status !== "passed" || (stillRow as any)?.status !== "complete" ||
                (stillId && (shotQa.superseded_requests ?? []).includes(stillId))) {
              await admin.from("execution_steps").update({ status: "pending" }).eq("id", step.id).is("provider_request_id", null);
              step.status = "pending";
              return; // stale view of this shot; the worker that owns it carries on
            }
          }

          if (hatFilm) console.log(JSON.stringify({ hat: "clip_submit", job: job.id, shot: (node as any).prompt_config?.hat_film_shot ?? null, step: step.id, stage: (node as any).prompt_config?.hat_film_stage ?? null, providerRetry: hatProviderRetryFor(step) }));
          const requestId = await submitVideoJob({
            prompt,
            initImageUrl: providerInitImageUrl,
            endFrameUrl: providerEndFrameUrl,

            modelKey: videoModel.key,
            duration: effectiveDuration,
            aspectRatio: effectiveAspect,
            ...(effectiveResolution ? { resolution: effectiveResolution } : {}),
            ...(effectiveGenerateAudio === null ? {} : { generateAudio: effectiveGenerateAudio }),
            webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/fal-webhook?jobId=${encodeURIComponent(job.id)}&stepId=${encodeURIComponent(step.id)}`,
          });

          await admin
            .from("execution_steps")
            .update({
              provider_request_id: requestId,
              input_payload: {
                ...(step.input_payload ?? {}),
                init_image: initImageUrl,
                ...(endFrameUrl ? { end_frame_image: endFrameUrl } : {}),
                // Auditing a clip means reading the words that made it. This was never
                // recorded, so the audit page could show the output and not the cause.
                prompt,
                ...(storeMotion
                  ? { store_level_motion: { camera: storeMotion.camera, subject: storeMotion.subject, ambient: storeMotion.ambient, source: storeMotion.source } }
                  : {}),
                aspect_ratio: effectiveAspect,
                duration: effectiveDuration,
                ...(isKlingModel
                  ? {}
                  : {
                    video_model: videoModel.key,
                    resolution: effectiveResolution,
                    generate_audio: effectiveGenerateAudio,
                  }),
              },

              output_payload: {
                requestId,
                status: "queued",
                ...castAudit,
                ...hatRetryState(step),
                telemetry: {
                  estimatedCostUsd: costEstimate?.estimatedCostUsd ?? null,
                  billingUnit: costEstimate?.unit ?? null,
                  billingQuantity: costEstimate?.quantity ?? null,
                  unitPriceUsd: costEstimate?.unitPriceUsd ?? null,
                  currency: costEstimate?.currency ?? null,
                },
              },
            })
            .eq("id", step.id);

          step.provider_request_id = requestId;
        } catch (error) {
          const normalized = normalizeProviderError(error);
          await admin
            .from("execution_steps")
            .update({
              status: "failed",
              error_log: normalized.message,
              completed_at: new Date().toISOString(),
              execution_time_ms: step.started_at
                ? Math.max(0, Date.now() - new Date(step.started_at).getTime())
                : null,
              output_payload: {
                ...(step.output_payload ?? {}),
                rawPayload: normalized.rawPayload,
              },
            })
            .eq("id", step.id);
          await finalizeJobIfTerminal(admin, job.id);
          return;
        }
      } else {
        throw new Error(`Unsupported node type ${node.node_type}`);
      }

      await refreshJobProgress(admin, job.id);
    }
  }

  await finalizeJobIfTerminal(admin, job.id);
}
