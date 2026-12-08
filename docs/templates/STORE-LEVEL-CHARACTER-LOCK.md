# Store Level — LOCKED player character sheet

`LOCKED-player-sheet.png` — Kade locked this 2026-12-08.

Job `681edba2-1b03-4d05-8765-2c031545d27c`, nano_banana_pro, 16:9, 2752x1536.

Why this one: the only candidate with a true four-view turnaround (front,
three-quarter, real side, back). Flattest and most anonymous face, blockiest
mitten hands. A gave three near-frontal views and one back. C's dithering came
back as print halftone with black outlines — the cel-shaded failure mode.

None of the three rendered as genuine PS2/PS1 grit; all read as clean low-poly.
That is accepted on purpose: this sheet's job is IDENTITY, not look. The era
treatment is applied per shot by STORE_LEVEL_STYLE in all twenty prompts, and a
clean reference anchors the character without compounding artifacts.

Deliberate properties, do not "fix" them:
- plain unbranded black tee, grey jeans, white low-tops — one sheet serves every
  customer, their products layer on at the OBTAIN and EQUIP beats
- BARE HEAD — shot 5 is PRESS Y TO EQUIP putting their hat on him

Still to do: upload to FUSE Supabase storage and pass its asset id to
`buildStoreLevelGraph(characterAssetId, logoAssetId)`.
