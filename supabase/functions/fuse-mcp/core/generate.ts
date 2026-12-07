/**
 * Standalone (non-template) image and video generation for the MCP layer.
 * This is a thin pass-through to the existing `generate-studio` function called
 * with the user's own token, so credits, refunds, storage and signed URLs stay
 * exactly where they already live. Nothing here charges or refunds anything.
 */
import type { Admin, AuthContext } from "../auth.ts";
import { withUserToken } from "../auth.ts";
import { FuseError } from "../errors.ts";

export type StandaloneGenerationArgs = {
  kind: "image" | "video";
  prompt: string;
  imageUrls?: string[];
  startImageUrl?: string;
  endImageUrl?: string;
  duration?: number;
  aspectRatio?: string;
  model?: string;
  resolution?: string;
  generateAudio?: boolean;
  quality?: string;
  imageSize?: string;
};

async function callStudio(admin: Admin, auth: AuthContext, payload: Record<string, unknown>) {
  if (!auth.userId) throw new FuseError("AUTH_REQUIRED");
  return await withUserToken(admin, auth, async (token) => {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/generate-studio`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({} as any));
    if (res.status === 402 || /INSUFFICIENT_CREDITS/i.test(String(body?.error ?? body?.code ?? ""))) {
      throw new FuseError("INSUFFICIENT_CREDITS", "Not enough credits for this generation.");
    }
    if (!res.ok) {
      throw new FuseError("GENERATION_FAILED", String(body?.error ?? `Studio HTTP ${res.status}`), { retryable: true });
    }
    return body as Record<string, any>;
  });
}

export async function startStandaloneGeneration(admin: Admin, auth: AuthContext, args: StandaloneGenerationArgs) {
  const body = await callStudio(admin, auth, { action: "start", ...args });
  const gen = body?.generation;
  if (!gen) throw new FuseError("GENERATION_FAILED", String(body?.error ?? "The generation did not start"), { retryable: true });
  return {
    generation_id: gen.id,
    kind: args.kind,
    prompt: args.prompt,
    model: args.model ?? null,
    model_label: gen.modelLabel ?? null,
    status: gen.status,
    estimated_credits: gen.estimatedCredits ?? null,
    output_type: gen.outputType ?? null,
    /**
     * The fal endpoint, and null for everyone but privileged accounts — generate-studio decides.
     * Show `model_label` to the user; this field is for debugging our own account.
     */
    provider_model: gen.providerModel ?? null,
    next_poll_after_seconds: 10,
  };
}

/** Only canonical anchors owned by this caller may participate in exact batch recovery. */
function ownedCanonicalFrame(value: unknown, userId: string | null): string | null {
  if (!userId || typeof value !== "string" || !value || /[?#\\]/.test(value)) return null;
  if (value.startsWith(`fuse-assets:${userId}/`)) return value;
  const base = Deno.env.get("SUPABASE_URL");
  if (!base) return null;
  const prefix = `${base.replace(/\/$/, "")}/storage/v1/object/public/fuse-assets/${userId}/`;
  return value.startsWith(prefix) ? value : null;
}

function explicitInputSettings(payload: unknown, userId: string | null) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const input = payload as Record<string, unknown>;
  const start = ownedCanonicalFrame(input.init_image, userId);
  const end = ownedCanonicalFrame(input.end_frame_image, userId);
  const duration = Number(input.duration);
  if (!start || !end || typeof input.video_model !== "string" || !input.video_model ||
    !Number.isFinite(duration) || duration <= 0 || typeof input.resolution !== "string" ||
    typeof input.aspect_ratio !== "string" || typeof input.generate_audio !== "boolean") return null;
  return {
    model: input.video_model,
    start_image_url: start,
    end_image_url: end,
    duration,
    resolution: input.resolution,
    aspect_ratio: input.aspect_ratio,
    generate_audio: input.generate_audio,
  };
}

export async function getStandaloneGenerationStatus(admin: Admin, auth: AuthContext, generationId: string) {
  const body = await callStudio(admin, auth, { action: "status", generationId });
  const gen = body?.generation;
  if (!gen) throw new FuseError("NOT_FOUND", "That generation could not be found");
  const pending = gen.status === "queued" || gen.status === "running";
  return {
    generation_id: generationId,
    kind: gen.kind ?? null,
    prompt: gen.prompt ?? null,
    // modelLabel first: it is the only one of the three a customer can see, because
    // generate-studio returns providerModel to privileged accounts only.
    model: gen.modelLabel ?? gen.model ?? gen.providerModel ?? null,
    model_label: gen.modelLabel ?? null,
    provider_model: gen.providerModel ?? null,
    status: gen.status,
    output_type: gen.outputType ?? null,
    output_url: gen.outputUrl ?? null,
    preview_url: gen.previewUrl ?? null,
    poster_url: gen.posterUrl ?? null,
    public_failure: gen.publicFailure ?? null,
    created_at: gen.createdAt ?? null,
    input_settings: explicitInputSettings(gen.inputPayload, auth.userId),
    next_poll_after_seconds: pending ? 10 : null,
  };
}

export async function listStandaloneGenerations(admin: Admin, auth: AuthContext, args: { limit?: number }) {
  const body = await callStudio(admin, auth, { action: "list", limit: args.limit });
  return { generations: body?.generations ?? [], next_cursor: body?.nextCursor ?? null };
}
