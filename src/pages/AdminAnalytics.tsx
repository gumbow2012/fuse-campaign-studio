import Navbar from "@/components/Navbar";
import SiteIntelligence from "@/components/admin/SiteIntelligence";
import LiveAnalytics from "@/components/admin/LiveAnalytics";
import ErrorBoundary from "@/components/ErrorBoundary";

/** One panel throwing used to blank the whole page via the app-wide boundary. */
const PanelError = ({ name }: { name: string }) => (
  <div className="my-6 rounded-xl border border-white/10 bg-black/20 px-5 py-6 text-sm text-muted-foreground">
    The {name} panel couldn&apos;t load its data right now. The rest of the page is unaffected — reload to retry.
  </div>
);

/**
 * /admin/analytics — FUSE LIVE.
 * Built entirely on the current data model (analytics_events + admin RPCs).
 * The legacy analytics-platform edge function is intentionally not used.
 */
const AdminAnalytics = () => (
  <div className="min-h-screen bg-background">
    <Navbar />
    <div className="container mx-auto px-6 pb-16 pt-24">
      <h1 className="mb-1 font-display text-3xl font-black text-foreground">FUSE Live Analytics</h1>
      <p className="mb-8 text-sm text-muted-foreground">
        Real-time platform activity, generation health and funnel — measured data only.
      </p>

      <ErrorBoundary fallback={<PanelError name="live analytics" />}>
        <LiveAnalytics />
      </ErrorBoundary>
      <ErrorBoundary fallback={<PanelError name="site intelligence" />}>
        <SiteIntelligence />
      </ErrorBoundary>
    </div>
  </div>
);

export default AdminAnalytics;
