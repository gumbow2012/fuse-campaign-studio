import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { track } from "@/lib/analytics/track";

/**
 * Two homepage spotlights: Video (Cinema + Campaign Director + the video models) and Image
 * (the Studio + the swap tools + the image models).
 *
 * Why these exist at all, in Kade's words: "build this out as part of the home page and then
 * have a video studio section that combines with cinema studio and then an image generation
 * studio." The v2 studio tried to be a gallery AND a tool and ended up a worse tool. The
 * browsing belongs here, on a page anyone can load without an account; the studios go back to
 * being studios.
 *
 * ASSET RULE, same as RetroPolySection: every clip and still below is a real model output —
 * the clips are FUSE runs in public/template-previews, the stills are nano-banana-pro outputs
 * generated for this grid and harvested into public/image-showcase. A section whose whole job
 * is to show what the model makes cannot open with a picture the model did not make. If you
 * add a tile, generate it; never borrow a client's asset, and never use stock.
 */

type Tool = { label: string; to: string; note: string; badge?: "NEW" };
type Spot = {
  eyebrow: string;
  heading: string;
  copy: string;
  cta: { label: string; to: string; event: string };
  secondary: { label: string; to: string };
  tools: Tool[];
  models: string[];
  clips?: Array<{ src: string; label: string }>;
  shots?: Array<{ src: string; label: string }>;
};

const VIDEO: Spot = {
  eyebrow: "Video",
  heading: "A campaign, not a clip",
  copy:
    "Cinema Studio builds a film shot by shot. Campaign Director takes a product and directs the whole thing — angles, cuts, hooks — and hands back the set. Brand Drop turns one drop into a week of assets.",
  cta: { label: "Open Cinema Studio", to: "/app/lab/cinema", event: "home_video_cta_click" },
  secondary: { label: "Browse campaigns", to: "/app/templates" },
  tools: [
    { label: "Cinema Studio", to: "/app/lab/cinema", note: "Shot-by-shot films" },
    { label: "Campaign Director", to: "/app/lab/campaign-director", note: "A product, fully directed" },
    { label: "Brand Drop", to: "/app/brand-drop", note: "Drop-day assets in one run" },
    { label: "MADDEN AI", to: "/maddenai", note: "Your clothes on anyone", badge: "NEW" },
  ],
  models: ["Poly 2.5", "Kling 3.0 Pro", "Kling 3.0 Standard", "Seedance 2.5", "Seedance 2.0"],
  clips: [
    { src: "/template-previews/armored-truck.mp4", label: "Armored Truck" },
    { src: "/template-previews/paparazzi.mp4", label: "Paparazzi" },
    { src: "/template-previews/raven.mp4", label: "Raven" },
    { src: "/template-previews/garage.mp4", label: "Garage" },
  ],
};

const IMAGE: Spot = {
  eyebrow: "Image",
  heading: "Every model, one studio",
  copy:
    "Prompt it, or hand it a photo of your piece. Outfit Swap puts your garment on a model, Jewelry Studio puts your chain on a neck, and Batch runs the whole shot list in one pass.",
  cta: { label: "Open Image Studio", to: "/app/lab/studio", event: "home_image_cta_click" },
  secondary: { label: "Try Retro PS2", to: "/app/lab/retro" },
  tools: [
    { label: "Image Studio", to: "/app/lab/studio", note: "Prompt, reference, generate" },
    { label: "Outfit Swap", to: "/app/lab/outfit-swap", note: "Your garment, worn" },
    { label: "Jewelry Studio", to: "/app/lab/jewelry-swap", note: "Chains, grillz, rings" },
    { label: "Batch Studio", to: "/app/lab/batch", note: "The whole shot list at once" },
  ],
  models: ["Nano Banana Pro", "GPT Image 2", "Seedream 5.0 Flash", "Seedream v4", "Retro PS2"],
  shots: [
    { src: "/image-showcase/cap-plinth.webp", label: "Image Studio" },
    { src: "/image-showcase/hoodie-worn.webp", label: "Outfit Swap" },
    { src: "/image-showcase/chain-neck.webp", label: "Jewelry Studio" },
    { src: "/image-showcase/batch-angles.webp", label: "Batch Studio" },
  ],
};

function Spotlight({ spot, flip }: { spot: Spot; flip?: boolean }) {
  return (
    <section className="container border-t border-white/10 py-12 lg:py-14">
      <div
        className={`grid items-start gap-10 ${spot.clips || spot.shots ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" : ""}`}
      >
        <div className={flip ? "lg:order-2" : undefined}>
          <p className="font-display text-[10.5px] font-bold uppercase tracking-[0.3em] text-[hsl(var(--electric-cyan))]">
            {spot.eyebrow}
          </p>
          <h2 className="mt-3 text-balance font-display text-3xl font-bold tracking-[-0.03em] text-white lg:text-4xl">
            {spot.heading}
          </h2>
          <p className="mt-4 max-w-[58ch] text-[15px] leading-relaxed text-muted-foreground">{spot.copy}</p>

          <ul className="mt-7 grid gap-2 sm:grid-cols-2">
            {spot.tools.map((tool) => (
              <li key={tool.to + tool.label}>
                <Link
                  to={tool.to}
                  className="group block rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 transition-colors hover:border-[hsl(var(--electric-cyan)/0.45)] hover:bg-white/[0.06]"
                >
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-semibold text-foreground/90 transition-colors group-hover:text-[hsl(var(--electric-cyan))]">
                      {tool.label}
                    </span>
                    {tool.badge ? (
                      <span className="shrink-0 rounded border border-[hsl(var(--electric-cyan)/0.45)] px-1 py-px font-display text-[8.5px] font-bold tracking-[0.14em] text-[hsl(var(--electric-cyan))]">
                        {tool.badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{tool.note}</span>
                </Link>
              </li>
            ))}
          </ul>

          <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="font-display text-[9.5px] font-bold uppercase tracking-[0.22em] text-muted-foreground">
              Models
            </span>
            {spot.models.map((model) => (
              <span
                key={model}
                className="rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-foreground/75"
              >
                {model}
              </span>
            ))}
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              to={spot.cta.to}
              onClick={() => track(spot.cta.event, { surface: "home_spotlight" })}
              className="group inline-flex items-center gap-2 rounded-full bg-[hsl(var(--electric-cyan))] px-5 py-2.5 font-display text-[11.5px] font-bold uppercase tracking-[0.12em] text-slate-950 transition-colors hover:bg-[hsl(var(--electric-blue))]"
            >
              {spot.cta.label}
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[4px] motion-reduce:transition-none" />
            </Link>
            <Link
              to={spot.secondary.to}
              className="rounded-full border border-white/15 bg-white/[0.04] px-5 py-2.5 font-display text-[11.5px] font-bold uppercase tracking-[0.12em] text-foreground/85 transition-colors hover:border-white/30 hover:text-white"
            >
              {spot.secondary.label}
            </Link>
          </div>
        </div>

        {spot.clips ? (
          <ul className={`grid grid-cols-2 gap-3 ${flip ? "lg:order-1" : ""}`}>
            {spot.clips.map((clip) => (
              <li key={clip.src} className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
                <video
                  src={clip.src}
                  autoPlay
                  loop
                  muted
                  playsInline
                  // Decorative: the copy beside it carries the meaning.
                  aria-hidden="true"
                  className="aspect-[9/16] w-full object-cover"
                />
              </li>
            ))}
          </ul>
        ) : null}

        {spot.shots ? (
          <ul className={`grid grid-cols-2 gap-3 ${flip ? "lg:order-1" : ""}`}>
            {spot.shots.map((shot) => (
              <li key={shot.src} className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
                <img
                  src={shot.src}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  // Decorative: the tool list beside it names each one.
                  aria-hidden="true"
                  className="aspect-[9/16] w-full object-cover"
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

export function VideoSpotlight() {
  return <Spotlight spot={VIDEO} />;
}

export function ImageSpotlight() {
  return <Spotlight spot={IMAGE} />;
}
