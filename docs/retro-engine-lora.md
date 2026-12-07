# Retro Engine — LoRA route

Second route to the PS2 look. The shipped engine wraps the user's prompt in a locked style block
and sends an approved anchor frame as reference image 1; this is the same look as a trained
weight instead.

## Why bother — and why it is not about the money

| | Prompt + anchor (shipped) | Trained LoRA |
|---|---|---|
| Endpoint | `openai/gpt-image-2.6/sunburst/edit` | `fal-ai/flux-lora` |
| Provider cost / frame | $0.055 | $0.035 (billed per MP, **rounded up**, so 720x1280 = 1 MP) |
| First-pass style rate | 100% measured over 30 prompts | unmeasured |
| Anchor content leak | fenced off by a sentence of prompt | structurally impossible — no anchor |
| Copyable by a competitor | yes, by reading the prompt | no |

The saving is 36%, not an order of magnitude — the trainer's "$2 a run" headline says nothing
about inference. The real arguments are the last two rows. The argument against is that Flux.1
dev is an older base than the endpoint in production, so the look has to be measured before
anything switches. **A LoRA that renders a worse PS2 is not an upgrade at any price.**

## Training recipe (verified against the live fal schema, 2026-12-06)

- Trainer: `fal-ai/flux-lora-fast-training`, $2 per 1000 steps, stated to scale linearly.
- Input: `images_data_url` (a public zip), `trigger_word`, `is_style: true`, `steps`,
  `create_masks: false`.
- `is_style: true` turns off auto-captioning and segmentation and applies the trigger word to
  every image. That is what a style LoRA wants: there is no subject here, the subject is the
  rendering. Per-image captions would teach the weight the things *in* the frames — a storefront,
  a hoodie, a wordmark — which is the anchor content-leak bug baked in permanently. **So the zip
  deliberately contains no `.txt` caption files.**
- Output: `diffusers_lora_file.url`.
- Inference: `fal-ai/flux-lora`, `loras: [{ path, scale }]`.

Driven through `retro-engine` (seed-code only), actions `lora_train_submit`, `lora_train_poll`,
`lora_generate`. `lora_generate` grades on the *same* rubric against the *same* anchor as the
prompt path — a LoRA judged on a kinder scale would look better on paper and worse on screen.

## Dataset v1 — 232 frames

Built 2026-12-06 from 50,261 images on disk:

1. Path filter to PS2 (PS1 excluded: affine warping and 32-64 px maps are a visibly different
   era and would muddy the target), minimum 150 KB, no `samples/` `thumbnails/`
   `boundary-frames/` — those are video frame grabs, compressed and motion-blurred. → 2,162
2. Folder-approval tiers (`Final-*`, `selected-stills` > `stills`, `scenes`) → 777
3. Minimum 1024 px long edge → 765
4. Perceptual dedupe (dHash, Hamming <= 6 is the same shot) → 518
5. Cap 22 per campaign so no single campaign owns the style → 367
6. **Looked at all 367 on contact sheets** and cut 165. This step was not optional: folder names
   lie. Chrome Hearts Caesars, Warren Lotas and Justin White all live in folders named ps2 and
   are photoreal marble renders with a game HUD pasted on top — training on them would have
   taught the weight photorealism. Also cut: ad graphics with large burned-in TEXT, LEGO and
   Pokemon-bright low-poly (different eras), and Outlaw/Polvo (painted poster illustration, not
   3D). → 202
7. Plus the 30 eval frames the engine itself produced and the grader passed — the only images in
   the set that were scored rather than eyeballed. → **232**

Final mix: BAPE x adidas atmos 22, Supreme x Akira 44, Affliction 22, Godspeed Miami 22,
Carti YVL 22, kolak PS2 22, Rich Reapers 20, Apostolz Seraph 19, Hastamuerte 5, Zoldyg 4,
engine eval frames 30.

### The HUD crop

Every frame is cropped 8% off the top and 14% off the bottom before resize. Most of this work
carries a game HUD — location/time top-left, minimap and `[X] PROMPT` along the bottom — and a
weight trained with it would put a HUD on every picture it ever made, unasked. Same failure mode
as the anchor leaking its own content, so the same answer: take what we are not borrowing out of
the training signal. Framing is not what a style LoRA learns, so losing 22% of the height costs
nothing we want. A handful of mid-frame item cards survive; they are a small minority.

Brand wordmarks inside the scenes (Supreme, BAPE, Godspeed, Affliction signage) are left in. The
protection there is spread, not removal: eleven different brands across 232 frames at 1000 steps
will not converge on any one of them. If a trained weight starts emitting a specific wordmark,
that assumption was wrong and the fix is to cut that campaign, not to raise the step count.

### Rebuilding it

Tools are Swift, built in the session scratchpad (no ImageMagick or ffmpeg on this machine):
`imghash` (dimensions + dHash), `sheet` (contact sheets), `prep` (crop + fit 1024 + JPEG).

---

## Phase 2 result — MEASURED 2026-12-06

Trained weight: `flux-lora-fast-training`, 232 frames, 1000 steps, `is_style: true`,
no captions, trigger word bound to style only. Cost **$2.00**.

### The headline

| Path | Pass | Median style score | $/image |
|---|---|---|---|
| Shipped: prompt + anchor on `gpt-image-2.6` | **30/30** | — (100% first-pass) | $0.055 |
| LoRA v1 @ scale 1.0 | 8/30 | 48 | $0.035 |
| LoRA v1 @ scale 1.6 (measured default) | **20/30** | 68 | $0.035 |

Scale was the first finding and it was entirely my own bad default: at 1.0 the weight
loses to Flux.1 dev's photorealism prior (15 of 30 frames flagged `photoreal`). At 1.6
that collapses to 1 of 30. A single-configuration verdict on a LoRA is worthless.

### The second finding is the one that decides it

Of the 10 failures at scale 1.6, **7 failed on subject, not style**:

```
71  subject_present=false  no violations  "a pair of white sneakers on a bedroom floor"
71  subject_present=false  no violations  "a barbershop interior with three empty chairs"
70  subject_present=false  no violations  "the inside of a taqueria at closing time"
71  subject_present=false  no violations  "a baseball diamond with a batter at the plate"
69  subject_present=false  no violations  "people lined up outside a club behind a velvet rope"
66  subject_present=false  no violations  "a strip mall with a tattoo shop and a laundromat"
59  subject_present=false  no violations  "an alley behind a restaurant with a dumpster"
```

Those frames are *on style* — they score 59-71 against the style guide, comfortably over
the 58 threshold — and they are *the wrong picture*. The taqueria came back as a clothing
boutique. The baseball diamond came back as something else entirely. Only 3 of 10 failures
were style failures (`photoreal` once, `cartoon_or_chibi`+`voxel_or_blocky` once, and one
low-scoring mural).

That is a Flux.1 dev prompt-adherence ceiling, not a weight problem, and it is made worse
by the dataset: 232 streetwear-campaign frames with `is_style: true` and no captions means
the weight has a strong prior toward "retail clothing scene" that it applies to prompts
that aren't one. More training steps would deepen the style and probably deepen that prior
too.

### Decision: do not switch the shipped path

The whole premise of the Retro Engine is "type any prompt, always get it back in the PS2
style." A path that renders a boutique when the user asked for a taqueria fails the premise
even when it's beautifully on style. `gpt-image-2.6` + anchor is 30/30 and stays shipped.

The 36% inference saving ($0.035 vs $0.055) does not buy a 33% drop in getting the right
picture.

### What the weight is still worth

It is kept, not thrown away, for three reasons that are all about ownership rather than
price:
1. It structurally cannot leak anchor content — there is no anchor image in the request.
2. It is a second engine if the `gpt-image-2.6` endpoint ever changes behaviour or price.
3. The failure mode is specific and testable: if a future trainer/base pair has better
   prompt adherence (an SDXL or Flux-Kontext style trainer, or captioned training with
   `is_style: false`), the same dataset re-trains in ~20 minutes for $2.

**Falsification condition for the next attempt:** captioned training, or a base with
better adherence, must get `subject_present` to 30/30 before style score matters at all.
Style was never the bottleneck.

Spend, Phase 2 total: $2.00 training + $1.05 eval@1.0 + $0.84 sweep + $1.05 eval@1.6
+ ~$0.04 probes = **$4.98**.

---

# Phase 3 — the category anchor pool. Built, measured, NOT shipped.

## The idea

The live path sends the same single stored reference frame to every generation. First-pass
is already 100%, so accuracy was never the argument. The argument was variety: the grader
scores a frame on how close it is to the anchor, which means one anchor scores best exactly
when every image a brand generates looks the same. Twelve category anchors (people, product,
vehicle, interior, storefront, crowd, street, sports, nightlife, food, animal, signage),
picked by keyword off the prompt, should spread the outputs out.

Built as `_shared/retro-anchors.ts`, deployed behind an `anchor_pool` A/B flag on
`retro-engine` so the claim could be measured on one deploy instead of argued about.

## Run 1 — and why it was worthless

12 FRESH prompts (not the 30-prompt benchmark; the keyword table was written while looking at
benchmark outputs, so measuring on those is marking your own homework), both arms, one image
each, `max_rerolls: 0`. $1.32.

```
pool    11/12 pass  median 71   dHash 28.64  RGB 31.22
single  12/12 pass  median 69   dHash 29.74  RGB 28.60
```

Looked like a small win on colour. Then I looked at the contact sheet instead of the numbers
and two "different" pool frames were the same awning, same fire escape, same milk crates.
Checking what the router actually picked:

```
MISS  intended=people      routed=vehicle    "a teenager ... waiting at a bus stop"   ← "bus"
MISS  intended=interior    routed=street     "a laundromat at midday"                 ← default
MISS  intended=storefront  routed=street     "a pawn shop with barred windows"        ← default
MISS  intended=food        routed=street     "a donut shop counter with trays"        ← default
8/12 routed as intended; anchors used: 8 of 12. food, interior, storefront NEVER fired.
```

A quarter of prompts hit the fallback and two thirds of the pool was dead weight. **Run 1
measured the `street` default, not the anchor pool.** The keyword table had only ever been
taught the words that happen to appear in the 30 benchmark prompts.

Fixed: widened food/interior/storefront, taught it `teenager` (kw() closes every alternation
with `\b`, so "teen" does not match "teenager" — the same word-boundary trap as "bar" inside
"barbershop", in the opposite direction), and stopped `bus` swallowing `bus stop`. Now 12/12
routed, all 12 anchors reachable, locked by two tests: one asserting every declared category
has a probe that reaches it, one on the boundary cases in both directions.

## Run 2 — the real measurement

Pool arm re-run only. The single arm never touches the router, so re-rolling it would have
cost $0.66 to measure the same thing twice and added a second source of variance.

```
pool v2  12/12 pass  median 69   dHash 28.89  RGB 29.62   (closest pair: dHash 18, RGB 3.19)
single   12/12 pass  median 69   dHash 29.74  RGB 28.60   (closest pair: dHash 20, RGB 0.65)

delta    dHash -0.85   RGB +1.02   saturation spread +0.0057
```

No replicates, so no variance estimate — but the null is exactly shufflable: if the anchor
made no difference the 24 images are one pool and the split is arbitrary. 20000 relabellings:

```
dHash  delta -0.85   p = 0.331   indistinguishable from noise
RGB    delta +1.02   p = 0.931   indistinguishable from noise
```

**With the router working the gaps got smaller, not larger.** Run 1's apparent colour win was
noise in a broken configuration.

## Decision: not shipped to the live path

The customer-facing path (`generate-studio`) keeps its single stored anchor and was reverted
in source so source matches live. It is 30/30; it does not take an unmeasured change.

The pool stays in `_shared/retro-anchors.ts` and stays reachable on `retro-engine` behind the
flag, because re-testing it against a different generator later costs one run, and because
the router bug it exposed was real and is now fixed and tested regardless of the verdict.

**Do not re-add it to the live path without a measurement that clears p < 0.05.**

Phase 3 spend: $1.32 run 1 + $0.66 run 2 = **$1.98**.

## What I got wrong, recorded on purpose

I called the verdict after run 1 and started writing it into the codebase. The numbers were
real; the configuration they described was broken. It was looking at the pictures — not the
metrics — that caught it: two frames that scored as "different" were visibly the same set.
The permutation test and the per-category routing check both came after the eyeball, not
before. A diversity metric cannot tell you that your router never fired.

---

# Phase 4 — the clip path. The "unshippable camera move" was never the camera.

## What was on record

`fixed` ("locked off") carried a NOT SHIPPABLE comment, earned over four clips, two subjects
and three rewordings:

> on a character still it teleports the subject into an invented indoor locker room, every
> time, including with the explicit wording below

It was also, quietly, `DEFAULT_RETRO_MOTION` — so every caller who asked for a clip without
naming a move got the one move known not to work.

## My first fix was wrong, and the test caught it

I reasoned that a locked camera invites the model to invent a scene change to fill the time,
removed `fixed` from the vocabulary and set the default to `dolly_in` — "give the camera a
job." Then I spent $1.34 on two verification clips instead of trusting the reasoning.

```
character / dolly_in :  scene_preserved FALSE
  last second: "Indoors in a locker room at night; a teenager in a hoodie stands leaning
                against lockers."
```

Same locker room. Different camera move. The hypothesis was dead.

## The actual cause

`buildRetroClipPrompt` composes `RETRO_WORLD`, the shared style lock. Sentence four of seven:

> **"Keep the room of reference image 1: a dark blue-gray backstage dressing room, a vanity
> mirror of warm bulbs at one side, grey low-poly lockers at the other, one muted teal
> fluorescent tube overhead, exposed beams and a concrete floor."**

We were not fighting a model that invents locker rooms. **We were asking for one, in writing,
on every single clip.**

That sentence is correct for the Retro Outfit Equip template, whose whole premise is a
dressing-room equip screen. It is wrong for the free-prompt engine, where the user may ask for
a taqueria. The still path gets away with it only because the next thing it sends is
`ANCHOR_IS_STYLE_ONLY` — "its character, face, clothing, pose, **location**, props ... must not
appear" — which contradicts it and happens to win. That is why stills are 30/30 and correctly
render bus stops and laundromats. The clip path never had that counter-sentence.

Three rewordings of the camera text. Zero of the sentence actually causing it. This is the
"3+ fixes failed → stop and question the architecture" signal, and I walked past it twice.

## The fix

`RETRO_WORLD` is now built from a parts array and exported two ways:

- `RETRO_WORLD` — the full join, **byte-identical** to before (verified: the style-only variant
  is exactly 283 characters shorter, which is the room sentence plus its joining space, so
  nothing else moved). The Outfit Equip template and the 30/30 still path send precisely the
  prompt they were validated on, and the other 21 functions that bundle this file are provably
  unaffected, so `retro-engine` deployed alone.
- `RETRO_WORLD_STYLE_ONLY` — the same minus the room sentence, for callers whose scene comes
  from the user. The clip path now uses this, plus a positive statement that the place comes
  from the opening frame rather than from the anchor.

Also fixed while here, both verified by test:

- The clip prompt and the clip grader now cover **product state** — "if the subject is an object
  rather than a person ... open stays open, closed stays closed." The other half of the original
  failure note was a lowrider photographed with its hood up finishing the clip with the hood
  shut, and the scene-lock wording only ever described people, places and clothing. Guarded at
  generation time (free) as well as in the grader (after paying).
- Default move is `dolly_in`. `fixed` stays removed — but on the honest grounds that it was
  never actually tested against a prompt that wasn't asking for a locker room, not because the
  move is broken. It can come back cheaply now; that is a one-clip experiment.

Four tests lock all of it: the style lock is unchanged for the template, exactly one sentence
is dropped for free prompts, a clip is never told to keep the anchor's room, and the default
move is a real member of the vocabulary.

## The lesson, which is the same one as last time

This is the **sixth** occurrence of anchor content leaking into output, and the most literal:
not a subject bleeding across from a reference image, but a hard-coded sentence describing the
reference image's room, shipped inside the thing labelled "style lock."

The grader never caught it because the grader scores *style*, and the style was perfect every
time. A rubric that measures the thing you are proud of will not find the thing you are wrong
about.

## Verified

Same still, same camera move (`dolly_in`), same resolution, 40 minutes apart. The only
variable changed was the prompt:

```
BEFORE  scene_preserved FALSE  "Indoors in a locker room at night; a teenager in a hoodie
                                stands leaning against lockers."
AFTER   scene_preserved TRUE   "the camera has zoomed closer to the teenager in a hoodie
                                standing outdoors at a bus stop at night."
        passed True, score 68, drifts False, violations []
```

The object case passed before the fix and still passes. Clip path spend: 3 clips @ 480p/5s =
$2.01.

---

# Phase 4b — the same leak was in the SHIPPED still path, and the showcase found it

## The showcase

60 fresh prompts, one image each, no rerolls — a demo reel that doubles as the largest
measurement taken. 12 of the 60 are deliberately nothing to do with streetwear (a lighthouse,
a ski lift, a church interior, a hospital corridor, an airport carousel, a wheat field),
because the product claim is "type anything" and a set made only of things the engine was
tuned on cannot test that claim.

```
FIRST-PASS 60/60   median 70  min 59  max 81
brand 8/8  people 8/8  place 10/10  vehicle 5/5  action 5/5
food 4/4   sign 4/4    weather 4/4  odd 12/12
violations: none          subject missing: 0
```

With the 30-prompt benchmark that is **90/90 across two independent sets**, the second of which
was written to be hostile.

## What the numbers could not see

Looking at the frames, the anchor's dressing room was in them. Not as a relocation — the
bakery is a bakery — but as furniture:

- **the bakery** contained grey lockers AND a theatrical vanity mirror of warm bulbs;
- **the taqueria** had grey lockers behind the counter;
- the muted teal fluorescent tube and exposed beams appeared in a hospital corridor, an
  airport baggage hall and an indoor swimming pool.

Every one scored ~70 and passed. **The grader rewards them**, because a locker is beautifully
rendered PS2 geometry and the rubric measures style. This is the same sentence as the clip bug
— `RETRO_WORLD`'s "Keep the room of reference image 1..." — surviving `ANCHOR_IS_STYLE_ONLY`
partially rather than wholly. On the clip path, with no counter-sentence, it took the whole
scene. On the still path it took the furniture.

I first tried to measure this with a hue detector for the teal tube. It read ~0 on frames where
the tube is plainly visible, and it could never have seen a locker anyway. The leak is semantic,
not chromatic — it was the wrong instrument and I dropped it rather than tune it into looking
right.

## The A/B, same 60 prompts

`buildRetroPrompt` now takes `keepAnchorRoom`, defaulting to the place-free style lock.

```
with room (before)   60/60 pass   median 70   min 59   max 81
without room (after) 60/60 pass   median 71   min 58   max 84
```

Style quality is unchanged. On the six affected frames, mean score went 69.7 → 72.2.

What actually changed, stated precisely:

- **Gone in every case: the lockers and the vanity mirror.** The bakery is now an oven and
  bread racks. The taqueria has tables and an extractor hood. The pool has no lockers.
- **Partially gone: the teal overhead tube.** It vanished from the airport (replaced by proper
  recessed ceiling panels) and the pool, and persists in the bakery, taqueria and hospital.
  That is expected and worth being exact about: the tube is in the anchor *image*, not only in
  the sentence, so deleting the sentence removes the explicitly-named furniture but not the
  picture's own influence. Killing that too would need a different anchor image, not a prompt
  edit.
- One regression: the bakery scored 70 → 63. It is a markedly more correct bakery.

## Shipped

Deployed to `generate-studio`, the live customer path, because this is a defect fix measured
60/60 both ways with the defect removed — not a new feature. `keepAnchorRoom: true` restores
the old text, and the Outfit Equip template is untouched (it builds from `RETRO_WORLD`
directly, which is byte-identical).

Phase 4b spend: $3.30 showcase + $3.30 A/B = **$6.60**.
