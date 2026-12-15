/**
 * Shared product/garment category classification.
 * Single source of truth for the Brand Workspace (onboarding import step +
 * Brand Assets resolver). Keep in sync with nothing else — import from here.
 */

import type { ProductProfileType } from "@/services/productProfiles";

export const PRODUCT_CATEGORIES = [
  "Tops",
  "Bottoms",
  "Outerwear",
  "Accessories",
  "Jewelry",
  "Other",
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const PRODUCT_FILTERS = ["All", ...PRODUCT_CATEGORIES] as const;
export type ProductFilterId = (typeof PRODUCT_FILTERS)[number];

export interface ProductClassification {
  filter: ProductCategory;
  base: ProductProfileType;
  productType: string;
}

/**
 * Garment/product subtype table. Order within each group is MOST-SPECIFIC
 * FIRST so a "zip hoodie" is detected before "hoodie", and a "crewneck
 * sweater" keeps "crewneck sweater" rather than collapsing to a generic top.
 *
 * Why this exists: the old classifier collapsed every top to `rawType || "tee"`,
 * so a sweater with no explicit type string became "tee" and the master product
 * lock told the model `Product: tee` — the reported "sweater became a hoodie".
 * We now preserve the detected subtype as productType when no rawType is given.
 */
const SUBTYPE_GROUPS: Array<{
  filter: ProductCategory;
  base: ProductProfileType;
  /** [canonical productType, ...match tokens]; match tokens are substrings. */
  subtypes: Array<[string, ...string[]]>;
}> = [
  {
    filter: "Jewelry",
    base: "product",
    subtypes: [
      ["necklace", "necklace"],
      ["chain", "chain"],
      ["bracelet", "bracelet"],
      ["earrings", "earring"],
      ["pendant", "pendant"],
      ["ring", "ring"],
      ["jewelry", "jewel"],
    ],
  },
  {
    filter: "Outerwear",
    base: "garment",
    subtypes: [
      ["puffer jacket", "puffer"],
      ["bomber jacket", "bomber"],
      ["parka", "parka"],
      ["coat", "coat", "overcoat"],
      ["vest", "vest"],
      ["jacket", "jacket"],
    ],
  },
  {
    filter: "Bottoms",
    base: "garment",
    subtypes: [
      ["sweatpants", "sweatpant", "jogger"],
      ["cargo pants", "cargo"],
      ["jeans", "jean", "denim pant"],
      ["shorts", "short"],
      ["skirt", "skirt"],
      ["trousers", "trouser", "slacks"],
      ["pants", "pant"],
    ],
  },
  {
    filter: "Tops",
    base: "garment",
    subtypes: [
      // zip variants before plain hoodie; specific knits before generic tee
      ["zip hoodie", "zip hoodie", "zip-up hoodie", "full-zip", "zip up hood"],
      ["hoodie", "hoodie", "hooded sweatshirt", "pullover hood"],
      ["crewneck sweater", "crewneck sweater", "crew neck sweater"],
      ["crewneck", "crewneck", "crew neck", "sweatshirt"],
      ["sweater", "sweater", "knit", "cardigan"],
      ["jersey", "jersey"],
      ["long-sleeve shirt", "longsleeve", "long sleeve", "long-sleeve"],
      ["polo", "polo"],
      ["tank top", "tank", "sleeveless"],
      ["t-shirt", "t-shirt", "t shirt", "tee", "tshirt"],
      ["shirt", "button-up", "button down", "flannel", "shirt"],
      ["top", "top"],
    ],
  },
  {
    filter: "Bottoms",
    base: "garment",
    subtypes: [["dress", "dress", "gown"]], // dresses map to a garment, not "Other"
  },
  {
    filter: "Accessories",
    base: "product",
    subtypes: [
      ["beanie", "beanie"],
      ["snapback", "snapback"],
      ["cap", "cap"],
      ["hat", "hat"],
      ["sneakers", "sneaker", "trainer"],
      ["boots", "boot"],
      ["shoes", "shoe", "footwear", "loafer", "heel"],
      ["bag", "bag", "backpack", "tote", "duffel"],
      ["belt", "belt"],
      ["socks", "sock"],
      ["gloves", "glove"],
      ["scarf", "scarf"],
      ["sunglasses", "sunglass", "eyewear"],
    ],
  },
];

/**
 * Classifies a product by its title + raw type string, preserving the specific
 * garment subtype. `productType` is `rawType` when supplied, otherwise the most
 * specific subtype detected in the text, otherwise the group's canonical name.
 */
export function classifyProduct(title: string, rawType = ""): ProductClassification {
  const text = `${title} ${rawType}`.toLowerCase();

  for (const group of SUBTYPE_GROUPS) {
    for (const [canonical, ...tokens] of group.subtypes) {
      if (tokens.some((token) => text.includes(token))) {
        return {
          filter: group.filter,
          base: group.base,
          // Preserve an explicit rawType, else the detected subtype (never a
          // blanket "tee"). This is what flows into the master product lock.
          productType: rawType || canonical,
        };
      }
    }
  }

  return { filter: "Other", base: "product", productType: rawType || "other" };
}
