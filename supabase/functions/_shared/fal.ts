import { fal } from "npm:@fal-ai/client";
import { validateReferenceUrls } from "./video-reference.ts";
import { RETRO_EQUIP_SIZE, retroEquipPrompt, type RetroEquipShot } from "./retro-equip-graph.ts";

export const IMAGE_MODEL = "fal-ai/nano-banana-pro/edit";
/** Additive: Nano Banana 2 image-edit endpoint, used for opt-in comparisons. */
export const IMAGE_MODEL_ALT = "fal-ai/nano-banana/edit";
export const VIDEO_MODEL = "fal-ai/kling-video/v2.5-turbo/pro/image-to-video";
export const VERTICAL_VIDEO_ASPECT_RATIO = "9:16";
export const MAX_VIDEO_DURATION_SECONDS = 5;
const FAL_PLATFORM_URL = "https://api.fal.ai/v1/models";

fal.config({
  credentials: Deno.env.get("FAL_API_KEY")!,
});

type PricingRecord = {
  endpoint_id: string;
  unit_price: number;
  unit: string;
  currency: string;
};

type RequestRecord = {
  request_id: string;
  endpoint_id: string;
  sent_at?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  duration?: number | null;
  status_code?: number | null;
};

function falAuthHeaders() {
  const key = Deno.env.get("FAL_API_KEY");
  if (!key) throw new Error("Missing FAL_API_KEY");
  return { Authorization: `Key ${key}` };
}

function describeFalError(error: unknown, context: string) {
  if (!(error instanceof Error)) return `${context}: ${String(error)}`;

  const falError = error as Error & {
    status?: number;
    body?: unknown;
    responseBody?: unknown;
    data?: unknown;
    cause?: unknown;
  };

  const details = [
    falError.message,
    falError.status ? `status=${falError.status}` : null,
  ].filter(Boolean);

  const payload = falError.body ?? falError.responseBody ?? falError.data ?? null;
  if (payload) {
    try {
      details.push(JSON.stringify(payload));
    } catch {
      details.push(String(payload));
    }
  }

  return `${context}: ${details.join(" | ")}`;
}

/**
 * fal's /pricing API has no usable rate for token-priced image endpoints: it answers
 * `unit: "units", unit_price: 1` for gpt-image sunburst (a placeholder, which made a
 * five-shot run report $5 instead of ~$0.28) and nothing at all for nano-banana-pro,
 * so image steps recorded no cost. Price those per image from fal's published
 * "estimated output cost per image" table instead, rounded up to leave room for the
 * prompt and reference-image input tokens the table excludes.
 * Telemetry/margin only — a user's credit charge comes from the template's own price.
 */
export const FAL_USD_PER_IMAGE: Record<string, number> = {
  // 720x1280 @ quality "high". fal lists 1024x1024 high at $0.05268 and 1024x768 at
  // $0.03612; 720x1280 is between them by pixel area, and fal says price tracks both
  // area and the token grid, so round up rather than interpolate.
  "openai/gpt-image-2.6/sunburst/edit": 0.055,
};

export async function getFalPricing(endpointId: string) {
  const url = new URL(`${FAL_PLATFORM_URL}/pricing`);
  url.searchParams.set("endpoint_id", endpointId);

  const response = await fetch(url, {
    headers: falAuthHeaders(),
  });
  if (!response.ok) {
    throw new Error(`fal pricing lookup failed: ${response.status}`);
  }

  const body = await response.json() as { prices?: PricingRecord[] };
  return body.prices?.find((price) => price.endpoint_id === endpointId) ?? null;
}

/**
 * Every recent request on an endpoint, newest first. The same platform route as
 * getFalRequestTelemetry but without a request_id filter, which is how an orphaned job gets
 * found again: if a function dies after submitting, the work is still generated and still
 * billed, and the only trace left is fal's own list.
 */
export async function listFalRequests(endpointId: string) {
  const url = new URL(`${FAL_PLATFORM_URL}/requests/by-endpoint`);
  url.searchParams.set("endpoint_id", endpointId);
  const response = await fetch(url, { headers: falAuthHeaders() });
  if (!response.ok) throw new Error(`fal request list failed: ${response.status}`);
  const body = await response.json() as { items?: RequestRecord[] };
  return body.items ?? [];
}

export async function getFalRequestTelemetry(endpointId: string, requestId: string) {
  const url = new URL(`${FAL_PLATFORM_URL}/requests/by-endpoint`);
  url.searchParams.set("endpoint_id", endpointId);
  url.searchParams.set("request_id", requestId);

  const response = await fetch(url, {
    headers: falAuthHeaders(),
  });
  if (!response.ok) {
    throw new Error(`fal request lookup failed: ${response.status}`);
  }

  const body = await response.json() as { items?: RequestRecord[] };
  return body.items?.find((item) => item.request_id === requestId) ?? null;
}

export async function getFalQueueStatus(endpointId: string, requestId: string) {
  try {
    const result = await fal.queue.status(endpointId, {
      requestId,
      logs: false,
    } as any);

    return (result as any)?.status ?? null;
  } catch (error) {
    throw new Error(describeFalError(error, "fal queue status lookup failed"));
  }
}

export async function getFalQueueResult(endpointId: string, requestId: string) {
  try {
    const result = await fal.queue.result(endpointId, {
      requestId,
    } as any);

    return (result as any)?.data ?? result;
  } catch (error) {
    throw new Error(describeFalError(error, "fal queue result lookup failed"));
  }
}

/**
 * RESOLUTION TRUTHFULNESS — nano-banana-pro (edit + text-to-image) exposes a
 * real `resolution` enum in the live fal OpenAPI schema: 1K | 2K | 4K
 * (default 1K). nano-banana (NB2) has NO resolution field, so its payload must
 * never carry one.
 */
const VIDEO_PROMPT_MAX_CHARS = 2500;
/** Providers cap video prompts at 2500 chars (image models do not). */
function clampVideoPrompt(prompt: string): string {
  const p = String(prompt ?? "");
  if (p.length <= VIDEO_PROMPT_MAX_CHARS) return p;
  // Trim to the limit at a word boundary so we don't cut mid-word.
  return p.slice(0, VIDEO_PROMPT_MAX_CHARS).replace(/\s+\S*$/, "").trim();
}

export const IMAGE_RESOLUTIONS = ["1K", "2K", "4K"] as const;
export type ImageResolution = typeof IMAGE_RESOLUTIONS[number];

/**
 * Validates a requested nano-banana-pro resolution. Empty/absent → provider
 * default "1K". A non-empty unsupported value is REJECTED (never silently
 * downgraded), so requested === submitted.
 */
export function normalizeImageResolution(value: unknown): ImageResolution {
  const raw = String(value ?? "").trim().toUpperCase();
  if (!raw || raw === "AUTO") return "1K";
  if ((IMAGE_RESOLUTIONS as readonly string[]).includes(raw)) return raw as ImageResolution;
  throw new Error(
    `Unsupported image resolution "${raw}" — supported: ${IMAGE_RESOLUTIONS.join(", ")}`,
  );
}

export async function submitImageJob(args: {
  prompt: string;
  imageUrls: string[];
  aspectRatio?: string;
  /** "1K" | "2K" | "4K" — validated, defaults to the provider default "1K". */
  resolution?: string;
  webhookUrl: string;
}) {
  if (!args.imageUrls.length) throw new Error("Image edit requires at least one image");

  const resolution = normalizeImageResolution(args.resolution);

  let queued: unknown;
  try {
    queued = await fal.queue.submit(IMAGE_MODEL, {
      input: {
        prompt: args.prompt,
        image_urls: args.imageUrls,
        aspect_ratio: args.aspectRatio ?? "9:16",
        output_format: "png",
        resolution,
      },
      webhookUrl: args.webhookUrl,
    });
  } catch (error) {
    throw new Error(describeFalError(error, "fal image queue submit failed"));
  }

  const requestId = (queued as any)?.request_id ?? (queued as any)?.requestId;
  if (!requestId) throw new Error("fal image edit queue submit completed without request_id");

  return requestId as string;
}

export const RETRO_EQUIP_IMAGE_ENDPOINT = "openai/gpt-image-2.6/sunburst/edit";

/**
 * Retro Engine: one free-prompt PS2 image, run to completion rather than queued to a webhook.
 * The generator grades and rerolls inside a single request, so a webhook round trip per attempt
 * would triple the wall clock for no benefit.
 */
export async function runRetroEngineImage(args: {
  prompt: string;
  styleGuideUrl: string;
  referenceUrls?: string[];
  size: { width: number; height: number };
}) {
  if (!args.styleGuideUrl) throw new Error("Retro Engine needs the approved PS2 style guide");
  try {
    const result = await fal.subscribe(RETRO_EQUIP_IMAGE_ENDPOINT, {
      input: {
        prompt: args.prompt,
        image_urls: [args.styleGuideUrl, ...(args.referenceUrls ?? [])],
        image_size: args.size,
        quality: "high",
        output_format: "png",
      },
    });
    // deno-lint-ignore no-explicit-any
    const data = (result as any)?.data ?? result;
    const url = data?.images?.[0]?.url ?? data?.image?.url ?? null;
    if (!url) throw new Error("fal returned no image");
    // deno-lint-ignore no-explicit-any
    return { url: url as string, requestId: ((result as any)?.requestId ?? null) as string | null };
  } catch (error) {
    throw new Error(describeFalError(error, "Retro Engine image failed"));
  }
}

/**
 * Retro Engine: one clip from one graded still, run to completion like the image path.
 * Seedance 2.5 rather than Kling: it is the cheapest route that takes a start frame and honours
 * a long instruction, and its token pricing (seedanceUsd) means a 480p test clip is about $0.67
 * against $1.51 at 720p — worth knowing before a vocabulary sweep.
 */
export const RETRO_CLIP_ENDPOINT = "bytedance/seedance-2.5/image-to-video";

/**
 * Queue a clip and return immediately. THIS IS THE ONLY WAY TO MAKE A RETRO CLIP.
 *
 * There was an inline twin of this, `runRetroEngineClip`, which submitted and then waited for
 * the render. It is deleted, and must not come back. Waiting works for an image and does NOT
 * work for video: a Supabase edge function is killed at 150 seconds and a five second Seedance
 * clip takes longer than that to come back. Four of a six clip sweep died exactly there, after
 * the work had been submitted and billed.
 *
 * It was removed on 2026-12-07 rather than left alone because leaving it cost us twice. It was
 * exported but never imported, so retro-engine's own clip path called a name that was not in
 * scope and threw ReferenceError for every caller that asked for motion, after paying for the
 * still. And an exported helper that bills money and then dies at the wall clock is a trap for
 * the next person who finds it by autocomplete. Submit, hand back the request id, poll
 * separately with clip_poll.
 */
export async function submitRetroEngineClip(args: {
  prompt: string;
  imageUrl: string;
  seconds: number;
  resolution: "480p" | "720p" | "1080p";
}) {
  const input = buildVideoModelInput("seedance-2.5", {
    imageUrl: args.imageUrl,
    prompt: args.prompt,
    duration: args.seconds,
    resolution: args.resolution,
    generateAudio: false,
  });
  try {
    const queued = await fal.queue.submit(RETRO_CLIP_ENDPOINT, { input });
    if (!queued.request_id) throw new Error("fal queue submit returned no request_id");
    return {
      requestId: queued.request_id as string,
      estimatedCostUsd: seedanceUsd({ resolution: args.resolution, outputSeconds: args.seconds }),
    };
  } catch (error) {
    throw new Error(describeFalError(error, "Retro Engine clip submit failed"));
  }
}

export function retroClipUrlFrom(data: unknown) {
  // deno-lint-ignore no-explicit-any
  const d = data as any;
  return (d?.video?.url ?? d?.videos?.[0]?.url ?? null) as string | null;
}

/**
 * Retro Engine LoRA — the second route to the same look.
 *
 * Today the PS2 style is a prompt wrapped around the user's words plus an approved anchor frame
 * as reference image 1. That works (100% first pass over 30 prompts) but it has two costs: the
 * anchor leaks its own content into subject-less scenes unless explicitly fenced off, and the
 * whole style is readable by anyone who sees the prompt. A trained weight has neither problem.
 *
 * It is NOT obviously cheaper. fal-ai/flux-lora bills $0.035 per megapixel rounded UP, so a
 * 720x1280 frame (0.92 MP) costs $0.035 against $0.055 on the current path — a 36% saving, not
 * the order of magnitude the trainer's headline price suggests. The case for training is
 * ownership and the structural end of the reference-leak bug, not the bill. Measure the look
 * before switching anything: Flux.1 dev is an older base than the endpoint we use now, and a
 * LoRA that renders a worse PS2 is not an upgrade at any price.
 */
export const RETRO_LORA_TRAINER_ENDPOINT = "fal-ai/flux-lora-fast-training";
export const RETRO_LORA_IMAGE_ENDPOINT = "fal-ai/flux-lora";

/** $2 at the documented 1000 steps, stated to scale linearly. */
const RETRO_LORA_USD_PER_STEP = 0.002;
/** Billed per megapixel, rounded up, so every frame at or under 1 MP costs the same. */
const RETRO_LORA_USD_PER_MEGAPIXEL = 0.035;

export function retroLoraImageUsd(size: { width: number; height: number }) {
  return Math.max(1, Math.ceil((size.width * size.height) / 1_000_000)) * RETRO_LORA_USD_PER_MEGAPIXEL;
}

/**
 * Queue a style-LoRA training run over a zip of frames.
 *
 * is_style turns OFF fal's auto-captioning and subject segmentation and uses the trigger word
 * for every image instead. That is what we want: segmentation masks exist to make a face or a
 * product the training subject, and here there is no subject — the subject is the rendering.
 * Captioning each frame would also teach the weight the things IN our frames (a storefront, a
 * hoodie, a wordmark), which is the same content-leak failure the anchor had, baked in
 * permanently rather than fixable with one sentence of prompt.
 *
 * Training takes minutes, far past the 150s edge-function wall clock, so this submits and
 * returns a request id exactly like the clip path.
 */
export async function submitRetroLoraTraining(args: {
  zipUrl: string;
  triggerWord: string;
  steps?: number;
}) {
  if (!args.zipUrl.startsWith("http")) throw new Error("LoRA training needs a public zip url");
  const steps = Math.max(100, Math.min(4000, Math.round(args.steps ?? 1000)));
  try {
    const queued = await fal.queue.submit(RETRO_LORA_TRAINER_ENDPOINT, {
      input: {
        images_data_url: args.zipUrl,
        trigger_word: args.triggerWord,
        is_style: true,
        steps,
        create_masks: false,
      },
    });
    if (!queued.request_id) throw new Error("fal queue submit returned no request_id");
    return {
      requestId: queued.request_id as string,
      steps,
      estimatedCostUsd: Number((steps * RETRO_LORA_USD_PER_STEP).toFixed(2)),
    };
  } catch (error) {
    throw new Error(describeFalError(error, "Retro LoRA training submit failed"));
  }
}

/** Pull the weights url out of a finished training run. */
export function retroLoraWeightsFrom(data: unknown) {
  // deno-lint-ignore no-explicit-any
  const d = data as any;
  return (d?.diffusers_lora_file?.url ?? null) as string | null;
}

/**
 * Default LoRA strength, set by measurement.
 *
 * MEASURED 2026-12-06 on the 30-prompt benchmark, graded on the same rubric as the prompt path:
 *   scale 1.0 .... 8/30 pass, median 48, 15 frames flagged `photoreal`
 *   scale 1.3 .... 4/8  pass, median 62, 2 flagged
 *   scale 1.6 .... 7/8  pass, median 69, 0 flagged
 *   scale 1.9 .... 5/8  pass, median 65, 0 flagged
 * At 1.0 the weight loses to Flux.1 dev's own photorealism prior; past 1.6 it starts to cost
 * score again. The first run of this eval reported "the LoRA fails" on nothing but a bad
 * default — worth remembering before trusting a single-configuration verdict on anything.
 */
export const RETRO_LORA_DEFAULT_SCALE = 1.6;

/** One image from the trained weight. No anchor image: the weight IS the style. */
export async function runRetroLoraImage(args: {
  prompt: string;
  loraUrl: string;
  scale?: number;
  size: { width: number; height: number };
}) {
  if (!args.loraUrl.startsWith("http")) throw new Error("Retro LoRA image needs a weights url");
  try {
    const result = await fal.subscribe(RETRO_LORA_IMAGE_ENDPOINT, {
      input: {
        prompt: args.prompt,
        loras: [{ path: args.loraUrl, scale: Math.max(0, Math.min(2, args.scale ?? RETRO_LORA_DEFAULT_SCALE)) }],
        image_size: { width: args.size.width, height: args.size.height },
        num_images: 1,
        output_format: "png",
        enable_safety_checker: false,
      },
    });
    // deno-lint-ignore no-explicit-any
    const data = (result as any)?.data ?? result;
    const url = data?.images?.[0]?.url ?? null;
    if (!url) throw new Error("fal returned no image");
    return {
      url: url as string,
      // deno-lint-ignore no-explicit-any
      requestId: ((result as any)?.requestId ?? null) as string | null,
      estimatedCostUsd: retroLoraImageUsd(args.size),
    };
  } catch (error) {
    throw new Error(describeFalError(error, "Retro LoRA image failed"));
  }
}

/**
 * Queue one PS2 image on the retro endpoint: style guide first, then the caller's
 * references. The LOOK lives in the prompt (RETRO_WORLD*) plus that guide image —
 * the endpoint itself supplies nothing, so a caller that sends neither gets a
 * generic render. Store Level and Outfit Equip both go through here.
 */
export async function submitRetroStyledImageJob(args: {
  label: string;
  prompt: string;
  styleGuideUrl: string;
  imageUrls: string[];
  webhookUrl: string;
  size?: { width: number; height: number };
}) {
  if (!args.styleGuideUrl) throw new Error(`${args.label} needs the approved PS2 style guide`);
  if (!args.imageUrls.length || args.imageUrls.some((url) => !url)) {
    throw new Error(`${args.label} needs all of its image references`);
  }
  try {
    const queued = await fal.queue.submit(RETRO_EQUIP_IMAGE_ENDPOINT, {
      input: {
        prompt: args.prompt,
        image_urls: [args.styleGuideUrl, ...args.imageUrls],
        image_size: args.size ?? RETRO_EQUIP_SIZE,
        quality: "high",
        output_format: "png",
      },
      webhookUrl: args.webhookUrl,
    });
    if (!queued.request_id) throw new Error("Missing provider request ID");
    return queued.request_id;
  } catch (error) {
    throw new Error(describeFalError(error, `${args.label} image queue submit failed`));
  }
}

export function submitRetroEquipImageJob(args: {
  shot: RetroEquipShot;
  styleGuideUrl: string;
  imageUrls: string[];
  webhookUrl: string;
}) {
  if (args.imageUrls.length !== args.shot.references.length) {
    throw new Error(`Retro Outfit Equip needs all image references for ${args.shot.label}`);
  }
  return submitRetroStyledImageJob({
    label: "Retro Outfit Equip",
    prompt: retroEquipPrompt(args.shot),
    styleGuideUrl: args.styleGuideUrl,
    imageUrls: args.imageUrls,
    webhookUrl: args.webhookUrl,
  });
}

export async function runImageEdit(
  prompt: string,
  imageUrls: string[],
  aspectRatio = "9:16",
  resolutionRequest?: string,
) {
  if (!imageUrls.length) throw new Error("Image edit requires at least one image");

  const resolution = normalizeImageResolution(resolutionRequest);

  let result: unknown;
  try {
    result = await fal.run(IMAGE_MODEL, {
      input: {
        prompt,
        image_urls: imageUrls,
        aspect_ratio: aspectRatio,
        output_format: "png",
        resolution,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`fal image edit failed: ${message}`);
  }

  const output = (result as any)?.data ?? result;
  const imageUrl = output?.images?.[0]?.url ?? output?.image?.url;
  if (!imageUrl) throw new Error("fal image edit completed without an image URL");

  return imageUrl as string;
}


export async function submitVideoJob(args: {
  prompt: string;
  initImageUrl: string;
  endFrameUrl?: string;
  aspectRatio?: string;
  duration?: number;
  webhookUrl: string;
  modelKey?: string;
  resolution?: string;
  generateAudio?: boolean;
}) {
  const modelKey = resolveVideoModelKey(args.modelKey);
  const endpointId = VIDEO_MODELS[modelKey].endpointId;
  const input = buildVideoModelInput(modelKey, {
    imageUrl: args.initImageUrl,
    endFrameUrl: args.endFrameUrl,
    prompt: args.prompt,
    duration: args.duration,
    resolution: args.resolution,
    aspectRatio: args.aspectRatio,
    generateAudio: args.generateAudio,
  });

  let queued: unknown;
  try {
    queued = await fal.queue.submit(endpointId, {
      input,
      webhookUrl: args.webhookUrl,
    });
  } catch (error) {
    throw new Error(describeFalError(error, "fal video queue submit failed"));
  }

  const requestId = (queued as any)?.request_id ?? (queued as any)?.requestId;
  if (!requestId) throw new Error("fal queue submit completed without request_id");

  return requestId as string;
}

/** LIVE schema: kling v2.5-turbo image-to-video duration enum is ONLY 5 or 10. */
export const KLING25_DURATIONS = [5, 10] as const;

export function normalizeVideoDuration(value: unknown) {
  const duration = Number(value ?? MAX_VIDEO_DURATION_SECONDS);
  if (!Number.isFinite(duration) || duration <= 0) return MAX_VIDEO_DURATION_SECONDS;
  // Guard only — the enum is not expanded; anything else falls back to 5s.
  return (KLING25_DURATIONS as readonly number[]).includes(duration)
    ? duration
    : MAX_VIDEO_DURATION_SECONDS;
}

/* ==================== Kling source-video editing (additive) ==================== */

/** Official fal endpoint for source-video editing (verified live API). */
export const KLING_VIDEO_EDIT_ENDPOINT = "fal-ai/kling-video/o3/pro/video-to-video/edit";
/** image_urls + elements combined may never exceed four entries. */
export const KLING_VIDEO_EDIT_MAX_REFERENCES = 4;
export const KLING_VIDEO_EDIT_MIN_SECONDS = 3;
export const KLING_VIDEO_EDIT_MAX_SECONDS = 15;
export const KLING_VIDEO_EDIT_MAX_BYTES = 200_000_000;
export const KLING_VIDEO_EDIT_MIN_EDGE_PX = 720;
export const KLING_VIDEO_EDIT_MAX_EDGE_PX = 3840;

/**
 * Builds the source-video edit payload. Validation happens BEFORE any credit
 * charge or queue submission, so an unusable request never costs anything.
 * Unsupported keys (duration / resolution / generate_audio) are never sent.
 */
export function buildKlingVideoEditInput(args: {
  prompt: string;
  videoUrl: string | null | undefined;
  imageUrls?: string[];
  elements?: unknown[];
  keepAudio?: boolean | null;
  sourceDurationSec?: number | null;
  sourceWidth?: number | null;
  sourceHeight?: number | null;
}) {
  const videoUrl = String(args.videoUrl ?? "").trim();
  if (!videoUrl) {
    throw new Error(
      "Source video edit needs its source clip. Attach the hidden source video reference before generating.",
    );
  }
  if (!/^https:\/\//i.test(videoUrl)) {
    throw new Error("The source clip must be reachable over HTTPS before it can be edited");
  }

  const imageUrls = [...new Set((args.imageUrls ?? []).map((url) => String(url ?? "").trim()).filter(Boolean))];
  const elements = args.elements ?? [];
  const total = imageUrls.length + elements.length;
  if (total > KLING_VIDEO_EDIT_MAX_REFERENCES) {
    throw new Error(
      `Source video edit accepts at most ${KLING_VIDEO_EDIT_MAX_REFERENCES} references in total — ${total} were supplied`,
    );
  }

  const duration = Number(args.sourceDurationSec);
  if (Number.isFinite(duration) && duration > 0 &&
      (duration < KLING_VIDEO_EDIT_MIN_SECONDS || duration > KLING_VIDEO_EDIT_MAX_SECONDS)) {
    throw new Error(
      `Source clips must be between ${KLING_VIDEO_EDIT_MIN_SECONDS} and ${KLING_VIDEO_EDIT_MAX_SECONDS} seconds`,
    );
  }
  for (const edge of [args.sourceWidth, args.sourceHeight]) {
    const value = Number(edge);
    if (!Number.isFinite(value) || value <= 0) continue;
    if (value < KLING_VIDEO_EDIT_MIN_EDGE_PX || value > KLING_VIDEO_EDIT_MAX_EDGE_PX) {
      throw new Error(
        `Source clip dimensions must be between ${KLING_VIDEO_EDIT_MIN_EDGE_PX} and ${KLING_VIDEO_EDIT_MAX_EDGE_PX} pixels`,
      );
    }
  }

  const input: Record<string, unknown> = {
    prompt: clampVideoPrompt(args.prompt),
    video_url: videoUrl,
    ...(imageUrls.length ? { image_urls: imageUrls } : {}),
    ...(elements.length ? { elements } : {}),
    keep_audio: args.keepAudio !== false,
    shot_type: "customize",
  };

  return { endpointId: KLING_VIDEO_EDIT_ENDPOINT, input };
}

/** Source-video edit submit (queue + webhook). Explicit provider failures pass through. */
export async function submitKlingVideoEditJob(args: {
  prompt: string;
  videoUrl: string | null | undefined;
  imageUrls?: string[];
  elements?: unknown[];
  keepAudio?: boolean | null;
  sourceDurationSec?: number | null;
  sourceWidth?: number | null;
  sourceHeight?: number | null;
  webhookUrl: string;
}) {
  const { endpointId, input } = buildKlingVideoEditInput(args);
  const requestId = await submitFalJob(endpointId, input, args.webhookUrl);
  return { requestId, endpointId, input };
}

/* ============================ Video model registry ============================ */

export type VideoModelKey =
  | "kling-3.0-pro"
  | "kling-3.0-standard"
  | "kling-2.5"
  | "kling-o3-pro-video-edit"
  | "seedance-2.0"
  | "seedance-2.0-fast"
  | "seedance-2.5"
  | "poly-2.5";

export type VideoModelDefinition = {
  key: VideoModelKey;
  endpointId: string;
  label: string;
  /** `kling_v2v` edits an existing source clip; it is NOT an image-to-video route. */
  family: "kling" | "kling3" | "seedance" | "kling_v2v";
  /** True when the route cannot run without a source video reference. */
  requiresSourceVideo?: boolean;
  /** Hard cap on image references + elements accepted by the route. */
  maxReferences?: number;
  /** Fallback price per second in USD when audio is enabled (kling3). */
  fallbackUsdPerSecondAudio?: number;
  supportsAudio: boolean;
  fixedAspect?: string;
  maxDurationSec?: number;
  durationRange?: { min: number; max: number };
  resolutions?: string[];
  aspectRatios?: string[];
  /** Fallback price per second in USD when fal pricing lookup is unavailable. */
  fallbackUsdPerSecond?: number;
  /** True when the model has a reference-to-video endpoint accepting many images. */
  supportsMultiReference?: boolean;
  /**
   * The model whose PROVIDER CONTRACT this one uses, when it is not itself.
   * Poly 2.5 is Seedance 2.5 underneath: same endpoints, same payload, same reference
   * limits, same price. Only the prompt differs. Everything that asks "is this Seedance
   * 2.5?" must ask providerVideoKey(), never model.key, or Poly 2.5 silently falls back
   * to the 2.0 contract — 9 references instead of 30, and the wrong endpoint.
   */
  providerKey?: VideoModelKey;
};

/** The key whose provider contract applies. See VideoModelDefinition.providerKey. */
export function providerVideoKey(model: VideoModelDefinition | VideoModelKey | string): string {
  if (typeof model === "string") {
    return (VIDEO_MODELS as Record<string, VideoModelDefinition | undefined>)[model]?.providerKey ?? model;
  }
  return model.providerKey ?? model.key;
}

export const DEFAULT_VIDEO_MODEL: VideoModelKey = "kling-3.0-pro";

export const KLING3_USD_PER_SECOND = 0.112;
export const KLING3_USD_PER_SECOND_AUDIO = 0.168;

export const VIDEO_MODELS: Record<VideoModelKey, VideoModelDefinition> = {
  "kling-3.0-pro": {
    key: "kling-3.0-pro",
    endpointId: "fal-ai/kling-video/v3/pro/image-to-video",
    label: "Kling 3.0 Pro",
    family: "kling3",
    supportsAudio: true,
    durationRange: { min: 3, max: 15 },
    fallbackUsdPerSecond: KLING3_USD_PER_SECOND,
    fallbackUsdPerSecondAudio: KLING3_USD_PER_SECOND_AUDIO,
  },
  "kling-3.0-standard": {
    key: "kling-3.0-standard",
    endpointId: "fal-ai/kling-video/v3/standard/image-to-video",
    label: "Kling 3.0 Standard",
    family: "kling3",
    supportsAudio: true,
    durationRange: { min: 3, max: 15 },
    fallbackUsdPerSecond: KLING3_USD_PER_SECOND,
    fallbackUsdPerSecondAudio: KLING3_USD_PER_SECOND_AUDIO,
  },
  "kling-2.5": {
    key: "kling-2.5",
    endpointId: "fal-ai/kling-video/v2.5-turbo/pro/image-to-video",
    label: "Kling 2.5",
    family: "kling",
    supportsAudio: false,
    fixedAspect: VERTICAL_VIDEO_ASPECT_RATIO,
    maxDurationSec: MAX_VIDEO_DURATION_SECONDS,
  },
  /**
   * Source-video editing route (official fal API:
   * https://fal.ai/models/fal-ai/kling-video/o3/pro/video-to-video/edit/api).
   * It takes video_url + up to four image references/elements, references
   * @Video1 in the prompt and keeps or replaces the ORIGINAL audio via
   * keep_audio. It never accepts duration / resolution / generate_audio.
   */
  "kling-o3-pro-video-edit": {
    key: "kling-o3-pro-video-edit",
    endpointId: KLING_VIDEO_EDIT_ENDPOINT,
    label: "Kling O3 Pro — source video edit",
    family: "kling_v2v",
    supportsAudio: true,
    requiresSourceVideo: true,
    maxReferences: KLING_VIDEO_EDIT_MAX_REFERENCES,
    durationRange: { min: KLING_VIDEO_EDIT_MIN_SECONDS, max: KLING_VIDEO_EDIT_MAX_SECONDS },
    // Conservative fallback only; the live fal pricing lookup stays authoritative.
    // Published fal rate for this endpoint (verified 2026-09-17): $0.168/sec.
    // The live price lookup still wins when it returns.
    fallbackUsdPerSecond: 0.168,
  },
  "seedance-2.0": {
    key: "seedance-2.0",
    endpointId: "bytedance/seedance-2.0/image-to-video",
    label: "Seedance 2.0",
    family: "seedance",
    supportsAudio: true,
    durationRange: { min: 4, max: 15 },
    resolutions: ["480p", "720p", "1080p", "4k"],
    aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    fallbackUsdPerSecond: 0.3024,
    supportsMultiReference: true,
  },
  "seedance-2.0-fast": {
    key: "seedance-2.0-fast",
    endpointId: "bytedance/seedance-2.0/fast/image-to-video",
    label: "Seedance 2.0 Fast",
    family: "seedance",
    supportsAudio: true,
    durationRange: { min: 4, max: 15 },
    // LIVE schema: the FAST image-to-video endpoint only accepts 480p / 720p.
    resolutions: ["480p", "720p"],
    aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    fallbackUsdPerSecond: 0.2419,
    supportsMultiReference: true,
  },  /**
   * LIVE fal OpenAPI schema: bytedance/seedance-2.5/image-to-video
   *   → prompt, image_url, duration "4".."30" (string enum), resolution 480p|720p|1080p,
   *     aspect_ratio "auto", generate_audio, and optional end_image_url.
   *     codec, bitrate_mode and draft remain unused.
   * Fallback $0.473/s = 720p with audio; getFalPricing() still fetches live pricing first.
   */
  "seedance-2.5": {
    key: "seedance-2.5",
    endpointId: "bytedance/seedance-2.5/image-to-video",
    label: "Seedance 2.5",
    family: "seedance",
    supportsAudio: true,
    durationRange: { min: 4, max: 30 },
    resolutions: ["480p", "720p", "1080p"],
    aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    fallbackUsdPerSecond: 0.473,
    supportsMultiReference: true,
  },

  /**
   * Poly 2.5 — the PS2 look, in motion.
   *
   * Seedance 2.5 underneath, exactly as Retro PS2 is gpt-image-2.6 underneath: identical
   * endpoints, payload, 30-image reference limit and price. What makes it a different model
   * is the prompt — the style lock, the anchor frame and the drift guards in retro-motion.ts.
   * A caller cannot reach this look by selecting Seedance 2.5; the prompt construction IS
   * the model.
   */
  "poly-2.5": {
    key: "poly-2.5",
    providerKey: "seedance-2.5",
    endpointId: "bytedance/seedance-2.5/image-to-video",
    label: "Poly 2.5",
    family: "seedance",
    supportsAudio: true,
    durationRange: { min: 4, max: 30 },
    resolutions: ["480p", "720p", "1080p"],
    aspectRatios: ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"],
    fallbackUsdPerSecond: 0.473,
    supportsMultiReference: true,
  },

};

export function resolveVideoModelKey(value: unknown): VideoModelKey {
  const key = typeof value === "string" ? value.trim() : "";
  return (key && key in VIDEO_MODELS ? key : DEFAULT_VIDEO_MODEL) as VideoModelKey;
}

export function getVideoModel(value: unknown) {
  return VIDEO_MODELS[resolveVideoModelKey(value)];
}

export function clampSeedanceDuration(value: unknown, model: VideoModelDefinition) {
  const range = model.durationRange ?? { min: 4, max: 15 };
  const next = Number(value ?? range.min);
  if (!Number.isFinite(next)) return range.min;
  return Math.min(range.max, Math.max(range.min, Math.round(next)));
}

/** Kling v3 only accepts the discrete duration enum 3 / 5 / 10 / 15 seconds. */
const KLING_V3_DURATIONS = [3, 5, 10, 15];

export function snapKlingV3Duration(value: unknown): string {
  const raw = Number(value ?? 5);
  const clamped = Number.isFinite(raw) ? Math.min(15, Math.max(3, raw)) : 5;
  let best = KLING_V3_DURATIONS[0];
  for (const option of KLING_V3_DURATIONS) {
    if (Math.abs(option - clamped) < Math.abs(best - clamped)) best = option;
  }
  return String(best);
}


export function buildVideoModelInput(
  modelKey: unknown,
  args: {
    imageUrl: string;
    endFrameUrl?: string;
    prompt: string;
    duration?: unknown;
    resolution?: string | null;
    aspectRatio?: string | null;
    generateAudio?: boolean | null;
  },
): Record<string, unknown> {
  const model = getVideoModel(modelKey);

  if (model.family === "kling") {
    // Preserved byte-for-byte from the original Kling payload.
    return {
      prompt: clampVideoPrompt(args.prompt),
      image_url: args.imageUrl,
      ...(args.endFrameUrl ? { tail_image_url: args.endFrameUrl } : {}),
      duration: normalizeVideoDuration(args.duration),
      aspect_ratio: VERTICAL_VIDEO_ASPECT_RATIO,
      cfg_scale: 0.5,
    };
  }

  if (model.family === "kling3") {
    return {
      start_image_url: args.imageUrl,
      prompt: clampVideoPrompt(args.prompt),
      duration: snapKlingV3Duration(args.duration ?? 5),
      generate_audio: args.generateAudio !== false,
      cfg_scale: 0.5,
      ...(args.endFrameUrl ? { end_image_url: args.endFrameUrl } : {}),
    };
  }

  const aspectRatio = model.aspectRatios?.includes(String(args.aspectRatio ?? ""))
    ? String(args.aspectRatio)
    : VERTICAL_VIDEO_ASPECT_RATIO;
  const resolution = model.resolutions?.includes(String(args.resolution ?? ""))
    ? String(args.resolution)
    : "720p";
  const duration = args.duration === "auto"
    ? "auto"
    : String(clampSeedanceDuration(args.duration, model));

  return {
    prompt: clampVideoPrompt(args.prompt),
    image_url: args.imageUrl,
    ...(providerVideoKey(model) === "seedance-2.5" && args.endFrameUrl ? { end_image_url: args.endFrameUrl } : {}),
    duration,
    resolution,
    // Seedance 2.5 image-to-video derives the aspect ratio from the opening frame.
    aspect_ratio: providerVideoKey(model) === "seedance-2.5" ? "auto" : aspectRatio,
    generate_audio: args.generateAudio !== false,
  };
}


/**
 * fal bills Seedance in video tokens, not seconds (pricing page, checked 2026-10-27):
 * tokens = height × width × (input video seconds + output seconds) × 24 / 1024,
 * $0.014 per 1K tokens, or $0.0086016 per 1K when a video is an input (4K: $0.008 / $0.0048).
 * The live pricing record's per-token unit price is therefore never multiplied by seconds.
 */
export function seedanceUsd(args: { resolution?: string | null; outputSeconds: number; inputVideoSeconds?: number | null }) {
  const res = String(args.resolution ?? "720p").toLowerCase();
  const short = ({ "480p": 480, "720p": 720, "1080p": 1080, "4k": 2160, "2160p": 2160 } as Record<string, number>)[res] ?? 720;
  const long = Math.round((short * 16) / 9);
  const input = Math.max(0, Number(args.inputVideoSeconds ?? 0) || 0);
  const output = Math.max(1, Number(args.outputSeconds) || 5);
  const tokens = (short * long * (input + output) * 24) / 1024;
  const per1k = short >= 2160 ? (input > 0 ? 0.0048 : 0.008) : input > 0 ? 0.0086016 : 0.014;
  return Number(((tokens / 1000) * per1k).toFixed(4));
}

export function videoFallbackUsdPerSecond(
  model: VideoModelDefinition,
  generateAudio?: boolean | null,
) {
  if (model.family === "kling3") {
    return generateAudio === false ? KLING3_USD_PER_SECOND : KLING3_USD_PER_SECOND_AUDIO;
  }
  return model.fallbackUsdPerSecond;
}

/* ==================== Generation Studio helpers (additive) ==================== */

/** Text-to-image endpoint for nano-banana-pro (no reference images). */
export const TEXT_IMAGE_MODEL = "fal-ai/nano-banana-pro";

/** Map an image-to-video endpoint id to its text-to-video sibling. */
export function textToVideoEndpoint(endpointId: string) {
  return endpointId.replace(/\/image-to-video$/, "/text-to-video");
}

/** Generic queue submit used by the Generation Studio only. */
export async function submitFalJob(
  endpointId: string,
  input: Record<string, unknown>,
  webhookUrl: string,
) {
  let queued: unknown;
  try {
    queued = await fal.queue.submit(endpointId, { input, webhookUrl });
  } catch (error) {
    throw new Error(describeFalError(error, `fal submit failed (${endpointId})`));
  }
  const requestId = (queued as any)?.request_id ?? (queued as any)?.requestId;
  if (!requestId) throw new Error(`fal submit to ${endpointId} completed without request_id`);
  return requestId as string;
}

/* ==================== Outfit Swap helpers (additive) ==================== */

/** Seedance reference-to-video endpoints (multi-reference reconstruction). */
export const SEEDANCE_REFERENCE_TO_VIDEO = "bytedance/seedance-2.0/reference-to-video";
export const SEEDANCE_FAST_REFERENCE_TO_VIDEO = "bytedance/seedance-2.0/fast/reference-to-video";
export const SEEDANCE_25_REFERENCE_TO_VIDEO = "bytedance/seedance-2.5/reference-to-video";

/**
 * Reference-to-video resolutions per VARIANT (live fal OpenAPI schema):
 *   bytedance/seedance-2.0/reference-to-video      → 480p, 720p, 1080p, 4k
 *   bytedance/seedance-2.0/fast/reference-to-video → 480p, 720p
 */
export const REFERENCE_VIDEO_RESOLUTIONS_BY_ENDPOINT: Record<string, string[]> = {
  [SEEDANCE_REFERENCE_TO_VIDEO]: ["480p", "720p", "1080p", "4k"],
  [SEEDANCE_FAST_REFERENCE_TO_VIDEO]: ["480p", "720p"],
  // Verified against fal Seedance 2.5 reference API, 2026-12-01.
  [SEEDANCE_25_REFERENCE_TO_VIDEO]: ["480p", "720p", "1080p", "4k"],
};

/** Conservative set valid for BOTH variants (kept for existing callers). */
export const REFERENCE_VIDEO_RESOLUTIONS = ["480p", "720p"];

/** Resolutions the given reference-to-video endpoint truly accepts. */
export function referenceVideoResolutions(endpointId: string) {
  return REFERENCE_VIDEO_RESOLUTIONS_BY_ENDPOINT[endpointId] ?? REFERENCE_VIDEO_RESOLUTIONS;
}

/** Map a Seedance model key to its reference-to-video endpoint. */
export function referenceToVideoEndpoint(modelKey: unknown) {
  const raw = typeof modelKey === "string" ? modelKey.trim() : "";
  const key = providerVideoKey(raw);
  if (key === "seedance-2.5") return SEEDANCE_25_REFERENCE_TO_VIDEO;
  return key === "seedance-2.0-fast"
    ? SEEDANCE_FAST_REFERENCE_TO_VIDEO
    : SEEDANCE_REFERENCE_TO_VIDEO;
}

/**
 * Builds the Seedance reference-to-video payload. Endpoint + fields mirror the
 * image and video reference contract. Video-only conditioning is supported.
 */
export function buildSeedanceReferenceInput(args: {
  modelKey: unknown;
  prompt: string;
  imageUrls: string[];
  videoUrls?: string[];
  duration?: unknown;
  resolution?: string | null;
  aspectRatio?: string | null;
  generateAudio?: boolean | null;
  highQuality?: boolean;
}) {
  const model = getVideoModel(args.modelKey);
  if (model.family !== "seedance" || !model.supportsMultiReference) {
    throw new Error(`${model.label} does not support multi-reference video`);
  }

  const { images: urls, videos } = validateReferenceUrls(args.imageUrls ?? [], args.videoUrls, providerVideoKey(model));

  const endpointId = referenceToVideoEndpoint(model.key);
  const duration = String(clampSeedanceDuration(args.duration ?? 5, model));
  // VARIANT-AWARE: the fast reference endpoint is 480p/720p only, the standard
  // one also accepts 1080p/4k. Nothing requested → 720p default (unchanged).
  const supportedResolutions = referenceVideoResolutions(endpointId);
  const requestedResolution = String(args.resolution ?? "").trim().toLowerCase();
  if (requestedResolution && !supportedResolutions.includes(requestedResolution)) {
    throw new Error(
      `${model.label} reference video cannot render ${requestedResolution.toUpperCase()} — supported: ${
        supportedResolutions.map((value) => value.toUpperCase()).join(", ")
      }`,
    );
  }
  const resolution = requestedResolution || "720p";
  const aspectRatio = model.aspectRatios?.includes(String(args.aspectRatio ?? ""))
    ? String(args.aspectRatio)
    : VERTICAL_VIDEO_ASPECT_RATIO;

  const input: Record<string, unknown> = {
    prompt: clampVideoPrompt(args.prompt),
    image_urls: urls,
    ...(videos.length ? { video_urls: videos } : {}),
    duration,

    resolution,
    aspect_ratio: aspectRatio,
    generate_audio: args.generateAudio !== false,
    ...(providerVideoKey(model) === "seedance-2.5" && args.highQuality ? { task: "reference", bitrate_mode: "high", codec: "H264" } : {}),
  };

  return { endpointId, input };
}

/** Seedance reference-to-video submit (queue + webhook), multi-reference only. */
export async function submitSeedanceReferenceVideoJob(args: {
  modelKey: unknown;
  prompt: string;
  imageUrls: string[];
  videoUrls?: string[];
  duration?: unknown;
  resolution?: string | null;
  aspectRatio?: string | null;
  generateAudio?: boolean | null;
  highQuality?: boolean;
  webhookUrl: string;
}) {
  const { endpointId, input } = buildSeedanceReferenceInput(args);
  const requestId = await submitFalJob(endpointId, input, args.webhookUrl);
  return { requestId, endpointId, input };
}


/* ==================== Image model registry (additive) ==================== */

/**
 * Generation Studio image models. Mirrors the VIDEO_MODELS pattern.
 * Each entry knows its edit + text endpoints and WHICH secondary param it
 * truly accepts, so per-model builders never cross-contaminate payloads
 * (nano's `resolution` must never reach gpt-image-2 / seedream, etc.).
 *
 * LIVE fal OpenAPI schema:
 *   fal-ai/nano-banana-pro/edit | fal-ai/nano-banana-pro
 *     → prompt, image_urls[], aspect_ratio, output_format, resolution 1K|2K|4K
 *   fal-ai/gpt-image-2/edit | fal-ai/gpt-image-2
 *     → prompt, image_urls[], quality auto|low|medium|high, output_format,
 *       optional mask_url, num_images. NO resolution, NO aspect_ratio.
 *   fal-ai/bytedance/seedream/v4/edit | .../v4/text-to-image
 *     → prompt, image_urls[], image_size { width, height } (default 2048x2048)
 *   bytedance/seedream/v5/flash/edit | .../v5/flash/text-to-image (no fal-ai/ prefix)
 *     → prompt, image_urls[] (max 10, provider keeps the LAST 10), image_size
 *       auto_1K | auto_1.5K | auto_2K (auto keeps the reference aspect), output_format
 */
export type ImageModelKey = "nano-banana-pro" | "gpt-image-2" | "seedream-v4" | "seedream-v5-flash" | "retro-ps2";

export type ImageModelParamKind = "resolution" | "quality" | "image_size";

export type ImageModelDefinition = {
  key: ImageModelKey;
  label: string;
  editEndpointId: string;
  textEndpointId: string;
  paramKind: ImageModelParamKind;
  /** Selectable values for the model's single secondary control. */
  options: string[];
  defaultOption: string;
  supportsAspectRatio: boolean;
  supportsOutputFormat: boolean;
  /** Only used when the live fal pricing lookup returns nothing. */
  fallbackFlatUsd: number;
  /** Most reference images the edit endpoint accepts; more are rejected, never trimmed. */
  maxImages?: number;
};

export const DEFAULT_IMAGE_MODEL: ImageModelKey = "nano-banana-pro";

/** Seedream "Size" tiers → the real dimensions submitted as image_size. */
export const SEEDREAM_IMAGE_SIZES: Record<string, { width: number; height: number }> = {
  "1K": { width: 1024, height: 1024 },
  "2K": { width: 2048, height: 2048 },
  "4K": { width: 4096, height: 4096 },
};

/** Seedream 5.0 Flash "Size" tiers → its auto_* presets (aspect follows the references). */
export const SEEDREAM_V5_FLASH_SIZES: Record<string, string> = {
  "1K": "auto_1K",
  "1.5K": "auto_1.5K",
  "2K": "auto_2K",
};

export const GPT_IMAGE_2_QUALITIES = ["auto", "low", "medium", "high"] as const;

export const IMAGE_MODELS: Record<ImageModelKey, ImageModelDefinition> = {
  /**
   * Our own style, not a provider's. generate-studio special-cases this key: it rewrites the
   * prompt through the locked PS2 style block, prepends the approved anchor frame as reference
   * image 1, and strips words that fight the look. The endpoint underneath is sunburst, but a
   * caller cannot reach this look by selecting sunburst — the prompt construction IS the model.
   */
  "retro-ps2": {
    key: "retro-ps2",
    label: "Retro PS2",
    editEndpointId: RETRO_EQUIP_IMAGE_ENDPOINT,
    textEndpointId: RETRO_EQUIP_IMAGE_ENDPOINT,
    paramKind: "image_size",
    options: ["9:16", "1:1", "16:9", "4:5"],
    defaultOption: "9:16",
    supportsAspectRatio: true,
    supportsOutputFormat: false,
    fallbackFlatUsd: 0.055,
  },
  "nano-banana-pro": {
    key: "nano-banana-pro",
    label: "Nano Banana Pro",
    editEndpointId: IMAGE_MODEL,
    textEndpointId: TEXT_IMAGE_MODEL,
    paramKind: "resolution",
    options: [...IMAGE_RESOLUTIONS],
    defaultOption: "1K",
    supportsAspectRatio: true,
    supportsOutputFormat: true,
    fallbackFlatUsd: 0.15,
  },
  "gpt-image-2": {
    key: "gpt-image-2",
    label: "GPT Image 2",
    editEndpointId: "fal-ai/gpt-image-2/edit",
    textEndpointId: "fal-ai/gpt-image-2",
    paramKind: "quality",
    options: [...GPT_IMAGE_2_QUALITIES],
    defaultOption: "auto",
    supportsAspectRatio: false,
    supportsOutputFormat: true,
    fallbackFlatUsd: 0.12,
  },
  "seedream-v4": {
    key: "seedream-v4",
    label: "Seedream v4",
    editEndpointId: "fal-ai/bytedance/seedream/v4/edit",
    textEndpointId: "fal-ai/bytedance/seedream/v4/text-to-image",
    paramKind: "image_size",
    options: Object.keys(SEEDREAM_IMAGE_SIZES),
    defaultOption: "2K",
    supportsAspectRatio: false,
    supportsOutputFormat: false,
    fallbackFlatUsd: 0.06,
  },
  "seedream-v5-flash": {
    key: "seedream-v5-flash",
    label: "Seedream 5.0 Flash",
    editEndpointId: "bytedance/seedream/v5/flash/edit",
    textEndpointId: "bytedance/seedream/v5/flash/text-to-image",
    paramKind: "image_size",
    options: Object.keys(SEEDREAM_V5_FLASH_SIZES),
    defaultOption: "2K",
    supportsAspectRatio: false,
    supportsOutputFormat: true,
    fallbackFlatUsd: 0.06,
    maxImages: 10,
  },
};

export function resolveImageModelKey(value: unknown): ImageModelKey {
  const key = typeof value === "string" ? value.trim() : "";
  return (key && key in IMAGE_MODELS ? key : DEFAULT_IMAGE_MODEL) as ImageModelKey;
}

export function getImageModel(value: unknown) {
  return IMAGE_MODELS[resolveImageModelKey(value)];
}

/** Validated gpt-image-2 quality; unsupported values are rejected, not clamped. */
export function normalizeImageQuality(value: unknown) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "auto";
  if ((GPT_IMAGE_2_QUALITIES as readonly string[]).includes(raw)) return raw;
  throw new Error(
    `Unsupported image quality "${raw}" — supported: ${GPT_IMAGE_2_QUALITIES.join(", ")}`,
  );
}

/** Validated Seedream size tier → real {width,height}. */
export function normalizeSeedreamImageSize(value: unknown) {
  const raw = String(value ?? "").trim().toUpperCase();
  const tier = raw || "2K";
  const size = SEEDREAM_IMAGE_SIZES[tier];
  if (!size) {
    throw new Error(
      `Unsupported image size "${tier}" — supported: ${Object.keys(SEEDREAM_IMAGE_SIZES).join(", ")}`,
    );
  }
  return { tier, size };
}

export type ImageModelRequest = {
  prompt: string;
  imageUrls?: string[];
  aspectRatio?: string | null;
  /** nano-banana-pro only. */
  resolution?: unknown;
  /** gpt-image-2 only. */
  quality?: unknown;
  /** seedream-v4 / seedream-v5-flash only. */
  imageSize?: unknown;
  maskUrl?: string | null;
};

/**
 * Per-model input builder. Returns the endpoint (edit when references exist,
 * else text-to-image), the exact fal input, and the requested/submitted option
 * so callers can persist requested === submitted.
 */
export function buildImageModelInput(modelKey: unknown, request: ImageModelRequest) {
  const model = getImageModel(modelKey);
  const imageUrls = (request.imageUrls ?? [])
    .map((entry) => String(entry ?? "").trim())
    .filter((entry, index, all) => entry && all.indexOf(entry) === index);
  const isEdit = imageUrls.length > 0;
  const endpointId = isEdit ? model.editEndpointId : model.textEndpointId;

  // Reject params the selected model does not support — never silently drop.
  const has = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== "";
  if (model.paramKind !== "resolution" && has(request.resolution)) {
    throw new Error(`${model.label} has no resolution setting`);
  }
  if (model.paramKind !== "quality" && has(request.quality)) {
    throw new Error(`${model.label} has no quality setting`);
  }
  if (model.paramKind !== "image_size" && has(request.imageSize)) {
    throw new Error(`${model.label} has no image size setting`);
  }
  const aspect = has(request.aspectRatio) ? String(request.aspectRatio).trim() : null;
  if (aspect && !model.supportsAspectRatio) {
    throw new Error(`${model.label} has no aspect ratio setting`);
  }
  if (model.maxImages && imageUrls.length > model.maxImages) {
    throw new Error(`${model.label} accepts up to ${model.maxImages} reference images (got ${imageUrls.length})`);
  }
  if (has(request.maskUrl) && model.key !== "gpt-image-2") {
    throw new Error(`${model.label} does not accept a mask`);
  }

  const input: Record<string, unknown> = {
    prompt: request.prompt,
    ...(isEdit ? { image_urls: imageUrls } : {}),
    ...(model.supportsOutputFormat ? { output_format: "png" } : {}),
  };

  let requestedOption: string;
  if (model.paramKind === "resolution") {
    const resolution = normalizeImageResolution(request.resolution);
    input.resolution = resolution;
    if (aspect) input.aspect_ratio = aspect;
    requestedOption = resolution;
  } else if (model.paramKind === "quality") {
    const quality = normalizeImageQuality(request.quality);
    input.quality = quality;
    if (isEdit && has(request.maskUrl)) input.mask_url = String(request.maskUrl).trim();
    requestedOption = quality;
  } else if (model.key === "seedream-v5-flash") {
    const tier = String(request.imageSize ?? "").trim().toUpperCase() || model.defaultOption;
    const preset = SEEDREAM_V5_FLASH_SIZES[tier];
    if (!preset) {
      throw new Error(`Unsupported image size "${tier}" — supported: ${model.options.join(", ")}`);
    }
    input.image_size = preset;
    requestedOption = tier;
  } else {
    const { tier, size } = normalizeSeedreamImageSize(request.imageSize);
    input.image_size = { width: size.width, height: size.height };
    requestedOption = tier;
  }

  return {
    model,
    endpointId,
    isEdit,
    input,
    requestedOption,
    submittedOption: requestedOption,
  };
}
