import { describe, expect, it } from "vitest";
import { isProductPageUrl, isProductSitemap, sitemapLocations } from "./brand-import.ts";

// The real shape served by uptownworldwide.shop, the Wix store that was told
// its own catalog was too small to build a level from.
const INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://www.uptownworldwide.shop/store-products-sitemap.xml</loc></sitemap>
  <sitemap><loc>https://www.uptownworldwide.shop/store-categories-sitemap.xml</loc></sitemap>
  <sitemap><loc>https://www.uptownworldwide.shop/pages-sitemap.xml</loc></sitemap>
</sitemapindex>`;

const LEAF = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://www.uptownworldwide.shop/product-page/uw-basic-tshirt-blue</loc></url>
  <url><loc>https://www.uptownworldwide.shop/product-page/uw-leaf-socks</loc></url>
  <url><loc>  https://www.uptownworldwide.shop/product-page/uw-mesh-shorts-white  </loc></url>
</urlset>`;

describe("sitemap catalog discovery", () => {
  it("reads every <loc>, trimming whitespace", () => {
    expect(sitemapLocations(LEAF)).toEqual([
      "https://www.uptownworldwide.shop/product-page/uw-basic-tshirt-blue",
      "https://www.uptownworldwide.shop/product-page/uw-leaf-socks",
      "https://www.uptownworldwide.shop/product-page/uw-mesh-shorts-white",
    ]);
  });

  it("picks the product sub-sitemap out of the index and no other", () => {
    const subs = sitemapLocations(INDEX).filter(isProductSitemap);
    expect(subs).toEqual(["https://www.uptownworldwide.shop/store-products-sitemap.xml"]);
  });

  it("finds enough product pages to clear the three-product floor", () => {
    const pages = sitemapLocations(LEAF).filter(isProductPageUrl);
    expect(pages.length).toBeGreaterThanOrEqual(3);
  });

  it("does not mistake a sitemap for a product page", () => {
    expect(isProductPageUrl("https://x.com/store-products-sitemap.xml")).toBe(false);
    expect(isProductPageUrl("https://x.com/product-page/tee")).toBe(true);
    expect(isProductPageUrl("https://x.com/products/tee")).toBe(true);
    expect(isProductPageUrl("https://x.com/about")).toBe(false);
  });
});
