import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Check, Loader2, Link2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { track } from "@/lib/analytics/track";
import {
  importBrandFromWebsite,
  importSourceLabel,
  stashBrandImport,
  type BrandImportCandidates,
} from "@/services/brandImport";

/**
 * "Start from your store" — paste a storefront URL, see FUSE pull the brand out of it.
 *
 * Kade, 2026-12-08: "i want a paste link to website option that is a template that goes in
 * extracts their logo, items."
 *
 * Nothing here is new machinery. The `brand-import` edge function has done this since
 * Phase 2 — it reads the public page and, for Shopify, the public /products.json, and
 * returns CANDIDATES only: store name, favicon, logo images, a colour palette and up to
 * 120 products. It never calls a model, never invents a field and never writes to the
 * database. The only thing missing was a door: it was reachable solely from inside
 * /app/brand, which sits behind both CustomerRoute and PaidRoute, so nobody could see it
 * until after they had signed up and paid.
 *
 * That is backwards for the best demo FUSE has. `verify_jwt = false` on the function, so
 * this section runs for a logged-out stranger: they paste their shop and watch their own
 * logo and products appear before being asked for anything. The account wall comes after
 * the proof, not before it.
 *
 * Measured against real client stores on 2026-12-08, through the deployed function:
 * beisbolmxshop 120 products, lostxsoulz 120, golferosanonimos 91, trialerror88 58,
 * legacylidsco 19, apstlz 14, tradecultureco 12, outlawterrain 9, thepolvoshop 6 — each
 * with logos and an 8-colour palette. allthewealth.com returns nothing (no public product
 * feed), which is why the failure path below prints the function's own sentence instead of
 * pretending the store is empty.
 */
export default function BrandLinkSection() {
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [found, setFound] = useState<BrandImportCandidates | null>(null);

  const runImport = async (event: React.FormEvent) => {
    event.preventDefault();
    const target = url.trim();
    if (!target || busy) return;
    setBusy(true);
    setFailure(null);
    setFound(null);
    track("home_brand_import_submit", { surface: "home_brand_link" });

    const result = await importBrandFromWebsite(target);
    setBusy(false);

    if (!result.ok) {
      // The function writes a human sentence for every failure. Show that, never a guess
      // about why — "we couldn't read this store" is true; "your store is empty" may not be.
      setFailure("reason" in result ? result.reason : "We couldn't read this store.");
      track("home_brand_import_failed", { surface: "home_brand_link" });
      return;
    }

    setFound(result);
    track("home_brand_import_found", {
      surface: "home_brand_link",
      source: result.source,
      products: result.counts.products,
    });
  };

  /**
   * Hand off in the shape the onboarding wizard already reads (BrandImportConfirmation),
   * through the session-storage stash it already uses. Nothing is written to the database
   * here — the wizard's own autosave does that after the user approves.
   *
   * sessionStorage survives the sign-in redirect in the same tab, so a logged-out visitor
   * keeps their import across the auth wall rather than having to paste the URL twice.
   */
  const continueWithBrand = () => {
    if (!found) return;
    stashBrandImport({
      name: found.storeName,
      website: found.url,
      description: found.description,
      logoCandidates: found.logoCandidates,
      colorCandidates: found.colorCandidates,
      products: found.products,
      source: found.source,
      domain: found.domain,
      label: importSourceLabel(found),
    });
    track("home_brand_import_continue", { surface: "home_brand_link", products: found.counts.products });
    /**
     * /app/brand is the brand WORKSPACE dashboard and never reads the stash, so sending
     * people there silently threw the whole import away and showed them whichever brand
     * happened to be active. /app/brand/onboarding is the only page that calls
     * takeBrandImport(); with no ?brand= param it starts a fresh brand prefilled from it.
     */
    navigate("/app/brand/onboarding");
  };

  const logo = found?.logoCandidates[0] ?? found?.faviconUrl ?? null;
  const withImages = found?.products.filter((product) => product.imageUrl) ?? [];

  return (
    <section className="border-y border-white/10 bg-[#07090f]">
      <div className="container py-16 lg:py-20">
        <div className="mx-auto max-w-[760px] text-center">
          <p className="font-display text-[11px] font-bold uppercase tracking-[0.3em] text-[hsl(var(--electric-cyan))]">
            Start from your store
          </p>
          <h2 className="mt-4 text-balance font-display text-[30px] font-black uppercase leading-[1.04] text-white sm:text-[44px]">
            Paste your link. We pull the brand.
          </h2>
          <p className="mx-auto mt-4 max-w-[56ch] text-[15px] leading-relaxed text-white/65">
            Your logo, your colours and your products, read straight off your storefront. No
            upload, no account, no connecting anything. It reads what is already public.
          </p>

          <form onSubmit={runImport} className="mx-auto mt-7 w-full max-w-[600px]">
            <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/50 p-2 focus-within:border-[hsl(var(--electric-blue)/0.6)]">
              <Link2 className="ml-2 h-4 w-4 shrink-0 text-white/40" aria-hidden />
              <label htmlFor="home-brand-url" className="sr-only">
                Your store web address
              </label>
              <input
                id="home-brand-url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="yourstore.com"
                inputMode="url"
                autoComplete="url"
                className="min-w-0 flex-1 bg-transparent px-1 py-2.5 text-[15px] text-white placeholder:text-white/35 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !url.trim()}
                className="flex shrink-0 items-center gap-2 rounded-xl bg-[hsl(var(--electric-blue))] px-5 py-2.5 font-display text-[13px] font-bold uppercase tracking-[0.08em] text-[hsl(var(--primary-foreground))] transition-all duration-200 hover:bg-[hsl(var(--electric-cyan))] disabled:opacity-40 [@media(pointer:coarse)]:min-h-[44px]"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {busy ? "Reading" : "Import"}
              </button>
            </div>
          </form>

          {failure ? (
            <p role="status" className="mt-4 text-[14px] text-rose-200/90">
              {failure}
            </p>
          ) : null}
        </div>

        {found ? (
          <div className="mx-auto mt-10 max-w-[1040px] rounded-2xl border border-white/12 bg-white/[0.03] p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-4">
              {logo ? (
                <img
                  src={logo}
                  alt=""
                  loading="lazy"
                  className="h-12 w-12 shrink-0 rounded-xl border border-white/12 bg-black/40 object-contain p-1"
                />
              ) : null}
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-[19px] font-semibold text-white">
                  {found.storeName || found.domain}
                </p>
                <p className="mt-0.5 text-[13px] text-white/55">{importSourceLabel(found)}</p>
              </div>

              {found.colorCandidates.length ? (
                <div className="flex items-center gap-1.5" aria-label="Colours found">
                  {found.colorCandidates.slice(0, 6).map((colour) => (
                    <span
                      key={colour}
                      title={colour}
                      className="h-6 w-6 rounded-md border border-white/20"
                      style={{ background: colour }}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            <ul className="mt-4 flex flex-wrap gap-2 text-[12px] text-white/70">
              {[
                `${found.counts.logos} logo${found.counts.logos === 1 ? "" : "s"}`,
                `${found.counts.colors} colour${found.counts.colors === 1 ? "" : "s"}`,
                `${found.counts.products} product${found.counts.products === 1 ? "" : "s"}`,
              ].map((fact) => (
                <li
                  key={fact}
                  className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-black/30 px-2.5 py-1 font-display font-semibold uppercase tracking-[0.06em]"
                >
                  <Check size={12} className="text-[hsl(var(--electric-cyan))]" />
                  {fact}
                </li>
              ))}
            </ul>

            {withImages.length ? (
              <ul className="mt-5 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
                {withImages.slice(0, 16).map((product) => (
                  <li key={`${product.url ?? product.title}`}>
                    <div className="overflow-hidden rounded-xl border border-white/12 bg-black/40">
                      <img
                        src={product.imageUrl ?? ""}
                        alt={product.title}
                        loading="lazy"
                        className="aspect-square w-full object-cover"
                      />
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-left text-[11px] leading-snug text-white/55">
                      {product.title}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-5 text-[14px] text-white/55">
                We read the brand but found no public product feed on this store. You can still
                continue and add products yourself.
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12px] text-white/45">
                Nothing is saved yet. You choose what to keep on the next screen.
              </p>
              <button
                type="button"
                onClick={continueWithBrand}
                className={cn(
                  "group flex items-center gap-2 rounded-xl bg-[hsl(var(--electric-blue))] px-6 py-3",
                  "font-display text-[14px] font-bold uppercase tracking-[0.08em] text-[hsl(var(--primary-foreground))]",
                  "transition-all duration-200 hover:bg-[hsl(var(--electric-cyan))] [@media(pointer:coarse)]:min-h-[44px]",
                )}
              >
                Build with this brand
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
