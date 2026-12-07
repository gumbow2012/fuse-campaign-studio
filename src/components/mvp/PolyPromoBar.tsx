import { useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { track } from "@/lib/analytics/track";

/**
 * The announcement bar, in Higgsfield's shape and our colour.
 *
 * WHAT IT DOES NOT SAY, deliberately. Higgsfield's version is an OFFER — "unlimited, 30
 * days, 63% off". Nothing here invents one. Everything below is checkable: Poly 2.5 is our
 * own model, it is in the Studio's video list, and its blurb there already says up to 30s.
 * No percentage, no countdown, no "unlimited". If Kade wants a real Poly offer in this bar
 * he has to set the terms and the billing behind them; until then this announces a product,
 * which needs nobody's permission to be true.
 *
 * NOTE BEFORE SHIPPING: this is not additive. The slot is currently held by PromoOfferBar,
 * the verified 20%-off-first-month discount that has been part of the live CRO default since
 * 2026-09-13. Swapping a converting offer for a product announcement is a CRO decision, not
 * a design one. Run both only if you are willing to stack two bars above the nav.
 */
export default function PolyPromoBar() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <div
      className="relative flex h-[44px] w-full items-center justify-center gap-3 px-4 text-center"
      style={{ backgroundImage: "linear-gradient(96deg, #2fe6d6 0%, #4ad9f5 42%, #3f9dff 100%)" }}
    >
      <span className="hidden shrink-0 rounded-full bg-slate-950 px-2.5 py-1 font-display text-[9.5px] font-bold uppercase tracking-[0.18em] text-[#4ad9f5] sm:inline-block">
        New
      </span>

      <p className="truncate text-[13px] font-semibold text-slate-950 sm:text-sm">
        <span className="font-display tracking-[0.04em]">Poly 2.5</span>
        <span className="hidden sm:inline"> — our own PS2 video engine. Clips up to 30 seconds.</span>
        <span className="sm:hidden"> — our PS2 video engine</span>
      </p>

      <Link
        to="/app/lab/studio"
        onClick={() => track("promo_bar_click", { surface: "poly_announcement" })}
        className="hidden shrink-0 rounded-full bg-slate-950 px-4 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-slate-800 sm:inline-block"
      >
        Try Poly 2.5
      </Link>

      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss"
        className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-950/70 transition-colors hover:text-slate-950"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
