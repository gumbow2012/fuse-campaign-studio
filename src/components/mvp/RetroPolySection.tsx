import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { PS2, Ps2Glyph, ps2Button, ps2Ghost } from "@/components/maddenai/ps2";
import { track } from "@/lib/analytics/track";

/**
 * Homepage spotlight for the low-poly engine — Retro PS2 (stills) and Poly 2.5 (clips).
 *
 * Higgsfield's home page is a stack of product spotlights, each one a claim plus a wall of
 * that product's own output. This is ours for the thing nobody else sells: you type a scene
 * and get a 2002 game frame of it. The MADDEN AI hero above uses the same PS2 kit on purpose
 * — they are the two in-house models and they should read as a pair.
 *
 * EVERY tile below is a real output of this model, generated after the 2026-12-07 anchor-leak
 * fix and picked from the verification sweep. Do not put a hand-made mock or another model's
 * frame in this grid: the whole section is a claim about what the model does, and one faked
 * tile makes it a lie. Replace a tile only with another real frame and keep its prompt
 * accurate — the caption is what the user typed.
 */

type Shot = { src: string; prompt: string };

const SHOTS: Shot[] = [
  { src: "/retro-showcase/taqueria.webp", prompt: "a lowrider rolling past a taqueria" },
  { src: "/retro-showcase/laundromat.webp", prompt: "a laundromat at 2am" },
  { src: "/retro-showcase/desert-highway.webp", prompt: "a desert highway at dusk" },
  { src: "/retro-showcase/swap-meet.webp", prompt: "a swap meet at sunrise" },
  { src: "/retro-showcase/cap-car-hood.webp", prompt: "a fitted cap on a car hood at sunset" },
  { src: "/retro-showcase/motel-pool.webp", prompt: "a motel pool" },
];

/**
 * The hero's prompt box.
 *
 * Kade, 2026-12-07: "an actual prompt box and it previewing typing out prompt examples."
 * Both halves matter and the second is the easy one to get wrong — a box that animates but
 * throws your text away is worse than no box, so this one submits to the real studio and
 * GenerationStudio reads `?prompt=` on mount.
 *
 * The examples are SHOTS' own prompts, so whatever is mid-type is literally the caption of a
 * tile further down the same section. Nothing here invents a capability.
 */
function RetroPromptBox() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const [typed, setTyped] = useState("");
  /** Any real interaction kills the animation for good — never fight the user's cursor. */
  const [live, setLive] = useState(false);
  const liveRef = useRef(false);

  useEffect(() => {
    if (liveRef.current) return;
    // A placeholder that types itself is decoration. Honour the OS setting and show one
    // complete example instead of animating.
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setTyped(SHOTS[0].prompt);
      return;
    }
    let shot = 0;
    let char = 0;
    let erasing = false;
    let timer: number;
    const tick = () => {
      if (liveRef.current) return;
      const full = SHOTS[shot].prompt;
      char += erasing ? -1 : 1;
      setTyped(full.slice(0, char));
      let delay = erasing ? 28 : 58;
      if (!erasing && char >= full.length) { erasing = true; delay = 1500; }
      else if (erasing && char <= 0) { erasing = false; shot = (shot + 1) % SHOTS.length; delay = 320; }
      timer = window.setTimeout(tick, delay);
    };
    timer = window.setTimeout(tick, 700);
    return () => window.clearTimeout(timer);
  }, []);

  const goLive = () => {
    liveRef.current = true;
    setLive(true);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const scene = value.trim();
    track("home_retro_prompt_submit", { surface: "retro_hero", had_text: Boolean(scene) });
    navigate(scene ? `/app/lab/retro?prompt=${encodeURIComponent(scene)}` : "/app/lab/retro");
  };

  return (
    <form onSubmit={submit} className="mx-auto mt-8 w-full max-w-[640px]">
      <div className="flex items-center gap-2 rounded-2xl border border-sky-300/30 bg-black/45 p-2 shadow-[0_0_60px_-24px_rgba(77,168,255,0.9)] focus-within:border-sky-300/60">
        <label htmlFor="retro-hero-prompt" className="sr-only">
          Describe a scene to render as a 2002 game frame
        </label>
        <input
          id="retro-hero-prompt"
          value={value}
          onChange={(e) => { goLive(); setValue(e.target.value); }}
          onFocus={goLive}
          /* Before the user touches it the animated text IS the placeholder; after, a plain one. */
          placeholder={live ? "Describe a scene…" : `${typed}▋`}
          className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[15px] text-white placeholder:text-sky-100/55 focus:outline-none"
        />
        <button type="submit" className={ps2Button}>
          <Ps2Glyph />
          Generate
          <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-[5px] motion-reduce:transition-none" />
        </button>
      </div>
    </form>
  );
}

export default function RetroPolySection() {
  return (
    <section
      className="relative isolate overflow-hidden border-y border-sky-300/15"
      style={{ background: PS2.ground, color: PS2.text }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(ellipse 70% 55% at 25% 0%, rgba(70,150,255,0.30), transparent 65%), linear-gradient(180deg, #04103a 0%, #020617 100%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-[-20%] bottom-0 -z-10 h-[50%] origin-bottom opacity-30"
        style={{
          transform: "perspective(600px) rotateX(62deg)",
          backgroundImage:
            "linear-gradient(rgba(110,180,255,0.4) 1px, transparent 1px), linear-gradient(90deg, rgba(110,180,255,0.4) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          maskImage: "linear-gradient(to top, black 10%, transparent 90%)",
          WebkitMaskImage: "linear-gradient(to top, black 10%, transparent 90%)",
        }}
      />
      <div aria-hidden className="crt-overlay" />

      <div className="container relative z-[2] py-16 lg:py-24">
        <div className="mx-auto max-w-[760px] text-center">
          <p className="flex items-center justify-center gap-2.5">
            <span className="font-display text-[11px] font-bold uppercase tracking-[0.3em] text-sky-200/80">
              Built by FUSE
            </span>
            <span
              className="rounded-md border border-sky-300/40 bg-sky-400/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.2em]"
              style={{ color: PS2.glow }}
            >
              New
            </span>
          </p>

          <h2
            className="crt-text mt-4 text-balance font-display font-black uppercase text-white"
            style={{ fontSize: "clamp(32px, 4.4vw, 62px)", lineHeight: 0.98, letterSpacing: "0.01em" }}
          >
            Type anything. Get a 2002 game.
          </h2>

          <p className="mx-auto mt-5 max-w-[58ch] text-[15px] leading-relaxed text-sky-100/75">
            Our own low-poly engine. Describe a scene in plain words and it comes back as a
            PlayStation 2-era frame — flat polygon facets, 128-pixel textures, baked lighting.
            No reference photo, no 3D software, no prompt engineering. Poly 2.5 moves the same
            frames for clips up to 30 seconds.
          </p>

          <RetroPromptBox />

          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <Link to="/app/templates" className={ps2Ghost}>
              Browse campaigns
            </Link>
          </div>
        </div>

        <ul className="mt-11 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {SHOTS.map((shot) => (
            <li key={shot.src} className="group">
              <div className="overflow-hidden rounded-xl border border-sky-300/20 bg-black/40 shadow-[0_18px_40px_-24px_rgba(40,130,255,0.8)]">
                <img
                  src={shot.src}
                  // The prompt IS the alt text: it is literally what the picture shows, and
                  // it is the point of the section.
                  alt={shot.prompt}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[9/16] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                />
              </div>
              <p className="mt-2 text-[11.5px] leading-snug text-sky-100/60">&ldquo;{shot.prompt}&rdquo;</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
