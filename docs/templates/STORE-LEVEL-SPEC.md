# STORE LEVEL — paste a link, get your store as a PS2 game level

Draft spec, 2026-12-08. Nothing built, nothing generated, no credits spent.

## What the customer does

1. Pastes their store URL (that's it — the hat/shirt uploads Brand Drop asks for are optional here)
2. Waits
3. Gets a ~20s vertical reel: their storefront on a street that fits their brand, a character
   walks up, `PRESS X TO ENTER`, inside is their store full of their real products,
   `PRESS Y TO EQUIP`, ends on a comment-keyword CTA

## What already exists (this is why it's a days build, not a weeks build)

`Brand Drop` (`_shared/brand-drop.ts`, template `d21f5ba1…4301`) already does the hard parts:

| Piece | Status |
|---|---|
| URL → logo, palette, product names, product images | **Done** — `brand-import`, deterministic, no model, works logged-out |
| 20-frame storyboard graph + edges, auto-built | **Done** — `buildBrandDropGraph()` |
| Gemini QA on every frame before any paid clip | **Done** — `brand-drop-qa.ts`, hard gate: *"All 20 storyboard frames must pass the brand and composition check before animation"* |
| Per-frame retry + superseded-request bookkeeping | **Done** |
| Scraped-text sanitising (treats site copy as data, not instructions) | **Done** — `brandFact()` |

What Store Level adds: **a brand-analysis step that writes the world**, and a PS2 shot grammar
instead of the fixed holiday storyboard.

## The analysis step ("the codex skill part")

One Gemini call. Input: `brand-import` output (name, description, 400 chars of copy, palette,
up to 8 product names + images). Output: strict JSON, nothing free-form.

```jsonc
{
  "city": "Mexico City",              // derived from brand language, product names, copy
  "street": "tree-lined avenue, taquería and newsstand across the road, dusk",
  "clock": "19:04 // CDMX",           // goes in the HUD top-left
  "storefront": "narrow two-story shop, tiled stucco, neon sign carrying the logo",
  "interior_zones": ["front floor", "fitted wall", "back room", "mirror / fit-check"],
  "materials": "concrete floor, oak slatwall, warm fluorescent strips",
  "hero_products": [ /* 6, each {name, image, shot} */ ],
  "cta_keyword": "BEISBOL"
}
```

Palette and logo are **not** invented — they come straight off the import.
Products are **not** invented — only real SKUs from `/products.json`.

## The 10 shots (20 frames: start + end each)

Beat sheet locked from the Chrome Hearts reel (3M views) — see `madden-media-viral-ps2-formula`.
Camera grammar is fixed; the world inside it is per-brand.

| # | Beat | HUD |
|---|---|---|
| 01 | Exterior establishing — their sign on the street the analysis picked | location + time, `CHAPTER 01`, minimap |
| 02 | Walk up to the door, glowing floor marker | `[X] PRESS X TO ENTER` |
| 03 | Interior reveal, past the logo wall | `INTERIOR` |
| 04 | Hero product on a glowing ring | `[X] PRESS X TO OBTAIN` |
| 05 | Item goes on the body | `[Y] PRESS Y TO EQUIP` |
| 06 | Product wall / rack browse | `[X] INSPECT` |
| 07 | Second category — case or shelf | selection brackets |
| 08 | Stairs or back room | `LEVEL 02` |
| 09 | Fit check, 3-look grid of real products | `LOOK 01/03` · `[Y] SWAP` |
| 10 | Hero shot + the only text in the video | `comment "<KEYWORD>" to get one for your brand` |

## Style lock (non-negotiable, from the rejection history)

- Adult-proportioned blocky low-poly human, faceless, third person from behind, **never chibi or toy**
- Same character and outfit for all 10 shots — locked character sheet passed as a reference on every frame
- Normal product scale in credible retail architecture — no tiny store with a giant shoe
- Logos preserved exactly off the import, never enlarged or redrawn
- No mixed realistic/PS2 frames

## Animation: Kling 3.0 Pro, not Seedance

Brand Drop's film node uses Seedance 2.5 multi-reference with native audio. **Do not reuse that here.**
fal's Seedance "likeness of real people" filter rejected ~half of our PS2 character frames across
three separate campaigns (TNF×KAWS, PRIMAL VISION: 17 of 30 rejected). Kling accepted the same frames
every time. A 50% rejection rate is fatal in a customer-facing template.

Cost: Kling is also cheaper. Trade-off is the reel comes out silent and needs assembly — that's what
the Godspeed pipeline already does.

## Cost per customer run

From Godspeed and PRIMAL VISION actuals:

| Step | Credits |
|---|---|
| Brand import + analysis + QA (Gemini) | ~0 |
| 20 stills, nano banana pro, 9:16 | ~40 |
| 10 clips, Kling 3.0 Pro | ~60–80 |
| **Total** | **~100–120** |

Worth reading next to `fuse-credit-pricing-underwater` before this gets priced.

## Build order

1. `_shared/store-level-analysis.ts` — the Gemini call + JSON schema + sanitising
2. `_shared/store-level-graph.ts` — clone of `buildBrandDropGraph`, 10 shots × 2 frames, Kling film nodes
3. `_shared/store-level-qa.ts` — fork of `brand-drop-qa.ts`, checks: character consistent, products real,
   logo unmodified, HUD legible, PS2 not cartoon
4. Seed as `visibility: admins`, `review_status: Unreviewed`, `is_active: false`
5. One paid test run on a real client store — **separate approval, with the number stated**
6. Only then: review status Approved

Deploy set is not just the new files — `_shared/executor.ts` is bundled into 10 functions.
See the `fuse-template-builder` skill before deploying.
