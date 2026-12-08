# Store Level — what the winning videos actually do

Read off 10 reference frames Kade supplied 2026-12-08: Chrome Hearts (interior +
Miami courtyard x2), Godspeed Miami, Warren Lotas (exterior + pickup), Supreme x LV
London, BAPE Harajuku, Corteiz x Nike Tokyo, BAPE x Gentle Monster.

## Two targets, not one — corrected twice on 2026-12-08

I got this wrong in both directions before landing it. Recording both so nobody
repeats either.

**Wrong #1.** After the first test I called the PS2 render the failure and
proposed switching the still model to `retro-ps2`.

**Wrong #2.** Kade then supplied 10 frames from the videos he wants to match.
None are degraded, so I reversed: said `retro-ps2` was wrong, kept
nano-banana-pro, and shipped a v2 pass. v2 got the structure right and the
rendering badly wrong — flat, bright, sterile, reads like a mobile game.

**What was actually true.** There are TWO reference sets and they carry
different things:

| Set | Carries | Looks like |
|---|---|---|
| The 10 brand videos (Corteiz, Godspeed, Supreme x LV, Warren Lotas, BAPE) | the **structure** — brand-as-architecture, named landmark, in-frame HUD, floating product, action pose | clean modern render |
| The Retro Engine showcase (lowrider/taqueria, 2am laundromat, desert road, swap meet) | the **rendering** — deep purple skies, warm bloom on every light source, real texture grain, chunky confident polys, haze, heavy contrast | our own `retro-ps2` |

The template is **both**: `retro-ps2` rendering carrying the v2 level structure.
Verified on three beats (v3) — exterior, pickup, equip — and the style matches
the showcase set.

So `retro-ps2` IS the still model. Do not re-litigate this without putting the
candidate frames beside the showcase images.

Two things that matter when prompting it:
- **Send no style words at all.** It supplies the whole style block. "Rendered
  clean and sharp", "no film grain", "no pixelation" actively fight the look
  that makes these good. Scene + HUD only.
- **`stripConflicts` strips its target word wherever it appears, negation
  included.** A prompt carrying its own negative list comes out as word salad
  ("no PBR" -> "no,"; "no 8-bit pixel art" -> "no."). Another reason to send no
  style words — and a real defect in the stripper for any caller that does.

Separately verified: `retro-ps2` does NOT leak the anchor character or the
anchor dressing room through a supplied character sheet. That question is closed.

## Frame-by-frame

| # | Brand | Beat | What carries it |
|---|-------|------|-----------------|
| 1 | Chrome Hearts | interior corridor | near-black room, warm pools; ornate CH door; floating blue key icon + OPEN; 3-slot inventory HUD bottom-right; character in head-to-toe CH incl. "Las Vegas" pants |
| 2 | Godspeed | exterior | hard Miami daylight, palm shadows across pavement; green script logo spanning the whole glass front; `[X] PRESS X TO ENTER` |
| 3 | Warren Lotas | exterior | two-storey flaming-skull mural IS the facade; doors open, interior visible (motorcycle, posters); character in cowboy hat + purple western shirt; `PRESS X TO ENTER` |
| 4 | Warren Lotas | pickup | hoodie **floats unworn**, hovering over a glowing blue ring; character arms-out reacting; `[X] PRESS X TO PICK UP` |
| 5 | Supreme x LV | exterior | Tower Bridge at sunset; store is a giant monogrammed LV trunk; `LONDON / TOWER BRIDGE — CHAPTER 01` title card; `[X] ENTER STORE` in world space |
| 6 | BAPE | exterior | Harajuku neon at night; camo wall; character is the BAPE mascot standing on a glowing ring |
| 7 | Chrome Hearts | activity | pink Miami mansion wallpapered in crosses; character **dribbling a basketball** at a CH hoop |
| 8 | Chrome Hearts | approach | same mansion, dense cross-covered wall, brick courtyard |
| 9 | Corteiz x Nike | exterior | **best in the set.** Store is a giant blue shoebox; the real SKU label (`CRTZ SHOX R419 MYSTIQUE`, size 4½, barcode) rendered at architectural scale; character in a full blue Corteiz tracksuit colour-matched to the box; Rainbow Bridge sunset; minimap w/ compass; `TOKYO / ODAIBA — CHAPTER 01`; `[X] ENTER NOW` |
| 10 | BAPE x Gentle Monster | pickup/try-on | chapter header `PRIMAL VISION ⌖ OPTICAL WING`; white optical store, robot arm; mascot holding glasses up; `STA-SPIRE ACQUIRED.` toast + filled inventory slot; `⊗ TRY ON`; minimap |

## The patterns, ranked by how badly the current template misses them

### 1. The character wears the brand, head to toe
Every single frame. Chrome Hearts guy is in Chrome Hearts. Warren Lotas guy is a
western fit. Corteiz guy is in a full blue tracksuit **colour-matched to the store**.
BAPE is literally the mascot.

Current template: a blank black tee and grey jeans. A nobody. Deliberately
unbranded so one sheet serves every customer — and that decision is the single
biggest reason the frames are dead. The avatar IS the brand's customer.

### 2. The architecture is the logo
Not a shop with a sign above the door. The building is MADE of the brand:
a monogram trunk, a shoebox with its own SKU label, a mansion wallpapered in
crosses, a camo wall, a two-storey skull.

Current template: generic stucco storefront, small lit box sign. The logo is
decoration. It needs to be the building material.

### 3. The HUD is in the frame and it is the whole point
`PRESS X TO ENTER`, `PRESS X TO PICK UP`, `STA-SPIRE ACQUIRED`, inventory slots,
minimap with compass, chapter headers. This is what makes it read as a game
instead of a 3D render.

Current template says, in every single prompt: *"No text, letterforms, HUD or
captions anywhere in the image. The HUD is composited afterwards."* And the
compositor was never built. So the frames ship with nothing. **This line has to go.**

### 4. Named real landmark + chapter card
`LONDON / TOWER BRIDGE — CHAPTER 01`. `TOKYO / ODAIBA — CHAPTER 01`. Miami.
Harajuku. It places the brand in a world city and implies a series.

Current template: "a busy avenue at dusk." Anonymous.

### 5. The product floats, glows, and is unworn
Warren Lotas hoodie hovers over a blue ring. That is loot-drop language.

Current template: hat sitting flat on a concrete plinth. That is a retail display.

### 6. The character is DOING something
Mid-stride, hand on the handle, arms out reacting to a pickup, dribbling a
basketball, holding glasses up to the light.

Current template: standing with arms at his sides, twice.

### 7. One decisive lighting condition per frame
Hard Miami noon with palm shadows. Tokyo sunset pink. London sunset orange.
Chrome Hearts near-black with warm pools. Every frame commits.

Current template: flat grey-brown dusk outside, flat warm fluorescent inside.

### 8. Deep perspective in 9:16
Long corridor, long street, store interior receding. Depth, never flat elevation.

## What changes in the template

- **Drop the hand-written style block, send the LOCKED one.** Correction to the
  first draft of this doc: `retro-ps2` is an endpoint, not a stylist. The look is
  the locked style text (`RETRO_WORLD*` in `retro-equip-graph.ts`) plus the
  approved anchor frame as reference 1 — the Studio wraps a user's words in it,
  but a template that goes through the executor has to send it itself. So Store
  Level sends a derived variant and writes no style words of its own.
- **`retro-ps2` is the still model.** Not nano-banana-pro. Caveat: it outputs 720x1280 at 9:16, so a 1080-wide deliverable needs an upscale step.
- **Delete the "no HUD" sentence from all 20 prompts.** Put the HUD in the frame:
  per-beat prompt text for the enter prompt, pickup prompt, acquired toast,
  inventory row, minimap, chapter card.
- **Character sheet becomes per-brand, not global.** Generate the avatar wearing
  the customer's own products as beat zero of the run, then lock THAT sheet for
  the remaining frames. Costs one extra still; it is the difference.
- **Analysis must output the landmark and the facade concept**, not just a street
  description: which real landmark, and how the brand's graphic language becomes
  the building (wrap / monogram / oversized product / mural / material).
- **Hero product beat: floating, rotating, unworn, over a glowing ring.**
- **Every beat gets an explicit action verb and an explicit light condition.**

## What actually shipped (2026-12-08)

Code, with the reasons that are not obvious from it:

- **`RETRO_WORLD_BRANDED_CHARACTER`** (new, in `retro-equip-graph.ts`). The full
  style lock minus two sentences: the dressing-room one (ROOM_SENTENCE_INDEX —
  the scene is the brand's own city) and `WORLD_PARTS[6]`, which tells the model
  that any logo on the character reference's clothing "belongs to a different
  brand: leave every one of them out." True for Outfit Equip, where the character
  is a stock person. On Store Level that sentence deletes the artwork we are
  selling — and it was measured doing exactly that, on two of three test frames.
  Replaced with the positive version: the sheet's garments ARE the brand's, keep
  every mark. The avatar sheet itself still uses `RETRO_WORLD_STYLE_ONLY`, where
  the strip-the-logos sentence is correct (its character is the stock man).
- **The product photo now rides along on every frame.** `storeLevelProductPhotos`
  attaches the outfit photos to all 20 stills plus the shot's own hero photo,
  capped at three. The first pass described the branded garment in words and
  attached no photo of it; it held on close-ups and vanished on the wide and
  back-turned frames. A described garment is a suggestion.
- **Beat zero avatar node** (`STORE_LEVEL_IDS.avatar`). The locked sheet feeds it,
  it feeds all 20 stills. This also makes the QA gate coherent: "wearing the
  brand's artwork, matching the model sheet" was unanswerable while the model
  sheet wore blank clothes.
- **The clip gate counted node types.** With a 21st image node it demanded a QA
  verdict for the avatar, which never gets one, so every clip would have thrown
  "All 20 Store Level frames must exist" forever. Now counted by shot address.
- **`submitRetroStyledImageJob`** in `fal.ts`: the generic queue-to-webhook submit
  on the retro endpoint. `submitRetroEquipImageJob` delegates to it. The QA
  resubmit goes through it too — a retry on the plain image model came back
  off-style and failed the very gate that ordered it.

Still open: the stills render 720x1280 and the reel is 1080x1920, so an upscale
step is owed. The avatar frame itself is not QA'd (one bad sheet poisons twenty
frames; the stills' gate catches the consequence, not the cause). The HUD is
drawn by the model rather than composited like `retro-equip-hud.ts` does — if the
lettering garbles in testing, that compositor is the upgrade path, not a prompt
reword.
