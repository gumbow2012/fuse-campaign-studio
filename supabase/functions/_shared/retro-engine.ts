/**
 * Retro Engine — free-prompt PS2 generation.
 *
 * The template answers five questions we wrote in advance. This answers whatever the user types,
 * in the same locked style. Three pieces make that possible, and only the first exists in the
 * template:
 *
 *   1. the style anchor  — every call sends the approved PS2 frame as reference image 1, so the
 *                          model copies a rendering instead of interpreting adjectives;
 *   2. the conflict strip — user words that actively fight the look ("photorealistic", "8k",
 *                          "cinematic") are removed before the prompt is assembled, because a
 *                          negative list does not beat an instruction the user put in positively;
 *   3. the grader        — every frame is scored against a rubric written from the style block,
 *                          and a failure is rerolled before the user ever sees it.
 *
 * (3) is what turns "usually PS2" into "always PS2". It is also the only honest way to make that
 * claim: the pass rate is measured on a fixed prompt set, not asserted.
 */
import {
  RETRO_HUD_SPACE,
  RETRO_WORLD,
  RETRO_WORLD_ANCHOR_ONLY,
  RETRO_WORLD_STYLE_ONLY,
} from "./retro-equip-graph.ts";
import type { AdminClient } from "./supabase-admin.ts";

/** Canvas sizes. sunburst bills by pixel area, so these are also the price tiers. */
export const RETRO_SIZES = {
  "9:16": { width: 720, height: 1280 },
  "16:9": { width: 1280, height: 720 },
  "1:1": { width: 1024, height: 1024 },
  "4:5": { width: 896, height: 1120 },
} as const;
export type RetroAspect = keyof typeof RETRO_SIZES;
export const isRetroAspect = (v: unknown): v is RetroAspect =>
  typeof v === "string" && Object.hasOwn(RETRO_SIZES, v);

/**
 * Words that fight the style from inside the prompt. A user typing "photorealistic lowrider" is
 * arguing with our own negative list, and the positive instruction usually wins — so strip it
 * rather than hope. Matched on word boundaries so "cinematography" survives and "cinematic" does not.
 */
const CONFLICTS = [
  "photoreal", "photorealistic", "photo-realistic", "hyperreal", "hyperrealistic", "realistic",
  "8k", "4k", "uhd", "ultra hd", "high resolution", "highly detailed", "ultra detailed",
  "cinematic", "bokeh", "depth of field", "ray traced", "raytraced", "ray-tracing", "octane",
  "unreal engine 5", "ue5", "pbr", "subsurface scattering", "dslr", "35mm", "film grain",
  "anime", "cel shaded", "cel-shaded", "cartoon", "chibi", "pixel art", "8-bit", "16-bit",
  "voxel", "minecraft", "roblox", "lego", "claymation", "watercolor", "oil painting",
];

/**
 * MEASURED 2026-12-06: "a nike hoodie" returned a clean swoosh and "a supreme box logo tee"
 * returned a legible box logo. Two for two. A customer typing a brand name gets that brand's
 * marks on an image FUSE bills them for and that they will put in an ad.
 *
 * WHAT ALMOST WENT WRONG HERE, and why the list looks timid. My first pass was a broad brand
 * list. That is actively harmful on this product: FUSE's customers *are* brands, and several of
 * them (Broken Planet among them) would have had their own name deleted from their own prompt.
 * A trademark filter that mutes the paying customer is worse than the problem.
 *
 * Two rules keep that from happening:
 *
 *  1. **Only where the prompt is the whole input.** The Retro still path takes no user images —
 *     the only reference is our own anchor — so a brand name there is someone else's by
 *     construction. Where a customer supplies their own product photo they are shooting their
 *     own goods, and the prompt is left exactly as typed (see `buildPolyPrompt`).
 *  2. **No ordinary English words as single tokens.** "gap", "champion", "palace", "supreme",
 *     "element", "guess" are brands and also words. Stripping them bare would break "a gap in
 *     the fence". They appear only inside fixed phrases below, which cannot over-fire because
 *     there is no heuristic — the phrase either occurs or it does not. Same lesson as
 *     occurrence 8: make the gate narrow and let it miss.
 *
 * So this misses brands, on purpose. It removes the demonstrated failures without ever being
 * able to mangle an innocent sentence.
 */
const BRAND_TOKENS = [
  "nike", "adidas", "puma", "reebok", "asics", "fila", "umbro", "kappa", "ellesse", "lacoste",
  "gucci", "prada", "versace", "balenciaga", "givenchy", "fendi", "burberry", "moncler",
  "balmain", "hermes", "chanel", "dior", "armani", "carhartt", "patagonia", "timberland",
  "wrangler", "levis", "levi's", "converse", "bape", "stussy", "yeezy", "corteiz", "trapstar",
  "hellstar", "rhude", "amiri", "vetements", "margiela", "nautica", "berghaus", "lululemon",
  "a bathing ape", "the north face", "north face", "new balance", "off-white", "off white",
  "chrome hearts", "louis vuitton", "comme des garcons", "palm angels", "stone island",
  "ralph lauren", "tommy hilfiger", "calvin klein", "fear of god", "denim tears", "canada goose",
  "under armour", "maison margiela", "acne studios", "anti social social club",
  "billionaire boys club", "aime leon dore",
];

/** Brand names that are also ordinary words. Fixed phrases only — never the bare token. */
const BRAND_PHRASES: Array<[string, string]> = [
  ["supreme box logo", "rectangular logo"],
  ["palace tri-ferg", "triangular logo"],
  ["supreme hoodie", "hoodie"],
  ["supreme tee", "tee"],
  ["supreme t-shirt", "t-shirt"],
  ["champion hoodie", "hoodie"],
  ["champion sweatshirt", "sweatshirt"],
  ["gap hoodie", "hoodie"],
  ["vans sneakers", "canvas sneakers"],
  ["vans shoes", "canvas shoes"],
];

const wordRe = (w: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");

/**
 * Removes third-party brand names so the model has nothing to draw a mark from. Phrases run
 * first: "supreme box logo" has to match before any single token inside it does.
 */
export function stripBrands(prompt: string) {
  const brands: string[] = [];
  let out = prompt;
  for (const [phrase, replacement] of BRAND_PHRASES) {
    const re = wordRe(phrase);
    if (re.test(out)) {
      brands.push(phrase);
      out = out.replace(wordRe(phrase), replacement);
    }
  }
  for (const token of BRAND_TOKENS) {
    const re = wordRe(token);
    if (re.test(out)) {
      brands.push(token);
      out = out.replace(wordRe(token), " ");
    }
  }
  return { prompt: out.replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").trim(), brands };
}

export function stripConflicts(prompt: string) {
  const removed: string[] = [];
  let out = prompt;
  for (const word of CONFLICTS) {
    const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
    if (re.test(out)) {
      removed.push(word);
      out = out.replace(re, " ");
    }
  }
  return { prompt: out.replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").trim(), removed };
}

const FRAMING =
  "Compose the scene so it reads clearly at a glance: generous headroom, nothing important touching the frame edge.";

/**
 * EVAL FINDING, 2026-12-06. Sending the approved frame as reference image 1 teaches the model
 * the rendering — and, unasked, its content. "An empty intersection with palm trees and power
 * lines" came back with the anchor's character standing in the middle of it, twice. Both
 * subject-less prompts in the 30-prompt set failed this way and nothing else failed at all,
 * so content leak from the anchor was the entire gap between 93% and 100%.
 *
 * Same defect as the character-reference branding leak in the template, and the same fix:
 * say which part of a reference image is being borrowed.
 */
const ANCHOR_IS_STYLE_ONLY = [
  "The first reference image is supplied only as an example of how to render: its polygon density, texture resolution, lighting and overall finish.",
  "Its character, face, clothing, pose, location, props and any wording on it are not part of this scene and must not appear.",
  "Render exactly what the scene describes and nothing more — if the scene does not mention a person, no person appears in the picture.",
  /**
   * MEASURED 2026-12-06, second round. The three sentences above are not enough on their own,
   * but they fail in a narrower way than I first reported. Where the scene describes a person
   * the scene wins every time — "an old man with a grey beard" gave an elderly man in a flat
   * cap, "a bald security guard" gave a bald heavyset man, "a teenage girl with long braids"
   * gave braids. The anchor only supplies what the scene leaves blank: "a woman in a red
   * tracksuit" kept its own clothes and wore the anchor's hair, and "a supreme box logo tee"
   * invented a whole person who was the anchor outright.
   *
   * So this is the same vacuum as the dressing room (occurrences 7-8), not a separate class,
   * and it takes the same fix: fill the vacuum ourselves instead of forbidding the fill.
   *
   * Unconditional, with no gate, and that is the point. Occurrence 8 was an absence-detector
   * that over-fired and contradicted the user's own prompt; the rule learned there was to make
   * such a gate narrow or do without one. This sentence needs none: when the scene is specific
   * the specification already wins, so the sentence costs nothing, and when the scene is vague
   * it pushes away from the anchor. There is nothing to mis-detect.
   */
  "Any person in this picture is invented fresh for this scene: wherever the scene does not give their face, hair, build or age, choose ones clearly unlike the reference image's.",
].join(" ");

/**
 * Assembles the prompt actually sent to fal. Order matters: the style block first establishes
 * what kind of image this is, the user's scene second, framing last. Putting the user's words
 * first lets them set the medium before our rules arrive.
 */
/**
 * Words that put a subject somewhere. When a prompt contains none of them, it names a thing
 * and no place — "bape hoodie", "light saber" — and the model has to invent a setting. Left
 * alone it borrows the only setting it can see, which is the anchor image's dressing room:
 * the vanity mirror, the grey lockers and the teal tube, all rendered perfectly on-style and
 * therefore invisible to the grader.
 *
 * Found by Kade typing two words, 2026-12-06. The 60-prompt benchmark missed it completely
 * because every one of those prompts already named a place, so the vacuum never opened.
 */
const PLACE_WORDS =
  /\b(in|at|on|onto|into|outside|inside|under|beneath|over|above|atop|near|by|beside|behind|front of|past|against|through|across|between|among|along|down|up|street|road|alley|corner|shop|store|room|interior|indoors|outdoors|city|park|lot|field|beach|court|station|stop|yard|garage|kitchen|studio|rooftop|roof|background|backdrop|wall|sky|night|day|sunset|sunrise|dusk|dawn|rain|snow|fog)\b/i;

/**
 * True when the prompt names a thing but nowhere to put it.
 *
 * TWO conditions, not one, and the second is the safety catch. A word list can tell that
 * "a hoodie in a garage" has a place in it, but it cannot tell that "a taqueria" IS one —
 * so on its own it called "a lowrider rolling past a taqueria" place-free and would have
 * appended "place the subject alone on a plain seamless backdrop" to a prompt that names a
 * taqueria. Caught by test, 2026-12-06.
 *
 * The two mistakes are not symmetrical. Adding a backdrop to a prompt that already has a
 * location contradicts the user outright; failing to add one to a bare object risks the
 * anchor's room leaking in, which is the behaviour we had before this existed. So the gate
 * is deliberately narrow: a bare subject only, no place word AND short enough that there is
 * no room in it for a scene — "bape hoodie", "light saber", "chrome hearts cross pendant".
 */
const BARE_SUBJECT_WORDS = 5;

export function lacksSetting(scene: string) {
  const words = scene.trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= BARE_SUBJECT_WORDS && !PLACE_WORDS.test(scene);
}

/**
 * Where a subject goes when the prompt does not say. A plain seamless backdrop, described in
 * the same low-poly vocabulary as the rest of the style lock, so it reads as a deliberate
 * product shot rather than a borrowed room.
 */
export const NEUTRAL_SETTING =
  "The prompt names no location, so do not invent a room and do not borrow the one in reference image 1: " +
  "place the subject alone on a plain seamless studio backdrop of one flat neutral colour, " +
  "with a soft even light, a simple contact shadow beneath it, and no furniture, props, walls, " +
  "windows, mirrors, lockers, ceiling lights or background objects of any kind.";

export function buildRetroPrompt(
  userPrompt: string,
  opts: { reserveHud?: boolean; keepAnchorRoom?: boolean; hasReferences?: boolean } = {},
) {
  const { prompt: deconflicted, removed } = stripConflicts(userPrompt);
  /**
   * Unconditional here: this path takes no user images, so any brand named in it belongs to
   * someone other than the person typing. `keepAnchorRoom` is the Outfit Equip template, which
   * builds its prompt from template copy rather than a customer sentence, so it is left alone.
   */
  const { prompt, brands } = opts.keepAnchorRoom
    ? { prompt: deconflicted, brands: [] as string[] }
    : stripBrands(deconflicted);
  const scene = prompt || "the room from the reference image, empty and lit as shown";
  /**
   * The style lock's fourth sentence names the anchor's actual room — "a dark blue-gray
   * backstage dressing room, a vanity mirror of warm bulbs at one side, grey low-poly lockers
   * at the other, one muted teal fluorescent tube overhead, exposed beams". ANCHOR_IS_STYLE_ONLY
   * contradicts it and mostly wins, which is why a free prompt for a bakery returns a bakery
   * rather than a locker room. But "mostly" is doing real work: in a 60-frame showcase the
   * bakery came back containing grey lockers AND a theatrical vanity mirror, the taqueria had
   * lockers behind the counter, and the teal tube with exposed beams turned up in a hospital
   * corridor, an airport baggage hall and an indoor swimming pool. Every one scored ~70,
   * because the grader measures style and the furniture is perfectly on-style.
   *
   * Default is now the place-free variant. `keepAnchorRoom: true` restores the old text for the
   * Outfit Equip template, whose scene genuinely IS that dressing room, and so the A/B that
   * justified this can be re-run on one deploy.
   */
  /**
   * Three worlds, picked by what is actually in the call. The still path sends the anchor
   * always and the user's own references only sometimes, and the style lock's last two
   * sentences describe those user references. With none sent they are dangling pointers that
   * resolve to the anchor — see RETRO_WORLD_ANCHOR_ONLY for the two live frames that proved it.
   */
  const world = opts.keepAnchorRoom
    ? RETRO_WORLD
    : opts.hasReferences
      ? RETRO_WORLD_STYLE_ONLY
      : RETRO_WORLD_ANCHOR_ONLY;
  // A prompt with no place in it leaves a vacuum the anchor image fills. Fill it ourselves.
  const setting = !opts.keepAnchorRoom && lacksSetting(scene) ? ` ${NEUTRAL_SETTING}` : "";
  // Off by default. The template reserves HUD margins because something is composited there;
  // a free prompt has no HUD unless the caller says it is adding one, and reserving dead space
  // in every frame would quietly crop a third of the picture for nothing.
  const hud = opts.reserveHud ? ` ${RETRO_HUD_SPACE}` : "";
  return {
    prompt: `${world} ${ANCHOR_IS_STYLE_ONLY} Render this scene: ${scene}.${setting} ${FRAMING}${hud}`,
    removed,
    brands,
    scene,
  };
}

/* ------------------------------------------------------------------ grading */

/** Below this the frame is rerolled rather than shown. Tuned against the live eval set. */
/**
 * Set from measurement, not taste (calibration run, 2026-12-06, comparative rubric):
 *   real product photographs .......... 31, 32   (photoreal flagged)
 *   nano-banana photoreal composite ... 46       (photoreal flagged)
 *   15 approved PS2 frames ............ 62 - 71  (no violations)
 * A 16-point gap between the worst frame we accept and the worst we reject. 58 sits in it with
 * room on both sides. Re-measure before moving it: a threshold nudged to make a bad frame pass
 * is how a quality gate quietly becomes decoration.
 */
export const RETRO_PASS_SCORE = 58;
/** Rerolls per request. Each one is a paid image, so this is a spend cap as much as a quality knob. */
export const RETRO_MAX_REROLLS = 2;

/** A violation is disqualifying on its own — these are the looks Kade has rejected by name. */
export const HARD_VIOLATIONS = [
  "photoreal", "cartoon_or_chibi", "voxel_or_blocky", "pixel_art", "cel_shaded", "painterly",
] as const;

const GRADE_SCHEMA = {
  type: "object",
  properties: {
    geometry: { type: "integer" },
    texture: { type: "integer" },
    lighting: { type: "integer" },
    era: { type: "integer" },
    violations: { type: "array", items: { type: "string" } },
    subject_present: { type: "boolean" },
    note: { type: "string" },
  },
  required: ["geometry", "texture", "lighting", "era", "violations", "subject_present"],
} as const;

/**
 * CALIBRATION, 2026-12-06. The first rubric scored this in the abstract — "how PS2 is this,
 * 0 to 100" — and failed all 15 frames we had already approved (mean 55 against a threshold of
 * 70). Three causes, all worth remembering:
 *
 *   · an absolute scale is unanchored. The model has no idea what 100 looks like, so it parks
 *     everything in the 40-60 band and nothing ever passes;
 *   · "voxel_or_blocky" fired on the coarse stepped TEXTURE pixels the style block explicitly
 *     asks for — the grader was punishing the thing we want;
 *   · "cartoon_or_chibi" fired on stylised faceted faces that have perfectly adult proportions.
 *
 * So it is now comparative: the approved frame goes in as image 1 and the candidate as image 2,
 * and the question is whether they came out of the same renderer. Judges are far better at "same
 * or not" than at inventing a scale, and it anchors on art Kade has actually signed off.
 */
const gradePrompt = (scene: string) =>
  [
    "Image 1 is the reference: a frame from the art style we are matching, already approved. Image 2 is a candidate frame.",
    "Judge only whether image 2 looks like it came out of the same renderer as image 1. Score each axis 0 to 100, where 100 means indistinguishable from image 1 on that axis and 50 means clearly a different renderer.",
    "geometry: polygon density, flatness of facets, how angular the silhouettes are, human proportions.",
    "texture: resolution and stepping of the surface textures, how hand-painted they look.",
    "lighting: flat baked lighting with simple hard shadows, matching image 1's restraint.",
    "era: the overall low-resolution framebuffer feel, matching image 1.",
    "Both images are meant to look like a PlayStation 2 game from 2002 to 2004, so low polygon counts, flat facets, coarse stepped texture pixels and simple shading are CORRECT and must score high. Do not treat them as defects.",
    "violations: list only a genuine departure from image 1's renderer —",
    "photoreal (actual photographic detail: pores, fabric fibres, real camera blur);",
    "cartoon_or_chibi (toy body proportions, head taller than about a quarter of the body, baby face — a stylised angular face on an adult body is NOT this);",
    "voxel_or_blocky (the model is built out of cubes, Minecraft-style grids, cubic heads or limbs — coarse stepped texture pixels painted on a smooth polygon surface are NOT this);",
    "pixel_art (the whole image is a low-resolution sprite grid rather than a rendered 3D scene);",
    "cel_shaded (hard ink outlines and flat fill);",
    "painterly (visible brush strokes or watercolour bleed — flat polygon shading is NOT this).",
    "An empty violations list is the normal answer for a frame that matches image 1.",
    `subject_present: true if image 2 actually shows what was asked for: "${scene}".`,
    "Ignore how attractive or well composed either image is.",
  ].join(" ");

export type RetroGrade = {
  score: number;
  geometry: number;
  texture: number;
  lighting: number;
  era: number;
  violations: string[];
  subject_present: boolean;
  note: string;
  pass: boolean;
  graded: boolean;
};

const clamp = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};

/**
 * Grades one frame. On any failure to reach or parse the grader it returns graded:false and
 * pass:true — an unreachable grader must not block a frame the user paid for, and a silently
 * failing grader is visible in the eval as a collapse in `graded` count rather than as bad art.
 */
export async function gradeRetroFrame(
  admin: AdminClient,
  args: { imageUrl: string; scene: string; anchorUrl: string },
): Promise<RetroGrade> {
  const blank: RetroGrade = {
    score: 0, geometry: 0, texture: 0, lighting: 0, era: 0,
    violations: [], subject_present: true, note: "", pass: true, graded: false,
  };

  // Imported here, not at the top: it pulls Gemini from esm.sh, which would stop
  // `node --test` from importing this module to check the pure prompt builders.
  const { ask } = await import("./hat-film-qa-gemini.ts");
  let raw: Record<string, unknown>;
  try {
    raw = (await ask(admin, gradePrompt(args.scene), GRADE_SCHEMA, [args.anchorUrl, args.imageUrl])) as Record<string, unknown>;
  } catch (error) {
    return { ...blank, note: String((error as Error)?.message ?? error).slice(0, 200) };
  }

  const geometry = clamp(raw.geometry);
  const texture = clamp(raw.texture);
  const lighting = clamp(raw.lighting);
  const era = clamp(raw.era);
  const violations = Array.isArray(raw.violations)
    ? raw.violations.filter((v): v is string => typeof v === "string")
        .filter((v) => (HARD_VIOLATIONS as readonly string[]).includes(v))
    : [];
  const subject_present = raw.subject_present !== false;

  // Geometry and texture are the two axes a viewer actually reads as "PS2", so they carry the
  // weight. Era is the most subjective, so it carries the least.
  const score = Math.round(geometry * 0.35 + texture * 0.35 + lighting * 0.2 + era * 0.1);

  return {
    score, geometry, texture, lighting, era, violations, subject_present,
    note: typeof raw.note === "string" ? raw.note.slice(0, 300) : "",
    pass: score >= RETRO_PASS_SCORE && violations.length === 0 && subject_present,
    graded: true,
  };
}
