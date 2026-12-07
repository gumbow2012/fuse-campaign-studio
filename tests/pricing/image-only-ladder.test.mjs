/**
 * The image-only credit ladder, and the quote-equals-charge invariant underneath it.
 *
 * Shipped 2026-12-07 because Retro Outfit Equip — 5 images, no clips — was quoting 735 credits
 * for output a customer could get from the Studio for 20. It went live with NO test, which for a
 * money path is how a pricing bug reaches a customer's balance before anyone notices.
 *
 * These import the REAL module rather than copying its numbers. A copied ladder passes forever
 * while production drifts away from it; that is the failure mode this file exists to prevent.
 * template-pricing.ts has zero imports, so node --experimental-strip-types can load it directly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countTemplateDeliverables,
  estimateTemplateCreditCost,
  getTemplateCreditCost,
  getTemplateCreditCostByOutputCount,
} from "../../supabase/functions/_shared/template-pricing.ts";

const img = (exposed) => ({ node_type: "image_gen", prompt_config: exposed === undefined ? {} : { output_exposed: exposed } });
const vid = (exposed) => ({ node_type: "video_gen", prompt_config: exposed === undefined ? {} : { output_exposed: exposed } });

test("image-only ladder charges the published numbers", () => {
  const expected = [[1, 95], [2, 140], [3, 190], [4, 235], [5, 330], [6, 425], [40, 425]];
  for (const [outputs, credits] of expected) {
    assert.equal(
      getTemplateCreditCostByOutputCount(outputs, { imageOnly: true }), credits,
      `${outputs} image-only outputs should cost ${credits}`,
    );
  }
});

test("the campaign ladder is untouched by the image-only change", () => {
  const expected = [[1, 210], [2, 315], [3, 420], [4, 525], [5, 735], [6, 945], [40, 945]];
  for (const [outputs, credits] of expected) {
    assert.equal(getTemplateCreditCostByOutputCount(outputs), credits);
  }
});

test("Retro Outfit Equip's real shape prices at 330, not 735", () => {
  // 5 image nodes, zero video nodes — the exact template that exposed the problem.
  const counts = countTemplateDeliverables([img(), img(), img(), img(), img()]);
  assert.deepEqual(counts, { imageOutputs: 5, videoOutputs: 0 });
  assert.equal(getTemplateCreditCost("Retro Outfit Equip", counts), 330);
});

test("one clip is enough to leave the image-only ladder", () => {
  // The whole justification for the cheaper ladder is that there is no clip to pay for.
  assert.equal(estimateTemplateCreditCost({ imageOutputs: 5, videoOutputs: 0 }), 330);
  assert.equal(estimateTemplateCreditCost({ imageOutputs: 4, videoOutputs: 1 }), 735);
  assert.equal(estimateTemplateCreditCost({ imageOutputs: 0, videoOutputs: 5 }), 735);
});

test("zero outputs is free, and never cheapened into the image-only ladder", () => {
  assert.equal(estimateTemplateCreditCost({ imageOutputs: 0, videoOutputs: 0 }), 0);
  assert.equal(getTemplateCreditCostByOutputCount(0, { imageOnly: true }), 0);
  assert.equal(getTemplateCreditCostByOutputCount(null), 0);
});

test("a caller that knows only a total keeps the dearer ladder", () => {
  // Over-quoting is the safe direction; silently under-charging is not.
  assert.equal(getTemplateCreditCostByOutputCount(5), 735);
  assert.ok(getTemplateCreditCostByOutputCount(5) > getTemplateCreditCostByOutputCount(5, { imageOnly: true }));
});

test("output_exposed flags decide the count, so hidden steps are not billed", () => {
  // Explicit flags present => only the exposed nodes count. 2 exposed images, no clips => 140.
  const counts = countTemplateDeliverables([img(true), img(true), img(false), vid(false)]);
  assert.deepEqual(counts, { imageOutputs: 2, videoOutputs: 0 });
  assert.equal(getTemplateCreditCost("anything", counts), 140);
});

/**
 * QUOTE == CHARGE.
 *
 * lab-template-catalog quotes the price; start-template-run debits it. They are different
 * functions in different bundles, and lab-template-catalog counts its nodes with an INLINE copy
 * of countTemplateDeliverables rather than calling it. Today the two are identical. If someone
 * edits one copy, a customer gets quoted one number and billed another — so pin the behaviour.
 */
test("the catalog's inline counting agrees with the shared helper it duplicates", () => {
  const nodes = [img(true), img(true), img(false), vid(true), { node_type: "user_input", prompt_config: {} }];

  // Verbatim transcription of the inline block in lab-template-catalog/index.ts.
  const parseOutputExposed = (v) => (typeof v === "boolean" ? v : typeof v === "string" ? v === "true" : null);
  const imageNodes = nodes.filter((n) => n.node_type === "image_gen");
  const videoNodes = nodes.filter((n) => n.node_type === "video_gen");
  const hasImgFlags = imageNodes.map((n) => parseOutputExposed(n.prompt_config?.output_exposed)).some((f) => f !== null);
  const hasVidFlags = videoNodes.map((n) => parseOutputExposed(n.prompt_config?.output_exposed)).some((f) => f !== null);
  const catalogCounts = {
    imageOutputs: hasImgFlags
      ? imageNodes.filter((n) => parseOutputExposed(n.prompt_config?.output_exposed) === true).length
      : imageNodes.length,
    videoOutputs: hasVidFlags
      ? videoNodes.filter((n) => parseOutputExposed(n.prompt_config?.output_exposed) === true).length
      : videoNodes.length,
  };

  assert.deepEqual(catalogCounts, countTemplateDeliverables(nodes));
  assert.equal(getTemplateCreditCost("x", catalogCounts), getTemplateCreditCost("x", countTemplateDeliverables(nodes)));
});

test("no template name secretly bypasses the ladder", () => {
  // TEMPLATE_CREDIT_COSTS is an override map consulted BEFORE the ladder. It is empty today;
  // an entry added later would silently defeat every assertion above for that one template.
  const counts = { imageOutputs: 5, videoOutputs: 0 };
  for (const name of ["Retro Outfit Equip", "retro outfit equip", "  Retro  Outfit  Equip ", "Studio", "UGC Walk in"]) {
    assert.equal(getTemplateCreditCost(name, counts), 330, `${name} should take the image-only ladder`);
  }
});
