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

## 2. `RETRO_IMAGE_CREDITS = 4`

My pick, not a measurement. At `USD_PER_CREDIT = 0.098` that bills $0.392 against a true
`gpt-image-2.6` cost of $0.055 per image — but the engine rerolls up to `RETRO_MAX_REROLLS`
times on a style-gate failure, and first-pass is 30/30 on the benchmark, so in practice it is
usually one image. 4 credits is a guess at a round number, not a derived price. Kade's call.

---

## 3. The Retro Outfit Equip template is still invisible

`review_status: Unreviewed`, `is_active: false`, no cover art. Per the template-builder rule a
template only flips to `Approved` after a fully verified run, and the end-to-end path has never
been exercised by a real signed-in user (see 4). Kade's call when to flip it.

---

## 4. The end-to-end path has never been run by a real signed-in user

Everything measured so far goes through `retro-engine`, which authenticates with the lab runner
code. The customer path is `generate-studio`, which needs a real user JWT. I will not read a
session token out of Chrome, so this needs Kade to run one generation through the UI. Until
that happens the credit charge, the entitlement check and the gallery write are unverified in
production, however good the image numbers look.
