import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, ImagePlus, Layers3, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissFirstRunGuide, readFirstRunDismissed, shouldShowFirstRunGuide } from "@/lib/firstRunGuide";

type FirstRunGuideProps = {
  priorRunCount?: number;
  historyPending?: boolean;
  templateSelected?: boolean;
  photoAdded?: boolean;
  uploadHref?: string;
  generateHref?: string;
  onOpenUploads?: () => void;
  onOpenGenerate?: () => void;
};

export default function FirstRunGuide({
  priorRunCount,
  historyPending = false,
  templateSelected = false,
  photoAdded = false,
  uploadHref = "/app/templates",
  generateHref = "/app/templates",
  onOpenUploads,
  onOpenGenerate,
}: FirstRunGuideProps) {
  const [dismissed, setDismissed] = useState(readFirstRunDismissed);
  if (historyPending || !shouldShowFirstRunGuide(dismissed, priorRunCount)) return null;

  const steps = [
    { label: "Pick a template or start from a prompt", icon: Layers3, done: templateSelected },
    { label: "Add your product photo", icon: ImagePlus, done: photoAdded },
    { label: "Generate your first video — free", icon: Sparkles, done: false },
  ];

  return (
    <section aria-labelledby="first-run-title" className="relative mb-6 border-y border-border bg-card px-4 py-5 text-card-foreground sm:px-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-medium text-primary">Getting started</p>
          <h2 id="first-run-title" className="font-display text-xl font-semibold">Your first FUSE video</h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground"
          aria-label="Skip getting started"
          onClick={() => {
            dismissFirstRunGuide();
            setDismissed(true);
          }}
        >
          Skip <X aria-hidden="true" />
        </Button>
      </div>
      <ol className="grid gap-4 md:grid-cols-3 md:gap-6">
        {steps.map((step, index) => {
          const Icon = step.done ? Check : step.icon;
          return (
            <li key={step.label} className="flex min-w-0 items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-secondary text-primary" aria-label={step.done ? `Step ${index + 1} complete` : `Step ${index + 1}`}>
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Step {index + 1}</p>
                <p className="mt-1 text-sm font-medium leading-5">{step.label}</p>
                <div className="mt-1 flex flex-wrap gap-x-3">
                  {index === 0 ? (
                    <>
                      <Button asChild variant="link" size="sm" className="h-auto px-0 py-1"><Link to="/app/templates">Templates <ArrowRight aria-hidden="true" /></Link></Button>
                      <Button asChild variant="link" size="sm" className="h-auto px-0 py-1"><Link to="/app/lab/studio">Start with a prompt <ArrowRight aria-hidden="true" /></Link></Button>
                    </>
                  ) : (index === 1 ? onOpenUploads : onOpenGenerate) ? (
                    <Button variant="link" size="sm" className="h-auto px-0 py-1" onClick={index === 1 ? onOpenUploads : onOpenGenerate}>
                      {index === 1 ? "Add a photo" : "Open video template"} <ArrowRight aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button asChild variant="link" size="sm" className="h-auto px-0 py-1">
                      <Link to={index === 1 ? uploadHref : generateHref}>{index === 1 ? "Add a photo" : "Open video template"} <ArrowRight aria-hidden="true" /></Link>
                    </Button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}