# Retro Engine — decisions that are Kade's, not mine

Everything here is measured and written down but deliberately **not changed**, because each one
either charges money or sets a public price. Standing rule: billing and credit changes need
explicit sign-off.

---

## 1. The video credit estimate ignores resolution, and loses money on the expensive end

`fuse-mcp/core/prepare-generation.ts`:

```ts
return Math.max(1, Math.ceil((videoUsdPerSecond(model) * d) / 0.098));
```

`videoUsdPerSecond()` returns one flat number per model — for `seedance-2.5`, `$0.473/s`.
The function takes `(kind, duration, model)`. **It never sees the resolution.** But Seedance
is priced on pixels: the same model declares 480p, 720p and 1080p, and the real cost between
them differs 5×. `seedanceUsd()` already exists in `_shared/fal.ts` and computes this
correctly; the credit path just doesn't call it.

A 5-second clip, charged 25 credits in every case:

| resolution | true cost | charged | charged / true |
|---|---|---|---|
| 480p  | $0.67 | $2.37 | **3.52×** |
| 720p  | $1.51 | $2.37 | 1.56× |
| 1080p | $3.40 | $2.37 | **0.70×** |

The 1080p row is the problem: FUSE pays $3.40 and bills $2.37, losing **$1.03 per clip**, and
it scales with duration — the model allows up to 30 seconds, and a 15-second 1080p clip costs
$10.21 against $7.10 billed, a **$3.11 loss on one generation**.

This compounds with the already-recorded `USD_PER_CREDIT = 0.098` problem (packs sell credits
at $0.0375–$0.05, so roughly half of the billed USD is recovered in the first place). The two
stack: a 15s 1080p clip bills $7.10 of a $10.21 cost, and collects perhaps half of that $7.10.

**Not changed.** It is a user-facing charge. Three options, cheapest first:

1. Route the estimate through `seedanceUsd()` and take resolution as a parameter. Correct, and
   it makes 480p clips *cheaper* for users as well as making 1080p solvent.
2. Raise the flat rate to the 1080p rate ($0.68/s). Safe for FUSE, overcharges 480p by 5×.
3. Leave it and cap resolution at 720p on the MCP path, where the flat rate is at least above
   cost.

I'd take (1) — the correct function already exists and is already tested.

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
