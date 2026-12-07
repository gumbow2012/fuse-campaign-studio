/**
 * Batch sizing and what a batch costs.
 *
 * A batch of N starts N separately-charged generations, so this is a money path.
 * It lives here, as pure functions, for one reason: the price SHOWN before the
 * click and the loop that actually spends must derive from the same clamped
 * number. When they were two expressions in the component, the quote multiplied
 * by the raw batch size while the loop clamped — so a batch above the ceiling
 * would have quoted for runs that never happened.
 */

/** Ceiling on one click. Each unit is a separate charge, so this bounds the blast radius. */
export const MAX_BATCH_SIZE = 8;

/** The number of runs a requested batch size actually produces. */
export function clampBatch(requested: number): number {
  if (!Number.isFinite(requested)) return 1;
  return Math.max(1, Math.min(Math.floor(requested), MAX_BATCH_SIZE));
}

/**
 * Total for a batch, given the per-generation figure. null in, null out — an
 * unknown unit price must stay unknown rather than collapse to 0, which would
 * render as "free".
 */
export function batchTotal(unit: number | null, requested: number): number | null {
  if (unit === null || unit === undefined) return null;
  return unit * clampBatch(requested);
}
