# Retro Engine + Poly 2.5 — what's left, in order

Written 2026-12-06 after the second measurement round (10 stills, 8 clips, ~$6).
Everything in "Shipped" is live and verified. Everything below it is not started.

---

## Shipped and verified

| Thing | State |
|---|---|
| Retro PS2 stills | Live, `/app/lab/retro` + Studio model picker. 90/90 benchmark, then 10/10 this round. |
| Poly 2.5 video | Live under FUSE ORIGINALS. Both code paths run. Reference path holds style; **text-to-video does not — see 4.** |
| Retro Outfit Equip | Live, `Approved`, cover art set, returns from public template search. |
| MCP | `reference_image_urls` + `model_label` deployed and committed to main. |
| `verify_jwt` | `retro-engine` declared in `config.toml`; survived a bulk redeploy (probe = 400, not 401). |

---

## 1. The person vacuum — one sentence, $0.55 to test

**This is the first thing to do and it is much cheaper than I said this morning.**

I reported that the anchor's character leaks into every still with a person in it, that prompt
edits could not reach it, and that it needed a new anchor frame. The second round shows that
is wrong in an important way:

| Prompt | Person described? | Result |
|---|---|---|
| "an old man with a grey beard feeding pigeons" | yes | elderly man, flat cap — **prompt wins** |
| "a bald security guard outside a corner store" | yes | bald, heavyset — **prompt wins** |
| "a teenage girl with long braids skating" | yes | braids — **prompt wins** |
| "a woman in a red tracksuit jogging" | no (only "woman") | right clothes, **anchor's hair** |
| "a supreme box logo tee" | no person asked for | **anchor character appeared whole** |

So the prompt beats the anchor whenever the prompt actually says something. The leak is not
"the anchor overpowers us" — it is the **same vacuum bug as the dressing room** (occurrences 7
and 8): an attribute the prompt leaves blank gets filled from the only example in view.

That means the fix has the same shape as the one that already works, and it is one sentence in
`ANCHOR_IS_STYLE_ONLY` (`_shared/retro-engine.ts`):

```
Any person here is invented fresh for this scene: where the scene does not give their face,
hair, build or age, choose ones unlike the reference image's.
```

**Unconditional on purpose — no detector.** The occurrence-8 lesson was that a heuristic
detecting the *absence* of something over-fires and contradicts the user's own prompt. This
sentence needs no gate: when the scene is specific the specification already wins (three cases
above prove it), so the sentence costs nothing; when the scene is vague it pushes away from
the anchor. Nothing to mis-detect.

Test: re-run the same 10 prompts, ~$0.55. Pass = the tracksuit woman and the Supreme tee no
longer wear the anchor's hair.

**Only if that fails** is a new person-free anchor frame worth building (half a day + ~$4 to
re-run the 60-prompt benchmark). Do not start there.

---

## 2. Brand names reproduce trademarks — your call, then ~2 hours

"a nike hoodie" returned a clean swoosh. "a supreme box logo tee" returned a legible box logo.
Two for two. A customer typing a brand name gets that brand's marks on an image FUSE bills them
for and that they will put in an ad.

Three options, pick one:

- **Pass through** (status quo). Zero work. The risk sits with the customer, and with FUSE for
  serving it.
- **Neutralise.** Reuse the conflict-strip mechanism that already removes "photorealistic" and
  "8k": swap known brand names for a generic descriptor before the prompt reaches fal, so "a
  nike hoodie" renders a plain hoodie. ~2 hours, no new machinery, same word-boundary matching.
- **Refuse.** Return an error naming the brand. Cheapest to build, worst experience, and it
  will misfire on brands that are also ordinary words.

My read: neutralise. It fails safe, it is invisible when it is right, and the mechanism exists.
But this is a product and liability call, not an engineering one.

---

## 3. The 735-vs-20 credit gap — your call, no engineering until you decide

Outfit Equip quotes **735 credits for 5 images**. The identical 5 images through the Studio cost
**20** (`RETRO_IMAGE_CREDITS = 4` each). Same engine, same pixels, both reachable by the same
customer.

735 is not a bug in this template — it is the system-wide ladder in `_shared/template-pricing.ts`
(5 outputs = 735), the same number every other 5-output template gets. The ladder was built for
campaigns that include video. An image-only preset falls through it badly.

Options: add an image-only tier to the ladder; price templates by deliverable type rather than
count; or stop shipping image-only presets as templates and make them Studio presets instead.
A credit number is not mine to change.

---

## 4. Poly 2.5 text-to-video does not hold the style — the biggest finding, and it reverses mine

**I called this verified this morning on two clips. Eight clips say it is not.**

| # | Prompt | Element asked for | Present? | Style |
|---|---|---|---|---|
| C1 | lowrider, heavy rain | rain | yes, plus wet reflections | **strong PS2** |
| C2 | BMX wheelie, night | night | yes | good, slightly smooth |
| C3 | cat onto fire escape | animal + jump | yes | **miss — near-photoreal brick, realistic cat** |
| C4 | red pickup, gas station, sunset | sunset | all three | partial — flat illustration, no grain |
| C5 | girl, bus stop, snow | snow | yes | **miss — untextured grey mannequin** |
| C6 | two guys, basketball | two people | yes, but tiny and no ball | **miss — full Minecraft voxel** |
| C7 | vendor flipping tacos | action | yes | partial — faceted but desaturated |
| C8 | skateboarder kickflip | fast trick | trick unclear | **miss — smooth untextured 3D** |

**Prompt adherence: 7.5/8. That question is answered — it is fine.** The "in the rain" miss from
the first round did not reproduce; C1 rendered heavy rain and wet reflections.

**Style hold: 2 strong, 2 partial, 4 miss.** That is the problem, and it is new information.

The likely cause is structural, not a wording bug. The stills path puts the approved frame in as
**reference image 1**, so the model copies a rendering. Poly **text-to-video has no reference at
all** — the style is carried by words alone. My two earlier clips did not catch this because one
of them was reference-to-video (anchor present, held perfectly) and the other was text-to-video
that happened to land. The reference path still looks solid; it is the no-reference path that
drifts, and that is the path a customer gets when they just type a sentence.

Three ways out, cheapest first:

- **Strengthen the text-only style block.** The prompt currently leans on "low poly", which the
  model satisfies four different ways — voxel, flat-shaded illustration, untextured mannequin,
  and the one we want. Name the PS2-specific traits instead: low-resolution textures with visible
  dithering, texture grain, affine-mapped surfaces. ~1 hour, then 8 clips at ~$5.40 to re-measure.
- **Always send an anchor.** Give text-to-video a single scene-neutral *style swatch* and use the
  reference endpoint with it. Stronger, but reference-to-video needs two images and image-to-video
  would put the swatch on screen as literal frame 1 — so this needs design work, not just a flag.
- **Accept it and say so.** Document that clips need a reference image for reliable style, and
  make the UI nudge people to supply one.

Start with the first. Do not describe Poly as finished until the re-measure comes back.

---

## 5. Discoverability — the engine is live and nearly invisible

`/app/lab/retro` is behind `CustomerRoute` and reachable by any signed-in customer, and there is
a `Retro PS2` entry in the Tools nav. There is no home tile, no example gallery, and nothing on
the marketing side that says FUSE has its own models. Poly 2.5 is one option inside a model
dropdown.

If FUSE ORIGINALS is meant to be a reason to choose FUSE over Kling or Midjourney, it needs a
page of its own with the best frames from the benchmark sets on it. That is a marketing build,
not an engine one, and it should wait until 1 and 2 are closed so the examples are clean.

---

## 0. THE DEPLOY ACTION HAS BEEN DEAD FOR SEVEN WEEKS — blocks 1, 2 and 3 going live

Found 2026-12-07 while verifying that items 1-3 had actually deployed. They had not.

`.github/workflows/deploy-supabase-functions.yml` has failed **100 runs out of the last 100**,
back to 2026-10-19, which is as far as the API returns. Zero successes. The workflow file itself
has not been touched since 2026-08-18, so nothing in the repo changed to break it.

**Almost certainly the cause:** the workflow pins `supabase/setup-cli@v1` to `version: latest`,
and the current CLI refuses a production mutation without `--yes`:

```
HostedMutationConsentRequiredError: Confirmation required: Deploy 1 Function
(target: project fuse Project · production). This run can't ask because it is
running in agent mode. Nothing was changed.
```

That is the exact error running the same command by hand today. CI has no TTY, so it fails
identically every single time. A CLI release turned a working pipeline off silently.

**What this invalidates.** Two things I said earlier today are wrong and should not be relied on:

- "The `retro-engine` `verify_jwt` declaration survived a bulk redeploy." No bulk redeploy
  happened. The probe returned 400 because nothing had changed, not because the declaration held.
- "The MCP fixes survived the redeploy." They were live from an earlier hand-deploy and nothing
  overwrote them.

It also puts a question mark over [[main-push-reverts-edge-functions]], whose central claim is
that every push to main redeploys all functions. The Action has not deployed anything since
mid-October, so for that whole period main pushes cannot have been the thing reverting laptop
deploys. Something else may do it — Lovable builds are the obvious candidate — but that is
unverified and should not be asserted either way until someone checks.

**The fix is one line**, adding `--yes` and pinning the CLI version so `latest` cannot do this
again. **It is not applied, on purpose.** Switching it back on means every push to main — Lovable's
included — immediately deploys all ~111 functions from main to production, after seven weeks in
which the only deploys were by hand. Nobody knows how far main has drifted from what is live.
That is a release-process decision with real blast radius, and it is Kade's.

---

## 6. Housekeeping, low priority

- **`verify_jwt` audit — DONE 2026-12-07, 109 of 111 clean.** All 111 deployed functions were
  probed unauthenticated and classified by response **body**, not status code: a 401 can come
  from the gateway *or* from the function's own auth check, and sixteen functions return their
  own 401 while the gateway passes them through. Only the gateway's rejection carries
  `"code":"UNAUTHORIZED_NO_AUTH_HEADER"`, so that string is the classifier.

  Result: 64 declared `false` are open (correct), 11 declared `true` are gated (correct), and
  **the 34 with no entry are all gated** — the default is JWT on, so silence was safe for them
  and they were left alone. The earlier worry about "37 undeclared functions" was mostly
  unfounded. Two mismatches: `archive-reference-assets` and `sync-weavy-template` had no entry
  yet the gateway passed them through, so their open state existed only in deploy history. Both
  gate themselves with `hasValidRunnerCode`, the same shared-code check as `retro-engine` and
  five other runner functions already declared `false`, so both are now declared `false` to
  match what is deployed. Neither was ever exposed — the function rejects unauthenticated calls
  itself.
- **Tables are `fuse_templates` / `template_versions`**, not `campaign_templates`. Cost a
  wrong guess once.
- **Template covers go in `fuse-public/system/template-covers/<template_id>/`.** Signed
  `fuse-assets` URLs expire and must never be used as a cover.
