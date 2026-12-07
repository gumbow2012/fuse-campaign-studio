/**
 * FUSE ORIGINALS — preview only, deliberately unlinked.
 *
 * Plan item 5. Retro PS2 and Poly 2.5 are live and nearly invisible: the engine sits behind a
 * Tools nav entry and Poly is one option inside a model dropdown, so nothing tells a visitor
 * that FUSE has models of its own rather than a wrapper around someone else's.
 *
 * Lives at /preview/fuse-originals and is reachable only by URL — same pattern as
 * /preview/cro — so Kade can look at it before anything links to it.
 *
 * EVERY FRAME HERE IS A REAL FIRST-PASS RENDER from the measurement runs, at its own prompt,
 * with no reroll and no retouching. If a claim on this page stops being true, the fix is to
 * re-measure and change the number, not to soften the wording.
 */
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import SiteShell from "@/components/mvp/SiteShell";

const ASSETS =
  "https://ykrrwgkxgidoavtzcumk.supabase.co/storage/v1/object/public/fuse-public/system/originals";

/** Prompt shown verbatim. These are what was actually typed, not cleaned-up captions. */
const STILLS = [
  { file: "S10-lighthouse-storm.png", prompt: "a lighthouse in a storm" },
  { file: "S1-old-man-pigeons.png", prompt: "an old man with a grey beard sitting on a park bench feeding pigeons" },
  { file: "S7-ramen-diner.png", prompt: "a bowl of ramen on a diner counter" },
  { file: "S3-girl-braids-skating.png", prompt: "a teenage girl with long braids skating down a hill" },
  { file: "S5-empty-court-dawn.png", prompt: "an empty basketball court at dawn" },
  { file: "S6-rusted-pickup-field.png", prompt: "a rusted pickup truck parked in a field" },
];

/**
 * Swapped 2026-12-07. The first two clips here came from the batch measured BEFORE the
 * text-to-video drift fix, when half of them quietly smoothed into a modern render by the last
 * second. These two are from the batch measured after, and they hold the look to the final frame
 * — which is the exact claim the copy below makes, so the page should not be making it with the
 * old clips.
 */
const CLIPS = [
  { file: "C7-taco-vendor.mp4", prompt: "a street vendor flipping tacos on a griddle" },
  { file: "C8-skateboarder.mp4", prompt: "a skateboarder kickflipping over a curb" },
];

function Prompt({ children }: { children: string }) {
  return (
    <p className="mt-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
      <span className="select-none text-foreground/40">&gt; </span>
      {children}
    </p>
  );
}

export default function FuseOriginalsPreviewPage() {
  return (
    <SiteShell>
      <Helmet>
        <title>FUSE Originals — our own models</title>
        {/* Unlinked preview: keep it out of search until Kade promotes it. */}
        <meta name="robots" content="noindex" />
      </Helmet>

      <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          FUSE Originals
        </p>
        <h1 className="mt-3 text-balance text-3xl font-semibold leading-tight sm:text-4xl">
          Two models we built ourselves.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
          Most AI tools hand you the same models everyone else has. These two are ours — one look,
          held on purpose, that you cannot get by typing the same prompt somewhere else.
        </p>

        {/* ------------------------------------------------------------ stills */}
        <section className="mt-14 border-t border-border/70 pt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-xl font-semibold">Retro PS2</h2>
            <p className="text-sm text-muted-foreground">Stills · 4 credits each</p>
          </div>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Type anything and get it as a 2002-era game screenshot. Not a filter over a photo —
            the geometry, textures and lighting are rebuilt to the limits of the hardware.
          </p>

          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {STILLS.map((s) => (
              <figure key={s.file} className="min-w-0">
                <img
                  src={`${ASSETS}/${s.file}`}
                  alt={s.prompt}
                  loading="lazy"
                  className="w-full max-w-full rounded-[14px] border border-border/70 bg-muted/30"
                />
                <figcaption>
                  <Prompt>{s.prompt}</Prompt>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------------------- clips */}
        <section className="mt-14 border-t border-border/70 pt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-xl font-semibold">Poly 2.5</h2>
            <p className="text-sm text-muted-foreground">Video · same look, moving</p>
          </div>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            The hard part of a low-poly clip is that it drifts — five seconds in, the model has
            quietly smoothed everything into a modern render. Poly holds the look to the last
            frame.
          </p>

          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            {CLIPS.map((c) => (
              <figure key={c.file} className="min-w-0">
                <video
                  src={`${ASSETS}/${c.file}`}
                  muted
                  loop
                  playsInline
                  controls
                  preload="metadata"
                  className="w-full max-w-full rounded-[14px] border border-border/70 bg-muted/30"
                />
                <figcaption>
                  <Prompt>{c.prompt}</Prompt>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        {/* -------------------------------------------------------------- CTA */}
        <section className="mt-14 border-t border-border/70 pt-10">
          <h2 className="text-xl font-semibold">Try it</h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Both models are in the Studio. Retro PS2 has its own page; Poly 2.5 is under FUSE
            Originals in the model picker.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/app/lab/retro"
              className="rounded-[12px] bg-foreground px-5 py-2.5 text-sm font-semibold text-background"
            >
              Open Retro PS2
            </Link>
            <Link
              to="/templates/retro-outfit-equip"
              className="rounded-[12px] border border-border px-5 py-2.5 text-sm font-semibold"
            >
              See the Outfit Equip campaign
            </Link>
          </div>
          <p className="mt-8 rounded-[14px] border border-dashed border-border bg-muted/30 p-4 text-xs leading-relaxed text-muted-foreground">
            Preview page — not linked from anywhere and marked noindex. Every image and clip above
            is a real first-pass render at the prompt shown, no reroll, no retouching.
          </p>
        </section>
      </div>
    </SiteShell>
  );
}
