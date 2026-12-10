// Public PS2 gallery — past Madden Media campaign artwork used as homepage inspiration.
// Display-only metadata (no local paths, hashes or internal flags). Images live in
// public/ps2-gallery/. Curated 12-image shortlist, 2026-12-10.

export type Ps2GalleryItem = {
  id: string;
  src: string;
  thumb: string;
  width: number;
  height: number;
  caption: string;
  category: string;
  sourceType: string;
};

export const PS2_GALLERY: Ps2GalleryItem[] = [
  {"id": "affliction", "src": "/ps2-gallery/affliction.webp", "thumb": "/ps2-gallery/affliction-thumb.webp", "width": 900, "height": 1600, "caption": "Picking a graphic tee off the rack", "category": "Products", "sourceType": "source_still"},
  {"id": "apostolz", "src": "/ps2-gallery/apostolz.webp", "thumb": "/ps2-gallery/apostolz-thumb.webp", "width": 900, "height": 1600, "caption": "A quiet stone chapel interior", "category": "Worlds", "sourceType": "source_still"},
  {"id": "bape-snowbound", "src": "/ps2-gallery/bape-snowbound.webp", "thumb": "/ps2-gallery/bape-snowbound-thumb.webp", "width": 900, "height": 1600, "caption": "A snowbound igloo storefront", "category": "Stores", "sourceType": "source_still"},
  {"id": "bape-tokyo", "src": "/ps2-gallery/bape-tokyo.webp", "thumb": "/ps2-gallery/bape-tokyo-thumb.webp", "width": 900, "height": 1600, "caption": "Running through a neon streetwear store", "category": "Stores", "sourceType": "source_still"},
  {"id": "carti", "src": "/ps2-gallery/carti.webp", "thumb": "/ps2-gallery/carti-thumb.webp", "width": 900, "height": 1600, "caption": "A yellow corridor to a locked door", "category": "Interiors", "sourceType": "source_still"},
  {"id": "chrome-caesars", "src": "/ps2-gallery/chrome-caesars.webp", "thumb": "/ps2-gallery/chrome-caesars-thumb.webp", "width": 893, "height": 1600, "caption": "A marble staircase hall reveal", "category": "Interiors", "sourceType": "source_still"},
  {"id": "dandy-summer", "src": "/ps2-gallery/dandy-summer.webp", "thumb": "/ps2-gallery/dandy-summer-thumb.webp", "width": 900, "height": 1600, "caption": "A sports car outside a city storefront", "category": "Vehicles", "sourceType": "source_still"},
  {"id": "insomnia-tokyo", "src": "/ps2-gallery/insomnia-tokyo.webp", "thumb": "/ps2-gallery/insomnia-tokyo-thumb.webp", "width": 900, "height": 1600, "caption": "A storefront reveal on a Tokyo side street", "category": "Stores", "sourceType": "source_still"},
  {"id": "outlaw", "src": "/ps2-gallery/outlaw.webp", "thumb": "/ps2-gallery/outlaw-thumb.webp", "width": 900, "height": 1600, "caption": "A snowmobile chase through powder pines", "category": "Vehicles", "sourceType": "source_still"},
  {"id": "polvo", "src": "/ps2-gallery/polvo.webp", "thumb": "/ps2-gallery/polvo-thumb.webp", "width": 900, "height": 1600, "caption": "A desert buggy pulling up to a gas station", "category": "Vehicles", "sourceType": "source_still"},
  {"id": "primal-vision", "src": "/ps2-gallery/primal-vision.webp", "thumb": "/ps2-gallery/primal-vision-thumb.webp", "width": 900, "height": 1600, "caption": "A glass-front pop-up at dusk", "category": "Stores", "sourceType": "source_still"},
  {"id": "supreme-akira", "src": "/ps2-gallery/supreme-akira.webp", "thumb": "/ps2-gallery/supreme-akira-thumb.webp", "width": 900, "height": 1600, "caption": "A night-city motorcycle slide", "category": "Vehicles", "sourceType": "source_still"},
];
