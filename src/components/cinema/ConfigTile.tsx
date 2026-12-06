import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import PresetPreview from "./PresetPreview";
import type { ActiveConfigTile } from "@/lib/cinema/activeConfigTiles";

export interface ConfigTileProps {
  tile: ActiveConfigTile;
  active?: boolean;
  isAuto?: boolean;
  onClick: () => void;
}

/**
 * CV2 — one visual tile in the active-config strip: the CV1 preview of the
 * currently selected value plus its category label. Clicking opens the
 * category's existing full browser (unchanged).
 */
export default function ConfigTile({ tile, active, isAuto = false, onClick }: ConfigTileProps) {
  const summary = isAuto ? "Auto" : tile.summary;
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      title={`${tile.label} — ${summary}`}
      className={cn(
        "group relative block h-auto w-[8.5rem] shrink-0 overflow-hidden rounded-lg border p-0 text-left font-normal transition-all",
        "border-border/70 bg-card/50 backdrop-blur hover:border-primary/60 hover:bg-card",
        active && "border-primary/70 glow-blue-sm",
      )}
    >
      <PresetPreview media={tile.media} alt={`${tile.label} ${summary}`} className="h-12" />
      <span className="pointer-events-none absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-background/10 to-background/70" />
      <div className="relative space-y-0.5 px-2.5 py-2">
        <span className="block font-display text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
          {tile.label}
        </span>
        <span className={cn("block truncate text-[11px]", isAuto ? "text-muted-foreground" : "text-foreground/90")}>{summary}</span>
      </div>
    </Button>
  );
}
