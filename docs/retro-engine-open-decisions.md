# Retro Engine — decisions that are Kade's, not mine

Everything here is measured and written down but deliberately **not changed**, because each one
either charges money or sets a public price. Standing rule: billing and credit changes need
explicit sign-off.

---

## 1. ~~The video credit estimate loses money on 1080p~~ — FIXED, and I had it wrong

**Correction, 2026-12-06.** This section originally claimed FUSE was billing *below cost* on
1080p clips and losing $1.03 each. That was wrong, and the error was mine: I read the MCP's
quote as if it were the charge.

What is actually true:

- `generate-studio` is the **single charge point**, and it already priced Seedance correctly,
  via `Math.max(seedanceUsd({resolution, outputSeconds}), fallbackUsdPerSecond * seconds)`.
  A 1080p clip has always been billed $3.40 against $3.40 of cost. No money was being lost.
- `fuse-mcp/core/prepare-generation.ts` computed only the **estimate shown in the confirm
  card**, and `tools.ts` dropped the `resolution` argument before `prepareGeneration` ever
  saw it. So the quote was resolution-blind while the charge was not.

The real defect was therefore a **consent mismatch, not a margin leak**: a 1080p 5s clip was
quoted "about 25 credits" and then billed 35. Same bug in the batch and plan estimates, which
carried a resolution on their items and dropped it at the same spot.

**Fixed** in `0dbd5e79`, deployed to `fuse-mcp`: resolution is threaded through and the
estimate now calls `seedanceUsd()` itself, so the quote cannot drift from the charge.
`tests/mcp-credits/video-quote.test.mjs` pins it, including guards that fail if the token
maths or the flat rate move in `_shared/fal.ts`.

### What is still open, and is genuinely yours

The flat per-second rate stays a **floor** in `generate-studio`. So a 480p 5-second clip is
billed 25 credits against $0.67 of provider cost — a 3.5× markup — while 1080p is billed at
roughly cost. That is not a bug; it is a price curve, and nobody chose it deliberately.

It also compounds with the recorded `USD_PER_CREDIT = 0.098` problem: packs sell credits at
$0.0375–$0.05, so only about half the billed USD is actually collected. At that collection
rate a 1080p clip billed *at* cost is sold **below** cost. The floor is what keeps 480p
profitable enough to cover it.

Three options:

1. Leave it. 480p subsidises 1080p. Simple, and currently solvent in aggregate.
2. Drop the floor so every resolution bills its true cost, then raise `USD_PER_CREDIT` or the
   pack prices so credits actually collect what they claim to. Correct, and the larger job.
3. Cap resolution at 720p on the MCP path, where the flat rate sits above cost.

I'd want (2) eventually, but it is a pricing decision across all eight functions that use
`USD_PER_CREDIT`, not a retro-engine change.

---

## 2. `RETRO_IMAGE_CREDITS = 4` — Kade said keep it (2026-12-06)

Left at 4. The reasoning below stands as the record of what that number is and is not.

My pick, not a measurement. At `USD_PER_CREDIT = 0.098` that bills $0.392 against a true
`gpt-image-2.6` cost of $0.055 per image — but the engine rerolls up to `RETRO_MAX_REROLLS`
times on a style-gate failure, and first-pass is 30/30 on the benchmark, so in practice it is
usually one image. 4 credits is a guess at a round number, not a derived price. Kade's call.

---

## 3. ~~The Retro Outfit Equip template is still invisible~~ — LIVE 2026-12-06

Slug `retro-outfit-equip`. Version `9c2ba5a3-912f-4329-b935-d9a56ab24002` is `is_active: true`
and `review_status: Approved`, flipped only after run `b60ee27f-e571-4d86-8728-477e06cb01dc`
came back 5/5 complete with zero failures and correct HUD lettering on every frame. Cover art
is in the public bucket (`fuse-public/system/template-covers/<template_id>/`) and set as
`preview_url`; signed `fuse-assets` URLs expire and must never be used for a cover. It now
returns from `fuse_search_templates` with an image.

### What that surfaced, and is genuinely yours

The template quotes **735 credits for 5 images**. That is the system-wide ladder in
`_shared/template-pricing.ts` (5 outputs = 735), identical to every other template, so it is not
a misconfiguration of this one — but the **same 5 images through the Studio cost 20**
(`RETRO_IMAGE_CREDITS = 4` each). 36x for the same pixels, from the same engine, and a customer
can reach both. Either the ladder needs a tier for image-only presets or the preset should not be
a template. A credit number is not mine to change; this is the decision.

---

## 4. ~~The end-to-end path has never been run by a real signed-in user~~ — DONE for stills

Kade ran two generations through the Studio UI on 2026-12-06. Both reached `complete` on the
right provider with clean imagery, so the customer path — entitlement check, charge, gallery
write — is verified for Retro PS2 stills.

**Poly 2.5 verified 2026-12-06** under Kade's $200 cap, total session spend ~$3.60. Two 480p 5s
clips, one down each code path: `bytedance/seedance-2.5/reference-to-video` (proves
`providerVideoKey()` and the anchor prepend) and `.../text-to-video` (proves the no-reference
path). Both held the look to the last frame — 4.99s is still faceted, flat-shaded, octagonal
wheel. `POLY_HOLD` works.

### What is still open on Poly

n=2 is not a benchmark. One clip ignored "in the rain", so prompt adherence is unmeasured.
Ten clips at 480p is about $7 — worth it before anyone calls the video half finished.

### What is still open on the stills — and cannot be fixed in a prompt

Two of the three verification stills came back with the **same face and hair**: the anchor
frame's model. `ANCHOR_IS_STYLE_ONLY` already says in as many words that the reference's
character is not part of the shot, so this is image-level influence, not a wording gap. It needs
a **scene-neutral, person-free anchor frame**, then a re-run of the 60-prompt benchmark (~$4).
Separately, "bape hoodie" drew a person the prompt never asked for *and* reproduced real BAPE
trademarks — a customer typing a brand name gets that brand's marks. Both are in
`retro-engine-anchor-content-leak` as occurrence 9.

---

## 5. ~~`main` still has to be merged before any frontend change ships~~ — MERGED 2026-12-06

`campaign-history` is merged into main (`231b8b8a`) and Vercel has built it; "Poly 2.5" and the
"FUSE ORIGINALS" picker group are in the served bundle. The hazard below is retained because the
deploy Action has not changed and the next untracked laptop deploy recreates it exactly.

The backend lived on branch `campaign-history`; `main` did not have it. The repo's deploy
Action runs `supabase functions deploy` with no function name on **every** push to main, which
redeploys all functions from main's source — so any frontend push to main before that merge
silently reverts the retro and Poly backend to a version that does not contain it. This already
happened once this session.

Order is therefore fixed: merge `campaign-history` into main first, then ship frontend changes.
Only Kade can open and merge it:
https://github.com/gumbow2012/fuse-campaign-studio/pull/new/campaign-history

---

## 6. ~~Poly 2.5's price is the same number as Seedance 2.5's~~ — Kade said keep parity (2026-12-06)

Parity confirmed, no change. The reasoning below stands as the record.

Deliberate and unexamined. Poly bills at `fallbackUsdPerSecond: 0.473` because it *is* Seedance
2.5 underneath, so cost parity is correct — but it is the only model on the platform whose
prompt we author, and whether that is worth a premium (or a loss-leader discount to make it the
default video engine) is a pricing decision, not an engineering one. Kade's call.

Note the standing context: `USD_PER_CREDIT = 0.098` against packs priced at $0.0375–0.05 per
credit means credits already recover roughly half of USD cost platform-wide. Poly inherits that,
it does not add to it.
