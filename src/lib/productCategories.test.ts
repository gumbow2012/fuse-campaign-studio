import { describe, expect, it } from "vitest";
import { classifyProduct } from "./productCategories";

describe("classifyProduct — garment subtype preservation (P6)", () => {
  it("keeps a sweater a sweater instead of collapsing to a generic tee", () => {
    const c = classifyProduct("Classic Crewneck Sweater");
    expect(c.filter).toBe("Tops");
    expect(c.base).toBe("garment");
    // The regression: productType must NOT fall back to "tee".
    expect(c.productType).not.toBe("tee");
    expect(c.productType).toContain("crewneck");
  });

  it("distinguishes sweater vs hoodie (the reported identity swap)", () => {
    expect(classifyProduct("Oversized Hoodie").productType).toBe("hoodie");
    expect(classifyProduct("Merino Sweater").productType).toBe("sweater");
    expect(classifyProduct("Hoodie").productType).not.toBe(classifyProduct("Sweater").productType);
  });

  it("detects the most specific top subtype first", () => {
    expect(classifyProduct("Full-Zip Hoodie").productType).toBe("zip hoodie");
    expect(classifyProduct("Pique Polo").productType).toBe("polo");
    expect(classifyProduct("Ribbed Tank Top").productType).toBe("tank top");
    expect(classifyProduct("Long Sleeve Henley").productType).toBe("long-sleeve shirt");
    expect(classifyProduct("Vintage Jersey").productType).toBe("jersey");
    expect(classifyProduct("Cotton Tee").productType).toBe("t-shirt");
  });

  it("preserves an explicit rawType over the detected subtype", () => {
    expect(classifyProduct("Mystery Item", "zip hoodie").productType).toBe("zip hoodie");
    expect(classifyProduct("Classic Sweater", "crewneck sweater").productType).toBe("crewneck sweater");
  });

  it("classifies outerwear subtypes (puffer vs jacket vs vest)", () => {
    expect(classifyProduct("Down Puffer Jacket")).toMatchObject({ filter: "Outerwear", productType: "puffer jacket" });
    expect(classifyProduct("Bomber Jacket").productType).toBe("bomber jacket");
    expect(classifyProduct("Utility Vest")).toMatchObject({ filter: "Outerwear", productType: "vest" });
  });

  it("classifies bottoms subtypes (sweatpants vs jeans vs shorts) and dresses as garments", () => {
    expect(classifyProduct("Fleece Sweatpants")).toMatchObject({ filter: "Bottoms", productType: "sweatpants" });
    expect(classifyProduct("Slim Jeans").productType).toBe("jeans");
    expect(classifyProduct("Cargo Shorts").productType).toBe("cargo pants"); // "cargo" wins over "short"
    expect(classifyProduct("Summer Dress")).toMatchObject({ filter: "Bottoms", base: "garment", productType: "dress" });
  });

  it("classifies accessories and footwear with subtype, not a blanket 'accessory'", () => {
    expect(classifyProduct("Fitted Snapback")).toMatchObject({ filter: "Accessories", productType: "snapback" });
    expect(classifyProduct("Wool Beanie").productType).toBe("beanie");
    expect(classifyProduct("Canvas Sneakers").productType).toBe("sneakers");
    expect(classifyProduct("Leather Boots").productType).toBe("boots");
  });

  it("classifies jewelry subtypes", () => {
    expect(classifyProduct("Cuban Link Chain")).toMatchObject({ filter: "Jewelry", productType: "chain" });
    expect(classifyProduct("Signet Ring").productType).toBe("ring");
  });

  it("falls back to 'other' only when nothing matches", () => {
    expect(classifyProduct("Gift Card")).toMatchObject({ filter: "Other", productType: "other" });
    expect(classifyProduct("Mystery Box", "collectible").productType).toBe("collectible");
  });
});
