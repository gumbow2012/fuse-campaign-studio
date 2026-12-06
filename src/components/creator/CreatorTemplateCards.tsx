import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { creatorTemplateStatusLabel } from "@/lib/creatorBuilderCopy";
import { ownedTemplatePerformance } from "@/lib/creatorTemplatePerformance";
import {
  loadCreatorAnalytics,
  loadCreatorDashboard,
  type CreatorAnalyticsTemplate,
  type CreatorTemplate,
} from "@/services/creatorDashboard";

type Snapshot = {
  userId: string;
  templates: CreatorTemplate[];
  analytics: CreatorAnalyticsTemplate[] | null;
  analyticsUnavailable: boolean;
};

export default function CreatorTemplateCards({ userId }: { userId: string | null }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setSnapshot(null);
    setError(false);
    if (!userId) return;

    void Promise.all([
      loadCreatorDashboard(userId, { throwOnError: true }),
      loadCreatorAnalytics().catch(() => null),
    ]).then(([portfolio, analytics]) => {
      if (!active) return;
      setSnapshot({
        userId,
        templates: portfolio.templates,
        analytics: analytics?.perTemplate ?? null,
        analyticsUnavailable: analytics === null,
      });
    }).catch(() => {
      if (active) setError(true);
    });
    return () => { active = false; };
  }, [userId, revision]);

  // Never render a previous account's portfolio while the next read is pending.
  const current = snapshot?.userId === userId ? snapshot : null;
  const rows = ownedTemplatePerformance(current?.templates ?? [], current?.analytics ?? null);

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="creator-template-library">
      <h2 id="creator-template-library" className="font-display text-lg font-bold text-foreground">
        Your templates
      </h2>
      {!userId ? (
        <p className="text-sm text-muted-foreground">Sign in to see your templates.</p>
      ) : error ? (
        <p role="alert" className="text-sm text-muted-foreground">Your templates couldn’t be loaded.</p>
      ) : !current ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Loading your templates…
        </p>
      ) : !rows.length ? (
        <p className="text-sm text-muted-foreground">You haven’t published any templates yet.</p>
      ) : (
        <>
          {current.analyticsUnavailable ? (
            <p role="status" className="text-sm text-muted-foreground">Usage data is currently unavailable.</p>
          ) : null}
          <div className="grid min-w-0 gap-3">
            {rows.map(({ template, totalUses, successfulUses, lastUsedAt }) => (
              <Card key={template.id} className="min-w-0 border-border p-4 shadow-none">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 flex-1 break-words font-display text-sm font-semibold [overflow-wrap:anywhere]">
                    {template.name ?? "Untitled template"}
                  </h3>
                  <Badge variant="outline" className="max-w-full whitespace-normal text-xs">
                    {creatorTemplateStatusLabel({ reviewStatus: template.review_status })}
                  </Badge>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 sm:grid-cols-3">
                  {totalUses !== null ? (
                    <div className="min-w-0"><dt className="text-xs text-muted-foreground">Total uses</dt>
                      <dd className="mt-1 break-words font-display text-lg font-semibold tabular-nums">{totalUses.toLocaleString()}</dd></div>
                  ) : null}
                  {successfulUses !== null ? (
                    <div className="min-w-0"><dt className="text-xs text-muted-foreground">Successful uses</dt>
                      <dd className="mt-1 break-words font-display text-lg font-semibold tabular-nums">{successfulUses.toLocaleString()}</dd></div>
                  ) : null}
                  {lastUsedAt ? (
                    <div className="min-w-0"><dt className="text-xs text-muted-foreground">Last used</dt>
                      <dd className="mt-1 text-sm"><time dateTime={lastUsedAt}>{new Date(lastUsedAt).toLocaleDateString()}</time></dd></div>
                  ) : null}
                </dl>
              </Card>
            ))}
          </div>
        </>
      )}
      {userId && (error || current?.analyticsUnavailable) ? (
        <Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>
          <RefreshCw className="mr-2 h-4 w-4" /> Retry
        </Button>
      ) : null}
    </section>
  );
}