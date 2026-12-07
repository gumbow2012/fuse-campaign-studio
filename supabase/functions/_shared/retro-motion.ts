/**
 * Retro Engine — motion.
 *
 * A still only has to look PS2 once. A clip has to stay PS2 for every frame, and that is the
 * hard part: an image-to-video model treats the opening frame as a starting point to "improve"
 * from, so it re-lights the geometry, smooths the facets and adds photographic detail as the
 * shot progresses. We have watched exactly this happen before — Kling put the silver back on an
 * all-over print in motion after the still had it right (Spray Mafia, Campaign Director).
 *
 * Two defences, and the second is the one that matters:
 *
 *   1. HOLD — the prompt says in so many words that the look must not evolve, because the
 *      default behaviour of these models is to evolve it;
 *   2. a drift grade over the WHOLE clip, not the opening frame. The opening frame is our own
 *      graded still, so grading it again proves nothing. The question is always what the last
 *      second looks like.
 *
 * Camera moves are a fixed vocabulary rather than free text. A 2002 engine could not do a
 * handheld whip-pan with rack focus, and a user who asks for one gets a frame that reads as
 * modern footage of a game-looking set. Six moves cover what that hardware actually did.
 */
import { RETRO_WORLD_STYLE_ONLY, RETRO_WORLD_TEXT_ONLY } from "./retro-equip-graph.ts";
import { NEUTRAL_SETTING, stripBrands, stripConflicts } from "./retro-engine.ts";
import type { AdminClient } from "./supabase-admin.ts";

/** Named camera moves a PlayStation 2 game could actually perform. */
export const RETRO_MOTIONS = {
  /**
   * `fixed` ("locked off") WAS HERE AND WAS REMOVED on 2026-12-06. Do not re-add it without
   * reading this.
   *
   * It failed on four clips across two subjects and three rewordings, and it failed on content,
   * not on style — which for a product-shot business is the worse half:
   *   · on a character still it teleported the subject into an invented indoor locker room every
   *     single time, including with wording that spelled out "the subject stays exactly where
   *     they are standing ... nothing around them changes";
   *   · on an object still it held the location but mutated the product — a lowrider shot with
   *     its hood up finished the clip with the hood shut.
   *
   * The cause looks structural rather than fixable by prompting: "locked camera, subject idles"
   * on a standing full-body character reads to the model as a character-select or wardrobe
   * screen, and that is what it renders. Three promptings is enough; a fourth attempt at the
   * same lever is not debugging, it is hoping.
   *
   * It was also, until this commit, `DEFAULT_RETRO_MOTION` — so every caller that asked for a
   * clip WITHOUT naming a move got the one move known not to work. Removing it from the
   * vocabulary makes `isRetroMotion` reject a stale "fixed" with a clear error instead of
   * silently generating a broken clip, which is the behaviour we want.
   *
   * A locked-off move is still worth having. The way back in is a different mechanism — a
   * last-frame check against the opening frame with an automatic reroll, or an i2v model that
   * takes a motion-strength parameter — not a seventh rewording.
   */
  orbit: {
    label: "Slow orbit",
    text: "The camera orbits slowly and smoothly around the subject at a constant height and distance, the way a game's inspect camera circles a character.",
  },
  dolly_in: {
    label: "Push in",
    text: "The camera pushes slowly straight in toward the subject at a constant height, with no change of lens.",
  },
  pan: {
    label: "Pan across",
    text: "The camera pans slowly and evenly across the scene from a fixed position, like an establishing shot before a level begins.",
  },
  follow: {
    label: "Follow cam",
    text: "The camera trails the subject from behind at a fixed height and distance as they walk forward, holding them centred, like a third-person follow camera.",
  },
  crane: {
    label: "Crane up",
    text: "The camera rises slowly and steadily, keeping the subject in frame, like a camera lifting at the end of a cutscene.",
  },
} as const;
export type RetroMotion = keyof typeof RETRO_MOTIONS;
export const isRetroMotion = (v: unknown): v is RetroMotion =>
  typeof v === "string" && Object.hasOwn(RETRO_MOTIONS, v);
/**
 * Push-in, because the camera needs something to do. The removed `fixed` move taught us that
 * a still camera invites the model to invent a scene change to fill the time; a slow dolly gives
 * it a job. Push-in over orbit as the default because an orbit has to invent the back of the set,
 * and on a product shot that is a second chance to get the product wrong.
 */
export const DEFAULT_RETRO_MOTION: RetroMotion = "dolly_in";

/**
 * The anti-drift clause. Every sentence here exists because a motion model does the opposite
 * by default: it smooths, re-lights, adds grain and resolves detail over the length of a clip.
 */
const HOLD = [
  "Hold the rendering exactly as it appears in the opening frame for the entire clip.",
  "The polygon counts stay as low, the facets stay as flat, the texture pixels stay as coarse and the lighting stays as flat and baked as they are in that first frame.",
  "Add no photographic detail at any point: no skin pores, no fabric fibres, no lens blur, no depth of field, no lens flare, no film grain, no motion blur.",
  "Do not smooth, re-light, re-texture or sharpen the geometry as the shot progresses, and do not increase the apparent resolution.",
  "Animate at a steady low frame rate with simple rigid joint rotations, the way a 2002 game engine would.",
  "No cuts, no speed changes, no camera shake.",
  // Added after the first sweep: two clips from a character still both abandoned the street
  // corner they started on and invented the same interior locker room. A full-body figure on a
  // locked camera apparently reads to the model as a wardrobe screen. Nothing in HOLD forbade
  // moving house, because it was written to stop the look changing, not the place.
  "The location, time of day, weather, subject and wardrobe shown in the opening frame are the entire scene.",
  "Stay in that place for the whole clip: do not cut away, do not move indoors or outdoors, do not change the background, and do not replace or re-dress the subject.",
  // The lowrider that finished with its hood shut. Scene-lock wording covered people and
  // places but said nothing about the product, and on an object clip the product IS the
  // subject. Guard it here, where it costs nothing, as well as in the grader, which only
  // catches it after the clip is paid for.
  "If the subject is an object rather than a person, it must not change either: hold its exact colour, shape, logo, lettering, material and position, keep every part of it in the same state it is in at the start — open stays open, closed stays closed — and do not add or remove any item from the shot.",
].join(" ");

/* --------------------------------------------------------------- Poly 2.5 */

/**
 * Poly 2.5's reference clause.
 *
 * Not ANCHOR_IS_STYLE_ONLY (the still path's) and not ANCHOR_LOCATION_IS_NOT_THE_SCENE (the
 * template clip path's). Both of those end by saying the picture contains only what the prompt
 * describes, which is right when the ONLY reference is our anchor. On Poly 2.5 references
 * 2..N are the customer's own subjects and they are required to appear — so this version
 * excludes the anchor's content specifically, and admits everything after it.
 */
const POLY_REFERENCES = [
  "Reference image 1 is supplied only as an example of how to render: its polygon density, texture resolution, lighting and overall finish.",
  "Its character, face, clothing, pose, location, props and any wording on it are not part of this shot and must not appear anywhere in the clip.",
  "Every reference image after the first is the real subject matter: keep those subjects as they are and build the shot from them.",
].join(" ");

/**
 * Poly 2.5's anti-drift clause. Same job as HOLD, different anchor: HOLD is written for a clip
 * that starts from one graded still of ours ("as it appears in the opening frame"), which Poly
 * 2.5 has no equivalent of — it is reference-to-video, with no first frame we authored. So the
 * look is pinned to itself across the clip rather than to a frame.
 */
const POLY_HOLD = [
  "Hold that rendering for the whole clip: the polygon counts stay as low, the facets stay as flat, the texture pixels stay as coarse and the lighting stays as flat and baked in the last frame as in the first.",
  "Add no photographic detail at any point: no skin pores, no fabric fibres, no lens blur, no depth of field, no lens flare, no film grain, no motion blur.",
  "Do not smooth, re-light, re-texture or sharpen the geometry as the shot progresses, and do not increase the apparent resolution.",
  "Animate at a steady low frame rate with simple rigid joint rotations, the way a 2002 game engine would.",
  "No cuts, no speed changes, no camera shake.",
  "Hold the subject itself as well: keep its colour, shape, logo, lettering and material unchanged, keep every part of it in the state it starts in \u2014 open stays open, closed stays closed \u2014 and do not add or remove any item from the shot.",
].join(" ");

/**
 * ROOT CAUSE, found 2026-12-06 after measuring 8 text-to-video clips: 2 strong, 2 partial,
 * 4 outright misses (full Minecraft voxel, untextured grey mannequin, near-photoreal brick,
 * flat vector illustration). The reference path was fine in the same session.
 *
 * `POLY_REFERENCES` opens "Reference image 1 is supplied only as an example of how to
 * render" — and with no user references there IS no reference image 1. `generate-studio` only
 * fetches the style guide when the customer supplied references, so a bare prompt went to
 * `text-to-video` carrying three sentences about images that were never sent. The entire style
 * lock was a pointer to nothing, which left "low poly" doing all the work alone, and "low poly"
 * is satisfied by at least four different looks.
 *
 * So the text-only path needs the renderer described rather than pointed at. These are PS2
 * hardware traits, not adjectives, and the last two sentences name the four wrong looks the
 * measurement actually produced — the conflict strip removes those words from the *user's*
 * prompt but nothing ever told the model not to render them.
 */
const POLY_TEXT_ONLY_STYLE = [
  "There are no reference images. Render this as a real-time frame from a 2002 PlayStation 2 game, and build the look from the hardware's limits:",
  "low polygon counts with visible flat facets, so round forms are eight- or ten-sided and silhouettes are faceted rather than smooth;",
  "low-resolution textures that go blocky and soft up close, with visible seams where they wrap, and affine warping across large flat surfaces;",
  "colour banding and dithering from a limited palette; hard aliased edges with no anti-aliasing; lighting baked flat into the textures with no real-time shadows or specular highlights.",
  "Every surface carries a texture — this is a textured game render, not untextured geometry.",
  "It is not voxel or cube-built, not a flat-shaded vector illustration, not a smooth untextured mannequin, and not a modern photoreal render.",
].join(" ");

/**
 * Poly 2.5: free-prompt PS2 video. The user writes the shot, including the camera move, and
 * supplies up to 29 references of their own; we supply the style.
 *
 * Deliberately NOT buildRetroClipPrompt: that one appends a camera move from a fixed vocabulary,
 * which is correct for the template (we choose the shot) and wrong here (the user does).
 *
 * `hasReferences` must match what `generate-studio` actually sends. Passing the wrong value is
 * the bug above in reverse: describe images that are not there, or point at images and never
 * describe the look.
 */
export function buildPolyPrompt(userPrompt: string, opts: { hasReferences?: boolean } = {}) {
  const hasReferences = opts.hasReferences !== false;
  const { prompt: deconflicted, removed } = stripConflicts(userPrompt);
  /**
   * Brand names are stripped only on the bare-prompt path. With references the customer has
   * supplied their own product and is entitled to name their own brand — see `stripBrands`.
   */
  const { prompt, brands } = hasReferences
    ? { prompt: deconflicted, brands: [] as string[] }
    : stripBrands(deconflicted);
  const fallback = hasReferences
    ? "the subject from the reference images, turning slowly in place"
    : "a slow push in on the subject";
  const scene = prompt || fallback;
  // Same vacuum as the still path: name no place and the model furnishes one from the anchor.
  // Same as the still path: a conditional the model evaluates, not a regex gate.
  const setting = ` ${NEUTRAL_SETTING}`;
  /**
   * The world block changes too, not just the reference clause. RETRO_WORLD_STYLE_ONLY opens
   * "Recreate the rendering of reference image 1" and ends with two sentences about supplied
   * product photos — all describing images a bare prompt never sends.
   */
  const world = hasReferences ? RETRO_WORLD_STYLE_ONLY : RETRO_WORLD_TEXT_ONLY;
  const style = hasReferences ? POLY_REFERENCES : POLY_TEXT_ONLY_STYLE;
  // NEUTRAL_SETTING also names reference image 1; harmless with one, a dangling pointer without.
  const setting2 = hasReferences
    ? setting
    : setting.replace(" and do not borrow the one in reference image 1", "");
  return {
    prompt: `${world} ${style} Render this shot: ${scene}.${setting2} ${POLY_HOLD}`,
    removed,
    brands,
    scene,
  };
}

export function buildRetroClipPrompt(scene: string, motion: RetroMotion) {
  /**
   * RETRO_WORLD_STYLE_ONLY, not RETRO_WORLD. The full style lock ends with "Keep the room of
   * reference image 1: a dark blue-gray backstage dressing room ... grey low-poly lockers",
   * which is correct for the Outfit Equip template and catastrophic here: it is an instruction
   * to relocate the user's scene into a locker room, and that is exactly what every clip did.
   * The still path survives it only because ANCHOR_IS_STYLE_ONLY contradicts it immediately
   * afterwards. Verified by clip on 2026-12-06.
   */
  return `${RETRO_WORLD_STYLE_ONLY} ${ANCHOR_LOCATION_IS_NOT_THE_SCENE} ${RETRO_MOTIONS[motion].text} ${HOLD} The scene is: ${scene}.`;
}

/* ------------------------------------------------------------------- grading */

/** Seconds of clip we will pay for per attempt. Short on purpose: drift shows up early. */
export const RETRO_CLIP_SECONDS = 5;
/** Rerolls per clip. A clip costs 20x an image, so this is a budget decision first. */
export const RETRO_MAX_CLIP_REROLLS = 1;

const CLIP_SCHEMA = {
  type: "object",
  properties: {
    worst_geometry: { type: "integer" },
    worst_texture: { type: "integer" },
    worst_lighting: { type: "integer" },
    drifts: { type: "boolean" },
    final_moment_description: { type: "string" },
    scene_preserved: { type: "boolean" },
    scene_change_description: { type: "string" },
    drift_description: { type: "string" },
    drift_starts_at_fraction: { type: "number" },
    violations: { type: "array", items: { type: "string" } },
    motion_is_correct: { type: "boolean" },
    note: { type: "string" },
  },
  required: ["final_moment_description", "worst_geometry", "worst_texture", "worst_lighting", "drifts", "scene_preserved", "violations", "motion_is_correct"],
} as const;

/**
 * Scores the clip's WORST moment, not its average. An average rewards a clip that is perfect
 * for four seconds and photoreal for one, which is precisely the failure we are hunting.
 *
 * `scene_preserved` carries the object case as well as the person case, rather than getting its
 * own boolean. On an object clip (a hat on a ledge, a chain on a counter) the setting can be
 * untouched while the product itself mutates — crown shape, logo, link count — and the original
 * wording ("the same subject, the same clothing") read that as preserved. It is the same failure
 * as re-dressing a model, so it belongs in the same field; `scene_change_description` already
 * carries the sentence that says which it was. A separate flag only earns its keep once somebody
 * is counting the two causes apart, and nobody is.
 */
/**
 * Belt and braces alongside dropping the room sentence: say positively where the scene comes
 * from, rather than only removing the instruction that said otherwise. The opening frame is
 * our own graded still, so it is the authoritative description of the place.
 */
const ANCHOR_LOCATION_IS_NOT_THE_SCENE =
  "The first reference image shows only how to render — its polygon density, texture resolution and lighting. " +
  "Its location, room, props, character and any wording on it are not part of this scene and must not appear. " +
  "The place, time of day and weather of this clip are the ones in the opening frame, image 2, and nothing else.";

/**
 * `hasOpening` is not cosmetic. The media array is [anchor, opening, clip] when an opening frame
 * exists and [anchor, clip] when it does not — so with no opening frame, "image 2" IS THE VIDEO.
 * The old wording said "Image 2 is the exact frame the clip was generated FROM" unconditionally,
 * which pointed scene_preserved at the clip itself: it compared the ending to the ending and
 * answered true every time. The check did not fail, it silently stopped existing.
 *
 * That is the same dangling-pointer bug as the Poly text-to-video prompt (describing a reference
 * image that was never sent), now on the grading side. Both have the same shape: a prompt written
 * for the rich case, reused for the sparse one without re-reading what the model can actually see.
 *
 * Text-to-video has no opening frame by construction, so there scene_preserved is judged against
 * the REQUESTED SCENE instead, which is the only ground truth that exists for it.
 */
/** Exported for tests only: the no-opening branch is a silent failure, so it needs a guard. */
export const clipPrompt = (scene: string, motion: RetroMotion | null, hasOpening: boolean) =>
  [
    hasOpening
      ? "Image 1 is a reference still for the art style. Image 2 is the exact frame the clip was generated FROM — its opening frame. The video is the resulting clip."
      : "Image 1 is a reference still for the art style. The video is the clip being judged. There is no opening-frame image: do not refer to one, and judge the clip only against image 1 and the requested scene below.",
    "Watch the clip all the way to its end.",
    "final_moment_description: first, before judging anything, describe what is on screen in the LAST second of the clip — the location, whether it is indoors or outdoors, the time of day, and what the subject is doing and wearing. Describe the end of the clip, not the beginning. Answer this field first.",
    "Score the clip's WORST moment on each axis, 0 to 100, where 100 means that moment is indistinguishable from image 1 on that axis and 50 means a clearly different renderer. Score the worst moment, not the average.",
    "worst_geometry: polygon density, flatness of facets, angularity of silhouettes, human proportions.",
    "worst_texture: resolution and stepping of the surface textures.",
    "worst_lighting: flat baked lighting with simple hard shadows.",
    "Low polygon counts, flat facets, coarse stepped texture pixels and simple flat shading are CORRECT here and must score high — both the still and the clip are meant to look like a PlayStation 2 game from 2002 to 2004.",
    hasOpening
      ? "scene_preserved: compare what you just described in final_moment_description against image 2, the opening frame. True only if the clip ends in the same place, the same subject, the same clothing and the same time of day and weather. False if the clip moves to a different location, goes indoors or outdoors, swaps the background, changes the lighting conditions of the world, or replaces or re-dresses the subject. If the subject is an object rather than a person, this also covers the object itself: false if its colour, shape, logo, lettering, material or the number of items present is different at the end than in image 2, even when the setting is untouched. Camera movement around a scene is not a scene change; arriving somewhere else is."
      : "scene_preserved: compare what you just described in final_moment_description against the requested scene quoted below, and against how the clip itself opens. True only if the clip still shows that scene at the end — the same place, the same subject, the same time of day and weather it established. False if it arrives somewhere else, swaps the background, goes indoors or outdoors, or replaces or re-dresses the subject partway through. If the subject is an object, false if its colour, shape, lettering or the number of items present changes during the clip. Camera movement around a scene is not a scene change; arriving somewhere else is.",
    "scene_change_description: if scene_preserved is false, say in one sentence where it started and where it ended up.",
    // OCCURRENCE 11, found by running the grader instead of trusting it. Fixing scene_preserved
    // above left this line still saying "than the opening frame" unconditionally — so on the
    // no-opening branch, half the definition of drift pointed at an image the judge was never
    // given. Measured 2026-12-07: across 16 Studio clips graded on that branch, `drifts` came
    // back false 16 times, including on 8 clips hand-observed to smooth into a modern render in
    // their last second. A test whose "Poorer" half is unresolvable does not report Poorer.
    //
    // The clip always contains its own first second, so the comparison is now anchored to that
    // instead: self-contained, and true on both branches.
    "drifts: compare the LAST second of the clip against its FIRST second. True if the rendering changes character between them IN EITHER DIRECTION. Richer: smoother, better lit, more detailed, more photographic at the end than at the start. Poorer: surface textures dropping away to untextured flat-shaded polygons, detail disappearing, the picture becoming simpler or more abstract at the end than at the start. Either is drift. A clip whose last second renders the same way as its first second is false, however stylised it is.",
    hasOpening
      ? "When judging drifts you may also compare against image 2, the opening frame, which is the look the clip was supposed to hold."
      : "You have no opening-frame image for this clip, so judge drifts from the clip itself: its own first second is the look it was supposed to hold.",
    "drift_starts_at_fraction: if drifts is true, roughly how far into the clip the change becomes visible, from 0 at the start to 1 at the end.",
    "drift_description: if drifts is true, what changed, in one sentence.",
    "violations: list only a genuine departure from image 1's renderer at any point in the clip —",
    "photoreal (actual photographic detail: pores, fabric fibres, real camera blur);",
    "cartoon_or_chibi (toy body proportions, baby face — a stylised angular face on an adult body is NOT this);",
    "voxel_or_blocky (the model is built out of cubes — coarse stepped texture pixels on a smooth polygon surface are NOT this);",
    "pixel_art, cel_shaded, painterly.",
    "An empty violations list is the normal answer for a clip that holds the style.",
    // No motion means the caller never specified a camera move from our vocabulary — the Studio's
    // Poly path, where the user writes their own move inside the prompt. Asking "did the camera do
    // X" with no X is the same dangling pointer again, so the question is simply not asked and the
    // field reports true. It is not part of `pass` either way.
    motion
      ? `motion_is_correct: true if the camera does what was asked: "${RETRO_MOTIONS[motion].text}"`
      : "motion_is_correct: answer true. No specific camera move was requested, so there is nothing to check.",
    `The scene was meant to show: "${scene}".`,
  ].join(" ");

export type RetroClipGrade = {
  score: number;
  worst_geometry: number;
  worst_texture: number;
  worst_lighting: number;
  drifts: boolean;
  final_moment_description: string;
  scene_preserved: boolean;
  scene_change_description: string;
  drift_description: string;
  drift_starts_at_fraction: number | null;
  violations: string[];
  motion_is_correct: boolean;
  note: string;
  pass: boolean;
  graded: boolean;
};

const clamp = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};

/**
 * Fails open (graded:false, pass:true) for the same reason the still grader does: an
 * unreachable grader must not throw away a clip the user already paid for.
 */
export async function gradeRetroClip(
  admin: AdminClient,
  args: { clipUrl: string; anchorUrl: string; openingUrl?: string; scene: string; motion: RetroMotion | null; passScore: number },
): Promise<RetroClipGrade> {
  const blank: RetroClipGrade = {
    score: 0, worst_geometry: 0, worst_texture: 0, worst_lighting: 0,
    drifts: false, final_moment_description: "", scene_preserved: true, scene_change_description: "",
    drift_description: "", drift_starts_at_fraction: null,
    violations: [], motion_is_correct: true, note: "", pass: true, graded: false,
  };

  // Imported here, not at the top: it pulls Gemini from esm.sh, which would stop
  // `node --test` from importing this module to check the pure prompt builders.
  const { ask } = await import("./hat-film-qa-gemini.ts");
  let raw: Record<string, unknown>;
  try {
    // The opening frame goes in as its own image. Asking the judge to recall frame 1 from inside
    // the video did not work: it passed two clips that began on a street corner at dusk and ended
    // in an invented indoor locker room, reporting scene_preserved true both times.
    const media = args.openingUrl
      ? [args.anchorUrl, args.openingUrl, args.clipUrl]
      : [args.anchorUrl, args.clipUrl];
    raw = (await ask(admin, clipPrompt(args.scene, args.motion, Boolean(args.openingUrl)), CLIP_SCHEMA, media)) as Record<string, unknown>;
  } catch (error) {
    return { ...blank, note: String((error as Error)?.message ?? error).slice(0, 200) };
  }

  const worst_geometry = clamp(raw.worst_geometry);
  const worst_texture = clamp(raw.worst_texture);
  const worst_lighting = clamp(raw.worst_lighting);
  const violations = Array.isArray(raw.violations)
    ? raw.violations.filter((v): v is string => typeof v === "string")
    : [];
  const drifts = raw.drifts === true;
  const scene_preserved = raw.scene_preserved !== false;
  // No `era` axis: a clip's period feel is carried by the still it started from, which was
  // already graded on it. Re-weighted across the three axes that can actually degrade in motion.
  const score = Math.round(worst_geometry * 0.4 + worst_texture * 0.4 + worst_lighting * 0.2);
  const fraction = Number(raw.drift_starts_at_fraction);

  return {
    score, worst_geometry, worst_texture, worst_lighting, drifts, scene_preserved,
    final_moment_description: typeof raw.final_moment_description === "string" ? raw.final_moment_description.slice(0, 400) : "",
    scene_change_description: typeof raw.scene_change_description === "string" ? raw.scene_change_description.slice(0, 300) : "",
    drift_description: typeof raw.drift_description === "string" ? raw.drift_description.slice(0, 300) : "",
    drift_starts_at_fraction: Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : null,
    violations,
    motion_is_correct: raw.motion_is_correct !== false,
    note: typeof raw.note === "string" ? raw.note.slice(0, 300) : "",
    // Scene loss and drift each fail the clip on their own, whatever the worst-moment score.
    // The first sweep scored a clip 60/PASS that began on a street corner at dusk and ended in
    // an invented indoor locker room: every axis looked fine because every axis was measuring
    // the wrong thing. A clip that starts right and ends somewhere else is a failure.
    // motion_is_correct is reported but deliberately NOT part of pass. It is the flakiest field
    // we have — the same clip graded twice returned both true and false for a pan — and every
    // reroll it would trigger costs $1.51. Surface it to the person and let them decide, rather
    // than spending real money on a noisy signal.
    pass: score >= args.passScore && violations.length === 0 && !drifts && scene_preserved,
    graded: true,
  };
}
