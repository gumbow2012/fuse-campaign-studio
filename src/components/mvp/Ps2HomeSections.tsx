import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { track } from "@/lib/analytics/track";
import { PS2_GALLERY } from "@/data/ps2Gallery";
import { useAuth } from "@/contexts/AuthContext";
import { buildRetroEntryHref } from "@/lib/retroEntry";

/**
 * The PS2-first homepage body, inserted right after the generator hero (RetroPolySection).
 *
 * Order follows the 2026-12-10 brief: how-it-works → curated past-project gallery → animation
 * next step → FAQ → final CTA. Each block keeps the FUSE blue / CRT identity and sends the
 * visitor back to the one action: create a PS2 image.
 *
 * The gallery is PAST Madden Media campaign work, not proof of the current generator. That
 * distinction is kept truthful in copy — the hero's six tiles are the verified current-model
 * proof; this grid is labelled as past projects and its "Create a scene like this" prompts
 * are written fresh and labelled as inspiration, never as the original prompt.
 */

const GALLERY = PS2_GALLERY;
const CATEGORIES = ["All", "Worlds", "Stores", "Interiors", "Vehicles", "Products"] as const;

function HowItWorks() {
  const steps = [
    { n: "1", title: "Describe your scene.", body: "A character, a place, or a whole world — in plain words." },
    { n: "2", title: "Generate your image.", body: "FUSE renders it as low-poly, early-2000s game art." },
    { n: "3", title: "Download it or bring it to life.", body: "Save the image, or animate it into a short clip." },
  ];
  return (
    <section className="container border-t border-white/10 py-14">
      <div className="grid gap-5 sm:grid-cols-3">
        {steps.map((s) => (
          <div key={s.n} className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
            <span className="inline-grid h-8 w-8 place-items-center rounded-lg border border-sky-300/30 bg-sky-400/10 font-display text-sm font-bold text-sky-100">
              {s.n}
            </span>
            <h3 className="mt-3 font-display text-[15px] font-bold uppercase tracking-[0.08em] text-foreground">{s.title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Gallery() {
  const { user } = useAuth();
  const [filter, setFilter] = useState<(typeof CATEGORIES)[number]>("All");
  const shown = useMemo(
    () => (filter === "All" ? GALLERY : GALLERY.filter((g) => g.category === filter)),
    [filter],
  );

  return (
    <section id="ps2-examples" className="container border-t border-white/10 py-14 scroll-mt-24">
      <div className="mx-auto max-w-[760px] text-center">
        <p className="font-display text-[11px] font-bold uppercase tracking-[0.3em] text-sky-200/70">Inspiration</p>
        <h2 className="mt-2 font-display text-[clamp(26px,3.4vw,40px)] font-black uppercase leading-[1.02] text-foreground">
          PS2 worlds from past Madden Media projects
        </h2>
        <p className="mx-auto mt-3 max-w-[56ch] text-sm leading-relaxed text-muted-foreground">
          Real campaign artwork made in this style. Use any of them as a starting point for your
          own scene — we write a fresh prompt for you, you make it yours.
        </p>
      </div>

      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setFilter(c)}
            aria-pressed={filter === c}
            className={cn(
              "rounded-full border px-3.5 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.12em] transition-colors",
              filter === c
                ? "border-sky-300/40 bg-sky-400/15 text-sky-100"
                : "border-white/10 bg-white/[0.02] text-muted-foreground hover:border-white/20 hover:text-foreground",
            )}
          >
            {c}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="mt-8 text-center text-sm text-muted-foreground">No scenes in this category yet.</p>
      ) : (
        <ul className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((item) => (
            <li key={item.id} className="group overflow-hidden rounded-xl border border-white/10 bg-black/40">
              <div className="relative">
                <img
                  src={item.src}
                  alt={`PS2-style campaign scene: ${item.caption}`}
                  width={item.width}
                  height={item.height}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[9/16] w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-3 pt-10">
                  <p className="text-[12px] font-medium leading-snug text-white/90">{item.caption}</p>
                </div>
              </div>
              <Link
                to={buildRetroEntryHref(item.caption, Boolean(user))}
                onClick={() => track("home_ps2_gallery_inspire", { surface: "home_gallery", id: item.id })}
                className="flex items-center justify-between gap-1 px-3 py-2.5 font-display text-[10.5px] font-semibold uppercase tracking-[0.14em] text-sky-200/80 transition-colors hover:bg-white/[0.04] hover:text-sky-100"
              >
                Create a scene like this
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-5 text-center text-[11px] text-muted-foreground/70">
        Past Madden Media campaign artwork. Prompts shown are fresh inspiration, not the original prompts.
      </p>
    </section>
  );
}

function AnimationNext() {
  return (
    <section className="container border-t border-white/10 py-14">
      <div className="overflow-hidden rounded-3xl border border-sky-300/20 bg-[linear-gradient(135deg,rgba(7,20,58,0.9),rgba(2,6,23,0.9))] p-7 sm:p-10">
        <div className="mx-auto max-w-[640px] text-center">
          <p className="font-display text-[11px] font-bold uppercase tracking-[0.3em] text-sky-200/70">Next step</p>
          <h2 className="mt-2 font-display text-[clamp(24px,3vw,36px)] font-black uppercase leading-[1.04] text-white">
            Bring your PS2 image to life.
          </h2>
          <p className="mx-auto mt-3 max-w-[48ch] text-sm leading-relaxed text-sky-100/75">
            Start with a scene you like, then turn it into motion. Our Poly engine animates the
            same low-poly frames into a short clip.
          </p>
          <div className="mt-6">
            <a
              href="#retro-hero-prompt"
              onClick={() => track("home_ps2_animation_cta", { surface: "home_animation" })}
              className="inline-flex items-center gap-2 rounded-xl border border-sky-200/40 bg-sky-400/10 px-5 py-3 font-display text-[12px] font-bold uppercase tracking-[0.14em] text-sky-50 transition-colors hover:bg-sky-400/15"
            >
              Create an image first
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

const FAQS: Array<{ q: string; a: string }> = [
  {
    q: "What does the PS2 image generator create?",
    a: "A still image of your scene in early-2000s, low-poly game style — flat polygon surfaces, chunky textures and baked lighting, like a frame from a PlayStation 2-era game.",
  },
  {
    q: "Do I need a reference image?",
    a: "No. You describe the scene in plain words and FUSE builds it. You can add references later in the studio if you want more control, but it is not required.",
  },
  {
    q: "Can I use an example as a starting point?",
    a: "Yes. Pick an example to start with a prompt you can edit. If you need an account, your prompt carries through signup into PS2 Studio.",
  },
  {
    q: "How do I download the result?",
    a: "Once an image finishes in the studio, you can download it straight from the result. There is nothing extra to install.",
  },
  {
    q: "Can I animate an image?",
    a: "Yes. After you have an image you like, you can turn it into a short clip with the Poly engine. Animation is a separate step you choose.",
  },
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="container border-t border-white/10 py-14">
      <h2 className="text-center font-display text-[clamp(22px,2.8vw,32px)] font-black uppercase text-foreground">
        Questions
      </h2>
      <div className="mx-auto mt-6 max-w-[720px] divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.02]">
        {FAQS.map((f, i) => (
          <div key={f.q}>
            <button
              type="button"
              aria-expanded={open === i}
              onClick={() => setOpen(open === i ? null : i)}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <span className="text-[15px] font-semibold text-foreground">{f.q}</span>
              <ChevronDown
                className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open === i && "rotate-180")}
                aria-hidden="true"
              />
            </button>
            {open === i ? <p className="px-5 pb-4 text-sm leading-relaxed text-muted-foreground">{f.a}</p> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="container border-t border-white/10 py-16">
      <div className="mx-auto max-w-[620px] text-center">
        <h2 className="font-display text-[clamp(26px,3.4vw,42px)] font-black uppercase leading-[1.02] text-foreground">
          Your next world starts with a sentence.
        </h2>
        <div className="mt-7">
          <a
            href="#retro-hero-prompt"
            onClick={() => track("home_ps2_final_cta", { surface: "home_final" })}
            className="group inline-flex items-center gap-2.5 rounded-xl border border-sky-200/60 bg-[linear-gradient(180deg,#8FD0FF_0%,#3C8CFF_45%,#1A4FD6_100%)] px-6 py-4 font-display text-[13px] font-bold uppercase tracking-[0.14em] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_12px_30px_-12px_rgba(60,150,255,0.9)] transition hover:brightness-110"
          >
            Create my PS2 image
            <ArrowRight className="h-[18px] w-[18px] transition-transform group-hover:translate-x-[5px] motion-reduce:transition-none" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}

export default function Ps2HomeSections() {
  return (
    <>
      <HowItWorks />
      <Gallery />
      <AnimationNext />
      <Faq />
      <FinalCta />
    </>
  );
}
