import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Loader2, Lock, Sparkles } from "lucide-react";
import { PS2, ps2Button, ps2Ghost } from "@/components/maddenai/ps2";
import { track } from "@/lib/analytics/track";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Homepage hero for the PS2 image generator — the one thing on FUSE nobody else sells.
 *
 * You type a scene and get a PS2 still right here, no account, no studio hop (Kade's call
 * 2026-12-10: the homepage box IS the generator). The first image is free for any visitor;
 * past that the gate sends them to sign up / keep creating. Generation runs through the
 * capped `retro-free-image` function — one free per visitor token + a per-IP daily backstop,
 * so the public endpoint can't be drained. Animation (Poly 2.5) is a later step, downstream.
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

type GenState =
  | { status: "idle" }
  | { status: "loading"; prompt: string }
  | { status: "done"; prompt: string; url: string }
  | { status: "gated"; prompt: string }
  | { status: "error"; prompt: string; message: string };

/** One stable per-browser id so "one free image per visitor" survives reloads. */
function useVisitorToken() {
  return useMemo(() => {
    try {
      let t = window.localStorage.getItem("fuse_free_ps2_token");
      if (!t) {
        t = crypto.randomUUID();
        window.localStorage.setItem("fuse_free_ps2_token", t);
      }
      return t;
    } catch {
      return crypto.randomUUID();
    }
  }, []);
}

function RetroPromptBox({
  value,
  onValue,
  inputRef,
  onGenerate,
  busy,
}: {
  value: string;
  onValue: (v: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement>;
  onGenerate: (scene: string) => void;
  busy: boolean;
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
          disabled={busy}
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
            <button type="submit" disabled={busy} className={cn(ps2Button, "shrink-0")}>
              {busy ? (
                <>
                  <Loader2 className="h-[18px] w-[18px] animate-spin" />
                  Rendering…
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  Generate Free
                  <ArrowRight className="h-[16px] w-[16px] transition-transform duration-200 group-hover:translate-x-[4px] motion-reduce:transition-none" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}

/** The generated still + what to do next, shown under the prompt box. */
function ResultPanel({ gen, onRetry }: { gen: GenState; onRetry: () => void }) {
  const { user } = useAuth();
  if (gen.status === "idle") return null;

  const prompt = "prompt" in gen ? gen.prompt : "";
  const studio = `/app/lab/retro?prompt=${encodeURIComponent(prompt)}`;
  const keepCreating = user
    ? { label: "Keep creating in the studio", to: studio }
    : { label: "Sign up to keep creating", to: `/auth?returnTo=${encodeURIComponent(studio)}` };

  return (
    <div className="mx-auto mt-6 w-full max-w-[560px]">
      {gen.status === "loading" ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-sky-300/20 bg-black/40 px-5 py-8 text-sky-100/80">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: PS2.glow }} />
          <span className="text-sm">Rendering your scene as a PS2 frame…</span>
        </div>
      ) : null}

      {gen.status === "done" ? (
        <div className="overflow-hidden rounded-2xl border border-sky-300/25 bg-black/40 shadow-[0_24px_60px_-28px_rgba(40,130,255,0.9)]">
          <img src={gen.url} alt={gen.prompt} className="mx-auto block max-h-[62vh] w-auto" loading="eager" />
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[13px] leading-snug text-sky-100/70">&ldquo;{gen.prompt}&rdquo;</p>
            <Link to={keepCreating.to} className={cn(ps2Button, "shrink-0")}>
              {keepCreating.label}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {gen.status === "gated" ? (
        <div className="rounded-2xl border border-sky-300/25 bg-[linear-gradient(135deg,rgba(7,20,58,0.9),rgba(2,6,23,0.9))] px-6 py-7 text-center">
          <p className="font-display text-[15px] font-bold uppercase tracking-[0.06em] text-white">
            That was your free PS2 image.
          </p>
          <p className="mx-auto mt-2 max-w-[42ch] text-sm text-sky-100/75">
            Create an account to keep generating, save your scenes, and animate them.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Link to={keepCreating.to} className={ps2Button}>
              {keepCreating.label}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link to="/pricing" className={ps2Ghost}>See pricing</Link>
          </div>
        </div>
      ) : null}

      {gen.status === "error" ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] px-5 py-6 text-center">
          <p className="text-sm text-amber-100/90">{gen.message}</p>
          <button type="button" onClick={onRetry} className={ps2Ghost}>Try again</button>
        </div>
      ) : null}
    </div>
  );
}

export default function RetroPolySection() {
  const [prompt, setPrompt] = useState("");
  const [gen, setGen] = useState<GenState>({ status: "idle" });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const visitorToken = useVisitorToken();

  const useExample = (text: string) => {
    setPrompt(text);
    track("home_retro_example_used", { surface: "retro_hero", example: text.slice(0, 48) });
    requestAnimationFrame(() => {
      inputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      inputRef.current?.focus();
    });
  };

  const generate = async (scene: string) => {
    setGen({ status: "loading", prompt: scene });
    track("home_retro_prompt_submit", { surface: "retro_hero", had_text: true });
    track("home_retro_free_started", { surface: "retro_hero" });
    try {
      const { data, error } = await supabase.functions.invoke("retro-free-image", {
        body: { prompt: scene, visitorToken },
      });
      if (error) throw error;
      if (data?.gated) {
        setGen({ status: "gated", prompt: scene });
        track("home_retro_free_gated", { reason: String(data.reason ?? "quota") });
        return;
      }
      if (data?.image_url) {
        setGen({ status: "done", prompt: scene, url: String(data.image_url) });
        track("home_retro_free_succeeded", { surface: "retro_hero" });
        return;
      }
      throw new Error(typeof data?.error === "string" ? data.error : "No image returned.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Generation failed. Try again.";
      setGen({ status: "error", prompt: scene, message });
      track("home_retro_free_error", { surface: "retro_hero" });
    }
  };

  const busy = gen.status === "loading";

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

          <RetroPromptBox value={prompt} onValue={setPrompt} inputRef={inputRef} onGenerate={generate} busy={busy} />

          <ResultPanel gen={gen} onRetry={() => generate(prompt || ("prompt" in gen ? gen.prompt : ""))} />

          {gen.status === "idle" ? (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <a href="#ps2-examples" className={ps2Ghost}>Explore PS2 examples</a>
            </div>
          ) : null}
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
