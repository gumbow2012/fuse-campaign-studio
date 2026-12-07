/**
 * Retro Engine — POST a prompt, get a graded PS2 frame, and optionally a graded clip from it.
 *
 * Generates, grades, and rerolls a failing result before replying, so the caller only ever sees
 * something that passed (or the best of the attempts, clearly marked). Every attempt comes back
 * in `attempts` so the eval harness can measure first-pass rate, which is the real product
 * metric — "passed after two rerolls" is a cost, not a success.
 *
 * Video is opt-in via `motion`. That is deliberate: a clip costs roughly twenty times a still,
 * so it is never a side effect of asking for a picture.
 *
 * Access is the lab runner code only. This is not public: there is no credit charge wired up
 * yet, so an open endpoint would bill generations to the FUSE fal account with no meter.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import {
  corsHeaders, createAdminClient, errorMessage, hasValidRetroSeedCode, json,
} from "../_shared/supabase-admin.ts";
import {
  getFalQueueResult, getFalQueueStatus, listFalRequests, RETRO_CLIP_ENDPOINT,
  RETRO_LORA_DEFAULT_SCALE, RETRO_LORA_TRAINER_ENDPOINT, retroClipUrlFrom, retroLoraWeightsFrom, runRetroEngineImage,
  runRetroLoraImage, submitRetroEngineClip, submitRetroLoraTraining,
} from "../_shared/fal.ts";
import { getRetroEquipStyleGuide } from "../_shared/retro-equip-guide.ts";
import { pickRetroAnchor } from "../_shared/retro-anchors.ts";
import {
  buildRetroPrompt, gradeRetroFrame, isRetroAspect, RETRO_MAX_REROLLS, RETRO_PASS_SCORE,
  RETRO_SIZES, type RetroGrade,
} from "../_shared/retro-engine.ts";
import {
  buildRetroClipPrompt, DEFAULT_RETRO_MOTION, gradeRetroClip, isRetroMotion,
  RETRO_CLIP_SECONDS, RETRO_MAX_CLIP_REROLLS, type RetroClipGrade,
} from "../_shared/retro-motion.ts";

type Attempt = { url: string; requestId: string | null; grade: RetroGrade };

/** Stand-in grade for a still the caller vouched for; nothing was scored, so nothing is claimed. */
const BLANK_GRADE: RetroGrade = {
  score: 0, geometry: 0, texture: 0, lighting: 0, era: 0,
  violations: [], subject_present: true, note: "", pass: false, graded: false,
};
type ClipAttempt = { url: string; grade: RetroClipGrade; costUsd: number };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  try {
    if (!hasValidRetroSeedCode(req)) throw new Error("Not authorised");
    const admin = createAdminClient();

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const userPrompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    // Training operates on a zip of frames, not on words, so it is the one action with no prompt.
    const needsPrompt = body.action !== "lora_train_submit" && body.action !== "lora_train_poll";
    if (!userPrompt && needsPrompt) throw new Error("prompt is required");

    // The grader always compares against the stored style guide, whatever the generator was
    // shown. Score it against the anchor it was given and the measurement becomes circular —
    // "does this look like the picture we told it to look like" always answers yes.
    const styleGuideUrl = await getRetroEquipStyleGuide(admin);
    // `anchor_pool: false` forces the old single-anchor behaviour. It exists so the variety
    // claim can be measured as an A/B on one deploy rather than argued about.
    const generatorAnchorUrl = body.anchor_pool === false
      ? styleGuideUrl
      : pickRetroAnchor(userPrompt, styleGuideUrl).url;

    // --- clip queue actions -------------------------------------------------------------
    // Video cannot be done inline: a five second clip outlives the edge function's 150s wall
    // clock, and a function killed mid-render still leaves fal generating and billing it.

    if (body.action === "clip_submit") {
      const stillUrl = typeof body.still_url === "string" ? body.still_url : "";
      if (!stillUrl.startsWith("http")) throw new Error("clip_submit needs a still_url");
      if (!isRetroMotion(body.motion)) throw new Error("clip_submit needs a known motion");
      const seconds = Math.max(3, Math.min(10, Number(body.seconds ?? RETRO_CLIP_SECONDS)));
      const resolution = body.resolution === "720p" || body.resolution === "1080p" ? body.resolution : "480p";
      const { requestId, estimatedCostUsd } = await submitRetroEngineClip({
        prompt: buildRetroClipPrompt(buildRetroPrompt(userPrompt).scene, body.motion),
        imageUrl: stillUrl, seconds, resolution,
      });
      return json({ clip_request_id: requestId, estimated_cost_usd: estimatedCostUsd, motion: body.motion, seconds, resolution });
    }

    if (body.action === "clip_poll") {
      const requestId = typeof body.clip_request_id === "string" ? body.clip_request_id : "";
      if (!requestId) throw new Error("clip_poll needs a clip_request_id");
      const status = await getFalQueueStatus(RETRO_CLIP_ENDPOINT, requestId);
      if (status !== "COMPLETED") return json({ clip_request_id: requestId, status });
      const url = retroClipUrlFrom(await getFalQueueResult(RETRO_CLIP_ENDPOINT, requestId));
      if (!url) return json({ clip_request_id: requestId, status, error: "completed with no video" });
      const motion = isRetroMotion(body.motion) ? body.motion : DEFAULT_RETRO_MOTION;
      const grade = await gradeRetroClip(admin, {
        clipUrl: url, anchorUrl: styleGuideUrl, scene: buildRetroPrompt(userPrompt).scene,
        openingUrl: typeof body.still_url === "string" ? body.still_url : undefined,
        motion, passScore: RETRO_PASS_SCORE,
      });
      return json({ clip_request_id: requestId, status, url, motion, grade, passed: grade.pass });
    }

    /**
     * Grades a clip we already have a URL for, instead of one this function submitted.
     *
     * Added 2026-12-07 to check the grader against clips whose correct answer is independently
     * known — the eight Poly clips hand-graded during the 2026-12-06 measurement run. Without
     * it the grader could only ever be exercised by spending $2.37 on a fresh clip, which is a
     * poor way to test a judge.
     *
     * Behind the same seed code as clip_submit, and strictly less powerful than it: this spends
     * one Gemini call and never touches a video provider, so it cannot bill anybody. Pass
     * `motion` only if a move from our vocabulary was actually asked for; omit it (as Studio
     * Poly does) and the camera question is dropped rather than graded against a default. Omit
     * `still_url` and scene_preserved is judged against the scene instead of an opening frame.
     */
    if (body.action === "grade_url") {
      const clipUrl = typeof body.clip_url === "string" ? body.clip_url.trim() : "";
      if (!clipUrl) throw new Error("grade_url needs a clip_url");
      const scene = typeof body.scene === "string" && body.scene.trim()
        ? body.scene.trim()
        : buildRetroPrompt(userPrompt).scene;
      const grade = await gradeRetroClip(admin, {
        clipUrl,
        anchorUrl: styleGuideUrl,
        scene,
        openingUrl: typeof body.still_url === "string" ? body.still_url : undefined,
        motion: isRetroMotion(body.motion) ? body.motion : null,
        passScore: RETRO_PASS_SCORE,
      });
      return json({ clip_url: clipUrl, scene, grade, passed: grade.pass });
    }

    // Finds work that was paid for but lost when its caller died. Not a routine path.
    if (body.action === "clip_list") {
      const items = await listFalRequests(RETRO_CLIP_ENDPOINT);
      return json({ count: items.length, items: items.slice(0, 40) });
    }

    // --- LoRA actions -------------------------------------------------------------------
    // The alternative route to the same look: a trained weight instead of a prompt plus an
    // anchor frame. Kept behind the same seed code and deliberately separate from the live
    // generate-studio path, so nothing a customer touches changes until the look is measured.

    if (body.action === "lora_train_submit") {
      const zipUrl = typeof body.zip_url === "string" ? body.zip_url : "";
      const triggerWord = typeof body.trigger_word === "string" && body.trigger_word.trim()
        ? body.trigger_word.trim()
        : "ps2rtr";
      const run = await submitRetroLoraTraining({
        zipUrl, triggerWord, steps: Number(body.steps ?? 1000),
      });
      return json({ ...run, trigger_word: triggerWord, endpoint: RETRO_LORA_TRAINER_ENDPOINT });
    }

    if (body.action === "lora_train_poll") {
      const requestId = typeof body.train_request_id === "string" ? body.train_request_id : "";
      if (!requestId) throw new Error("lora_train_poll needs a train_request_id");
      const status = await getFalQueueStatus(RETRO_LORA_TRAINER_ENDPOINT, requestId);
      if (status !== "COMPLETED") return json({ train_request_id: requestId, status });
      const result = await getFalQueueResult(RETRO_LORA_TRAINER_ENDPOINT, requestId);
      const weightsUrl = retroLoraWeightsFrom(result);
      return json({ train_request_id: requestId, status, weights_url: weightsUrl, result });
    }

    // Generate through the trained weight and grade it on the SAME rubric as the prompt path,
    // against the SAME anchor. That is the only comparison that settles whether to switch: a
    // LoRA judged by a kinder scale would look better on paper and worse on screen.
    if (body.action === "lora_generate") {
      const weightsUrl = typeof body.weights_url === "string" ? body.weights_url : "";
      const loraAspect = isRetroAspect(body.aspect_ratio) ? body.aspect_ratio : "9:16";
      const loraSize = RETRO_SIZES[loraAspect];
      const triggerWord = typeof body.trigger_word === "string" && body.trigger_word.trim()
        ? body.trigger_word.trim()
        : "ps2rtr";
      // No RETRO_WORLD block and no anchor: if the weight needs the paragraph too, it did not
      // learn the style and that is the finding.
      const image = await runRetroLoraImage({
        prompt: `${triggerWord}. ${userPrompt}`,
        loraUrl: weightsUrl,
        scale: Number(body.lora_scale ?? RETRO_LORA_DEFAULT_SCALE),
        size: loraSize,
      });
      const grade = await gradeRetroFrame(admin, {
        imageUrl: image.url, scene: userPrompt, anchorUrl: styleGuideUrl,
      });
      return json({
        lora: true, url: image.url, grade, passed: grade.pass,
        aspect_ratio: loraAspect, cost_usd: image.estimatedCostUsd, scene: userPrompt,
      });
    }

    // Grade-only: score existing media without generating any. This is how both rubrics get
    // calibrated against art we have already approved — a grader that fails our own best work
    // is a broken grader, and finding that out costs nothing this way.
    if (typeof body.grade_url === "string" && body.grade_url.startsWith("http")) {
      const motion = isRetroMotion(body.motion) ? body.motion : DEFAULT_RETRO_MOTION;
      const grade = body.grade_is_clip === true
        ? await gradeRetroClip(admin, {
            clipUrl: body.grade_url, anchorUrl: styleGuideUrl, scene: userPrompt, motion,
            openingUrl: typeof body.still_url === "string" ? body.still_url : undefined,
            passScore: RETRO_PASS_SCORE,
          })
        : await gradeRetroFrame(admin, {
            imageUrl: body.grade_url, scene: userPrompt, anchorUrl: styleGuideUrl,
          });
      return json({ grade_only: true, grade });
    }

    const aspect = isRetroAspect(body.aspect_ratio) ? body.aspect_ratio : "9:16";
    const size = RETRO_SIZES[aspect];
    // Rerolls are paid generations: let a caller lower the cap, never raise it.
    const maxRerolls = Math.max(0, Math.min(RETRO_MAX_REROLLS, Number(body.max_rerolls ?? RETRO_MAX_REROLLS)));
    const references = Array.isArray(body.reference_urls)
      ? body.reference_urls.filter((u): u is string => typeof u === "string" && u.startsWith("http")).slice(0, 4)
      : [];

    // `keep_anchor_room: true` restores the pre-fix prompt, so the A/B that justified dropping
    // the anchor's dressing room from free prompts can be re-run on a single deploy.
    const { prompt, removed, brands, scene } = buildRetroPrompt(userPrompt, {
      reserveHud: body.reserve_hud === true,
      keepAnchorRoom: body.keep_anchor_room === true,
    });

    // An already-graded still can be handed straight to the motion stage. Two reasons, both
    // practical: generating and grading a still, then generating and grading a five second clip
    // in one request runs close to the edge function's wall clock, and a clip retry should not
    // re-pay for a frame that already passed. It also makes a motion comparison honest — same
    // frame, different move, nothing else changing.
    const supplied = typeof body.still_url === "string" && body.still_url.startsWith("http")
      ? body.still_url
      : null;

    const attempts: Attempt[] = [];
    for (let i = 0; i <= maxRerolls && !supplied; i++) {
      const { url, requestId } = await runRetroEngineImage({ prompt, styleGuideUrl: generatorAnchorUrl, referenceUrls: references, size });
      const grade = await gradeRetroFrame(admin, { imageUrl: url, scene, anchorUrl: styleGuideUrl });
      attempts.push({ url, requestId, grade });
      if (grade.pass) break;
    }

    // Best-of, so a caller never gets the worst frame just because it was last.
    const best = supplied
      ? { url: supplied, requestId: null, grade: { ...BLANK_GRADE, pass: true, note: "supplied" } as RetroGrade }
      : attempts.reduce((a, b) => (b.grade.score > a.grade.score ? b : a));

    const still = {
      url: best.url,
      passed: best.grade.pass,
      grade: best.grade,
      first_pass: attempts[0]?.grade.pass ?? null,
      attempts: attempts.map((a) => ({ url: a.url, score: a.grade.score, pass: a.grade.pass, violations: a.grade.violations })),
      images_billed: attempts.length,
      aspect_ratio: aspect,
      scene,
      stripped_conflicts: removed,
      // Reported because brand stripping is otherwise invisible: a prompt naming a brand comes
      // back looking identical to one that never did, and the only way to tell was to grep the
      // deployed bundle. If a customer ever says their own brand name vanished, this is the field
      // that answers it.
      stripped_brands: brands,
    };

    if (!isRetroMotion(body.motion)) return json(still);

    // A clip built on a failed still inherits its problems and costs twenty times as much to
    // find that out, so the still has to pass first.
    if (!best.grade.pass) {
      return json({ ...still, clip: null, clip_skipped: "opening frame did not pass the style gate" });
    }

    const motion = body.motion;
    const seconds = Math.max(3, Math.min(10, Number(body.seconds ?? RETRO_CLIP_SECONDS)));
    const resolution = body.resolution === "720p" || body.resolution === "1080p" ? body.resolution : "480p";
    const maxClipRerolls = Math.max(0, Math.min(RETRO_MAX_CLIP_REROLLS, Number(body.max_clip_rerolls ?? RETRO_MAX_CLIP_REROLLS)));
    const clipPrompt = buildRetroClipPrompt(scene, motion);

    const clips: ClipAttempt[] = [];
    for (let i = 0; i <= maxClipRerolls; i++) {
      const { url, estimatedCostUsd } = await runRetroEngineClip({
        prompt: clipPrompt, imageUrl: best.url, seconds, resolution,
      });
      const grade = await gradeRetroClip(admin, {
        clipUrl: url, anchorUrl: styleGuideUrl, openingUrl: best.url, scene, motion,
        passScore: RETRO_PASS_SCORE,
      });
      clips.push({ url, grade, costUsd: estimatedCostUsd });
      if (grade.pass) break;
    }
    const bestClip = clips.reduce((a, b) => (b.grade.score > a.grade.score ? b : a));

    return json({
      ...still,
      clip: {
        url: bestClip.url,
        passed: bestClip.grade.pass,
        grade: bestClip.grade,
        first_pass: clips[0].grade.pass,
        motion,
        seconds,
        resolution,
        clips_billed: clips.length,
        cost_usd: Number(clips.reduce((sum, c) => sum + c.costUsd, 0).toFixed(4)),
      },
    });
  } catch (error) {
    return json({ error: errorMessage(error) }, 400);
  }
});
