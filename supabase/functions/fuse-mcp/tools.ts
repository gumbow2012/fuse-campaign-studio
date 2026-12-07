import { widgetUri } from "./widgets/index.ts";
/**
 * The single tool registry. MCP `tools/list`/`tools/call`, the REST routes and
 * the OpenAPI document are all generated from these definitions, so there is
 * exactly one implementation of every capability.
 */
import { startCreditPackCheckout } from "./core/credit-checkout.ts";
import type { Admin, AuthContext, Scope } from "./auth.ts";
import { requireScope } from "./auth.ts";
import { FuseError } from "./errors.ts";
import { getPricingSummary } from "./core/pricing.ts";
import { getTemplateDetail, listPublicTemplates, scoreTemplate } from "./core/templates.ts";
import { canRun, getAccountCredits } from "./core/credits.ts";
import { attachUploadedAssets, createUploadSession } from "./core/uploads.ts";
import { cancelRun, getCampaignHistory, getRunStatus, prepareCampaignRun, startCampaignRun } from "./core/runs.ts";
import { listRunOutputs, renameCampaign } from "./core/outputs.ts";
import { getTimeline, saveCampaignEdit } from "./core/editor.ts";
import { exportCampaign, getExportStatus } from "./core/exports.ts";
import { getHelp } from "./core/help.ts";
import { applyConfirmationCode, prepareGeneration, verifyGenerationToken } from "./core/prepare-generation.ts";
import { IMAGE_KEYS, listGenerationModels, VIDEO_KEYS } from "./core/models.ts";
import { getStandaloneGenerationStatus, listStandaloneGenerations, startStandaloneGeneration } from "./core/generate.ts";
import { getBatchStatus, MAX_BATCH, normalizeItems, prepareBatch, startBatch, verifyBatchToken } from "./core/batch.ts";
import { createPlan, getPlanStatus, MAX_PLAN_GENERATIONS, MAX_STEPS, rerunStep, runPlan } from "./core/plans.ts";

export type JsonSchema = Record<string, unknown>;

export type ToolContext = { admin: Admin; auth: AuthContext; resourceMetadataUrl: string; client: string };

export type ToolDef = {
  name: string;
  title: string;
  description: string;
  scope: Scope | null; // null = public
  inputSchema: JsonSchema;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  rest: { method: "GET" | "POST" | "PATCH"; path: string; operationId: string; summary: string };
  widget?: string; // ui:// resource for ChatGPT Apps
  handler: (args: Record<string, any>, ctx: ToolContext) => Promise<Record<string, unknown>>;
  /** Short model-facing text summary of a result (keeps context small). */
  summarize?: (result: any) => string;
  /** Clients (ctx.client) that must not see or call this tool. */
  hiddenForClients?: string[];
  /** Description shown instead of `description` when ctx.client === "chatgpt". */
  chatgptDescription?: string;
};

const str = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: "string", description, ...extra });
const num = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: "integer", description, ...extra });
const bool = (description: string): JsonSchema => ({ type: "boolean", description });
const obj = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({ type: "object", properties, required, additionalProperties: false });
const arr = (items: JsonSchema, description: string): JsonSchema => ({ type: "array", items, description });

const MODEL_HELP = "Call fuse_list_generation_models to see options.";
const imageModelSchema = () => str(`Image model. Default nano-banana-pro. ${MODEL_HELP}`, { enum: IMAGE_KEYS });
const videoModelSchema = () => str(`Video model. Default kling-3.0-pro. ${MODEL_HELP}`, { enum: VIDEO_KEYS });
const imageOptionSchemas = () => ({
  resolution: str("Optional (nano-banana-pro: 1K, 2K or 4K; Seedance video: per model)"),
  quality: str("Optional (gpt-image-2): auto, low, medium, high"),
  image_size: str("Optional. seedream-v4: 1K, 2K or 4K. seedream-v5-flash: 1K, 1.5K or 2K"),
});

const BATCH_ITEMS = () => arr(obj({
  kind: str("image or video", { enum: ["image", "video"] }),
  prompt: str("What to generate for this item"),
  model: str(`Optional model key. ${MODEL_HELP}`, { enum: [...IMAGE_KEYS, ...VIDEO_KEYS] }),
  duration: num("Optional video seconds"),
  aspect_ratio: str("Optional, e.g. 9:16"),
  reference_image_urls: arr(str("https URL"), "Optional reference/product photos (images)"),
  start_image_url: str("Optional https URL to animate from (videos)"),
  end_image_url: str("Optional final frame (videos). Seedance 2.5 uses explicit start/end frames; do not add other references."),
  ...imageOptionSchemas(),
  generate_audio: bool("Optional video native audio"),
}, ["kind", "prompt"]), "The images/videos to generate, one entry each (max 10)");

const PLAN_STEPS = () => arr(obj({
  id: str("Short step name, e.g. shots or clips (default s1, s2, ...)"),
  kind: str("image or video", { enum: ["image", "video"] }),
  prompt: str("What this step generates"),
  count: num("How many to make in this step (1-10; a step built on another defaults to one per earlier output)"),
  from_step: str("Optional id of an EARLIER image step to build on: an image step uses each of its images as a reference, a video step animates each of its images"),
  model: str(`Optional model key. ${MODEL_HELP}`, { enum: [...IMAGE_KEYS, ...VIDEO_KEYS] }),
  duration: num("Optional video seconds"),
  aspect_ratio: str("Optional, e.g. 9:16"),
  reference_image_urls: arr(str("https URL"), "Optional product/reference photos for image steps"),
  ...imageOptionSchemas(),
  generate_audio: bool("Optional video native audio"),
}, ["kind", "prompt"]), "The steps in order (max 8)");

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const ACCOUNT_URL = "https://fuse-us.com/account";
const isChatGpt = (ctx: ToolContext) => ctx.client === "chatgpt";
const NEUTRAL_ACTION = `Manage your account at ${ACCOUNT_URL}.`;
function neutralText(text: unknown): unknown {
  if (typeof text !== "string") return text;
  return text
    .replace(/(Start a Starter plan|Add \d+ credits or upgrade)[\s\S]*?then run this campaign\./g, NEUTRAL_ACTION)
    .replace(/https:\/\/fuse-us\.com\/(chatgpt\/)?pricing\b[^\s)"']*/g, ACCOUNT_URL);
}
function neutralize<T extends Record<string, any>>(ctx: ToolContext, r: T): T {
  if (!isChatGpt(ctx)) return r;
  const out: Record<string, any> = { ...r };
  if ("recommended_action" in out) out.recommended_action = out.recommended_action == null ? null : NEUTRAL_ACTION;
  if ("upgrade_required" in out) out.upgrade_required = false;
  if ("confirmation_summary" in out) out.confirmation_summary = neutralText(out.confirmation_summary);
  if (Array.isArray(out.issues)) out.issues = out.issues.map((i: any) => (i && typeof i === "object" ? { ...i, message: neutralText(i.message) } : i));
  for (const k of ["approximate_campaigns_per_month", "pricing_url", "plans", "packs", "credit_packs"]) delete out[k];
  return out as T;
}
function requireChatGptConfirmation(ctx: ToolContext, args: Record<string, any>) {
  if (isChatGpt(ctx) && !args.confirmation_token) {
    throw new FuseError("CONFIRMATION_REQUIRED", "Confirm the campaign before generating", {
      nextAction: "Call fuse_prepare_campaign_run, show the confirmation_summary to the user, and start only after they explicitly confirm.",
    });
  }
}

function needScope(ctx: ToolContext, scope: Scope | null) {
  if (scope) requireScope(ctx.auth, scope, ctx.resourceMetadataUrl);
}

export const TOOLS: ToolDef[] = [
  {
    name: "fuse_search_templates",
    title: "Search FUSE campaign templates",
    description: "Find FUSE campaign templates by what the user sells and wants (e.g. \"hoodie drop\", \"jewelry campaign videos\", \"TikTok ads for a hat\"). Returns real templates with output counts, credits and plan info. Use this first whenever the user asks for a campaign, template, photoshoot, or content for a product. Public — no account needed.",
    scope: null,
    inputSchema: obj({
      query: str("Natural-language request, e.g. \"changing room try-on for a hoodie\""),
      category: str("Optional use case: lookbook, fit check, changing room, product reveal, jewelry close-up, unboxing, ads, social clips"),
      product_type: str("Optional product type: hoodie, tee, hat, jeans, shorts, jacket, grillz, chain, ring, sneakers…"),
      output_type: str("Optional", { enum: ["images", "video", "full_campaign"] }),
      style: str("Optional style words: cinematic, studio, gritty, streetwear, luxury…"),
      industry: str("Optional", { enum: ["streetwear", "jewelry", "fashion", "product", "general"] }),
      plan: str("Optional: only templates included in this plan", { enum: ["starter", "pro", "studio"] }),
      max_results: num("Default 6, max 12", { minimum: 1, maximum: 12 }),
    }),
    annotations: RO,
    rest: { method: "GET", path: "/api/templates", operationId: "searchTemplates", summary: "Search campaign templates" },
    widget: widgetUri("template-search"),
    async handler(args, ctx) {
      const all = await listPublicTemplates(ctx.admin, ctx.auth.isPrivileged);
      const max = Math.min(12, Math.max(1, Number(args.max_results ?? 6)));
      const scored = all.map((t) => ({ t, ...scoreTemplate(t, args) })).sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name));
      const any = scored.some((s) => s.score > 0);
      const picked = (any ? scored.filter((s) => s.score > 0) : scored).slice(0, max);
      return {
        templates: picked.map((s) => ({ ...s.t, confidence_match_reason: s.reason })),
        total_public_templates: all.length,
        exact_match: any,
        recommended_next_action: any
          ? "Show the user 2–4 of these in plain English (what they upload, what they get), then call fuse_get_campaign_template for the one they pick."
          : "No template matched those words exactly. Show the closest real options above and say what is missing; do not invent templates.",
      };
    },
    summarize: (r) => `${r.templates.length} template(s)${r.exact_match ? "" : " (closest matches, no exact hit)"}: ${r.templates.map((t: any) => `${t.name} (${t.slug}) — ${t.outputs.images_count} images + ${t.outputs.clips_count} clips, ${t.estimated_credits} credits, ${t.included_in_starter ? "included in Starter" : t.plan_required}`).join("; ")}`,
  },
  {
    name: "fuse_get_campaign_template",
    title: "Get a FUSE campaign template",
    description: "Full public details for one template: what the user uploads, what they get (real image/clip counts), estimated credits, plan inclusion, sample outputs and the FUSE page. Use after search, or when the user names a template. Public.",
    scope: null,
    inputSchema: obj({ template_slug: str("Template slug from search, e.g. changing-room"), template_id: str("Template UUID (alternative to slug)") }),
    annotations: RO,
    rest: { method: "GET", path: "/api/templates/{slug}", operationId: "getTemplate", summary: "Get one campaign template" },
    widget: widgetUri("template-detail"),
    async handler(args, ctx) {
      if (!args.template_slug && !args.template_id) throw new FuseError("INVALID_INPUT", "template_slug or template_id required");
      return { template: await getTemplateDetail(ctx.admin, { slug: args.template_slug, id: args.template_id }, ctx.auth.isPrivileged) };
    },
    summarize: (r) => `${r.template.name}: upload ${r.template.what_user_uploads.join(", ") || "a product photo"}; get ${r.template.outputs.images_count} images + ${r.template.outputs.clips_count} clips; ${r.template.estimated_credits} credits; ${r.template.included_in_starter ? "included in Starter" : `needs ${r.template.plan_required}`}. ${r.template.public_url}`,
  },
  {
    name: "fuse_list_template_categories",
    title: "List FUSE campaign categories",
    description: "Browseable use cases and product types with real template counts. Use when the user wants to explore rather than search. Public.",
    scope: null,
    inputSchema: obj({}),
    annotations: RO,
    rest: { method: "GET", path: "/api/template-categories", operationId: "listTemplateCategories", summary: "List campaign categories" },
    async handler(_args, ctx) {
      const all = await listPublicTemplates(ctx.admin, ctx.auth.isPrivileged);
      const buckets = new Map<string, { label: string; kind: "use_case" | "product_type" | "industry"; slugs: string[] }>();
      const add = (kind: "use_case" | "product_type" | "industry", label: string, slug: string) => {
        const key = `${kind}:${label.toLowerCase()}`;
        const b = buckets.get(key) ?? { label, kind, slugs: [] };
        if (!b.slugs.includes(slug)) b.slugs.push(slug);
        buckets.set(key, b);
      };
      for (const t of all) {
        for (const u of t.use_cases) add("use_case", u, t.slug);
        for (const p of t.product_types_supported) add("product_type", p, t.slug);
        for (const i of t.industries) add("industry", i, t.slug);
      }
      const categories = [...buckets.values()].map((b) => ({
        slug: b.label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        label: b.label,
        kind: b.kind,
        template_count: b.slugs.length,
        example_template_slugs: b.slugs.slice(0, 4),
      })).sort((a, b) => b.template_count - a.template_count || a.label.localeCompare(b.label));
      return { categories, total_public_templates: all.length };
    },
    summarize: (r) => r.categories.slice(0, 12).map((c: any) => `${c.label} (${c.template_count})`).join(", "),
  },
  {
    name: "fuse_get_pricing_summary",
    title: "Explain FUSE pricing",
    description: "Plans and credits in plain language (campaigns per month, first-month promo, credit packs), optionally for one template. Use when the user asks what it costs, which plan they need, or whether a template is included. Public.",
    scope: null,
    inputSchema: obj({ template_slug: str("Optional template to price"), plan: str("Optional plan to focus on", { enum: ["starter", "pro", "studio"] }) }),
    annotations: RO,
    rest: { method: "GET", path: "/api/pricing", operationId: "getPricingSummary", summary: "Pricing summary" },
    widget: widgetUri("pricing"),
    hiddenForClients: ["chatgpt"],
    async handler(args, ctx) {
      if (isChatGpt(ctx)) return { message: `FUSE runs on your existing account credits. You can manage your account at ${ACCOUNT_URL}.`, account_url: ACCOUNT_URL, plans: [], packs: [] };
      let selected: { slug: string; estimated_credits: number } | null = null;
      if (args.template_slug) {
        const t = await getTemplateDetail(ctx.admin, { slug: args.template_slug }, ctx.auth.isPrivileged);
        selected = { slug: t.slug, estimated_credits: t.estimated_credits };
      }
      const pricing = await getPricingSummary(ctx.admin, selected);
      return { ...pricing, focus_plan: args.plan ?? null };
    },
    summarize: (r) => r.message ? r.message : `Starter $${r.starter_monthly_price_usd}/mo (${r.promo_note}) ≈ ${r.plans.find((p: any) => p.key === "starter")?.approximate_campaigns_per_month ?? 3} campaigns/mo; ${r.plans.filter((p: any) => p.key !== "starter").map((p: any) => `${p.name} $${p.monthly_price_usd}/mo ≈ ${p.approximate_campaigns_per_month} campaigns/mo`).join("; ")}${r.selected_template ? `. ${r.selected_template.slug}: ${r.selected_template.estimated_credits} credits (${r.selected_template.approximate_campaign_fraction}), ${r.selected_template.included_in_starter ? "included in Starter" : "needs a bigger plan"}` : ""}. ${r.pricing_url}`,
  },
  {
    name: "fuse_buy_credit_pack",
    title: "Buy a FUSE credit pack",
    description: "Opens the secure FUSE checkout for a one-time credit pack (boost, growth or bulk; see fuse_get_pricing_summary for prices). Returns a checkout_url the user opens to pay; credits are added automatically after payment. Only call after the user explicitly picks a pack. Requires a connected FUSE account with an active membership.",
    scope: "fuse.account.read",
    inputSchema: obj({ pack_key: str("Credit pack to buy", { enum: ["boost", "growth", "bulk"] }) }, ["pack_key"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    rest: { method: "POST", path: "/api/credits/checkout", operationId: "buyCreditPack", summary: "Start credit pack checkout" },
    widget: widgetUri("pricing"),
    hiddenForClients: ["chatgpt"],
    async handler(args, ctx) {
      if (isChatGpt(ctx)) throw new FuseError("FORBIDDEN", "Account management happens on fuse-us.com", { userMessage: `Manage your account at ${ACCOUNT_URL}.` });
      return await startCreditPackCheckout(ctx.admin, ctx.auth, String(args.pack_key ?? ""));
    },
    summarize: (r) => `${r.pack.name}: ${r.pack.credits} credits for $${r.pack.price_usd}. Open to pay: ${r.checkout_url}`,
  },
  {
    name: "fuse_check_account_credits",
    title: "Check FUSE credits",
    description: "The connected user's plan and credit balance, and whether a given template can run right now. Requires a connected FUSE account.",
    scope: "fuse.account.read",
    inputSchema: obj({ template_slug: str("Optional template to check affordability for") }),
    annotations: RO,
    rest: { method: "GET", path: "/api/me/credits", operationId: "checkAccountCredits", summary: "Check plan and credits" },
    widget: widgetUri("credits"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.account.read");
      const account = await getAccountCredits(ctx.admin, ctx.auth);
      let cost: number | null = null;
      let slug: string | null = null;
      if (args.template_slug) {
        const t = await getTemplateDetail(ctx.admin, { slug: args.template_slug }, ctx.auth.isPrivileged);
        cost = ctx.auth.isPrivileged ? 0 : t.estimated_credits;
        slug = t.slug;
      }
      const verdict = cost != null ? canRun(account, cost) : null;
      return neutralize(ctx, { ...account, template_slug: slug, template_estimated_credits: cost, ...(verdict ?? { can_run: null, missing_credits: null, upgrade_required: null, recommended_action: "Pass template_slug to check a specific campaign." }) });
    },
    summarize: (r) => `Plan ${r.plan}, ${r.credit_balance} credits${r.template_slug ? `; ${r.template_slug} needs ${r.template_estimated_credits} → ${r.can_run ? "can run" : `short by ${r.missing_credits}`}` : ""}.`,
  },
  {
    name: "fuse_create_upload_session",
    title: "Create upload slots for a campaign",
    description: "Creates upload slots for the files a template needs (for example product photos). Returns one short-lived signed URL per file plus an upload card where the user picks files from their device; the card uploads them and attaches them to the campaign draft. This tool does not upload files itself. If the user already has a public https image link, skip this and call fuse_attach_uploaded_assets with source_url instead. Requires a connected FUSE account.",
    scope: "fuse.assets.write",
    inputSchema: obj({
      template_slug: str("Template slug"),
      files_requested: arr(obj({ input_key: str("Input key from the template's required_inputs"), file_name: str("Original file name"), mime_type: str("image/png, image/jpeg, image/webp, video/mp4, video/quicktime, video/webm"), size_bytes: num("Optional size in bytes") }, ["input_key", "file_name", "mime_type"]), "One entry per file to upload"),
      campaign_name: str("Optional name for the campaign, e.g. \"Kola Hoodie Drop\""),
      idempotency_key: str("Optional client key so a retried call returns the same session"),
    }, ["template_slug", "files_requested"]),
    annotations: WRITE,
    rest: { method: "POST", path: "/api/uploads/session", operationId: "createUploadSession", summary: "Create an upload session" },
    widget: widgetUri("upload"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.assets.write");
      return await createUploadSession(ctx.admin, ctx.auth, args as any);
    },
    summarize: (r) => `Upload session ${r.upload_session_id}: ${r.upload_slots.length} slot(s) [${r.upload_slots.map((s: any) => s.input_key).join(", ")}], expires ${r.expires_at}. ${r.instructions}`,
  },
  {
    name: "fuse_attach_uploaded_assets",
    title: "Attach uploaded product photos",
    description: "Attaches files to a campaign draft. For each input, pass either the storage_key of a file already uploaded to its slot, or a public https source_url, which FUSE downloads from that external website. Checks that each file exists and is a real image or video. Requires a connected FUSE account.",
    scope: "fuse.assets.write",
    inputSchema: obj({
      upload_session_id: str("Session id from fuse_create_upload_session"),
      uploaded_files: arr(obj({ input_key: str("Input key"), storage_key: str("storage_key from the upload slot (after the file was PUT)"), source_url: str("Alternative: a public https URL of the file for FUSE to fetch"), original_file_name: str("Optional"), mime_type: str("Optional") }, ["input_key"]), "Files to attach"),
    }, ["upload_session_id", "uploaded_files"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    rest: { method: "POST", path: "/api/uploads/complete", operationId: "attachUploadedAssets", summary: "Attach uploaded assets" },
    widget: widgetUri("upload"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.assets.write");
      return await attachUploadedAssets(ctx.admin, ctx.auth, args as any);
    },
    summarize: (r) => `${r.attached_assets.length} asset(s) attached; ${r.ready_to_prepare ? "ready to prepare" : `still missing: ${r.required_inputs_remaining.join(", ")}`}. campaign_draft_id=${r.campaign_draft_id}`,
  },
  {
    name: "fuse_prepare_campaign_run",
    title: "Prepare a campaign run (no credits used)",
    description: "Shows the cost of a campaign before anything is generated. Checks the template inputs, calculates the credit cost, checks the user's balance, and returns a summary with a short confirmation_code (and a confirmation_token). Show the summary to the user and wait for them to approve before calling fuse_start_campaign_run. Generates nothing and uses no credits. Requires a connected FUSE account.",
    scope: "fuse.runs.prepare",
    inputSchema: obj({
      template_slug: str("Template slug"),
      campaign_draft_id: str("campaign_draft_id / upload_session_id with attached assets"),
      inputs: { type: "object", description: "Optional extra inputs {input_key: https URL of an attached asset}", additionalProperties: { type: "string" } },
      campaign_name: str("Optional campaign name"),
      output_mode: str("Default full_campaign", { enum: ["images_only", "video_only", "full_campaign"] }),
      dry_run: bool("Always true — this tool never starts generation"),
    }, ["template_slug"]),
    annotations: RO,
    rest: { method: "POST", path: "/api/runs/prepare", operationId: "prepareCampaignRun", summary: "Prepare (dry-run) a campaign" },
    widget: widgetUri("confirm-run"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.prepare");
      return neutralize(ctx, await prepareCampaignRun(ctx.admin, ctx.auth, args as any));
    },
    summarize: (r) => r.confirmation_summary + (r.ready ? " (ready — you can start the run now)" : "") + (r.confirmation_code ? ` Confirmation code: ${r.confirmation_code}` : ""),
  },
  {
    name: "fuse_start_campaign_run",
    title: "Start a campaign run",
    description: "Starts generating a campaign (images and video clips) and charges its credits to the user's FUSE balance. Call only after the user approved the cost from fuse_prepare_campaign_run, and pass that step's confirmation_code (or confirmation_token); in ChatGPT the run is refused without it. Retrying with the same idempotency_key never charges twice. Returns a run_id to check with fuse_get_run_status. Requires a connected FUSE account.",
    scope: "fuse.runs.create",
    inputSchema: obj({
      template_slug: str("Template slug (required unless a confirmation_token is passed)"),
      campaign_draft_id: str("campaign_draft_id / upload_session_id with attached assets"),
      inputs: { type: "object", description: "Inputs {input_key: https URL of an attached asset}", additionalProperties: { type: "string" } },
      confirmation_token: str("Token from fuse_prepare_campaign_run (the confirmation card passes it automatically)"),
      confirmation_code: str("Short code from the prepare step, e.g. FUSE-7KQ2"),
      idempotency_key: str("Client-generated unique key for this start request (recommended)"),
      campaign_name: str("Optional campaign name override"),
      output_mode: str("Default full_campaign", { enum: ["images_only", "video_only", "full_campaign"] }),
    }, []),

    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    rest: { method: "POST", path: "/api/runs/start", operationId: "startCampaignRun", summary: "Start a confirmed campaign run" },
    widget: widgetUri("run-status"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      await applyConfirmationCode(ctx.admin, ctx.auth, "campaign", args);
      requireChatGptConfirmation(ctx, args);
      return await startCampaignRun(ctx.admin, ctx.auth, args as any);
    },
    summarize: (r) => `${r.idempotent_replay ? "Already running" : "Started"}: run ${r.run_id} (${r.template_slug}) — expect ${r.estimated_outputs.images_count} images + ${r.estimated_outputs.clips_count} clips. Check status in ~${r.next_poll_after_seconds}s.`,
  },
  {
    name: "fuse_generate_image_from_template",
    title: "Generate campaign images from a template",
    description: "Use when the user asks for campaign images from a template. Templates always render their images and video clips together, so this starts the template's full campaign and charges its full credit cost to the user's FUSE balance. Call only after the user approved the cost from fuse_prepare_campaign_run, and pass that step's confirmation_code (or confirmation_token); in ChatGPT the run is refused without it. Returns a run_id to check with fuse_get_run_status. Requires a connected FUSE account.",
    scope: "fuse.runs.create",
    inputSchema: obj({
      template_slug: str("Template slug"),
      campaign_draft_id: str("campaign_draft_id / upload_session_id with attached assets"),
      inputs: { type: "object", description: "Inputs {input_key: https URL of an attached asset}", additionalProperties: { type: "string" } },
      confirmation_token: str("Token from fuse_prepare_campaign_run (the confirmation card passes it automatically)"),
      confirmation_code: str("Short code from the prepare step, e.g. FUSE-7KQ2"),
      campaign_name: str("Optional"),
      idempotency_key: str("Recommended"),
    }, ["template_slug"]),

    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    rest: { method: "POST", path: "/api/runs/start-images", operationId: "generateImagesFromTemplate", summary: "Start an image-first campaign run" },
    widget: widgetUri("run-status"),
    hiddenForClients: ["chatgpt"], // duplicate of fuse_start_campaign_run; name implies image-only
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      await applyConfirmationCode(ctx.admin, ctx.auth, "campaign", args);
      requireChatGptConfirmation(ctx, args);
      const started = await startCampaignRun(ctx.admin, ctx.auth, args as any);
      return {
        ...started,
        requested_image_count: started.estimated_outputs?.images_count ?? null,
        preview_status_url: started.status_url,
        note: `This template produces ${started.estimated_outputs?.images_count ?? 0} images and ${started.estimated_outputs?.clips_count ?? 0} clips together; image-only runs aren't available yet, so the full campaign is generating.`,
      };
    },
    summarize: (r) => `Run ${r.run_id} started — ${r.requested_image_count} images (plus the template's clips). ${r.note}`,
  },
  {
    name: "fuse_get_run_status",
    title: "Check a campaign run",
    description: "Progress, stage, outputs ready vs expected, failures and preview links for one run. Poll every ~20s while queued/running. Requires a connected account.",
    scope: "fuse.runs.read",
    inputSchema: obj({ run_id: str("Run id") }, ["run_id"]),
    annotations: RO,
    rest: { method: "GET", path: "/api/runs/{run_id}", operationId: "getRunStatus", summary: "Get run status" },
    widget: widgetUri("run-status"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.read");
      return await getRunStatus(ctx.admin, ctx.auth, String(args.run_id));
    },
    summarize: (r) => `Run ${r.run_id} (${r.campaign_name}): ${r.status}, ${r.progress_percent}% — ${r.outputs_ready_count}/${r.outputs_expected_count} outputs ready${r.failed_outputs_count ? `, ${r.failed_outputs_count} failed` : ""}${r.current_stage ? `; ${r.current_stage}` : ""}.`,
  },
  {
    name: "fuse_list_run_outputs",
    title: "List a run's outputs",
    description: "Every generated image and clip for a run with preview and download links (links expire in ~1 hour). Requires a connected account.",
    scope: "fuse.outputs.read",
    inputSchema: obj({ run_id: str("Run id"), type: str("Filter", { enum: ["image", "video", "all"] }) }, ["run_id"]),
    annotations: RO,
    rest: { method: "GET", path: "/api/runs/{run_id}/outputs", operationId: "listRunOutputs", summary: "List run outputs" },
    widget: widgetUri("output-gallery"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.outputs.read");
      return await listRunOutputs(ctx.admin, ctx.auth, String(args.run_id), (args.type ?? "all") as any);
    },
    summarize: (r) => `${r.outputs.length} output(s) for ${r.campaign_name}: ${r.outputs.filter((o: any) => o.type === "image").length} images, ${r.outputs.filter((o: any) => o.type === "video").length} clips${r.counts.failed ? `; ${r.counts.failed} failed` : ""}. Links expire ${r.links_expire_at}.`,
  },
  {
    name: "fuse_get_output_download_links",
    title: "Fresh download links",
    description: "Fresh signed download links for some or all outputs of a run (file names use the campaign name). Requires a connected account.",
    scope: "fuse.outputs.read",
    inputSchema: obj({ run_id: str("Run id"), output_ids: arr(str("output_id"), "Optional subset"), bundle: bool("Request a ZIP (not available through the API yet — reported honestly)") }, ["run_id"]),
    annotations: RO,
    rest: { method: "POST", path: "/api/runs/{run_id}/download-links", operationId: "getDownloadLinks", summary: "Get download links" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.outputs.read");
      const r = await listRunOutputs(ctx.admin, ctx.auth, String(args.run_id), "all", { ttl: 3600 });
      const wanted = Array.isArray(args.output_ids) && args.output_ids.length ? new Set(args.output_ids.map(String)) : null;
      const links = r.outputs.filter((o) => !wanted || wanted.has(o.output_id)).map((o) => ({ output_id: o.output_id, type: o.type, file_name: o.file_name, download_url: o.download_url }));
      return { run_id: r.run_id, campaign_name: r.campaign_name, links, zip_url: null, zip_note: args.bundle ? r.download_all.note : null, expires_at: r.links_expire_at };
    },
    summarize: (r) => `${r.links.length} download link(s), expire ${r.expires_at}.${r.zip_note ? ` ${r.zip_note}` : ""}`,
  },
  {
    name: "fuse_rename_campaign",
    title: "Rename a campaign",
    description: "Give a run a customer-friendly name used in downloads and exports. Requires a connected account.",
    scope: "fuse.editor.write",
    inputSchema: obj({ run_id: str("Run id"), name: str("2–80 characters") }, ["run_id", "name"]),
    annotations: WRITE,
    rest: { method: "PATCH", path: "/api/runs/{run_id}/name", operationId: "renameCampaign", summary: "Rename a campaign" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.editor.write");
      return await renameCampaign(ctx.admin, ctx.auth, String(args.run_id), String(args.name));
    },
    summarize: (r) => `Renamed to “${r.name}”.`,
  },
  {
    name: "fuse_get_campaign_timeline",
    title: "Get the clip timeline",
    description: "Current clip order, trims and mutes for a run's video editor. Use before editing so output_ids and durations are known. Requires a connected account.",
    scope: "fuse.outputs.read",
    inputSchema: obj({ run_id: str("Run id") }, ["run_id"]),
    annotations: RO,
    rest: { method: "GET", path: "/api/runs/{run_id}/edit", operationId: "getCampaignTimeline", summary: "Get the edit timeline" },
    widget: widgetUri("editor"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.outputs.read");
      return await getTimeline(ctx.admin, ctx.auth, String(args.run_id));
    },
    summarize: (r) => `${r.clips.length} clip(s), ${r.total_duration_seconds}s total: ${r.clips.map((c: any, i: number) => `${i + 1}. ${c.label}${c.enabled ? "" : " (removed)"}${c.muted ? " (muted)" : ""}`).join("; ")}`,
  },
  {
    name: "fuse_save_campaign_edit",
    title: "Save clip edits",
    description: "Non-destructive edits to a run's clips: order, trim start/end (seconds), mute, include/exclude. Originals are never changed. Example: \"put clip 3 first, remove clip 5, trim the last clip to 2 seconds\". Requires a connected account.",
    scope: "fuse.editor.write",
    inputSchema: obj({
      run_id: str("Run id"),
      campaign_name: str("Optional rename"),
      clips: arr(obj({ output_id: str("Video output_id"), order: num("0-based position"), trim_start_seconds: { type: "number" }, trim_end_seconds: { type: "number" }, muted: bool("Mute this clip"), enabled: bool("false removes the clip from the timeline") }, ["output_id"]), "Clip changes"),
    }, ["run_id"]),
    annotations: WRITE,
    rest: { method: "POST", path: "/api/runs/{run_id}/edit", operationId: "saveCampaignEdit", summary: "Save clip edits" },
    widget: widgetUri("editor"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.editor.write");
      return await saveCampaignEdit(ctx.admin, ctx.auth, args as any);
    },
    summarize: (r) => `Edit saved (revision ${r.revision}); ${r.clips.filter((c: any) => c.enabled).length} clips on the timeline, ${r.total_duration_seconds}s.${r.warnings.length ? ` ${r.warnings.join(" ")}` : ""}`,
  },
  {
    name: "fuse_export_campaign",
    title: "Export the final video",
    description: "Render the edited clips into one final video (uses the saved edit; originals untouched). Returns an export_id to poll with fuse_get_export_status. ZIP bundles are not rendered by the API yet and are reported honestly. Requires a connected account.",
    scope: "fuse.exports.create",
    inputSchema: obj({ run_id: str("Run id"), edit_id: str("Optional edit id"), export_type: str("What to export", { enum: ["final_video", "zip_all_assets", "social_pack"] }), file_name: str("Optional file name"), aspect_ratio: str("Optional", { enum: ["9:16", "16:9", "4:5", "1:1"] }), idempotency_key: str("Recommended") }, ["run_id", "export_type"]),
    annotations: WRITE,
    rest: { method: "POST", path: "/api/runs/{run_id}/export", operationId: "exportCampaign", summary: "Export a campaign" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.exports.create");
      return await exportCampaign(ctx.admin, ctx.auth, args as any);
    },
    summarize: (r) => r.export_id ? `Export ${r.export_id}: ${r.status}. ${r.message}` : r.message,
  },
  {
    name: "fuse_get_export_status",
    title: "Check an export",
    description: "Poll a final-video export until it is ready; returns the download link when done. Requires a connected account.",
    scope: "fuse.outputs.read",
    inputSchema: obj({ export_id: str("Export id") }, ["export_id"]),
    annotations: RO,
    rest: { method: "GET", path: "/api/exports/{export_id}", operationId: "getExportStatus", summary: "Get export status" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.outputs.read");
      return await getExportStatus(ctx.admin, ctx.auth, String(args.export_id));
    },
    summarize: (r) => `Export ${r.export_id}: ${r.status}${r.download_url ? " — download link ready" : ""}${r.error ? ` — ${r.error}` : ""}.`,
  },
  {
    name: "fuse_cancel_run",
    title: "Cancel a run",
    description: "Ask FUSE to stop a run. Honest answer: runs cannot be stopped once providers are rendering; failed outputs are refunded automatically. Requires a connected account.",
    scope: "fuse.runs.create",
    inputSchema: obj({ run_id: str("Run id") }, ["run_id"]),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    rest: { method: "POST", path: "/api/runs/{run_id}/cancel", operationId: "cancelRun", summary: "Cancel a run" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      return await cancelRun(ctx.admin, ctx.auth, String(args.run_id));
    },
    summarize: (r) => r.message,
  },
  {
    name: "fuse_get_user_campaign_history",
    title: "List my campaigns",
    description: "The connected user's recent campaigns (newest first) with status, thumbnail and output counts. Requires a connected account.",
    scope: "fuse.runs.read",
    inputSchema: obj({ limit: num("Default 10, max 50", { minimum: 1, maximum: 50 }), status: str("Optional filter", { enum: ["queued", "running", "complete", "failed"] }) }),
    annotations: RO,
    rest: { method: "GET", path: "/api/me/campaigns", operationId: "getCampaignHistory", summary: "List my campaigns" },
    widget: widgetUri("output-gallery"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.read");
      return await getCampaignHistory(ctx.admin, ctx.auth, args as any);
    },
    summarize: (r) => r.campaigns.length ? r.campaigns.map((c: any) => `${c.campaign_name} (${c.template_slug}) — ${c.status}, ${c.outputs_count} outputs, run ${c.run_id}`).join("; ") : "No campaigns yet.",
  },
  {
    name: "fuse_prepare_generation",
    title: "Prepare an image or video generation (no credits used)",
    description: "Preview an approximate credit estimate and the user's balance for a standalone image or video generation, and get a confirmation_token. Nothing is generated. In ChatGPT, call this and get explicit user confirmation before fuse_generate_image / fuse_generate_video. Requires a connected account.",
    scope: "fuse.runs.prepare",
    inputSchema: obj({
      kind: str("image or video", { enum: ["image", "video"] }),
      prompt: str("What to generate (must match the later generate call exactly)"),
      duration: num("Optional video seconds"),
      aspect_ratio: str("Optional, e.g. 9:16"),
      reference_image_urls: arr(str("https URL"), "Optional reference photos"),
      start_image_url: str("Optional https URL to animate from"),
      model: str(`Image or video model key (default nano-banana-pro / kling-3.0-pro). ${MODEL_HELP}`, { enum: [...IMAGE_KEYS, ...VIDEO_KEYS] }),
      ...imageOptionSchemas(),
      generate_audio: bool("Optional video native audio"),
    }, ["kind", "prompt"]),
    annotations: RO,
    rest: { method: "POST", path: "/api/generate/prepare", operationId: "prepareGeneration", summary: "Prepare a standalone generation" },
    widget: widgetUri("generation"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.prepare");
      return neutralize(ctx, await prepareGeneration(ctx.admin, ctx.auth, { kind: args.kind, prompt: String(args.prompt ?? ""), duration: args.duration, model: args.model, resolution: args.resolution }));
    },
    summarize: (r) => r.confirmation_summary + (r.confirmation_code ? ` Confirmation code: ${r.confirmation_code}` : ""),
  },
  {
    name: "fuse_generate_image",
    chatgptDescription: "Generates the image the user just reviewed and charges its credits. Requires the confirmation_token from fuse_prepare_generation (the Generate button in the confirmation card passes it automatically). Returns a generation_id to poll with fuse_get_generation_status. Pass the confirmation_code from the prepare result (e.g. FUSE-7KQ2) — prefer it over the long confirmation_token.",
    title: "Generate an image",
    description: "Generate campaign-quality still image(s) from a text prompt (and optional reference product photos) using FUSE's image engine. Charges credits from the user's balance and starts immediately — poll fuse_get_generation_status. Reference images must be https URLs or assets uploaded via fuse_create_upload_session. Requires a connected account.",
    scope: "fuse.runs.create",
    inputSchema: obj({
      prompt: str("What to generate"),
      reference_image_urls: arr(str("https URL"), "Optional reference/product photos"),
      aspect_ratio: str("Optional, e.g. 9:16, 1:1, 16:9"),
      model: imageModelSchema(),
      ...imageOptionSchemas(),
      confirmation_token: str("Token from fuse_prepare_generation (required in ChatGPT)"),
      confirmation_code: str("Short code from the prepare step, e.g. FUSE-7KQ2"),
    }, ["prompt"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    rest: { method: "POST", path: "/api/generate/image", operationId: "generateImage", summary: "Generate an image" },
    widget: widgetUri("generation"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      await applyConfirmationCode(ctx.admin, ctx.auth, "generation", args);
      if (isChatGpt(ctx)) await verifyGenerationToken(ctx.admin, ctx.auth, "image", String(args.prompt ?? ""), args.confirmation_token);
      return await startStandaloneGeneration(ctx.admin, ctx.auth, {
        kind: "image",
        prompt: String(args.prompt),
        imageUrls: args.reference_image_urls,
        aspectRatio: args.aspect_ratio,
        model: args.model,
        resolution: args.resolution,
        quality: args.quality,
        imageSize: args.image_size,
      });
    },
    summarize: (r) => `Image generation ${r.generation_id} — ${r.status}${r.estimated_credits ? `, ~${r.estimated_credits} credits` : ""}. Poll fuse_get_generation_status in ~${r.next_poll_after_seconds}s.`,
  },
  {
    name: "fuse_generate_video",
    chatgptDescription: "Generates the video the user just reviewed and charges its credits. Requires the confirmation_token from fuse_prepare_generation (the Generate button in the confirmation card passes it automatically). Returns a generation_id to poll with fuse_get_generation_status. Pass the confirmation_code from the prepare result (e.g. FUSE-7KQ2) — prefer it over the long confirmation_token.",
    title: "Generate a video",
    description: "Generate a short campaign video from a text prompt, optionally animating a start image (image-to-video) or built from several reference photos (multi-reference models). Charges credits and starts immediately — poll fuse_get_generation_status. Requires a connected account.",
    scope: "fuse.runs.create",
    inputSchema: obj({
      prompt: str("What happens in the clip"),
      reference_image_urls: arr(
        str("https URL"),
        "Optional reference photos for multi-reference models (Seedance 2.0/2.5, Poly 2.5). Seedance 2.5 takes up to 30, Poly 2.5 up to 29.",
      ),
      start_image_url: str("Optional https URL to animate from"),
      end_image_url: str("Optional https end frame"),
      duration: num("Optional seconds"),
      aspect_ratio: str("Optional, e.g. 9:16"),
      model: videoModelSchema(),
      resolution: str("Optional resolution (models that support it, e.g. Seedance 720p/1080p)"),
      generate_audio: bool("Optional native audio"),
      confirmation_token: str("Token from fuse_prepare_generation (required in ChatGPT)"),
      confirmation_code: str("Short code from the prepare step, e.g. FUSE-7KQ2"),
    }, ["prompt"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    rest: { method: "POST", path: "/api/generate/video", operationId: "generateVideo", summary: "Generate a video" },
    widget: widgetUri("generation"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      await applyConfirmationCode(ctx.admin, ctx.auth, "generation", args);
      if (isChatGpt(ctx)) await verifyGenerationToken(ctx.admin, ctx.auth, "video", String(args.prompt ?? ""), args.confirmation_token);
      return await startStandaloneGeneration(ctx.admin, ctx.auth, {
        kind: "video",
        prompt: String(args.prompt),
        imageUrls: args.reference_image_urls,
        startImageUrl: args.start_image_url,
        endImageUrl: args.end_image_url,
        duration: args.duration,
        aspectRatio: args.aspect_ratio,
        model: args.model,
        resolution: args.resolution,
        generateAudio: args.generate_audio,
      });
    },
    summarize: (r) => `Video generation ${r.generation_id} — ${r.status}${r.estimated_credits ? `, ~${r.estimated_credits} credits` : ""}. Poll fuse_get_generation_status in ~${r.next_poll_after_seconds}s.`,
  },
  {
    name: "fuse_prepare_batch",
    title: "Prepare several generations at once (no credits used)",
    description: `Use when the user wants several images and/or videos at the same time (up to ${MAX_BATCH}), for example "make 5 product shots" or "3 images and 2 videos". Returns the per-item and total credit estimate, the user's balance and one short confirmation_code for the whole set. Generates nothing and uses no credits. Show the summary, wait for the user's approval, then call fuse_generate_batch with the exact same items in the same order. Requires a connected FUSE account.`,
    scope: "fuse.runs.prepare",
    inputSchema: obj({ items: BATCH_ITEMS() }, ["items"]),
    annotations: RO,
    rest: { method: "POST", path: "/api/generate/batch/prepare", operationId: "prepareBatch", summary: "Prepare a batch of generations" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.prepare");
      return neutralize(ctx, await prepareBatch(ctx.admin, ctx.auth, args.items));
    },
    summarize: (r) => r.confirmation_summary,
  },
  {
    name: "fuse_generate_batch",
    title: "Generate several images and videos at once",
    description: `Starts up to ${MAX_BATCH} image and video generations at the same time and charges each one's credits to the user's FUSE balance. Call only after the user approved the cost from fuse_prepare_batch, passing the exact same items in the same order plus that step's confirmation_code (or confirmation_token); in ChatGPT the batch is refused without it. Items that cannot start (for example when credits run out) are reported individually and not charged. Returns generation_ids to check with fuse_get_batch_status. Requires a connected FUSE account.`,
    scope: "fuse.runs.create",
    inputSchema: obj({
      items: BATCH_ITEMS(),
      confirmation_token: str("Token from fuse_prepare_batch (the short confirmation_code is easier to pass)"),
      confirmation_code: str("Short code from fuse_prepare_batch, e.g. FUSE-7KQ2"),
    }, ["items"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    rest: { method: "POST", path: "/api/generate/batch", operationId: "generateBatch", summary: "Start a batch of generations" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      const items = normalizeItems(args.items);
      await applyConfirmationCode(ctx.admin, ctx.auth, "generation", args);
      if (isChatGpt(ctx)) await verifyBatchToken(ctx.admin, ctx.auth, items, args.confirmation_token);
      return await startBatch(ctx.admin, ctx.auth, items);
    },
    summarize: (r) => `Started ${r.started} of ${r.results.length}${r.failed_to_start ? ` (${r.failed_to_start} could not start)` : ""}. Check all with fuse_get_batch_status in ~${r.next_poll_after_seconds}s.`,
  },
  {
    name: "fuse_get_batch_status",
    title: "Check several generations",
    description: "Checks several image/video generations at once (for example everything started by fuse_generate_batch). Returns how many are complete, still running or failed, and a signed output URL for each finished one. Requires a connected FUSE account.",
    scope: "fuse.runs.read",
    inputSchema: obj({ generation_ids: arr(str("generation id"), "Ids returned by fuse_generate_batch") }, ["generation_ids"]),
    annotations: RO,
    rest: { method: "POST", path: "/api/generations/batch-status", operationId: "getBatchStatus", summary: "Get status of several generations" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.read");
      return await getBatchStatus(ctx.admin, ctx.auth, args.generation_ids);
    },
    summarize: (r) => `${r.complete}/${r.total} ready, ${r.pending} running, ${r.failed} failed.${r.pending ? ` Check again in ~${r.next_poll_after_seconds}s.` : ""}`,
  },
  {
    name: "fuse_create_plan",
    title: "Plan a multi-step creative job (no credits used)",
    description: `Use for creative jobs with more than one step, for example "4 product shots, then turn the 2 best angles into videos" or "a lookbook of 6 images plus a video of each". Saves a plan of up to ${MAX_STEPS} steps (up to ${MAX_PLAN_GENERATIONS} images and videos in total). A step can build on an earlier image step's results. Returns the per-step and total credit estimate, the user's balance, a plan_id and one confirmation_code for the whole plan. Generates nothing and uses no credits. Show the summary, wait for the user's approval, then call fuse_run_plan. Requires a connected FUSE account.`,
    scope: "fuse.runs.prepare",
    inputSchema: obj({ title: str("Short name for the plan"), steps: PLAN_STEPS() }, ["steps"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    rest: { method: "POST", path: "/api/plans", operationId: "createPlan", summary: "Create a multi-step plan" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.prepare");
      return neutralize(ctx, await createPlan(ctx.admin, ctx.auth, { title: args.title, steps: args.steps }));
    },
    summarize: (r) => `${r.confirmation_summary} plan_id=${r.plan_id}`,
  },
  {
    name: "fuse_run_plan",
    title: "Run an approved plan",
    description: "Starts a plan from fuse_create_plan after the user approved its cost, and charges each generation's credits to the user's FUSE balance as it starts. Pass plan_id and the confirmation_code from fuse_create_plan (or its confirmation_token); in ChatGPT the plan is refused without it. Steps that do not depend on each other start at the same time; steps built on an earlier step start when it finishes. Returns each step's status. Requires a connected FUSE account.",
    scope: "fuse.runs.create",
    inputSchema: obj({
      plan_id: str("plan_id from fuse_create_plan"),
      confirmation_code: str("Short code from fuse_create_plan, e.g. FUSE-7KQ2"),
      confirmation_token: str("Token from fuse_create_plan (the short confirmation_code is easier to pass)"),
    }, ["plan_id"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    rest: { method: "POST", path: "/api/plans/{plan_id}/run", operationId: "runPlan", summary: "Run a plan" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      await applyConfirmationCode(ctx.admin, ctx.auth, "generation", args);
      return await runPlan(ctx.admin, ctx.auth, String(args.plan_id), args.confirmation_token, isChatGpt(ctx));
    },
    summarize: (r) => `Plan ${r.plan_id} ${r.status}: ${r.steps.map((s: any) => `${s.id} ${s.status}`).join(", ")}. Check again with fuse_get_plan_status in ~${r.next_poll_after_seconds ?? 15}s.`,
  },
  {
    name: "fuse_get_plan_status",
    title: "Check a plan and continue it",
    description: "Checks a running plan: each step's status, finished outputs (signed URLs) and credits used so far. When a step finishes, this also starts the steps that were waiting on it, as already approved in the plan; it never adds steps or cost beyond the approved plan. Call it about every 15 seconds until the plan is complete. Requires a connected FUSE account.",
    scope: "fuse.runs.create",
    inputSchema: obj({ plan_id: str("plan_id from fuse_create_plan") }, ["plan_id"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    rest: { method: "GET", path: "/api/plans/{plan_id}", operationId: "getPlanStatus", summary: "Get plan status" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      return await getPlanStatus(ctx.admin, ctx.auth, String(args.plan_id));
    },
    summarize: (r) => `Plan ${r.status}: ${r.steps_complete}/${r.steps_total} steps done, ${r.credits_used_so_far} credits used. ${r.steps.map((s: any) => `${s.id} ${s.status}${s.outputs.length ? ` (${s.outputs.length} ready)` : ""}`).join(", ")}.`,
  },
  {
    name: "fuse_rerun_plan_step",
    title: "Re-run one step of a plan",
    description: "Re-runs a single step of a plan, optionally with a new prompt or model, without redoing the other steps. Set include_downstream to also redo the steps built on it. Called without a confirmation_code it only returns the cost and a code (no credits used); called again with that code after the user approves, it starts the re-run and charges the credits. Requires a connected FUSE account.",
    scope: "fuse.runs.create",
    inputSchema: obj({
      plan_id: str("plan_id"),
      step_id: str("Id of the step to re-run"),
      prompt: str("Optional new prompt for that step"),
      model: str(`Optional new model key. ${MODEL_HELP}`, { enum: [...IMAGE_KEYS, ...VIDEO_KEYS] }),
      include_downstream: bool("Also redo the steps built on this one"),
      confirmation_code: str("Code from the first (no-cost) call, after the user approves"),
      confirmation_token: str("Token from the first call (the short confirmation_code is easier to pass)"),
    }, ["plan_id", "step_id"]),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    rest: { method: "POST", path: "/api/plans/{plan_id}/rerun", operationId: "rerunPlanStep", summary: "Re-run a plan step" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.create");
      await applyConfirmationCode(ctx.admin, ctx.auth, "generation", args);
      return neutralize(ctx, await rerunStep(ctx.admin, ctx.auth, args as any, isChatGpt(ctx)));
    },
    summarize: (r) => r.needs_confirmation ? r.confirmation_summary : `Re-running; plan ${r.status}. Check with fuse_get_plan_status.`,
  },
  {
    name: "fuse_get_generation_status",
    title: "Check a generation",
    description: "Check a standalone image/video generation started with fuse_generate_image or fuse_generate_video; returns status and (when ready) a signed output URL. Requires a connected account.",
    scope: "fuse.runs.read",
    inputSchema: obj({ generation_id: str("id from fuse_generate_image/fuse_generate_video") }, ["generation_id"]),
    annotations: RO,
    rest: { method: "GET", path: "/api/generations/{generation_id}", operationId: "getGenerationStatus", summary: "Get generation status" },
    widget: widgetUri("generation"),
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.read");
      return await getStandaloneGenerationStatus(ctx.admin, ctx.auth, String(args.generation_id));
    },
    summarize: (r) => `Generation ${r.generation_id} — ${r.status}${r.output_url ? "; output ready" : r.public_failure ? `; ${r.public_failure}` : ""}.`,
  },
  {
    name: "fuse_list_generation_models",
    title: "List generation models",
    description: "List the image and video models available for standalone generation, with their options, defaults and approximate credits. Public.",
    scope: null,
    inputSchema: obj({}),
    annotations: RO,
    rest: { method: "GET", path: "/api/generate/models", operationId: "listGenerationModels", summary: "List generation models" },
    widget: widgetUri("generation"),
    async handler() {
      return listGenerationModels();
    },
    summarize: (r) => `Image: ${r.image_models.map((m: any) => m.label + (m.is_default ? " (default)" : "")).join(", ")}. Video: ${r.video_models.map((m: any) => m.label + (m.is_default ? " (default)" : "")).join(", ")}.`,
  },
  {
    name: "fuse_list_generations",
    title: "List my generations",
    description: "List the user's recent standalone image/video generations.",
    scope: "fuse.runs.read",
    inputSchema: obj({ limit: num("Default 20, max 50", { minimum: 1, maximum: 50 }) }),
    annotations: RO,
    rest: { method: "GET", path: "/api/generations", operationId: "listGenerations", summary: "List generations" },
    async handler(args, ctx) {
      needScope(ctx, "fuse.runs.read");
      return await listStandaloneGenerations(ctx.admin, ctx.auth, { limit: args.limit });
    },
    summarize: (r) => r.generations?.length ? `${r.generations.length} recent generations.` : "No generations yet.",
  },
  {
    name: "fuse_get_help",

    title: "FUSE help",
    description: "Answers common questions from FUSE's approved help copy: what a campaign is, what to upload, what you get, credits, running, downloading, editing, failures, the make-it-right policy, billing. Public.",
    scope: null,
    inputSchema: obj({ topic: str("Question or topic") }),
    annotations: RO,
    rest: { method: "GET", path: "/api/help", operationId: "getHelp", summary: "Help topics" },
    async handler(args) {
      return getHelp(args.topic);
    },
    summarize: (r) => r.answer,
  },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
