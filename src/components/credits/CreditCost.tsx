import { cn } from "@/lib/utils";

/** Presentation only: the caller supplies the effective, already-estimated cost. */
export function CreditCost({ amount, insufficient = false }: { amount: number; insufficient?: boolean }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums", insufficient && "underline decoration-current underline-offset-4")}>
      {amount === 0 ? "Free" : <><span aria-hidden="true">✦</span><span>{amount.toLocaleString()}</span></>}
    </span>
  );
}