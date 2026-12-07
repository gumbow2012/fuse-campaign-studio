/**
 * Standalone generation preview + confirmation token (ChatGPT confirm-before-spend).
 * Approximate estimate only; the real charge stays in generate-studio.
 */
import type { Admin, AuthContext } from "../auth.ts";
import { FuseError } from "../errors.ts";
import { issueConfirmationToken, sha256Hex, verifyConfirmationToken, type RunPlan } from "../confirm.ts";
import { newConfirmationCode, resolveCode, saveCode } from "./confirm-codes.ts";
import { getAccountCredits } from "./credits.ts";
import { signingSecret } from "./runs.ts";
import { imageFlatUsd, imageModelLabel, videoModelLabel, videoUsd } from "./models.ts";

export type GenKind = "image" | "video";

export function estimateGenerationCredits(kind: GenKind, duration?: number, model?: string, resolution?: string | null): number {
  if (kind === "image") return Math.max(1, Math.ceil(imageFlatUsd(model) / 0.098));
  const d = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Number(duration) : 5;
  return Math.max(1, Math.ceil(videoUsd(model, d, resolution) / 0.098));
}

export async function prepareGeneration(admin: Admin, auth: AuthContext, args: { kind: GenKind; prompt: string; duration?: number; model?: string; resolution?: string | null }) {
  if (!auth.userId) throw new FuseError("AUTH_REQUIRED");
  if (args.kind !== "image" && args.kind !== "video") throw new FuseError("INVALID_INPUT", "kind must be image or video");
  const prompt = String(args.prompt ?? "").trim();
  if (!prompt) throw new FuseError("MISSING_INPUT", "prompt required", { userMessage: "Describe what you want to generate." });
  const account = await getAccountCredits(admin, auth);
  const estimated = auth.isPrivileged ? 0 : estimateGenerationCredits(args.kind, args.duration, args.model, args.resolution);
  const model = args.model || undefined;
  const modelLabel = args.kind === "image" ? imageModelLabel(model) : videoModelLabel(model);
  const can_run = account.privileged_no_charge || account.credit_balance >= estimated;
  const plan: RunPlan = {
    user_id: auth.userId,
    template_id: "standalone",
    version_id: args.kind,
    template_slug: `standalone-${args.kind}`,
    inputs: { prompt_hash: await sha256Hex(prompt) },
    output_mode: "full_campaign",
    estimated_credits: estimated,
    campaign_name: null,
  };
  const token = await issueConfirmationToken(await signingSecret(admin), plan);
  const confirmationCode = newConfirmationCode();
  await saveCode(admin, { userId: auth.userId, kind: "generation", code: confirmationCode, token: token.token, expiresAt: token.expires_at });
  return {
    ready: can_run,
    kind: args.kind,
    prompt,
    model: model ?? null,
    model_label: modelLabel,
    estimated_credits: estimated,
    credit_balance: account.credit_balance,
    can_run,
    confirmation_summary: `Generate ${args.kind === "image" ? "an image" : "a video"} with ${modelLabel} from your prompt for about ${estimated} credits (balance ${account.credit_balance}). Go ahead? Confirmation code: ${confirmationCode}.`,
    confirmation_token: token.token,
    confirmation_code: confirmationCode,
    confirmation_expires_at: token.expires_at,
  };
}

export async function verifyGenerationToken(admin: Admin, auth: AuthContext, kind: GenKind, prompt: string, token: unknown) {
  if (!token) {
    throw new FuseError("CONFIRMATION_REQUIRED", "Confirm the generation before starting", {
      nextAction: "Call fuse_prepare_generation, show the confirmation_summary to the user, and start only after they explicitly confirm.",
    });
  }
  const v = await verifyConfirmationToken(await signingSecret(admin), String(token));
  if (!v.ok) throw new FuseError(v.reason === "expired" ? "CONFIRMATION_EXPIRED" : "CONFIRMATION_MISMATCH");
  if (v.plan.user_id !== auth.userId || v.plan.version_id !== kind || v.plan.inputs?.prompt_hash !== (await sha256Hex(String(prompt ?? "").trim()))) {
    throw new FuseError("CONFIRMATION_MISMATCH");
  }
}

/** Resolve a short confirmation_code into args.confirmation_token (verification stays unchanged downstream). */
export async function applyConfirmationCode(admin: Admin, auth: AuthContext, kind: "campaign" | "generation", args: Record<string, any>) {
  if (args.confirmation_token || !args.confirmation_code || !auth.userId) return;
  const token = await resolveCode(admin, { userId: auth.userId, kind, code: String(args.confirmation_code) });
  if (!token) {
    throw new FuseError("CONFIRMATION_EXPIRED", "That confirmation code is invalid or expired", {
      userMessage: "That confirmation code expired — let me prepare it again.",
      nextAction: "Call the prepare tool again.",
    });
  }
  args.confirmation_token = token;
}
