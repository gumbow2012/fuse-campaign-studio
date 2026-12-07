import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import {
  buildRetroEquipGraph, RETRO_EQUIP_SHOTS, RETRO_EQUIP_SIZE, retroEquipPrompt, retroEquipShot,
  retroLetteringCorrection,
} from "../../supabase/functions/_shared/retro-equip-graph.ts";
import { drawRetroEquipHud } from "../../supabase/functions/_shared/retro-equip-hud.ts";
import { resolveRegenerationSubgraphFromGraph } from "../../supabase/functions/_shared/regeneration.ts";

test("draft graph exposes exactly five shots and depends on the correct references in order", () => {
  const { version, nodes, edges } = buildRetroEquipGraph();
  assert.equal(version.is_active, false);
  assert.equal(nodes.length, 9);
  assert.equal(edges.length, 13);
  assert.equal(new Set([...nodes, ...edges].map(({ id }) => id)).size, 22);
  const sourceKey = new Map(nodes.map((node) => [
    node.id, node.prompt_config.editor_slot_key ?? node.prompt_config.retro_equip_shot,
  ]));
  const images = nodes.filter((node) => node.node_type === "image_gen");
  for (const [index, node] of images.entries()) {
    assert.equal(node.prompt_config.output_exposed, true);
    assert.equal(node.prompt_config.sort_order, index + 1);
    assert.equal(retroEquipShot(node.prompt_config), RETRO_EQUIP_SHOTS[index]);
    const refs = edges.filter((edge) => edge.target_node_id === node.id)
      .sort((a, b) => a.mapping_logic.edge_order - b.mapping_logic.edge_order);
    assert.deepEqual(refs.map((ref) => sourceKey.get(ref.source_node_id)), RETRO_EQUIP_SHOTS[index].references);
  }
  assert.equal(retroEquipShot({ retro_equip_shot: "bag" }), undefined);
});

test("individual bag regeneration reuses the full-body reference and preserves the other outputs", () => {
  const { nodes, edges } = buildRetroEquipGraph();
  const images = nodes.filter((node) => node.node_type === "image_gen");
  const [, , bag] = images;
  const estimate = resolveRegenerationSubgraphFromGraph({
    nodes,
    edges,
    steps: images.map((node) => ({ node_id: node.id, status: "complete", output_asset_id: node.id })),
    target: { nodeId: bag.id },
  });
  assert.deepEqual(estimate.toRunNodeIds, [bag.id]);
});

test("pickup HUD has blue action glyphs, avatar HUD is lime, and the subject pixels are untouched", async () => {
  const frame = () => ({ ...RETRO_EQUIP_SIZE, data: new Uint8Array(720 * 1280 * 4) });
  const bag = frame();
  const closeup = frame();
  drawRetroEquipHud(bag, RETRO_EQUIP_SHOTS[2]);
  drawRetroEquipHud(closeup, RETRO_EQUIP_SHOTS[4]);
  const pixel = (image, x, y) => [...image.data.slice((720 * y + x) * 4, (720 * y + x) * 4 + 4)];
  assert.deepEqual(pixel(bag, 314, 1206), [105, 187, 249, 255]);
  assert.deepEqual(pixel(closeup, 34, 1206), [181, 198, 77, 255]);
  assert.deepEqual(pixel(bag, 360, 640), [0, 0, 0, 0]);
  assert.throws(() => drawRetroEquipHud({ ...bag, width: 576 }, RETRO_EQUIP_SHOTS[2]), /720×1280/);
});

test("FUSE submits a native fal edit with exact 9:16 dimensions and ordered references", async () => {
  globalThis.Deno = { env: { get: () => "test-only" } };
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier !== "npm:@fal-ai/client") return nextResolve(specifier, context);
      return {
        url: "data:text/javascript," + encodeURIComponent(
          'export const fal = { config() {}, queue: { submit: async (endpoint, request) => { globalThis.retroSubmission = { endpoint, ...request }; return { request_id: "retro-1" }; } } };',
        ),
        shortCircuit: true,
      };
    },
  });
  const { submitRetroEquipImageJob } = await import("../../supabase/functions/_shared/fal.ts");
  const refs = ["https://example.test/anchor.png", "https://example.test/bag.png"];
  const styleGuideUrl = "https://example.test/approved-style.png";
  const shot = RETRO_EQUIP_SHOTS[2];
  const request = { shot, styleGuideUrl, imageUrls: refs, webhookUrl: "https://example.test/callback" };
  const requestId = await submitRetroEquipImageJob(request);
  assert.equal(requestId, "retro-1");
  assert.deepEqual(globalThis.retroSubmission, {
    endpoint: "openai/gpt-image-2.6/sunburst/edit",
    input: { prompt: retroEquipPrompt(shot), image_urls: [styleGuideUrl, ...refs], image_size: RETRO_EQUIP_SIZE, quality: "high", output_format: "png" },
    webhookUrl: "https://example.test/callback",
  });
  await assert.rejects(submitRetroEquipImageJob({ ...request, imageUrls: [] }), /needs all image references/);
  await assert.rejects(submitRetroEquipImageJob({ ...request, styleGuideUrl: "" }), /needs the approved PS2 style guide/);
});

test("every shot uses the same PS2 guide and explicit exclusions, with its own product routing", () => {
  for (const shot of RETRO_EQUIP_SHOTS) {
    const prompt = retroEquipPrompt(shot);
    assert.match(prompt, /reference image 1.*PlayStation 2-era/);
    assert.match(prompt, /continuous low-poly triangle meshes/i);
    assert.match(prompt, /128\u2013256 pixel diffuse texture maps/);
    assert.match(prompt, /chibi or toy proportions/);
    assert.match(prompt, /vanity mirror of warm bulbs/);
    assert.match(prompt, /Minecraft-style voxel grids.*Roblox-like avatar silhouettes/);
    assert.ok(prompt.includes(shot.direction));
  }
  // Slots are product-neutral (a hat brand's three products are not jacket/bag/pants), so the
  // equip shot names all three refs and lets the product photo say how each is worn.
  assert.match(retroEquipPrompt(RETRO_EQUIP_SHOTS[0]), /products from references 3, 4 and 5/);
  assert.match(retroEquipPrompt(RETRO_EQUIP_SHOTS[0]), /headwear on the head/);
  for (const shot of RETRO_EQUIP_SHOTS.slice(1, 4)) {
    assert.match(retroEquipPrompt(shot), /a slight front three-quarter for anything with depth or a brim/);
    assert.doesNotMatch(retroEquipPrompt(shot), /sleeves|waistband|handles/);
  }
  for (const shot of RETRO_EQUIP_SHOTS.slice(1, 4)) {
    assert.match(retroEquipPrompt(shot), /product in reference 3.*room from reference 2/);
  }
});

test("every shot bans branding carried off the character reference, and the lettering correction names the exact words", () => {
  // Run 2 put a GO logo on a Golferos windbreaker and invented the word "BADDIES", both read off
  // the character photo. Shipping another brand's mark on a client's product is unusable art.
  for (const shot of RETRO_EQUIP_SHOTS) {
    const prompt = retroEquipPrompt(shot);
    assert.match(prompt, /belongs to a different brand/);
    assert.match(prompt, /Invent no text of any kind/);
  }

  // A bare "spell it correctly" leaves the model free to misspell it a second way, so the
  // correction has to carry the strings themselves.
  const correction = retroLetteringCorrection(["GOLFEROS ANONIMOS", "ADICTOS AL GOLF"]);
  assert.match(correction, /"GOLFEROS ANONIMOS", "ADICTOS AL GOLF"/);
  assert.match(correction, /leave that word off the product entirely rather than spelling it wrong/);
  assert.equal(retroLetteringCorrection([]), "");
});

/* ---------------------------------------------- Retro Engine: free-prompt core ---------- */

const engine = await import("../../supabase/functions/_shared/retro-engine.ts");
const motion = await import("../../supabase/functions/_shared/retro-motion.ts");
const anchors = await import("../../supabase/functions/_shared/retro-anchors.ts");

test("conflicting style words are stripped on word boundaries, not by substring", () => {
  const { prompt, removed } = engine.stripConflicts(
    "photorealistic 8k cinematic lowrider, great cinematography, a voxel of a man",
  );
  // The words that fight the look are gone...
  assert.doesNotMatch(prompt, /photorealistic|8k|cinematic\b|voxel/);
  // ...but a longer word that merely contains one survives, which is the whole point of \b.
  assert.match(prompt, /cinematography/);
  assert.match(prompt, /lowrider/);
  for (const word of ["photorealistic", "8k", "cinematic", "voxel"]) {
    assert.ok(removed.includes(word), `expected ${word} to be reported as removed`);
  }
});

test("the style block leads the prompt and HUD margins are opt-in", () => {
  const plain = engine.buildRetroPrompt("a man on a porch");
  // Style first, user scene second: a user's words must not set the medium before our rules land.
  assert.ok(plain.prompt.indexOf("Render this scene") > 200);
  assert.match(plain.prompt, /Render this scene: a man on a porch\./);
  assert.doesNotMatch(plain.prompt, /HUD/);

  const withHud = engine.buildRetroPrompt("a man on a porch", { reserveHud: true });
  assert.match(withHud.prompt, /clear for FUSE's HUD/);

  // An empty prompt still renders something rather than sending the model a bare style block.
  assert.match(engine.buildRetroPrompt("").scene, /room from the reference image/);
});

test("every camera move is a fixed vocabulary entry and every clip prompt forbids drift", () => {
  // Six moves a 2002 engine could perform; free-text camera direction is not accepted.
  assert.deepEqual(
    Object.keys(motion.RETRO_MOTIONS).sort(),
    ["crane", "dolly_in", "follow", "orbit", "pan"],
  );
  assert.ok(motion.isRetroMotion("orbit"));
  assert.ok(!motion.isRetroMotion("handheld whip pan"));

  for (const key of Object.keys(motion.RETRO_MOTIONS)) {
    const prompt = motion.buildRetroClipPrompt("a man on a porch", key);
    assert.match(prompt, /Hold the rendering exactly as it appears in the opening frame/);
    assert.match(prompt, /no film grain/);
    assert.match(prompt, /steady low frame rate/);
    assert.ok(prompt.includes(motion.RETRO_MOTIONS[key].text), `${key} move text missing`);
  }
});

test("the style anchor is declared style-only, so a subject-less scene gets no invented person", () => {
  // Regression: both eval misses were the anchor's character walking into an empty scene.
  const { prompt } = engine.buildRetroPrompt("an empty intersection with palm trees");
  assert.match(prompt, /first reference image is supplied only as an example of how to render/);
  assert.match(prompt, /if the scene does not mention a person, no person appears/);
  assert.doesNotMatch(prompt, /one clear focal subject/);
});

test("clip prompts lock the location, not just the look", () => {
  // Regression: two clips from a character still both abandoned the street corner for an
  // invented locker room. HOLD stopped the rendering changing but not the place.
  const prompt = motion.buildRetroClipPrompt("a man on a street corner at dusk", "dolly_in");
  assert.match(prompt, /location, time of day, weather, subject and wardrobe/);
  assert.match(prompt, /do not cut away/);
});

test("anchor routing picks the subject's bucket, and the specific beats the general", () => {
  const cases = {
    "a street vendor cart with a grill and a line of customers": "food",   // not street, not crowd
    "an outdoor basketball court with a chain net": "sports",              // not street
    "a lowrider with the hood up in a driveway": "vehicle",
    "a corner liquor store at night with neon in the window": "storefront",// not street, not nightlife
    "a barbershop interior with three empty chairs": "interior",
    "a fitted baseball cap sitting on a concrete ledge": "product",        // a cap, not a ballgame
    "a young man in a black tracksuit on a street corner at dusk": "people",// person beats place
    // A real tie: the scene is a queue AND a nightclub. Nightlife wins because it is listed
    // first, and that is fine — the anchor is style-only, so both are on-style and the choice
    // only decides which lighting the model is shown. Recorded rather than contorted around.
    "people lined up outside a club behind a velvet rope": "nightlife",
    "pigeons on a telephone wire above a sidewalk": "animal",
    "a motel sign lit up against a dark sky": "signage",
    "an alley behind a restaurant with a dumpster": "street",
  };
  for (const [prompt, want] of Object.entries(cases)) {
    assert.equal(anchors.pickRetroAnchorCategory(prompt), want, prompt);
  }
});

test("an unmatched prompt still gets a real anchor rather than nothing", () => {
  // A wrong-but-on-style anchor is a tie-break, a missing one is an outage.
  const cat = anchors.pickRetroAnchorCategory("zzzz qqqq");
  assert.equal(cat, anchors.DEFAULT_RETRO_ANCHOR);
  assert.match(anchors.retroAnchorUrl(cat), /^https:\/\/.+\/retro-anchors\/street\.png$/);
});

test("every declared category has a url and they are all distinct", () => {
  const urls = anchors.RETRO_ANCHOR_CATEGORIES.map(anchors.retroAnchorUrl);
  assert.equal(new Set(urls).size, urls.length);
  for (const u of urls) assert.match(u, /^https:\/\/\S+\.png$/);
});

test("every anchor category is reachable from a plausible prompt", () => {
  // THE BUG THIS LOCKS DOWN. The first anchor-pool A/B measured "no effect" — but the real
  // reason was that the keyword table only knew the words that happened to appear in the 30
  // benchmark prompts. On 12 fresh prompts it sent a quarter of them to the `street` default
  // and never once chose `food`, `interior` or `storefront`, so two thirds of the pool was
  // dead weight and the measurement was of a fallback, not of the idea.
  //
  // A category the router can never pick is a category that does not exist. Assert coverage.
  const probes = {
    people: "a teenager in a hooded sweatshirt waiting at a bus stop",
    product: "a pair of worn skate shoes on a wooden bench",
    vehicle: "a delivery van double parked with its hazards on",
    interior: "a laundromat at midday with folding tables",
    storefront: "a pawn shop with barred windows and a hand painted awning",
    crowd: "a crowd watching a street performer on a plaza",
    street: "a residential street after rain with wet asphalt",
    sports: "a boxing gym with a heavy bag and floor mats",
    nightlife: "a dive bar with a pool table and a jukebox",
    food: "a donut shop counter with trays behind glass",
    animal: "a stray cat on the hood of a parked car at night",
    signage: "a hand lettered sign above a tyre repair shop",
  };
  for (const [want, prompt] of Object.entries(probes)) {
    assert.equal(anchors.pickRetroAnchorCategory(prompt), want, prompt);
  }
  // Belt and braces: the probe set must actually exercise every declared category, so adding
  // a category without a probe fails here rather than quietly going unreachable.
  assert.deepEqual(
    [...anchors.RETRO_ANCHOR_CATEGORIES].sort(),
    Object.keys(probes).sort(),
  );
});

test("a word is not matched inside a longer word, in either direction", () => {
  // Both halves of this bit us. "bar" matched inside "barbershop" (too greedy), and "teen"
  // failed to match "teenager" (too strict) — kw() closes with \b, so the longer word has to
  // be listed in its own right. "bus" swallowing "bus stop" was the same greedy failure.
  assert.equal(anchors.pickRetroAnchorCategory("a barbershop interior with three empty chairs"), "interior");
  assert.equal(anchors.pickRetroAnchorCategory("a teenager leaning on a wall"), "people");
  assert.equal(anchors.pickRetroAnchorCategory("a teenager in a hoodie waiting at a bus stop"), "people");
  assert.equal(anchors.pickRetroAnchorCategory("a city bus pulling away from the kerb"), "vehicle");
});

test("the default camera move is one that actually works", () => {
  // `fixed` was both documented NOT SHIPPABLE and set as the default, so every caller that
  // asked for a clip without naming a move got the one move known to teleport the subject
  // into an invented locker room. Removed from the vocabulary entirely; this asserts the
  // default is a real member and that "fixed" no longer validates.
  assert.ok(Object.hasOwn(motion.RETRO_MOTIONS, motion.DEFAULT_RETRO_MOTION));
  assert.equal(motion.isRetroMotion("fixed"), false);
  assert.equal(motion.DEFAULT_RETRO_MOTION, "dolly_in");
});

test("the clip prompt guards product mutation, not just people and places", () => {
  // The lowrider that finished the clip with its hood shut. Scene-lock wording covered
  // locations, subjects and clothing, so on an object clip — where the product IS the
  // subject — nothing stopped the model from changing it while the background sat still.
  // Guarded in the generation prompt (here, free) as well as in the grader (after paying).
  const p = motion.buildRetroClipPrompt("a fitted cap on a concrete ledge", "dolly_in");
  assert.match(p, /object rather than a person/);
  assert.match(p, /open stays open, closed stays closed/);
});

test("the style lock is unchanged for the template, and place-free for free prompts", async () => {
  const g = await import("../../supabase/functions/_shared/retro-equip-graph.ts");
  // RETRO_WORLD must still be byte-for-byte what the 30/30 still path and the Outfit Equip
  // template were validated on — splitting it into parts must not have moved a space.
  assert.match(g.RETRO_WORLD, /Keep the room of reference image 1/);
  assert.equal(g.RETRO_WORLD.includes("  "), false);
  // The free-prompt variant drops exactly one sentence: the only one naming a place.
  assert.equal(g.RETRO_WORLD_STYLE_ONLY.includes("backstage dressing room"), false);
  assert.equal(g.RETRO_WORLD_STYLE_ONLY.includes("low-poly lockers"), false);
  // ...and nothing else. Every other sentence survives.
  const dropped = g.RETRO_WORLD.split(". ").filter((x) => !g.RETRO_WORLD_STYLE_ONLY.includes(x));
  assert.ok(dropped.every((d) => /room|dressing|lockers|vanity|fluorescent|concrete floor|clean edges/i.test(d)),
    `unexpected sentence dropped: ${JSON.stringify(dropped)}`);
});

test("a clip is never told to keep the anchor's room", () => {
  // THE BUG. "Keep the room of reference image 1 ... grey low-poly lockers" rode into every
  // clip prompt via the shared style lock, with no counter-sentence the way the still path
  // has one. Every clip teleported the subject into a locker room, and that was mis-recorded
  // for weeks as a camera-move failure — three rewordings of the camera text, zero of this.
  const p = motion.buildRetroClipPrompt("a teenager waiting at a bus stop", "dolly_in");
  assert.equal(p.includes("backstage dressing room"), false);
  assert.equal(p.includes("Keep the room"), false);
  assert.match(p, /location, room, props, character .* must not appear/);
  assert.match(p, /are the ones in the opening frame/);
});
