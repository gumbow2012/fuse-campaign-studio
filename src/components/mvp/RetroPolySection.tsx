import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Lock, Sparkles } from "lucide-react";
import { PS2, ps2Button } from "@/components/maddenai/ps2";
import { track } from "@/lib/analytics/track";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Homepage hero for the PS2 image generator — the one thing on FUSE nobody else sells.
 *
 * You type a scene and press Generate; the box hands the scene to signup (Kade 2026-12-10:
 * create a free account first), then on into the studio where it generates. Signed-in
 * visitors skip straight to the studio with the scene. The scene rides through on the
 * /auth returnTo and is shown on the account screen ("Your scene is saved").
 *
 * EVERY example tile below is a real output of this model from the verification sweep. Do not
 * put a hand-made mock or another model's frame in this grid: the section is a claim about
 * what the model does, and one faked tile makes it a lie.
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

function RetroPromptBox({
  value,
  onValue,
  inputRef,
  onGenerate,
}: {
  value: string;
  onValue: (v: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement>;
  onGenerate: (scene: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [live, setLive] = useState(false);
  const liveRef = useRef(false);

  useEffect(() => {
    if (liveRef.current) return;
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
    if (!scene) {
      goLive();
      inputRef.current?.focus();
      return;
    }
    onGenerate(scene);
  };

  return (
    <form onSubmit={submit} className="mx-auto mt-8 w-full max-w-[680px] text-left">
      <div className="rounded-2xl border border-white/12 bg-[#0b0f16]/95 p-3 shadow-[0_18px_70px_-20px_rgba(0,0,0,0.9)] backdrop-blur-2xl focus-within:border-[hsl(var(--electric-blue)/0.5)]">
        <label htmlFor="retro-hero-prompt" className="sr-only">
          Describe a scene to turn into a PS2-style image
        </label>
        <textarea
          id="retro-hero-prompt"
          ref={inputRef}
          value={value}
          onChange={(e) => { goLive(); onValue(e.target.value); }}
          onFocus={goLive}
          rows={3}
          maxLength={600}
          placeholder={live ? "Describe the shot — a scene, a character, a place…" : `${typed}▋`}
          className="w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed text-white placeholder:text-sky-100/45 focus:outline-none disabled:opacity-60"
        />

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {/* The only model — locked. This box IS the PS2 generator, so there is no picker. */}
          <span className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[hsl(var(--electric-blue)/0.55)] bg-[hsl(var(--electric-blue)/0.16)] px-2.5 py-1.5 font-display text-[12px] font-semibold tracking-[0.05em] text-[hsl(var(--electric-cyan))]">
            <Lock size={12} className="opacity-80" />
            Retro PS2
          </span>
          <span className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 font-display text-[12px] font-semibold tracking-[0.05em] text-foreground/70 sm:flex">
            <span className="text-foreground/45">Format</span> 9:16
          </span>

          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-[12px] text-sky-200/70 sm:block">First one free</span>
            <button type="submit" className={cn(ps2Button, "shrink-0")}>
              <Sparkles size={16} />
              Create free account
              <ArrowRight className="h-[16px] w-[16px] transition-transform duration-200 group-hover:translate-x-[4px] motion-reduce:transition-none" />
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}

export default function RetroPolySection() {
  const [prompt, setPrompt] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { user } = useAuth();
  const navigate = useNavigate();

  const useExample = (text: string) => {
    setPrompt(text);
    track("home_retro_example_used", { surface: "retro_hero", example: text.slice(0, 48) });
    requestAnimationFrame(() => {
      inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      inputRef.current?.focus();
    });
  };

  // Account-first (Kade 2026-12-10): capture the scene, then push to signup — the studio
  // is where it actually generates. Signed-in visitors skip straight there.
  const handoff = (scene: string) => {
    track("home_retro_prompt_submit", { surface: "retro_hero", had_text: true });
    const studio = `/app/lab/retro?prompt=${encodeURIComponent(scene)}`;
    navigate(user ? studio : `/auth?mode=signup&returnTo=${encodeURIComponent(studio)}`);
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
            low-poly game art with that early-2000s look — your first image is free, right here.
          </p>

          <RetroPromptBox value={prompt} onValue={setPrompt} inputRef={inputRef} onGenerate={handoff} />
        </div>

        <ul className="mt-11 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {SHOTS.map((shot) => (
            <li key={shot.src} className="group">
              <div className="overflow-hidden rounded-xl border border-sky-300/20 bg-black/40 shadow-[0_18px_40px_-24px_rgba(40,130,255,0.8)]">
                <img
                  src={shot.src}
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
