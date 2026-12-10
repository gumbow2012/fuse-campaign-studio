import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { PS2, Ps2Glyph, ps2Button, ps2Ghost } from "@/components/maddenai/ps2";
import { track } from "@/lib/analytics/track";
import { cn } from "@/lib/utils";

/**
 * Homepage hero for the PS2 image generator — the one thing on FUSE nobody else sells.
 *
 * You type a scene and get a 2002 game frame of it. This section leads the page (Kade's call
 * 2026-12-07) and was repositioned 2026-12-10 around the single promise: turn any idea into a
 * PS2-style image. Animation (Poly 2.5) is a later step, in its own section further down — it
 * does not share the headline here.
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
 * A box that animates but throws your text away is worse than no box, so this one submits to
 * the real studio and GenerationStudio reads `?prompt=` on mount.
 *
 * `value`/`onValue` are lifted to the parent so an example tile can fill this field without
 * starting a generation. Filling the box is NOT a paid request — the user still presses
 * Generate, and the studio reads the prompt rather than auto-running it.
 */
function RetroPromptBox({
  value,
  onValue,
  inputRef,
}: {
  value: string;
  onValue: (v: string) => void;
  inputRef: React.RefObject<HTMLInputElement>;
}) {
  const navigate = useNavigate();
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

  /** A filled value (e.g. from an example tile) also counts as interaction. */
  useEffect(() => {
    if (value && !liveRef.current) {
      liveRef.current = true;
      setLive(true);
    }
  }, [value]);

  const goLive = () => {
    liveRef.current = true;
    setLive(true);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const scene = value.trim();
    // Empty submit is not a paid request and must not look like one — focus the field and
    // let the animated examples keep suggesting a scene, rather than navigating to an empty
    // studio.
    if (!scene) {
      goLive();
      inputRef.current?.focus();
      return;
    }
    track("home_retro_prompt_submit", { surface: "retro_hero", had_text: true });
    navigate(`/app/lab/retro?prompt=${encodeURIComponent(scene)}`);
  };

  return (
    <form onSubmit={submit} className="mx-auto mt-8 w-full max-w-[640px]">
      <div className="flex flex-col gap-2 rounded-2xl border border-sky-300/30 bg-black/45 p-2 shadow-[0_0_60px_-24px_rgba(77,168,255,0.9)] focus-within:border-sky-300/60 sm:flex-row sm:items-center">
        <label htmlFor="retro-hero-prompt" className="sr-only">
          Describe a scene to turn into a PS2-style image
        </label>
        <input
          id="retro-hero-prompt"
          ref={inputRef}
          value={value}
          onChange={(e) => { goLive(); onValue(e.target.value); }}
          onFocus={goLive}
          maxLength={600}
          /* Before the user touches it the animated text IS the placeholder; after, a plain one. */
          placeholder={live ? "A lowrider outside a corner store at sunset…" : `${typed}▋`}
          className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[15px] text-white placeholder:text-sky-100/55 focus:outline-none"
        />
        <button type="submit" className={cn(ps2Button, "w-full shrink-0 sm:w-auto")}>
          <Ps2Glyph />
          Create my PS2 image
          <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-[5px] motion-reduce:transition-none" />
        </button>
      </div>
    </form>
  );
}

export default function RetroPolySection() {
  const [prompt, setPrompt] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  /** Fill the hero box from an example tile; scroll it into view; never generate. */
  const useExample = (text: string) => {
    setPrompt(text);
    track("home_retro_example_used", { surface: "retro_hero", example: text.slice(0, 48) });
    requestAnimationFrame(() => {
      inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      inputRef.current?.focus();
    });
  };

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
              PS2 Image Generator
            </span>
            <span
              className="rounded-md border border-sky-300/40 bg-sky-400/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.2em]"
              style={{ color: PS2.glow }}
            >
              Built by FUSE
            </span>
          </p>

          <h1
            className="crt-text mt-4 text-balance font-display font-black uppercase text-white"
            style={{ fontSize: "clamp(32px, 4.4vw, 62px)", lineHeight: 0.98, letterSpacing: "0.01em" }}
          >
            Turn any idea into a PS2-style image.
          </h1>

          <p className="mx-auto mt-5 max-w-[52ch] text-[15px] leading-relaxed text-sky-100/75">
            Describe a character, a place, or a whole world. FUSE turns your scene into
            low-poly game art with that early-2000s look — no reference photo, no 3D software,
            no prompt engineering.
          </p>

          <RetroPromptBox value={prompt} onValue={setPrompt} inputRef={inputRef} />

          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <a href="#ps2-examples" className={ps2Ghost}>
              Explore PS2 examples
            </a>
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
                  width={900}
                  height={1600}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[9/16] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                />
              </div>
              <button
                type="button"
                onClick={() => useExample(shot.prompt)}
                className={cn(
                  "mt-2 block w-full rounded-lg px-1 py-1 text-left text-[11.5px] leading-snug text-sky-100/60 transition-colors hover:text-sky-100",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/70",
                )}
                title="Use this prompt"
              >
                &ldquo;{shot.prompt}&rdquo;
                <span className="mt-0.5 block font-display text-[9.5px] font-bold uppercase tracking-[0.18em] text-sky-300/70">
                  Use this prompt →
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-center text-[11px] text-sky-100/40">
          Real outputs of the FUSE PS2 generator. The caption is the prompt that made each one.
        </p>
      </div>
    </section>
  );
}
