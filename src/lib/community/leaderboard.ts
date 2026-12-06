/**
 * Community leaderboard ranking. Public-safe by construction: it only reads
 * the public catalog fields (name, slug, creator handle/display name and
 * public verification status). There is no public per-template usage count,
 * so no number is shown or invented; rank uses existing public signals only.
 */
export type LeaderboardSource = {
  id: string;
  name: string;
  slug?: string | null;
  created_at?: string | null;
  free_preview_enabled?: boolean;
  creator?: { handle: string; displayName: string | null; verificationStatus: string } | null;
};

export type LeaderboardBadge = "Featured" | "Partner" | "Verified" | "Free preview" | null;

export type LeaderboardRow = {
  rank: number;
  id: string;
  name: string;
  slug?: string | null;
  creatorHandle: string | null;
  creatorName: string | null;
  badge: LeaderboardBadge;
};

const STATUS_WEIGHT: Record<string, number> = { featured: 3, partner: 2, verified: 1 };

function badgeFor(t: LeaderboardSource): LeaderboardBadge {
  const s = t.creator?.verificationStatus ?? "";
  if (s === "featured") return "Featured";
  if (s === "partner") return "Partner";
  if (s === "verified") return "Verified";
  if (t.free_preview_enabled) return "Free preview";
  return null;
}

export function rankLeaderboard(templates: LeaderboardSource[], limit = 10): LeaderboardRow[] {
  return [...templates]
    .filter((t) => t && t.id && t.name)
    .sort((a, b) => {
      const w = (STATUS_WEIGHT[b.creator?.verificationStatus ?? ""] ?? 0) - (STATUS_WEIGHT[a.creator?.verificationStatus ?? ""] ?? 0);
      if (w) return w;
      const f = Number(!!b.free_preview_enabled) - Number(!!a.free_preview_enabled);
      if (f) return f;
      const d = Date.parse(b.created_at ?? "") || 0;
      const e = Date.parse(a.created_at ?? "") || 0;
      if (d !== e) return d - e;
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit)
    .map((t, i) => ({
      rank: i + 1,
      id: t.id,
      name: t.name,
      slug: t.slug ?? null,
      creatorHandle: t.creator?.handle ?? null,
      creatorName: t.creator?.displayName ?? null,
      badge: badgeFor(t),
    }));
}
