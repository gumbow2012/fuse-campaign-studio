import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { FREE_SAMPLE } from "@/lib/croOffer";
import { track } from "@/lib/analytics/track";
import { fetchTemplates } from "@/services/fuseApi";

/**
 * The free first video, kept well away from any paid offer. This is presentation
 * only — the free route, gate and entitlement are unchanged.
 */
export default function FreeSampleSection({ className = "" }: { className?: string }) {
  const { user, loading } = useAuth();
  const { data: templates = [] } = useQuery({
    queryKey: ["mvp-templates"],
    queryFn: () => fetchTemplates(""),
    enabled: !loading && !user,
    staleTime: 5 * 60 * 1000,
  });
  const freeTemplate = templates.find((template) => template.free_preview_enabled === true);
  if (loading || user || !freeTemplate) return null;

  return (
    <section className={`container pb-16 ${className}`}>
      <div className="rounded-[2rem] border border-white/10 bg-white/[0.03] p-6 md:p-8">
        <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-white">
          {FREE_SAMPLE.title}
        </h2>
        <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">{FREE_SAMPLE.body}</p>
        <Button
          asChild
          className="mt-5 rounded-full border border-white/15 bg-white/5 text-foreground hover:bg-white/10"
        >
          <Link
            to={`/app/templates?template=${encodeURIComponent(freeTemplate.id)}`}
            onClick={() => track("free_sample_campaign_click", { template_id: freeTemplate.id })}
          >
            Try the free video template
          </Link>
        </Button>
      </div>
    </section>
  );
}
