/**
 * STORE LEVEL — turn a pasted link into a prepared run.
 *
 * Reuses Brand Drop's fetcher deliberately: it already refuses private
 * addresses, credentialled URLs, oversized bodies and redirect loops, and that
 * is not a wheel worth reinventing on a public, unauthenticated entry point.
 */
import {
  extractFromHtml,
  extractStorefrontProducts,
  isProductPageUrl,
  isProductSitemap,
  mapShopifyProduct,
  sitemapLocations,
} from "./brand-import.ts";
import { brandDropLogoCandidates } from "./brand-drop-storyboard.ts";
import { brandFact } from "./brand-drop.ts";
import { readBrandDropPublicUrl } from "./brand-drop-runtime.ts";
import { analyseStoreLevelWorld } from "./store-level-analysis.ts";
import { STORE_LEVEL_RECIPE } from "./store-level-shots.ts";
import { storeLevelInputs, type StoreLevelContext, type StoreLevelNode } from "./store-level-graph.ts";
import type { createAdminClient } from "./supabase-admin.ts";

type Admin = ReturnType<typeof createAdminClient>;
const SUPPORTED = ["image/jpeg", "image/png", "image/webp"];
const b64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};

export async function prepareStoreLevel(
  admin: Admin,
  nodes: StoreLevelNode[],
  inputs: Record<string, unknown>,
  jobId: string,
): Promise<StoreLevelContext | null> {
  const raw = storeLevelInputs(nodes, inputs);
  if (!raw) return null;

  const page = await readBrandDropPublicUrl(raw.website, 3 * 1024 * 1024);
  if (!page.type.includes("html")) throw new Error("That link must open a store page.");
  const html = new TextDecoder().decode(page.bytes);
  const base = new URL(page.url);
  const extracted = extractFromHtml(html, base);

  let catalog = extractStorefrontProducts(html, base);
  try {
    const feed = await readBrandDropPublicUrl(new URL("/products.json?limit=120", base).toString(), 4 * 1024 * 1024);
    const json = JSON.parse(new TextDecoder().decode(feed.bytes));
    // An EMPTY products array must not wipe what the page gave us: a locked or
    // empty Shopify feed used to overwrite a good catalog with nothing.
    if (Array.isArray(json.products) && json.products.length) {
      catalog = json.products.slice(0, 120).map((p: Record<string, unknown>) => mapShopifyProduct(p, base)).filter(Boolean) as typeof catalog;
    }
  } catch { /* Non-Shopify stores fall back to what the page itself listed. */ }
  catalog = catalog.filter((p) => p.title && p.imageUrl);

  // extractStorefrontProducts reads ONE page's OpenGraph tags, so off Shopify it
  // can never return the three products this needs -- every Wix/Squarespace store
  // failed here and was told its own catalog was too small. Read the product
  // sitemap those platforms publish instead.
  if (catalog.length < 3) catalog = await catalogFromSitemap(base, catalog);

  catalog = catalog.slice(0, 24);
  if (catalog.length < 3) {
    throw new Error(
      "We could not read a product catalog from that link. Store Level needs a store that lists its products publicly — paste the main store page, and check the products are visible without logging in. No generation was started.",
    );
  }

  const logos: Array<{ source: string; bytes: Uint8Array; type: string }> = [];
  for (const url of brandDropLogoCandidates(html, base, extracted.logoCandidates).slice(0, 6)) {
    if (logos.length === 3) break;
    try {
      const asset = await readBrandDropPublicUrl(url);
      if (SUPPORTED.includes(asset.type)) logos.push({ source: asset.url, ...asset });
    } catch { /* Try the next candidate. */ }
  }
  if (!logos.length) throw new Error("No usable logo image was found on that store. No generation was started.");

  const productNames = catalog.map((p) => brandFact(p.title, 80));
  const analysis = await analyseStoreLevelWorld(
    {
      storeName: extracted.storeName ?? base.hostname,
      domain: base.hostname,
      description: extracted.description ?? "",
      productNames,
    },
    logos.map((logo) => ({ mimeType: logo.type, data: b64(logo.bytes) })),
  );

  const chosen = logos[analysis.logoIndex];
  const ext = chosen.type === "image/jpeg" ? "jpg" : chosen.type === "image/webp" ? "webp" : "png";
  const path = `system/jobs/${jobId}/store-level/logo.${ext}`;
  const { error } = await admin.storage.from("fuse-assets").upload(path, chosen.bytes, { upsert: true, contentType: chosen.type });
  if (error) throw new Error(error.message);

  const { logoIndex: _ignored, ...world } = analysis;
  return {
    recipe: STORE_LEVEL_RECIPE,
    website: raw.website,
    brand: brandFact(extracted.storeName ?? base.hostname, 80),
    domain: base.hostname,
    description: brandFact(extracted.description ?? "", 400),
    colors: (extracted.colorCandidates ?? []).slice(0, 8),
    logo: path,
    productNames,
    imageUrls: catalog.map((p) => p.imageUrl ?? ""),
    world,
    importedAt: new Date().toISOString(),
  };
}

/**
 * Products from the store's own sitemap, for platforms whose catalog is not in
 * the HTML. Walks the index to the product sitemap, then reads each product
 * page's OpenGraph tags with the extractor that already handles one page.
 */
async function catalogFromSitemap(
  base: URL,
  existing: ReturnType<typeof extractStorefrontProducts>,
): Promise<ReturnType<typeof extractStorefrontProducts>> {
  const found = [...existing];
  const seen = new Set(found.map((p) => p.url));
  try {
    const index = await readBrandDropPublicUrl(new URL("/sitemap.xml", base).toString(), 2 * 1024 * 1024);
    const locs = sitemapLocations(new TextDecoder().decode(index.bytes));

    let pages = locs.filter(isProductPageUrl);
    for (const sub of locs.filter(isProductSitemap).slice(0, 2)) {
      if (pages.length >= 12) break;
      try {
        const leaf = await readBrandDropPublicUrl(sub, 4 * 1024 * 1024);
        pages = pages.concat(sitemapLocations(new TextDecoder().decode(leaf.bytes)).filter(isProductPageUrl));
      } catch { /* Try the next sub-sitemap. */ }
    }

    for (const url of pages.slice(0, 14)) {
      if (found.length >= 12) break;
      if (seen.has(url)) continue;
      try {
        const page = await readBrandDropPublicUrl(url, 3 * 1024 * 1024);
        if (!page.type.includes("html")) continue;
        for (const product of extractStorefrontProducts(new TextDecoder().decode(page.bytes), new URL(page.url))) {
          if (!product.title || !product.imageUrl || seen.has(product.url)) continue;
          seen.add(product.url);
          found.push(product);
        }
      } catch { /* Skip a page that will not load. */ }
    }
  } catch { /* No sitemap: the caller reports the catalog it has. */ }
  return found;
}
