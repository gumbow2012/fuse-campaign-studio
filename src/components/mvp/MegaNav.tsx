import { Link, NavLink, useNavigate } from "react-router-dom";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/components/ui/navigation-menu";
import { cn } from "@/lib/utils";

/**
 * The mega nav. Hover a top-level word, a panel of real destinations drops.
 *
 * Shape is borrowed from Higgsfield (Kade's reference): a wide dark panel of links with a
 * worked example beside them. Two deliberate departures, both his call — NO ICONS in the
 * top row, and the labels are set in our own display face (Orbitron).
 *
 * EVERY entry below points at a route that exists in App.tsx and, for models, a model key
 * that exists in GenerationStudio's MODELS list. A mega nav's whole job is to tell someone
 * what the product contains; one invented link and it is lying about the product. When you
 * add a surface, add it here, and when you delete one, delete it here in the same change.
 *
 * BREAKPOINT, and the reason it is not xl. This was `hidden xl:flex`, so on any window under
 * 1280 — which is Kade's — the whole thing was invisible and the old flat pill row showed
 * instead. "nothing pops up when i scroll over" was not a hover bug; the mega nav simply was
 * not on screen. It now starts at lg (1024) and the duplicate flat row in SiteShell is gone,
 * so there is exactly one desktop nav and the hamburger owns everything below lg.
 */

type Item = { label: string; to: string; note?: string; badge?: "NEW" | "FREE" };
type Feature = { src: string; label: string; caption: string };
type Panel = {
  label: string;
  /**
   * Where a real mouse click on the top-row word goes. See the trigger for why keyboard is
   * exempt. Optional: only Image has one so far (Kade asked for that one), and a panel
   * without it keeps the old behaviour of opening on click and going nowhere.
   */
  to?: string;
  columns: Array<{ heading: string; items: Item[] }>;
  feature: Feature;
};

const NAV: Panel[] = [
  {
    label: "Image",
    to: "/app/lab/studio",
    feature: {
      src: "/template-previews/jeans.mp4",
      label: "Outfit Swap",
      caption: "One garment photo, worn on camera.",
    },
    columns: [
      {
        heading: "Studios",
        items: [
          { label: "Image Studio", to: "/app/lab/studio", note: "Prompt, reference, generate" },
          { label: "Retro PS2", to: "/app/lab/retro", note: "Any prompt as a 2002 game", badge: "NEW" },
          { label: "Outfit Swap", to: "/app/lab/outfit-swap", note: "Your garment on a model" },
          { label: "Jewelry Studio", to: "/app/lab/jewelry-swap", note: "Chains, grillz, rings" },
          { label: "Batch Studio", to: "/app/lab/batch", note: "Many shots in one pass" },
        ],
      },
      {
        heading: "Models",
        items: [
          { label: "Nano Banana Pro", to: "/app/lab/studio", note: "Reference-driven edits" },
          { label: "GPT Image 2", to: "/app/lab/studio", note: "Prompt-faithful, good text" },
          { label: "Seedream 5.0 Flash", to: "/app/lab/studio", note: "Fast, holds your shape", badge: "NEW" },
          { label: "Seedream v4", to: "/app/lab/studio", note: "Up to 4K" },
          { label: "Retro PS2", to: "/app/lab/retro", note: "Ours", badge: "NEW" },
        ],
      },
    ],
  },
  {
    label: "Video",
    feature: {
      src: "/template-previews/paparazzi.mp4",
      label: "Paparazzi",
      caption: "A campaign template, start to finish.",
    },
    columns: [
      {
        heading: "Studios",
        items: [
          { label: "MADDEN AI", to: "/maddenai", note: "Your clothes on anyone, in any video", badge: "NEW" },
          { label: "Cinema Studio", to: "/app/lab/cinema", note: "Shot-by-shot films" },
          { label: "Campaign Director", to: "/app/lab/campaign-director", note: "A full campaign, directed" },
          { label: "Brand Drop", to: "/app/brand-drop", note: "Drop-day assets in one run" },
        ],
      },
      {
        heading: "Models",
        items: [
          { label: "Poly 2.5", to: "/app/lab/retro", note: "Ours — PS2 video, up to 30s", badge: "NEW" },
          { label: "Kling 3.0 Pro", to: "/app/lab/studio", note: "Top fidelity, native audio" },
          { label: "Kling 3.0 Standard", to: "/app/lab/studio", note: "Balanced, vertical" },
          { label: "Seedance 2.5", to: "/app/lab/studio", note: "Up to 30s clips", badge: "NEW" },
          { label: "Seedance 2.0", to: "/app/lab/studio", note: "Cinematic, resolution control" },
        ],
      },
    ],
  },
  {
    label: "Campaigns",
    feature: {
      src: "/template-previews/armored-truck.mp4",
      label: "Armored Truck",
      caption: "Prebuilt. Add your product, press run.",
    },
    columns: [
      {
        heading: "Run one",
        items: [
          { label: "Explore campaigns", to: "/app/templates", note: "Prebuilt, ready to run" },
          { label: "New drops", to: "/#new-today", note: "Added this week" },
          { label: "Collections", to: "/app/collections", note: "Grouped by use" },
          { label: "Madden Media Studio", to: "/app/lab/madden-media", note: "The agency workspace" },
        ],
      },
      {
        heading: "Your work",
        items: [
          { label: "Projects", to: "/projects", note: "Everything you've made" },
          { label: "Jobs", to: "/app/jobs", note: "What's running now" },
          { label: "Brand", to: "/app/brand", note: "Logo, products, cast" },
        ],
      },
    ],
  },
  {
    label: "Creators",
    feature: {
      src: "/template-previews/ugc-mirror.mp4",
      label: "Made by a creator",
      caption: "Build a template, earn on every run.",
    },
    columns: [
      {
        heading: "Programme",
        items: [
          { label: "Creator Program", to: "/creators", note: "How it works" },
          { label: "Apply", to: "/creators/apply", note: "Join the programme" },
          { label: "Browse creators", to: "/creators/browse", note: "Who's on it" },
        ],
      },
      {
        heading: "Earnings",
        items: [
          { label: "Payouts", to: "/app/creator/payouts", note: "What you've earned" },
          { label: "Referrals", to: "/referrals", note: "Bring someone in" },
        ],
      },
    ],
  },
];

const FLAT: Item[] = [
  { label: "Explore", to: "/app/templates" },
  { label: "Community", to: "/community" },
  { label: "Pricing", to: "/pricing" },
  { label: "Credits", to: "/credits" },
];

const triggerClass =
  // [&>svg]:hidden kills shadcn's chevron. Kade said no icons, and Higgsfield's top row has none.
  "[&>svg]:hidden whitespace-nowrap font-display text-[10.5px] font-semibold uppercase tracking-[0.11em] text-foreground/70 transition-colors hover:text-[hsl(var(--electric-cyan))] data-[state=open]:text-[hsl(var(--electric-cyan))]";

/**
 * Was `hidden xl:block`, which meant it vanished under 1280 — the exact width Kade browses
 * at, so the "use images / examples" he asked for were invisible on his own screen. The
 * panel only renders at lg+ and is min(880px, 92vw) wide, which fits two columns plus this
 * 208px example at 1024.
 */
function PanelFeature({ feature }: { feature: Feature }) {
  return (
    <div className="w-[208px] shrink-0">
      <div className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
        <video
          src={feature.src}
          autoPlay
          loop
          muted
          playsInline
          // Decorative: the links beside it carry the meaning, and a looping clip with no
          // controls is noise to a screen reader.
          aria-hidden="true"
          className="aspect-[3/4] w-full object-cover"
        />
      </div>
      <p className="mt-2 font-display text-[9.5px] font-bold uppercase tracking-[0.18em] text-[hsl(var(--electric-cyan))]">
        {feature.label}
      </p>
      <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{feature.caption}</p>
    </div>
  );
}

export default function MegaNav({ className }: { className?: string }) {
  const navigate = useNavigate();
  return (
    <NavigationMenu className={cn("hidden lg:flex", className)}>
      <NavigationMenuList className="gap-0.5">
        <NavigationMenuItem>
          <NavigationMenuLink asChild>
            <NavLink to="/" end className={cn(triggerClass, "inline-flex h-10 items-center px-2")}>
              Home
            </NavLink>
          </NavigationMenuLink>
        </NavigationMenuItem>

        {NAV.map((panel) => (
          <NavigationMenuItem key={panel.label}>
            <NavigationMenuTrigger
              className={cn(triggerClass, "h-10 bg-transparent px-2 hover:bg-white/[0.06]")}
              /**
               * Kade, 2026-12-07: clicking the top-row word should GO somewhere, not just
               * open the panel. Hover still opens it, so the menu is not lost.
               *
               * `event.detail > 0` is the guard that keeps this accessible. Radix opens the
               * panel on Enter/Space, and the browser delivers that as a synthetic click with
               * detail === 0. Navigating on every click would therefore make the whole submenu
               * unreachable by keyboard — the links inside could never be tabbed to, because
               * the first Enter would route the user away. Real mouse clicks carry detail >= 1.
               */
              onClick={(event) => {
                if (event.detail > 0 && panel.to) navigate(panel.to);
              }}
            >
              {panel.label}
            </NavigationMenuTrigger>
            <NavigationMenuContent>
              <div className="flex gap-8 p-6" style={{ width: "min(880px, 92vw)" }}>
                {panel.columns.map((col) => (
                  <div key={col.heading} className="min-w-0 flex-1">
                    <p className="mb-3 font-display text-[9.5px] font-bold uppercase tracking-[0.22em] text-muted-foreground">
                      {col.heading}
                    </p>
                    <ul className="space-y-0.5">
                      {col.items.map((item) => (
                        <li key={`${col.heading}-${item.label}`}>
                          <NavigationMenuLink asChild>
                            <Link
                              to={item.to}
                              className="group block rounded-lg px-3 py-2 transition-colors hover:bg-white/[0.06]"
                            >
                              <span className="flex items-center gap-2">
                                <span className="truncate text-[13.5px] font-medium text-foreground/90 transition-colors group-hover:text-[hsl(var(--electric-cyan))]">
                                  {item.label}
                                </span>
                                {item.badge ? (
                                  <span className="shrink-0 rounded border border-[hsl(var(--electric-cyan)/0.45)] px-1 py-px font-display text-[8.5px] font-bold tracking-[0.14em] text-[hsl(var(--electric-cyan))]">
                                    {item.badge}
                                  </span>
                                ) : null}
                              </span>
                              {item.note ? (
                                <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                                  {item.note}
                                </span>
                              ) : null}
                            </Link>
                          </NavigationMenuLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                <PanelFeature feature={panel.feature} />
              </div>
            </NavigationMenuContent>
          </NavigationMenuItem>
        ))}

        {FLAT.map((item) => (
          <NavigationMenuItem key={item.to}>
            <NavigationMenuLink asChild>
              <NavLink to={item.to} className={cn(triggerClass, "inline-flex h-10 items-center px-2")}>
                {item.label}
              </NavLink>
            </NavigationMenuLink>
          </NavigationMenuItem>
        ))}
      </NavigationMenuList>
    </NavigationMenu>
  );
}
