import { cn } from "@/lib/utils";

type Props = {
  label: string;
  /** Chosen value; null/undefined renders a muted "Auto". */
  value?: string | null;
  onClick: () => void;
};

/** Presentational Cinema-style setting tile. Opens the real control; holds no state. */
export function StudioSettingPill({ label, value, onClick }: Props) {
  const isAuto = !value;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: ${isAuto ? "Auto" : value}`}
      className="flex min-w-0 shrink-0 flex-col items-start rounded-lg border border-border bg-card/60 px-3 py-1.5 text-left transition-colors hover:border-[hsl(var(--electric-blue)/0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="font-display text-[10px] font-semibold tracking-[0.12em] text-muted-foreground">
        {label.toUpperCase()}
      </span>
      <span
        className={cn(
          "max-w-[9rem] truncate text-[13px] font-medium",
          isAuto ? "text-muted-foreground/80" : "text-foreground",
        )}
      >
        {isAuto ? "Auto" : value}
      </span>
    </button>
  );
}
