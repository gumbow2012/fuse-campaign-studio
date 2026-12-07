/**
 * Retro Engine clips are QUEUED, never rendered inline. This file exists to stop one specific
 * regression coming back, because it already cost money twice.
 *
 * History: `runRetroEngineClip` submitted a Seedance clip and then waited for it. A Supabase
 * edge function is killed at 150 seconds and a five second clip takes longer, so four of a six
 * clip sweep died after the work had been submitted and billed. It was replaced by
 * submit-then-poll (clip_submit / clip_poll) — but the inline helper was left exported in
 * fal.ts, and retro-engine's own default motion path still CALLED it without importing it. That
 * threw ReferenceError for every caller that asked for motion, after the still had already been
 * generated, graded and billed. It was like that from the Retro Engine's first commit and only
 * surfaced when `deno check` on that file was made to run clean.
 *
 * These are source assertions rather than behavioural ones on purpose: the failure mode is "a
 * tempting shape comes back", and the thing worth locking is that it is absent.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const FAL = readFileSync(new URL("../../supabase/functions/_shared/fal.ts", import.meta.url), "utf8");
const ENGINE = readFileSync(new URL("../../supabase/functions/retro-engine/index.ts", import.meta.url), "utf8");

/** Comments talk ABOUT the deleted helper on purpose; only real code counts. */
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const FAL_CODE = stripComments(FAL);
const ENGINE_CODE = stripComments(ENGINE);

test("fal.ts exports no inline clip renderer", () => {
  assert.doesNotMatch(
    FAL_CODE,
    /export\s+async\s+function\s+run\w*Clip\b/,
    "an exported helper that bills a video and then dies at the 150s wall clock is a trap; queue it instead",
  );
});

test("fal.ts never waits inline on a video render", () => {
  // Inline waiting is fine for an image — two image endpoints legitimately use fal.subscribe.
  // It is never fine for video, so no fal.subscribe may name a video endpoint or video model.
  for (const match of FAL_CODE.matchAll(/fal\.subscribe\(\s*([^,]+?)\s*,/g)) {
    const target = match[1];
    assert.doesNotMatch(
      target,
      /VIDEO|CLIP|video|clip/,
      `fal.subscribe(${target}) waits for the render; a video render outlives the edge function`,
    );
  }
});

test("retro-engine queues its clip and hands back a request id", () => {
  // The call site that was broken: it must use the submit helper, which IS imported.
  assert.match(ENGINE_CODE, /await submitRetroEngineClip\(/);
  assert.doesNotMatch(
    ENGINE_CODE,
    /\brun\w*Clip\(/,
    "retro-engine must not call an inline clip renderer",
  );
  // And the response must keep promising a queued clip, not a finished one. A future edit that
  // goes back to returning a real url here is the regression, so pin the queued contract.
  assert.match(ENGINE_CODE, /clip_request_id:\s*clipRequestId/);
  assert.match(ENGINE_CODE, /status:\s*"queued"/);
});

test("every fal.ts helper retro-engine calls is actually imported", () => {
  // The original defect in one assertion: a name in scope nowhere, called anyway. Scoped to the
  // fal.ts import list, which is where the broken name came from.
  // [^}] not [\s\S], or the non-greedy match starts at an EARLIER `import {` and swallows the
  // blocks in between — which is exactly how this test first failed on a name that was imported.
  const importBlock = ENGINE.match(/import\s*\{([^}]*)\}\s*from\s*"\.\.\/_shared\/fal\.ts";/);
  assert.ok(importBlock, "retro-engine should import from _shared/fal.ts");
  const imported = new Set(
    importBlock[1].split(",").map((name) => name.replace(/^\s*type\s+/, "").trim()).filter(Boolean),
  );
  const falExports = new Set(
    [...FAL_CODE.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)].map((m) => m[1]),
  );

  // Anything retro-engine calls that fal.ts exports must be in its own import list.
  for (const match of ENGINE_CODE.matchAll(/\b([a-z]\w+)\(/g)) {
    const name = match[1];
    if (!falExports.has(name)) continue;
    assert.ok(imported.has(name), `retro-engine calls ${name}() but does not import it from fal.ts`);
  }
});
