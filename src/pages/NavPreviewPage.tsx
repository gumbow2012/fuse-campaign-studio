import { Link } from "react-router-dom";
import MegaNav from "@/components/mvp/MegaNav";
import PolyPromoBar from "@/components/mvp/PolyPromoBar";

/**
 * Draft of the mega nav, for Kade to hover before any of it reaches the real header.
 * Unguarded, like /preview/cro and /preview/fuse-originals. Nothing here is wired into
 * SiteShell — the live header is untouched until he says go.
 */
export default function NavPreviewPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <PolyPromoBar />

      <header className="sticky top-0 z-40 border-b border-white/10 bg-background/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-6 px-5">
          <Link to="/" className="font-display text-[15px] font-bold tracking-[0.2em] text-foreground">
            FUSE
          </Link>
          <MegaNav />
          <div className="ml-auto flex items-center gap-2">
            <Link
              to="/auth?mode=signin"
              className="rounded-full px-4 py-2 text-[13px] text-foreground/75 transition-colors hover:text-foreground"
            >
              Sign in
            </Link>
            <Link
              to="/app/templates"
              className="rounded-full bg-[hsl(var(--electric-cyan))] px-4 py-2 text-[13px] font-semibold text-slate-950 transition-colors hover:bg-[hsl(var(--electric-blue))]"
            >
              See Campaigns
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[760px] px-5 py-16">
        <p className="font-display text-[10px] font-bold uppercase tracking-[0.26em] text-[hsl(var(--electric-cyan))]">
          Draft · not live
        </p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight">Mega nav</h1>
        <p className="mt-4 max-w-[62ch] text-[15px] leading-relaxed text-muted-foreground">
          Hover <span className="text-foreground">Image</span>, <span className="text-foreground">Video</span>,{" "}
          <span className="text-foreground">Campaigns</span> or <span className="text-foreground">Creators</span> in the
          bar above. Higgsfield&rsquo;s structure, our cyan, our display face, and no icons.
        </p>

        <div className="mt-10 space-y-5 text-[14px] leading-relaxed text-muted-foreground">
          <p>
            <span className="text-foreground">Every link goes somewhere real.</span> Each entry points at a route that
            exists today and each model at one that is actually in the Studio&rsquo;s list. A mega nav is a claim about
            what the product contains, so none of it is filler.
          </p>
          <p>
            <span className="text-foreground">The bar announces Poly, it does not discount it.</span> Higgsfield&rsquo;s
            version sells 30 days unlimited at 63% off. I have not invented an equivalent — the copy here only says what
            is checkable: Poly 2.5 is ours, and it does clips up to 30 seconds. Give me the terms and I will put a real
            offer in it.
          </p>
          <p>
            <span className="text-foreground">One thing to decide.</span> This bar takes the slot the 20%-off-first-month
            offer is in now, which has been part of the live CRO default since September. Replacing a converting offer
            with a product announcement is your call, not a design detail. The alternative is keeping the offer bar and
            letting Poly live in the Video panel, where it already sits.
          </p>
        </div>
      </main>
    </div>
  );
}
