export type RoadmapItem = { key: string; title: string; blurb: string };

export const ROADMAP_ITEMS: RoadmapItem[] = [
  { key: "cinema-auto-pills", title: "Cinema auto-pills everywhere", blurb: "One-tap camera, lens and look pills across every studio." },
  { key: "creator-payouts-ui", title: "Creator payouts UI", blurb: "See your template earnings history and payout status in one place." },
  { key: "marketplace-search", title: "Template marketplace search", blurb: "Search and filter every campaign template by product, style and creator." },
  { key: "mobile-studio", title: "Mobile studio", blurb: "Generate and review campaigns from your phone." },
  { key: "elevenlabs-audio", title: "ElevenLabs audio in studio", blurb: "Voiceovers and sound design generated right next to your video." },
  { key: "outfit-swap-v2", title: "Outfit Swap V2", blurb: "Sharper garment detail and longer one-take swaps." },
];

/** Applies one toggle to local state: exactly one vote per user per item. */
export function applyVoteToggle(
  counts: Record<string, number>,
  mine: Set<string>,
  key: string,
): { counts: Record<string, number>; mine: Set<string> } {
  const nextMine = new Set(mine);
  const current = counts[key] ?? 0;
  let next: number;
  if (nextMine.has(key)) {
    nextMine.delete(key);
    next = Math.max(0, current - 1);
  } else {
    nextMine.add(key);
    next = current + 1;
  }
  return { counts: { ...counts, [key]: next }, mine: nextMine };
}
