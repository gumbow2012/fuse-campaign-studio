/**
 * STORE LEVEL — graph builder.
 *
 * Shape: one website input, one locked character sheet, 20 image steps
 * (10 shots x start/end), 10 Kling clips. The clips are the exposed
 * deliverables; the 20s cut is assembled from them against `storeLevelEdl()`.
 *
 * Kling, not Seedance: fal's Seedance "likeness of real people" filter rejected
 * roughly half of our PS2 character frames across three campaigns (17 of 30 on
 * PRIMAL VISION). Kling accepted the same frames every time.
 */
import { normalizeTargetUrl } from "./brand-import.ts";
import {
  STORE_LEVEL_AVATAR_SLOT,
  STORE_LEVEL_IMAGE_MODEL,
  STORE_LEVEL_RECIPE,
  STORE_LEVEL_SHOTS,
  type StoreLevelWorld,
} from "./store-level-shots.ts";

export const STORE_LEVEL_CONTEXT = "__store_level_context";
export const STORE_LEVEL_TEMPLATE = "7c1e3a90-5d22-4f81-9a63-0b7d41e55001";
export const STORE_LEVEL_SLUG = "store-level";
export const STORE_LEVEL_VERSION = "7c1e3a90-5d22-4f81-9a63-0b7d41e55002";
export const STORE_LEVEL_IDS = {
  website: "7c1e3a90-5d22-4f81-9a63-0b7d41e55003",
  character: "7c1e3a90-5d22-4f81-9a63-0b7d41e55004",
  logo: "7c1e3a90-5d22-4f81-9a63-0b7d41e55005",
  /** Beat zero: the per-brand player sheet generated from the locked one. */
  avatar: "7c1e3a90-5d22-4f81-9a63-0b7d41e55006",
};

/** `a` = start frame, `b` = end frame. */
export const stillId = (shot: number, half: "a" | "b") =>
  `7c1e3a90-5d22-4f81-9a63-0b7d41e56${String(shot).padStart(2, "0")}${half === "a" ? "1" : "2"}`;
export const clipId = (shot: number) => `7c1e3a90-5d22-4f81-9a63-0b7d41e57${String(shot).padStart(2, "0")}0`;

export type StoreLevelNode = { id: string; node_type: string; name?: string; prompt_config?: Record<string, unknown> | null };

export type StoreLevelContext = {
  recipe: typeof STORE_LEVEL_RECIPE;
  website: string;
  brand: string;
  domain: string;
  description: string;
  colors: string[];
  logo: string;
  productNames: string[];
  /** Product photos, index-aligned with productNames, passed as references. */
  imageUrls: string[];
  world: StoreLevelWorld;
  importedAt: string;
};

export const isStoreLevelGraph = (nodes: StoreLevelNode[]) =>
  nodes.some((n) => n.prompt_config?.recipe === STORE_LEVEL_RECIPE);

/** The only thing the customer supplies. */
export function storeLevelInputs(nodes: StoreLevelNode[], inputs: Record<string, unknown>) {
  if (!isStoreLevelGraph(nodes)) return null;
  let raw = "";
  for (const node of nodes) {
    if (node.prompt_config?.store_level_slot !== "website") continue;
    const value = inputs[node.id] ?? inputs["website"] ?? inputs[node.name ?? ""];
    if (typeof value === "string") raw = value.trim();
  }
  const normalized = normalizeTargetUrl(raw);
  if ("error" in normalized) throw new Error(normalized.error);
  const { url } = normalized;
  if (url.username || url.password || url.port) throw new Error("Use a public store URL without credentials or a port.");
  return { website: url.toString() };
}

/**
 * Graph defaults the run must override once the store has been read.
 *
 * The logo node carries a placeholder asset so the template can be seeded before
 * any store is known. The executor prefers job input over a node's
 * default_asset_id, so the imported logo has to be keyed by node id here — put it
 * only in the context and every still renders the placeholder while the gate
 * judges it against the real logo, which fails all twenty.
 */
export const storeLevelRunInputs = (context: StoreLevelContext): Record<string, string> => ({
  [STORE_LEVEL_IDS.logo]: context.logo,
});

export function storeLevelContextForJob(
  job: { input_payload?: Record<string, unknown> | null },
  nodes: StoreLevelNode[],
): StoreLevelContext | null {
  if (!isStoreLevelGraph(nodes)) return null;
  const context = job.input_payload?.[STORE_LEVEL_CONTEXT] as StoreLevelContext | undefined;
  if (!context || context.recipe !== STORE_LEVEL_RECIPE || !context.world?.heroProducts?.length) {
    throw new Error("The store analysis is missing. Start a new Store Level run.");
  }
  return context;
}

/**
 * @param characterAssetId locked low-poly player model sheet, the consistency anchor
 * @param logoAssetId      placeholder; the real logo is swapped in per run from the import
 */
export function buildStoreLevelGraph(characterAssetId: string, logoAssetId: string) {
  for (const id of [characterAssetId, logoAssetId]) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Store Level needs a saved character sheet and logo asset.");
  }
  const nodes: Record<string, unknown>[] = [
    {
      id: STORE_LEVEL_IDS.website, version_id: STORE_LEVEL_VERSION, name: "Store link",
      node_type: "user_input", model_id: null, default_asset_id: null,
      prompt_config: {
        recipe: STORE_LEVEL_RECIPE, store_level_slot: "website", editor_mode: "upload", editor_slot_key: "website",
        editor_expected: "prompt", editor_label: "Store link", editor_placeholder: "https://yourbrand.com",
        required: true, sort_order: 1,
      },
    },
    {
      id: STORE_LEVEL_IDS.character, version_id: STORE_LEVEL_VERSION, name: "Player model sheet",
      node_type: "user_input", model_id: null, default_asset_id: characterAssetId,
      prompt_config: { recipe: STORE_LEVEL_RECIPE, editor_mode: "reference", editor_expected: "image", asset_type: "image", required: false },
    },
    {
      id: STORE_LEVEL_IDS.logo, version_id: STORE_LEVEL_VERSION, name: "Brand logo",
      node_type: "user_input", model_id: null, default_asset_id: logoAssetId,
      prompt_config: { recipe: STORE_LEVEL_RECIPE, editor_mode: "reference", editor_expected: "image", asset_type: "image", required: false },
    },
    /**
     * Beat zero. The locked sheet is a stock man in blank clothes; this redresses him in
     * the customer's own products once, and all 20 stills then reference THIS. Without it
     * every frame argues with a model sheet that is wearing the wrong thing, and the QA
     * gate's "matching the model sheet" has nothing to match.
     */
    {
      id: STORE_LEVEL_IDS.avatar, version_id: STORE_LEVEL_VERSION, name: "Player model sheet · this brand",
      node_type: "image_gen", model_id: null, default_asset_id: null,
      prompt_config: {
        recipe: STORE_LEVEL_RECIPE, store_level_slot: STORE_LEVEL_AVATAR_SLOT,
        prompt: "Generated per run from the store analysis.",
        image_model: STORE_LEVEL_IMAGE_MODEL, aspect_ratio: "9:16", output_exposed: false,
      },
    },
  ];

  const edges: Record<string, unknown>[] = [];
  let edgeIndex = 0;
  const connect = (source: string, target: string, param: string, order: number) =>
    edges.push({
      id: `7c1e3a90-5d22-4f81-9a63-0b7d41e58${String(++edgeIndex).padStart(3, "0")}`,
      version_id: STORE_LEVEL_VERSION, source_node_id: source, target_node_id: target,
      mapping_logic: { target_param: param, edge_order: order }, condition_logic: null,
    });

  connect(STORE_LEVEL_IDS.character, STORE_LEVEL_IDS.avatar, "image_1", 1);

  for (const shot of STORE_LEVEL_SHOTS) {
    for (const half of ["a", "b"] as const) {
      const id = stillId(shot.id, half);
      nodes.push({
        id, version_id: STORE_LEVEL_VERSION,
        name: `Shot ${String(shot.id).padStart(2, "0")}${half} · ${shot.beat}`,
        node_type: "image_gen", model_id: null, default_asset_id: null,
        prompt_config: {
          recipe: STORE_LEVEL_RECIPE, store_level_shot: shot.id, store_level_half: half,
          prompt: "Generated per run from the store analysis.",
          // retro-ps2 is the look. It renders 720x1280 at 9:16 and supplies its own
          // style block, which is why the prompts carry no style words at all.
          image_model: STORE_LEVEL_IMAGE_MODEL,
          aspect_ratio: "9:16", output_exposed: false,
        },
      });
      // Per-brand player sheet first: it is the identity anchor on every single frame.
      connect(STORE_LEVEL_IDS.avatar, id, "image_1", 1);
      connect(STORE_LEVEL_IDS.logo, id, "image_2", 2);
    }
    // End frame also sees its own start frame, so the pair stays in one room.
    connect(stillId(shot.id, "a"), stillId(shot.id, "b"), "image_3", 3);

    const clip = clipId(shot.id);
    nodes.push({
      id: clip, version_id: STORE_LEVEL_VERSION,
      name: `Clip ${String(shot.id).padStart(2, "0")} · ${shot.beat}`,
      node_type: "video_gen", model_id: null, default_asset_id: null,
      prompt_config: {
        recipe: STORE_LEVEL_RECIPE, store_level_shot: shot.id,
        prompt: "Generated per run from the store analysis.",
        video_model: "kling-3.0-pro", duration: 5, aspect_ratio: "9:16",
        generate_audio: false, output_exposed: true,
      },
    });
    connect(stillId(shot.id, "a"), clip, "start_frame_image", 1);
    connect(stillId(shot.id, "b"), clip, "end_frame_image", 2);
  }

  return {
    template: {
      id: STORE_LEVEL_TEMPLATE, name: "Store Level — your shop as a PS2 game", visibility: "admins",
      // The MCP run tools and the public template URL both key off slug, so a
      // template without one cannot be started by anything but the admin UI.
      slug: STORE_LEVEL_SLUG,
      description: "Paste a store link. We read the brand, build its shop as a PS2 game level in a city that fits it, and walk a player through it picking up real products.",
    },
    version: { id: STORE_LEVEL_VERSION, template_id: STORE_LEVEL_TEMPLATE, version_number: 1, is_active: false, review_status: "Unreviewed" },
    nodes, edges,
  };
}
