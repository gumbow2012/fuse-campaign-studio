export const RETRO_EQUIP_RECIPE = "retro_outfit_equip@1";
export const RETRO_EQUIP_TEMPLATE_ID = "9c2ba5a3-912f-4329-b935-d9a56ab24001";
export const RETRO_EQUIP_VERSION_ID = "9c2ba5a3-912f-4329-b935-d9a56ab24002";
// Points at the approved Rise Above close-up already in storage, so the first run needs no
// admin upload UI. Move this to template-references/ once the Workbench button ships.
export const RETRO_EQUIP_GUIDE_PATH = "385b7ed4-0be2-4ca0-8b84-9b03a52b058a/run-inputs/mcp-standalone/8d1c26ea-3c57-4cf5-a3a3-7c060afb1d25/image.png";
export const RETRO_EQUIP_SIZE = { width: 720, height: 1280 } as const;

// Slots are product-neutral on purpose: the pilot brands sell hats, apparel and jewelry, and
// garment-specific wording ("both sleeves, collar, zip") fights a hat or a chain. The product
// photo itself tells the model what the thing is; the prompt only says how completely to show it.
const fields = [
  { key: "character", label: "Character reference", hint: "Upload a clear full-body character sketch or photo." },
  { key: "product1", label: "Product 1", hint: "Upload a front or three-quarter product photo with artwork visible." },
  { key: "product2", label: "Product 2", hint: "Upload a front or three-quarter product photo with artwork visible." },
  { key: "product3", label: "Product 3", hint: "Upload a front or three-quarter product photo with artwork visible." },
] as const;

/**
 * THE style lock. The generator (retro-engine.ts) and this template both build their prompts from
 * this exact text — one source of truth, so a preset and a free prompt can never drift apart.
 * Changing a word here changes every PS2 frame FUSE produces. It is validated by live runs; do not
 * edit it to fix a one-off bad frame.
 */
const WORLD_PARTS = [
  "Recreate the rendering of reference image 1 as an original PlayStation 2-era streetwear game screenshot from 2002–2004. This is a strict visual guide for geometry, texture, lighting and camera treatment only. Ignore its character identity, garments, branding and text.",
  "Rebuild all scene geometry and materials rather than filtering a photograph. Continuous low-poly triangle meshes with visible flat polygon facets and angular silhouettes. For people, keep adult human proportions, faceted cheek and jaw planes, simplified low-poly hands, and chunky polygonal hair or twist strands as in the character reference. For fabric, use large painted folds rather than detailed cloth.",
  "Hand-painted 128–256 pixel diffuse texture maps with coarse, visibly stepped texture pixels and hard texture sampling. Vertex lighting and baked lightmaps, simple hard contact shadows, modest specular highlights, and a low-resolution 480-line-era framebuffer appearance enlarged to the canvas with restrained aliasing. Hold every object at the same fidelity: room, garments, hardware and props.",
  "Keep the room of reference image 1: a dark blue-gray backstage dressing room, a vanity mirror of warm bulbs at one side, grey low-poly lockers at the other, one muted teal fluorescent tube overhead, exposed beams and a concrete floor. Keep clean edges and readable product graphics.",
  "Avoid: photorealism, modern high-poly rendering, pores, individual hairs or fabric fibers, PBR gloss, ray-traced reflections, cinematic depth blur or bokeh, cel shading, vector outlines, painterly illustration, cartoon, chibi or toy proportions, 8-bit pixel art, heavy scanlines, excessive dithering, modern UI, Minecraft-style voxel grids, cubic heads or limbs, block-built objects, Roblox-like avatar silhouettes, modular toy joints, studded plastic, smooth cartoon clay, collage and watermark.",
  "Product photos define garment cut, colors, materials, logo location and readable wording. Preserve supplied logos and graphics exactly. Never enlarge or invent artwork.",
  "The character reference supplies body, face, hair, skin and pose only. Any logo, brand mark, slogan, monogram or wording printed on the clothing it shows belongs to a different brand: leave every one of them out and render those surfaces plain. The only brand marks anywhere in the picture are the ones on the supplied product photos, and no wording appears that is not on those photos. Invent no text of any kind.",
];

/**
 * The index of the "keep the room" sentence, which is the ONLY part of the style lock that
 * describes a place rather than a renderer.
 *
 * It belongs to the Outfit Equip template, whose entire premise is a dressing-room equip
 * screen. It does NOT belong to the free-prompt Retro Engine, where the user may ask for a
 * taqueria. The still path got away with including it only because the sentence immediately
 * after it (ANCHOR_IS_STYLE_ONLY, "its location must not appear") contradicts it and happens
 * to win — stills are 30/30 and correctly render bus stops and laundromats.
 *
 * The CLIP path had no such counter-sentence, so "keep the room ... lockers" stood unopposed
 * and every clip dutifully teleported the subject into a locker room. That was recorded for
 * weeks as "the locked-off camera move is unshippable" and three rewordings of the CAMERA
 * text were thrown at it. The camera was never involved. We were asking for the locker room.
 */
const ROOM_SENTENCE_INDEX = 3;

/**
 * THE style lock, unchanged — same bytes as before this was split into parts, so the still
 * path and the Outfit Equip template send exactly the prompt they were validated on.
 */
export const RETRO_WORLD = WORLD_PARTS.join(" ");

/**
 * The style lock with the room sentence removed, for callers whose scene comes from the user
 * rather than from the template. Renderer instructions only; no place.
 */
export const RETRO_WORLD_STYLE_ONLY = WORLD_PARTS
  .filter((_, i) => i !== ROOM_SENTENCE_INDEX)
  .join(" ");


/**
 * The no-text rule, rescued from WORLD_PARTS[6].
 *
 * Part 6 ends "Invent no text of any kind", but it OPENS with the dangling character-reference
 * sentence, so the 12-07 morning fix dropped the whole part from the anchor-only path and took
 * the text rule out with it. Measured the same evening: the free prompt for a logo tee came
 * back with "STREETZ LEGEND" invented across the chest. The brand stripper removes the brand
 * the customer typed, which leaves the garment blank and the model helpfully fills it in.
 *
 * Phrased for a path with no product photos: there is no supplied artwork to point at, so the
 * licence to show wording comes from the scene text instead.
 */
export const RETRO_NO_INVENTED_TEXT =
  "No lettering, wording, logo, slogan, monogram or brand mark appears anywhere in this picture " +
  "unless the scene itself names it. Leave garments, signage and props plain rather than " +
  "inventing graphics for them. Invent no text of any kind.";

/**
 * RETRO_WORLD keeps its exact bytes (the Outfit Equip template was validated on them and always
 * has a person in frame), so the gate is applied by derivation in the variants that need it.
 */
const PEOPLE_CLAUSE = "For people, keep adult human proportions";
const PEOPLE_CLAUSE_GATED = "If the scene calls for a person, keep adult human proportions";

/**
 * Fills the CHARACTER vacuum, exactly as NEUTRAL_SETTING fills the PLACE vacuum.
 *
 * MEASURED 2026-12-07, after Kade spotted it on the sweep contact sheet. The anchor pool gave
 * every category its own frame, and `people.png` is a full-body, front-facing character sheet:
 * twists, hoop earrings, denim jacket, olive cargo pants, chunky white sneakers. Prompts that
 * NAME a person without DESCRIBING one — "a person", "supreme box logo tee on a model in times
 * square" — came back as that exact woman, hoops and all, with only the garment changed.
 *
 * Deleting the dangling "character reference" clauses (the 12-07 morning fix) was necessary and
 * not sufficient: it removed the instruction to copy, but left a vacuum, and the anchor is the
 * only image in the call. An underspecified prompt has nothing else to fill from.
 *
 * So do not add another denial — ANCHOR_IS_STYLE_ONLY is already a denial and already loses.
 * State positively where a person's appearance comes from. Where the scene is silent this makes
 * "invent it" the instruction rather than leaving silence the model resolves from the picture.
 */
export const RETRO_FRESH_CHARACTER =
  "Reference image 1 contributes rendering technique only. Everyone in this picture is a new " +
  "character built from the scene: face, hair, skin, build, age, clothing and footwear all come " +
  "from what the scene says. Where the scene does not say, choose them freshly for this picture, " +
  "so that the people here read as different individuals, differently dressed, from anyone " +
  "appearing in reference image 1. " +
  "Decide each person's clothing and footwear from the scene's own place, weather, hour and " +
  "activity: dress them as someone who belongs in that setting, doing that thing, at that time " +
  "of day would be dressed, down to the shoes.";

/**
 * Why the sentence above needed a second half (MEASURED 2026-12-07, evening).
 *
 * The first half shipped with the character fix and WORKED for identity: the anchor's woman — her
 * face, her twists, her hoops — appears in none of the ten person-bearing prompts of the 117-frame
 * re-sweep. Her OUTFIT kept arriving: olive cargo trousers and chunky white sneakers on roughly
 * six or seven of ten generated people, on bodies that were otherwise new.
 *
 * Note what that rules out. "Differently dressed" was already in the text, and lost. So this is
 * not a missing denial, and adding a stronger one ("not cargo trousers, not white sneakers") would
 * be the fourth losing denial on this feature — and would name the exact garments we do not want,
 * into a model that reads a named garment as a garment.
 *
 * The real gap is the same vacuum this file keeps rediscovering, one level down. "Choose them
 * freshly" says the choice is the model's but never says what to choose FROM, and the only picture
 * in the call is the anchor. Silence about a source resolves to the image on hand every time.
 *
 * So name a source that is not the anchor. Place, weather, hour and activity are all things the
 * user's own prompt already supplies, which makes the clothing vary with the scene the way it
 * should — a taqueria at noon and a club queue at midnight now have different reasons to dress
 * someone, instead of both defaulting to what the anchor happened to wear. Same move as
 * NEUTRAL_SETTING for place and RETRO_FRESH_CHARACTER for identity: fill the vacuum, never
 * argue with it.
 */

/**
 * The style lock for a call that sends the ANCHOR AND NOTHING ELSE — the free-prompt still
 * path, which is every Retro PS2 generation from the Studio where the user typed a prompt and
 * uploaded no reference of their own.
 *
 * MEASURED 2026-12-07, from Kade's own two generations. "ocean with supreme..." and "supreme
 * shirt" both came back containing the SAME man — the anchor's dreadlocked subject, his face,
 * his hair, his jacket — in a scene that asked for neither. Same defect as RETRO_WORLD_TEXT_ONLY
 * (occurrence 11) and the same mechanism, one step along: three sentences of the lock talk about
 * pictures that this path does not send. Part 1 asks for "twist strands as in the character
 * reference", part 5 is entirely about supplied product photos, and part 6 opens "The character
 * reference supplies body, face, hair, skin and pose only."
 *
 * There is no character reference on this path. There are no product photos. The only image in
 * the call is the anchor, so "the character reference" resolves to the anchor and the model does
 * exactly what it was told: it takes body, face, hair, skin and pose from it.
 *
 * ANCHOR_IS_STYLE_ONLY was supposed to stop this and cannot, for the reason this file already
 * records at the top: a positive instruction beats a negative one. "The character reference
 * supplies body, face, hair and pose" is positive and specific; "its character must not appear"
 * is negative and general. The negative loses. The fix is not a stronger denial — it is deleting
 * the instruction that was never true here.
 *
 * Keeps the opening (the anchor IS sent, so "reference image 1" still resolves), the geometry
 * and texture parts, and the avoid-list. Derived from WORLD_PARTS so edits to the shared style
 * text still reach this path.
 */
export const RETRO_WORLD_ANCHOR_ONLY = [
  WORLD_PARTS[0],
  // Same clause, same reason, as RETRO_WORLD_TEXT_ONLY: no character reference is sent.
  // The people gate is the 12-07 evening fix: ungated, "For people, keep adult human
  // proportions..." is a positive, detailed spec for building a person, and the prompt
  // "nothing" duly produced one. A negative ("no person appears") loses to it; making the
  // positive conditional is what actually works.
  WORLD_PARTS[1]
    .replace(
      " or twist strands as in the character reference",
      ", chosen to suit the person described",
    )
    .replace(PEOPLE_CLAUSE, PEOPLE_CLAUSE_GATED),
  WORLD_PARTS[2],
  WORLD_PARTS[4],
  RETRO_FRESH_CHARACTER,
  RETRO_NO_INVENTED_TEXT,
].join(" ");


/**
 * The style lock for a call whose character reference IS wearing the brand being filmed —
 * Store Level, where the player's model sheet was itself generated from the customer's own
 * product photos.
 *
 * Why it cannot use RETRO_WORLD or RETRO_WORLD_STYLE_ONLY: WORLD_PARTS[6] opens by telling the
 * model that any logo on the character reference's clothing "belongs to a different brand:
 * leave every one of them out and render those surfaces plain." That sentence is correct for
 * Outfit Equip, where the character is a stock person whose own shirt is somebody else's. On
 * Store Level it is an instruction to delete exactly the artwork we are selling, and it was
 * measured doing so: branded garments dropped out of two of three test frames while the same
 * sheet held on close-ups.
 *
 * Same move the rest of this file keeps arriving at — do not argue with the sentence, replace
 * it with the positive version that is true on this path. Also drops the dressing-room sentence
 * (ROOM_SENTENCE_INDEX): the scene comes from the brand's own city, not from a locker room.
 */
const BRANDED_CHARACTER =
  "The supplied character sheet is the player's own model sheet. It supplies his body, face, " +
  "hair, skin, build, pose AND his clothing. Every logo, graphic and word printed on the " +
  "garments it shows belongs to the brand being filmed: keep all of them, drawn exactly as they " +
  "appear there and on the supplied product photos. No other brand mark and no wording that is " +
  "not on those supplied images appears anywhere in the picture. Invent no text of any kind.";

export const RETRO_WORLD_BRANDED_CHARACTER = [
  WORLD_PARTS[0],
  WORLD_PARTS[1],
  WORLD_PARTS[2],
  WORLD_PARTS[4],
  WORLD_PARTS[5],
  BRANDED_CHARACTER,
].join(" ");

/**
 * The style lock for a call that sends NO images at all — Poly 2.5 text-to-video.
 *
 * MEASURED 2026-12-06. Four of eight bare-prompt clips came back off-style (voxel, untextured
 * mannequin, near-photoreal, flat illustration) and this is the reason. Five sentences of the
 * lock talk about pictures: it opens "Recreate the rendering of reference image 1", part 1 asks
 * for "twist strands as in the character reference", and the last two are entirely about
 * supplied product photos and a character reference. On text-to-video none of those images
 * exist. The model was told to copy a rendering it could not see, and to take hair from a
 * reference that was never sent — so it filled both in, differently each time.
 *
 * Keeps the three parts that describe a renderer rather than a picture (geometry, textures,
 * the avoid-list), rewrites the opening so it asks for the look directly, and drops the two
 * image-only sentences. Deliberately derived from WORLD_PARTS rather than retyped, so an edit
 * to the shared geometry and texture text still reaches this path.
 */
const TEXT_ONLY_OPENING =
  "Render this as an original PlayStation 2-era streetwear game screenshot from 2002–2004: a real-time frame from a game of that hardware generation, not a photograph, an illustration or a modern render.";

export const RETRO_WORLD_TEXT_ONLY = [
  TEXT_ONLY_OPENING,
  // Geometry, minus the clause that sources hair from an image that is not sent, and with
  // the people spec gated for the same reason as ANCHOR_ONLY.
  WORLD_PARTS[1]
    .replace(
      " or twist strands as in the character reference",
      ", chosen to suit the person described",
    )
    .replace(PEOPLE_CLAUSE, PEOPLE_CLAUSE_GATED),
  WORLD_PARTS[2],
  WORLD_PARTS[4],
  RETRO_NO_INVENTED_TEXT,
].join(" ");
const world = RETRO_WORLD;
/**
 * Margin reservation, not a drawn HUD: retro-equip-hud.ts composites the real one afterwards.
 * The engine reuses this for callers who intend to overlay their own UI, which is why it is
 * exported rather than left local.
 */
export const RETRO_HUD_SPACE = "Leave the upper-left and bottom ten percent clear for FUSE's HUD. Do not draw game UI, captions or buttons.";
const hudSpace = RETRO_HUD_SPACE;
const pickup = "Show only the product in reference 3, isolated and floating in the room from reference 2. Reference 2 controls room and lighting. Keep the whole silhouette and all artwork visible. Wrap it in a thin ice-blue translucent force field built from flat oblique polygon panels with a coarse painted hex pattern, a few pixel sparks, and a glowing blue polygon ring on the floor beneath it. Keep the shell clear of the product graphics. No character, body parts, mannequin or other products.";
const angle = "Pick the single angle that shows this product's shape and artwork most completely: near frontal for a flat garment, a slight front three-quarter for anything with depth or a brim. Every feature that defines its silhouette stays inside the frame and unobstructed, and all readable wording faces the camera.";

export type RetroEquipShot = { key: string; label: string; references: readonly string[]; direction: string };
export const RETRO_EQUIP_SHOTS: readonly RetroEquipShot[] = [
  { key: "equipped", label: "Outfit Equip", references: ["character", "product1", "product2", "product3"], direction: "Reference 2 controls face, hair, skin tone, expression and identity. Equip that character with the products from references 3, 4 and 5, each worn or carried the way that kind of product is meant to be: headwear on the head, garments on the body in their correct layer order, bags held or over a shoulder, jewellery at the neck or wrist. Keep the footwear and any accessory from the character reference that no supplied product replaces, redrawn plain with every logo and word removed. Near-frontal head-to-toe idle pose with every supplied product unobstructed. Leave breathing room above the hair and below the shoes." },
  { key: "product1", label: "Product 1", references: ["equipped", "product1"], direction: `${pickup} ${angle}` },
  { key: "product2", label: "Product 2", references: ["equipped", "product2"], direction: `${pickup} ${angle}` },
  { key: "product3", label: "Product 3", references: ["equipped", "product3"], direction: `${pickup} ${angle}` },
  { key: "closeup", label: "Avatar Close-up", references: ["equipped", "character", "product1"], direction: "Chest-up eye-level view of the same equipped character from reference 2, preserving the game environment and lighting. Reference 3 verifies character features and reference 4 verifies the artwork of the product it shows. Full hair silhouette and any headwear, necklace or pendant fit in frame. Preserve visible facial features and accessories. Restrained ice-blue rim light along one shoulder, with warm key light on the face. Ignore any interface text in the references." },
];

export function retroEquipShot(config: Record<string, unknown> | null | undefined) {
  if (config?.recipe !== RETRO_EQUIP_RECIPE) return undefined;
  return RETRO_EQUIP_SHOTS.find((shot) => shot.key === config.retro_equip_shot);
}

/**
 * The correction appended to the prompt on the resubmit. Naming the exact strings is the part
 * that works: a bare "spell it correctly" leaves the model free to misspell it a second way.
 */
export function retroLetteringCorrection(words: string[]) {
  if (!words.length) return "";
  const list = words.map((w) => `"${w}"`).join(", ");
  return ` The previous attempt misspelled wording on this product. Reproduce every piece of lettering exactly as given here, character for character: ${list}. If a word cannot be rendered legibly at this resolution, leave that word off the product entirely rather than spelling it wrong.`;
}

export function retroEquipPrompt(shot: RetroEquipShot) {
  return `${world} ${shot.direction} ${hudSpace}`;
}

export function buildRetroEquipGraph() {
  const nodeId = (number: number) => `9c2ba5a3-912f-4329-b935-d9a56ab24${String(number).padStart(3, "0")}`;
  const inputNodes = fields.map((field, index) => ({
    id: nodeId(100 + index), version_id: RETRO_EQUIP_VERSION_ID, node_type: "user_input",
    model_id: null, default_asset_id: null, name: field.label,
    prompt_config: { editor_mode: "upload", editor_slot_key: field.key, editor_label: field.label,
      editor_hint: field.hint, editor_expected: "image", asset_type: "image", required: true,
      optional: false, sort_order: index + 1 },
  }));
  const shotNodes = RETRO_EQUIP_SHOTS.map((shot, index) => ({
    id: nodeId(200 + index), version_id: RETRO_EQUIP_VERSION_ID, node_type: "image_gen",
    model_id: null, default_asset_id: null, name: `${index + 1}. ${shot.label}`,
    prompt_config: { prompt: retroEquipPrompt(shot), aspect_ratio: "9:16",
      output_exposed: true, sort_order: index + 1, recipe: RETRO_EQUIP_RECIPE, retro_equip_shot: shot.key },
  }));
  const inputsByKey = new Map<string, string>(fields.map((field, index) => [field.key, inputNodes[index].id]));
  const edges = RETRO_EQUIP_SHOTS.flatMap((shot, index) => shot.references.map((reference, order) => ({
    id: nodeId(300 + index * 10 + order), version_id: RETRO_EQUIP_VERSION_ID,
    source_node_id: reference === "equipped" ? shotNodes[0].id : inputsByKey.get(reference)!,
    target_node_id: shotNodes[index].id,
    mapping_logic: { target_param: `image_${order + 1}`, edge_order: order + 1 }, condition_logic: null,
  })));
  return {
    template: { id: RETRO_EQUIP_TEMPLATE_ID, name: "Retro Outfit Equip",
      description: "Turn your character, jacket, bag and pants into five vertical, low-poly outfit-equip frames." },
    version: { id: RETRO_EQUIP_VERSION_ID, template_id: RETRO_EQUIP_TEMPLATE_ID,
      version_number: 1, is_active: false, review_status: "Unreviewed" },
    nodes: [...inputNodes, ...shotNodes],
    edges,
  };
}
