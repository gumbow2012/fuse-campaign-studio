/**
 * Retro Engine anchor pool.
 *
 * Every generation used to ride on ONE approved frame. That frame got the engine to 100%
 * first-pass over 30 prompts, so the pool is NOT here to raise the pass rate — it cannot; the
 * pass rate is already 100%. It is here for the thing the grader does not measure and in fact
 * rewards the wrong way: the rubric scores a frame on how closely it matches the anchor, so a
 * single anchor scores best when every picture the customer gets looks like every other one.
 * A brand generating forty images for a drop does not want forty variations of the same dusk.
 *
 * Each entry is an engine output that the grader already passed (scores 64-79 against a
 * threshold of 58), which means they are HUD-free and carry no brand marks — the two things the
 * curated training corpus had to be cleaned of. They cost nothing: they were the eval set.
 *
 * A wrong bucket is harmless. The anchor is style-only (see ANCHOR_IS_STYLE_ONLY in
 * retro-engine.ts) so any on-style frame does the job; matching the subject just means the
 * lighting and depth it demonstrates are the ones this scene needs. That is why plain keyword
 * matching is enough here and an LLM classifier would be a round trip spent on a tie-break.
 */

const BUCKET = "https://ykrrwgkxgidoavtzcumk.supabase.co/storage/v1/object/public/fuse-public/retro-anchors";

export const RETRO_ANCHOR_CATEGORIES = [
  "people", "product", "vehicle", "interior", "storefront",
  "crowd", "street", "sports", "nightlife", "food", "animal", "signage",
] as const;
export type RetroAnchorCategory = typeof RETRO_ANCHOR_CATEGORIES[number];

export function retroAnchorUrl(category: RetroAnchorCategory) {
  return `${BUCKET}/${category}.png`;
}

/**
 * Ordered most specific first; the first match wins, so order is behaviour.
 *
 * Two rules learned by getting them wrong:
 *   · Every alternation is closed with \b. Without it "bar" inside "barbershop" routed a
 *     barbershop interior to the nightlife anchor.
 *   · A word that belongs to two buckets is spelled out in the bucket that should lose it.
 *     "baseball" is not a sports keyword, because a fitted baseball cap is a product; sports
 *     asks for "baseball diamond". Same reason food does not claim the bare word "plate".
 */
const SUFFIX = "(?:s|es|ing|ed)?\\b";
function kw(...words: string[]) {
  return new RegExp(`\\b(?:${words.join("|")})${SUFFIX}`, "i");
}

const KEYWORDS: Array<[RetroAnchorCategory, RegExp]> = [
  ["food", kw("taco", "burrito", "food", "meal", "grill", "vendor cart", "taqueria",
              "snack", "dish", "cook", "hot sauce", "restaurant interior",
              // Added 2026-12-06 after the first A/B: three food/interior/storefront prompts
              // fell through to the `street` default because the table only knew the words
              // that happened to appear in the 30 benchmark prompts.
              "donut", "doughnut", "bakery", "deli", "diner", "cafe", "coffee", "pizzeria",
              "ice ?cream", "candy", "juice bar", "butcher")],
  ["animal", kw("dog", "pitbull", "cat", "bird", "pigeon", "animal", "puppy", "horse", "rooster")],
  ["signage", kw("sign", "signage", "mural", "billboard", "marquee", "banner", "graffiti", "lettering")],
  ["sports", kw("basketball court", "baseball diamond", "baseball field", "batting cage",
                "soccer", "football field", "skate ?park", "boxing gym", "tennis court",
                "stadium", "gym", "chain net")],
  ["nightlife", kw("club", "dj", "nightclub", "bar", "lounge", "rave", "velvet rope",
                   "parking lot meet", "headlight")],
  ["crowd", kw("crowd", "queue", "lined up", "line of people", "group of people", "audience")],
  ["vehicle", kw("car", "truck", "lowrider", "motorcycle", "bike", "moped", "van",
                 // `bus` alone swallowed "bus stop", which is a place to stand, not a vehicle.
                 "bus(?! ?stop)",
                 "scooter", "jeep", "atv", "utv", "vehicle", "drive", "driving")],
  ["storefront", kw("store ?front", "shop ?front", "strip mall", "liquor store", "bodega",
                    "swap meet", "boutique", "mall",
                    "pawn shop", "smoke shop", "corner store", "convenience store",
                    "newsstand", "awning", "barred window", "roll ?up door", "shop window")],
  ["interior", kw("interior", "inside", "bedroom", "living room", "barbershop", "salon",
                  "hallway", "corridor", "office", "indoors",
                  "laundromat", "laundry", "locker ?room", "waiting room", "lobby",
                  "basement", "stairwell", "kitchen", "bathroom", "arcade")],
  // `kw()` closes every alternation with \b, so "teen" does NOT match "teenager" — the
  // longer word has to be listed in its own right. Same trap as "bar" inside "barbershop",
  // in the other direction.
  ["people", kw("man", "men", "woman", "women", "guy", "girl", "person", "model", "friend",
                "kid", "teen", "teenager", "boy", "portrait", "crew", "dude", "couple")],
  ["product", kw("hat", "cap", "cuban link", "necklace", "jewelry", "shoe", "sneaker", "hoodie",
                 "tee", "t-shirt", "shirt", "jersey", "jacket", "bag", "watch", "product",
                 "laid out", "close[- ]?up")],
  ["street", kw("street", "alley", "sidewalk", "intersection", "road", "overpass", "freeway",
                "block", "corner", "avenue", "crosswalk")],
];

export const DEFAULT_RETRO_ANCHOR: RetroAnchorCategory = "street";

export function pickRetroAnchorCategory(prompt: string): RetroAnchorCategory {
  const p = String(prompt ?? "");
  for (const [cat, re] of KEYWORDS) if (re.test(p)) return cat;
  return DEFAULT_RETRO_ANCHOR;
}

/**
 * The style guide stored in the database stays the fallback. If the pool is ever unreachable the
 * engine must still generate rather than fail — one slightly less apt anchor is not an outage.
 */
export function pickRetroAnchor(prompt: string, fallbackUrl: string) {
  const category = pickRetroAnchorCategory(prompt);
  const url = retroAnchorUrl(category);
  return { category, url, fallbackUrl };
}
