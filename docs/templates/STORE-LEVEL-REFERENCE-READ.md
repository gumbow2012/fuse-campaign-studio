# Store Level — what the winning videos actually do

Read off 10 reference frames Kade supplied 2026-12-08: Chrome Hearts (interior +
Miami courtyard x2), Godspeed Miami, Warren Lotas (exterior + pickup), Supreme x LV
London, BAPE Harajuku, Corteiz x Nike Tokyo, BAPE x Gentle Monster.

## Correction to the 2026-12-08 test report

I reported the render as the failure and proposed `retro-ps2`. Wrong on both counts.

None of the 10 references are degraded. No 480-line framebuffer, no texture
compression, no jaggies, no dithering. They are CLEAN modern high-res renders. The
"PS2" is **art direction** — blocky hands, simple faces, flat materials, third-person
game camera, chunky silhouettes — not image degradation.

`retro-ps2` pushes AWAY from the target, not toward it. The nano-banana-pro frames
were closer. The failure was never the renderer; it was that the frames are empty.

Verified separately: retro-ps2 does NOT leak the anchor character or the anchor's
dressing room. That question is closed, the answer is just no longer load-bearing.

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

- **Drop the degradation paragraph.** Replace with art-direction terms only: blocky
  low-poly forms, simple faces, flat materials, third-person game camera, clean
  modern render at full resolution.
- **Drop `retro-ps2` as a candidate.** Stay on nano-banana-pro.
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
