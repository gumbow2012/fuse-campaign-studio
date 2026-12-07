/**
 * Poly 2.5 — our PS2 video model, running on Seedance 2.5's provider contract.
 *
 * Two things these tests exist to stop:
 *   1. a `=== "seedance-2.5"` comparison somewhere that reads model.key instead of
 *      providerVideoKey(), which silently drops Poly to the 2.0 contract — 9 references
 *      instead of 30, and the wrong endpoint;
 *   2. the anchor's dressing room leaking back into a prompt. That defect has now recurred
 *      seven times, twice from text we wrote ourselves, so it gets a test rather than a memo.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { validateReferenceUrls } from "../../supabase/functions/_shared/video-reference.ts";
import { buildRetroPrompt, lacksSetting } from "../../supabase/functions/_shared/retro-engine.ts";
import { buildPolyPrompt } from "../../supabase/functions/_shared/retro-motion.ts";

/**
 * fal.ts imports `npm:@fal-ai/client`, a Deno specifier node cannot resolve, so it is stubbed
 * and loaded dynamically. Static imports are hoisted above this call, which is why fal.ts is
 * never in the import list above.
 */
globalThis.Deno = { env: { get: () => "test-only" } };
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "npm:@fal-ai/client") return nextResolve(specifier, context);
    return {
      url: "data:text/javascript," + encodeURIComponent(
        'export const fal = { config() {}, queue: { submit: async (endpoint, request) => { globalThis.polySubmission = { endpoint, ...request }; return { request_id: "poly-1" }; } } };',
      ),
      shortCircuit: true,
    };
  },
});
const {
  providerVideoKey, referenceToVideoEndpoint, submitSeedanceReferenceVideoJob, textToVideoEndpoint,
  VIDEO_MODELS,
} = await import("../../supabase/functions/_shared/fal.ts");

/**
 * The anchor room's own wording. Deliberately not a bare /lockers/: NEUTRAL_SETTING forbids
 * lockers by name, and a prohibition is the opposite of a leak.
 */
const ROOM = /dressing room|vanity mirror of warm bulbs|low-poly lockers|teal fluorescent tube/i;

test("poly-2.5 is registered and declares seedance-2.5 as its provider contract", () => {
  const poly = VIDEO_MODELS["poly-2.5"];
  const seedance = VIDEO_MODELS["seedance-2.5"];
  assert.equal(poly.providerKey, "seedance-2.5");
  assert.equal(providerVideoKey(poly), "seedance-2.5");
  assert.equal(providerVideoKey("poly-2.5"), "seedance-2.5");
  // Everything the provider charges for or dispatches on must match, or the price and the
  // reference cap drift apart from the model actually doing the work.
  for (const field of ["endpointId", "family", "supportsAudio", "fallbackUsdPerSecond", "supportsMultiReference"]) {
    assert.deepEqual(poly[field], seedance[field], field);
  }
  assert.deepEqual(poly.resolutions, seedance.resolutions);
  assert.deepEqual(poly.durationRange, seedance.durationRange);
  assert.equal(poly.label, "Poly 2.5");
});

test("poly-2.5 resolves the same endpoints as seedance-2.5", () => {
  assert.equal(referenceToVideoEndpoint("poly-2.5"), referenceToVideoEndpoint("seedance-2.5"));
  assert.notEqual(referenceToVideoEndpoint("poly-2.5"), referenceToVideoEndpoint("seedance-2.0"));
  assert.equal(
    textToVideoEndpoint(VIDEO_MODELS["poly-2.5"].endpointId),
    "bytedance/seedance-2.5/text-to-video",
  );
});

test("poly-2.5 gets seedance-2.5's 30-image reference ceiling, not 2.0's nine", () => {
  const urls = (n) => Array.from({ length: n }, (_, i) => `https://example.test/${i}.png`);
  const key = providerVideoKey("poly-2.5");
  validateReferenceUrls(urls(30), [], key);
  assert.throws(() => validateReferenceUrls(urls(31), [], key), /at most 30 images/);
  // 29 user references + our anchor is exactly the ceiling.
  validateReferenceUrls(["https://example.test/anchor.png", ...urls(29)], [], key);
  // The 2.0 contract would have refused ten.
  assert.throws(() => validateReferenceUrls(urls(10), [], "seedance-2.0"), /at most 9 images/);
});

test("poly and seedance submissions differ only in the prompt", async () => {
  const args = {
    prompt: "a lowrider rolling past a taqueria",
    imageUrls: ["https://example.test/a.png", "https://example.test/b.png"],
    duration: 5,
    resolution: "720p",
    aspectRatio: "9:16",
    webhookUrl: "https://example.test/hook",
  };
  const poly = await submitSeedanceReferenceVideoJob({ ...args, modelKey: "poly-2.5" });
  const seedance = await submitSeedanceReferenceVideoJob({ ...args, modelKey: "seedance-2.5" });
  assert.equal(poly.endpointId, seedance.endpointId);
  assert.deepEqual(poly.input, seedance.input);
});

test("a prompt with no place in it is given one, instead of borrowing the anchor's room", () => {
  assert.equal(lacksSetting("bape hoodie"), true);
  assert.equal(lacksSetting("light saber"), true);
  assert.equal(lacksSetting("chrome hearts cross pendant"), true);
  assert.equal(lacksSetting("a hoodie draped over a folding chair in a garage"), false);
  assert.equal(lacksSetting("a rooftop at dusk"), false);
  // A place the word list cannot recognise as one. Only the length gate saves this, and
  // appending a studio backdrop here would contradict the prompt outright.
  assert.equal(lacksSetting("a lowrider rolling past a taqueria"), false);
  assert.equal(lacksSetting("two women laughing outside a corner store"), false);
  assert.equal(lacksSetting(""), false);

  const bare = buildRetroPrompt("bape hoodie").prompt;
  assert.match(bare, /plain seamless studio backdrop/);
  assert.match(bare, /do not borrow the one in reference image 1/);
  assert.doesNotMatch(bare, ROOM);

  // A prompt that names its own place must NOT get the backdrop sentence bolted on.
  const placed = buildRetroPrompt("a taqueria counter with a hand written menu board").prompt;
  assert.doesNotMatch(placed, /plain seamless studio backdrop/);
  assert.doesNotMatch(placed, ROOM);

  // The template keeps the old text on purpose: its scene genuinely IS that dressing room.
  assert.match(buildRetroPrompt("the equip screen", { keepAnchorRoom: true }).prompt, ROOM);
});

test("the poly prompt carries our style, admits the user's references, and names no camera move", () => {
  const { prompt, removed, scene } = buildPolyPrompt("a photorealistic 8k lowrider rolling past a taqueria");
  assert.doesNotMatch(prompt, /plain seamless studio backdrop/);
  // Conflict words are stripped before assembly, same as the still path.
  assert.deepEqual(removed.sort(), ["8k", "photorealistic"]);
  assert.doesNotMatch(prompt, /photorealistic|\b8k\b/i);
  assert.equal(scene, "a lowrider rolling past a taqueria");

  assert.match(prompt, /Reference image 1 is supplied only as an example of how to render/);
  assert.match(prompt, /Every reference image after the first is the real subject matter/);
  assert.match(prompt, /Hold that rendering for the whole clip/);
  assert.doesNotMatch(prompt, ROOM);
  // The user writes the camera move on this model; we must not append one of ours.
  assert.doesNotMatch(prompt, /dolly|orbit|crane|pan slowly|truck/i);

  // And the no-place case gets the backdrop here too.
  assert.match(buildPolyPrompt("bape hoodie").prompt, /plain seamless studio backdrop/);
  assert.doesNotMatch(buildPolyPrompt("bape hoodie").prompt, ROOM);
});

/* ------------------------------------------------------------------------ *
 * Round two, 2026-12-06. Eight text-to-video clips measured 2 strong / 2
 * partial / 4 miss while the reference path held. Cause: the prompt always
 * described "reference image 1" even when no images were sent at all.
 * ------------------------------------------------------------------------ */

test("text-to-video never describes reference images that were not sent", () => {
  const { prompt } = buildPolyPrompt("a lowrider rolling down a wet street in heavy rain", {
    hasReferences: false,
  });
  assert.ok(
    !/reference image 1/i.test(prompt),
    "bare prompt still points at an anchor that is not sent",
  );
  assert.ok(/no reference images/i.test(prompt), "text-only path must say so explicitly");
});

test("text-to-video names the PS2 traits and rules out the four measured wrong looks", () => {
  const { prompt } = buildPolyPrompt("a cat on a fire escape", { hasReferences: false });
  for (const trait of ["low polygon", "低".replace("低", "low-resolution textures"), "dither", "aliased"]) {
    assert.ok(prompt.toLowerCase().includes(trait.toLowerCase()), `missing trait: ${trait}`);
  }
  // The exact four failures from the measurement round.
  for (const wrong of ["voxel", "vector illustration", "untextured mannequin", "photoreal"]) {
    assert.ok(prompt.toLowerCase().includes(wrong), `does not rule out: ${wrong}`);
  }
});

test("the reference path is unchanged", () => {
  const { prompt } = buildPolyPrompt("a cat on a fire escape", { hasReferences: true });
  assert.ok(/Reference image 1 is supplied only as an example/.test(prompt));
  assert.ok(!/no reference images/i.test(prompt));
  // Default must stay the reference path, so an un-updated caller cannot silently
  // start claiming there are no references when it is sending some.
  assert.equal(buildPolyPrompt("a cat on a fire escape").prompt, prompt);
});

/* ---------------------------------------------------------------- brands */

test("third-party brand marks are removed from a bare prompt", () => {
  const hoodie = buildRetroPrompt("a nike hoodie");
  assert.ok(!/nike/i.test(hoodie.prompt), "nike survived into the prompt");
  assert.ok(/a hoodie/.test(hoodie.scene));
  assert.deepEqual(hoodie.brands, ["nike"]);

  const tee = buildRetroPrompt("a supreme box logo tee");
  assert.ok(!/supreme/i.test(tee.prompt), "supreme survived into the prompt");
  assert.ok(/rectangular logo tee/.test(tee.scene));
});

test("brand stripping cannot mangle ordinary English", () => {
  // The whole reason ambiguous brands are phrase-only. "gap", "champion", "palace",
  // "supreme" and "element" are words before they are labels.
  for (const scene of [
    "a gap in the chain link fence",
    "a boxing champion raising his arms",
    "the palace gates at dusk",
    "a supreme court building",
    "an element of the periodic table on a poster",
  ]) {
    const { scene: out, brands } = buildRetroPrompt(scene);
    assert.equal(out, scene, `mangled: ${scene}`);
    assert.deepEqual(brands, [], `false brand hit on: ${scene}`);
  }
});

test("a customer with their own references keeps their own brand name", () => {
  // FUSE's customers are brands. Stripping the name off a prompt that comes with the
  // customer's own product photo would mute the paying customer.
  const withRefs = buildPolyPrompt("a carhartt jacket turning slowly", { hasReferences: true });
  assert.ok(/carhartt/i.test(withRefs.prompt), "stripped a brand from a customer's own shoot");
  assert.deepEqual(withRefs.brands, []);

  const bare = buildPolyPrompt("a carhartt jacket turning slowly", { hasReferences: false });
  assert.ok(!/carhartt/i.test(bare.prompt));
});

test("the Outfit Equip template path is left alone", () => {
  // keepAnchorRoom is the template, whose copy we wrote. Nothing to neutralise.
  const { brands } = buildRetroPrompt("a nike hoodie", { keepAnchorRoom: true });
  assert.deepEqual(brands, []);
});

/* ------------------------------------------------------- the person vacuum */

test("the person clause is unconditional and names the reference", () => {
  for (const scene of ["a supreme box logo tee", "an old man with a grey beard", "a lighthouse"]) {
    const { prompt } = buildRetroPrompt(scene);
    assert.ok(
      /invented fresh for this scene/.test(prompt),
      `person clause missing on: ${scene}`,
    );
  }
});

/**
 * OCCURRENCE 10 of the dangling-pointer family, on the grading side this time.
 *
 * gradeRetroClip sends [anchor, opening, clip] when an opening frame exists and [anchor, clip]
 * when it does not. The prompt said "Image 2 is the exact frame the clip was generated FROM"
 * unconditionally — so with no opening frame it pointed at THE VIDEO, and scene_preserved
 * compared the clip's ending to itself and answered true every time. The check did not fail
 * loudly, it stopped existing quietly, which is why it needs a test and not a comment.
 *
 * Studio Poly clips are graded on exactly this branch, so this guards live behaviour.
 */
test("the clip grader never points at an opening frame it was not given", async () => {
  const { clipPrompt } = await import("../../supabase/functions/_shared/retro-motion.ts");

  const withOpening = clipPrompt("a skater on a ledge", "dolly_in", true);
  const withoutOpening = clipPrompt("a skater on a ledge", null, false);

  // The rich case may describe image 2. The sparse case must not mention one at all.
  assert.match(withOpening, /image 2/i);
  assert.doesNotMatch(
    withoutOpening,
    /image 2/i,
    "with no opening frame, image 2 IS the video — naming it makes the judge compare the clip to itself",
  );

  // scene_preserved still has to be asked in both cases; it just gets different ground truth.
  assert.match(withOpening, /scene_preserved/);
  assert.match(withoutOpening, /scene_preserved/);
  assert.match(withoutOpening, /requested scene/i);

  // A camera move nobody asked for must not be graded. Studio users write their own move, so
  // passing a default here would judge the clip against our vocabulary instead of their prompt.
  assert.match(withOpening, /dolly|push|moves? (?:in|toward)/i);
  assert.doesNotMatch(withoutOpening, /the camera does what was asked/);
  assert.match(withoutOpening, /motion_is_correct/);

  // The scene itself reaches the judge either way — it is the only ground truth text-to-video has.
  assert.match(withoutOpening, /a skater on a ledge/);
});
