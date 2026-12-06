import { Banknote, Clock3, RefreshCw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCreatorEarnings } from "@/hooks/useCreatorEarnings";
import { formatUsd, type CreatorEarningsData } from "@/services/creatorEarnings";

export default function CreatorEarningsOverview({ userId }: { userId: string }) {
  const { data, error, isFetching, authorized, refetch } = useCreatorEarnings(userId);
  return <CreatorEarningsOverviewContent data={data} error={error} isFetching={isFetching} authorized={authorized} refetch={refetch} />;
}

export function CreatorEarningsOverviewContent({ data, error, isFetching, authorized, refetch }: {
  data?: CreatorEarningsData;
  error: unknown;
  isFetching: boolean;
  authorized: boolean;
  refetch: () => unknown;
}) {
  return (
    <section aria-label="Earnings overview" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold text-foreground">Earnings overview</h2>
          <p className="text-xs text-muted-foreground">Cash earnings · USD</p>
        </div>
        <Button variant="ghost" size="sm" disabled={isFetching || !authorized} onClick={() => void refetch()}>
          <RefreshCw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </Button>
      </div>
      {!authorized || isFetching || (!data && !error) ? (
        <div role="status" aria-label="Loading earnings" className="grid min-w-0 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((index) => <Skeleton key={index} className="h-24 rounded-lg" />)}
          <span className="sr-only">Loading your earnings…</span>
        </div>
      ) : error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-foreground">
          Couldn't load your earnings. Try refreshing.
        </p>
      ) : data ? (
        <>
          <dl className="grid min-w-0 gap-3 sm:grid-cols-3">
            {[
              { label: "Pending", cents: data.pendingCents, icon: Clock3 },
              { label: "Available", cents: data.availableCents, icon: Wallet },
              { label: "Paid to date", cents: data.paidCents, icon: Banknote },
            ].map(({ label, cents, icon: Icon }) => (
              <div key={label} className="min-w-0 rounded-lg border border-border bg-card p-4 text-card-foreground">
                <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}
                </dt>
                <dd className="mt-2 break-words font-display text-2xl font-bold tabular-nums">{formatUsd(cents)}</dd>
              </div>
            ))}
          </dl>
          {data.pendingCents === 0 && data.availableCents === 0 && data.paidCents === 0 && data.earnings.length === 0 && data.payouts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No earnings yet — publish a template to start earning</p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}