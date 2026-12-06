/**
 * FUSE community: public-safe template leaderboard + "Build with us" roadmap vote.
 * Read-only leaderboard (public catalog fields only, no usage numbers or earnings).
 * Votes are stored per user; never tied to credits, billing or payouts.
 */
import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Trophy } from "lucide-react";
import { toast } from "sonner";
import SiteShell from "@/components/mvp/SiteShell";
import PageMeta from "@/components/mvp/PageMeta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { fetchTemplates } from "@/services/fuseApi";
import { rankLeaderboard } from "@/lib/community/leaderboard";
import { ROADMAP_ITEMS, applyVoteToggle } from "@/lib/community/roadmap";
import { fetchMyRoadmapVotes, fetchRoadmapCounts, setRoadmapVote } from "@/services/roadmapVotes";
import { templateDetailPath } from "@/lib/templateSlug";
import { cn } from "@/lib/utils";

function Leaderboard() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["community-leaderboard"],
    queryFn: () => fetchTemplates(""),
    staleTime: 60_000,
  });
  const rows = useMemo(() => rankLeaderboard((data ?? []) as never, 10), [data]);

  return (
    <Card className="p-4 sm:p-6">
      <div className="mb-4 flex items-center gap-2">
        <Trophy className="h-5 w-5 text-primary" />
        <h2 className="font-display text-xl font-semibold">Leaderboard</h2>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">Top campaign templates and the creators behind them.</p>
      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : error || rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No templates to rank yet. Check back soon.
        </p>
      ) : (
        <ol className="divide-y divide-border" aria-label="Template leaderboard">
          {rows.map((row) => (
            <li key={row.id}>
              <Link to={templateDetailPath(row)} className="flex items-center gap-3 rounded-md px-2 py-3 transition-colors hover:bg-muted/50">
                <span className="w-7 shrink-0 text-center font-display text-lg font-semibold text-muted-foreground">{row.rank}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{row.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{row.creatorHandle ? `@${row.creatorHandle}` : "FUSE"}</span>
                </span>
                {row.badge ? <Badge variant="secondary" className="shrink-0">{row.badge}</Badge> : null}
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function RoadmapVote() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const countsQ = useQuery({ queryKey: ["roadmap-counts"], queryFn: fetchRoadmapCounts });
  const mineQ = useQuery({
    queryKey: ["roadmap-mine", user?.id],
    queryFn: () => fetchMyRoadmapVotes(user!.id),
    enabled: !!user,
  });
  const mine = useMemo(() => new Set(user ? mineQ.data ?? [] : []), [mineQ.data, user]);
  const counts = countsQ.data ?? {};

  const toggle = useMutation({
    mutationFn: (key: string) => setRoadmapVote(user!.id, key, !mine.has(key)),
    onMutate: (key) => {
      const next = applyVoteToggle(counts, mine, key);
      qc.setQueryData(["roadmap-counts"], next.counts);
      qc.setQueryData(["roadmap-mine", user?.id], [...next.mine]);
    },
    onError: () => toast.error("Couldn't save your vote. Try again."),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["roadmap-counts"] });
      qc.invalidateQueries({ queryKey: ["roadmap-mine", user?.id] });
    },
  });

  const onVote = (key: string) => {
    if (!user) {
      navigate(`/auth?returnTo=${encodeURIComponent("/community")}`);
      return;
    }
    if (!toggle.isPending) toggle.mutate(key);
  };

  return (
    <Card className="p-4 sm:p-6">
      <h2 className="font-display text-xl font-semibold">Build with us</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Upvote what we build next. {user ? "One vote per item." : "Sign in to vote."}
      </p>
      <ul className="space-y-2">
        {ROADMAP_ITEMS.map((item) => {
          const voted = mine.has(item.key);
          const loading = countsQ.isLoading || (!!user && mineQ.isLoading);
          return (
            <li key={item.key} className="flex items-center gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.title}</p>
                <p className="text-xs text-muted-foreground">{item.blurb}</p>
              </div>
              <Button
                variant={voted ? "default" : "outline"}
                size="sm"
                className={cn("h-auto shrink-0 flex-col gap-0 px-3 py-1.5")}
                aria-pressed={voted}
                aria-label={`${voted ? "Remove vote for" : "Upvote"} ${item.title}`}
                disabled={loading}
                onClick={() => onVote(item.key)}
              >
                <ArrowUp className="h-4 w-4" />
                <span className="text-xs tabular-nums" data-testid={`votes-${item.key}`}>
                  {loading ? "…" : counts[item.key] ?? 0}
                </span>
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default function CommunityPage() {
  return (
    <SiteShell>
      <PageMeta title="Community | FUSE" description="Top FUSE templates and creators, and vote on what we build next." path="/community" />
      <div className="mx-auto w-full max-w-5xl px-4 py-10">
        <h1 className="mb-6 font-display text-3xl font-semibold">Community</h1>
        <div className="grid gap-6 lg:grid-cols-2">
          <Leaderboard />
          <RoadmapVote />
        </div>
      </div>
    </SiteShell>
  );
}
