const TEMPLATE_CREDIT_COST_BY_OUTPUT_COUNT = [
  { maxOutputs: 1, credits: 210 },
  { maxOutputs: 2, credits: 315 },
  { maxOutputs: 3, credits: 420 },
  { maxOutputs: 4, credits: 525 },
  { maxOutputs: 5, credits: 735 },
  { maxOutputs: Number.POSITIVE_INFINITY, credits: 945 },
] as const;

/**
 * Image-only templates, added 2026-12-07 at Kade's direction.
 *
 * The ladder above was written for campaigns that include video, and it prices purely by output
 * count. Retro Outfit Equip exposed what that does to a preset with no clips in it: 735 credits
 * for 5 images, when the identical 5 images through the Studio cost 20. Same engine, same
 * pixels, both reachable by one customer.
 *
 * HOW THESE NUMBERS WERE DERIVED, so they can be argued with. A clip dominates a campaign's
 * cost — a 5s Kling clip is roughly 56 credits of provider spend against roughly 15 for a 2K
 * still, so a still is about a quarter of a clip. Removing the video premium while keeping the
 * campaign ladder's margin lands near 45% of each tier, rounded to the nearest 5. That puts
 * Outfit Equip at 330 rather than 735.
 *
 * It does NOT fully close the gap, and it cannot: a count-based ladder charges the same for a
 * cheap image model and an expensive one, and Retro's stills are unusually cheap to make. The
 * complete fix is pricing by deliverable type, which Kade considered and did not pick. This is
 * the narrower change he did pick.
 *
 * These are prices. Change them here, in one place, and nowhere else.
 */
const IMAGE_ONLY_CREDIT_COST_BY_OUTPUT_COUNT = [
  { maxOutputs: 1, credits: 95 },
  { maxOutputs: 2, credits: 140 },
  { maxOutputs: 3, credits: 190 },
  { maxOutputs: 4, credits: 235 },
  { maxOutputs: 5, credits: 330 },
  { maxOutputs: Number.POSITIVE_INFINITY, credits: 425 },
] as const;

const TEMPLATE_CREDIT_COSTS: Record<string, number> = {
};

function normalizeTemplateName(value: string | null | undefined) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function parseOutputExposed(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value === "true";
  return null;
}

export function countTemplateDeliverables(
  nodes: Array<{ node_type?: string | null; prompt_config?: Record<string, unknown> | null }>,
) {
  const imageNodes = nodes.filter((node) => node.node_type === "image_gen");
  const videoNodes = nodes.filter((node) => node.node_type === "video_gen");
  const imageFlags = imageNodes.map((node) => parseOutputExposed(node.prompt_config?.output_exposed));
  const videoFlags = videoNodes.map((node) => parseOutputExposed(node.prompt_config?.output_exposed));
  const hasExplicitImageFlags = imageFlags.some((flag) => flag !== null);
  const hasExplicitVideoFlags = videoFlags.some((flag) => flag !== null);

  return {
    imageOutputs: hasExplicitImageFlags
      ? imageNodes.filter((node) => parseOutputExposed(node.prompt_config?.output_exposed) === true).length
      : imageNodes.length,
    videoOutputs: hasExplicitVideoFlags
      ? videoNodes.filter((node) => parseOutputExposed(node.prompt_config?.output_exposed) === true).length
      : videoNodes.length,
  };
}

export function estimateTemplateCreditCost(args: {
  imageOutputs?: number | null;
  videoOutputs?: number | null;
}) {
  const imageOutputs = Math.max(0, Number(args.imageOutputs ?? 0));
  const videoOutputs = Math.max(0, Number(args.videoOutputs ?? 0));
  // The split matters now, so don't collapse it: a template with no video takes the image-only
  // ladder. Only a template that actually has images and no clips qualifies — zero of both is
  // still zero, and is handled by the count guard below.
  const imageOnly = videoOutputs === 0 && imageOutputs > 0;
  return getTemplateCreditCostByOutputCount(imageOutputs + videoOutputs, { imageOnly });
}

export function getTemplateCreditCostByOutputCount(
  outputCount: number | null | undefined,
  opts: { imageOnly?: boolean } = {},
) {
  const parsedOutputCount = Math.ceil(Number(outputCount ?? 0));
  if (!Number.isFinite(parsedOutputCount) || parsedOutputCount <= 0) return 0;

  // Callers that only know a total output count (no image/video split) keep the campaign ladder.
  // That is the safe direction to be wrong in: it over-quotes rather than under-charges.
  const ladder = opts.imageOnly
    ? IMAGE_ONLY_CREDIT_COST_BY_OUTPUT_COUNT
    : TEMPLATE_CREDIT_COST_BY_OUTPUT_COUNT;
  const pricingTier = ladder.find((tier) => parsedOutputCount <= tier.maxOutputs);
  return pricingTier?.credits ?? ladder[ladder.length - 1].credits;
}

export function getTemplateCreditCost(
  templateName: string | null | undefined,
  counts?: { imageOutputs?: number | null; videoOutputs?: number | null },
) {
  const normalized = normalizeTemplateName(templateName);
  return TEMPLATE_CREDIT_COSTS[normalized] ??
    estimateTemplateCreditCost({
      imageOutputs: counts?.imageOutputs,
      videoOutputs: counts?.videoOutputs,
    });
}
