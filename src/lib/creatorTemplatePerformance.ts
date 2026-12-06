import type { CreatorAnalyticsTemplate, CreatorTemplate } from "@/services/creatorDashboard";

export type OwnedTemplatePerformance = {
  template: CreatorTemplate;
  totalUses: number | null;
  successfulUses: number | null;
  lastUsedAt: string | null;
};

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Portfolio mode=own is the allowlist; never add templates from analytics. */
export function ownedTemplatePerformance(
  ownedTemplates: CreatorTemplate[],
  analytics: CreatorAnalyticsTemplate[] | null,
): OwnedTemplatePerformance[] {
  const byId = new Map(analytics?.map((row) => [row.template_id, row]));
  return ownedTemplates.map((template) => {
    const row = byId.get(template.id);
    return {
      template,
      totalUses: count(row?.runs),
      successfulUses: count(row?.successfulRuns),
      lastUsedAt: row?.lastRunAt && Number.isFinite(Date.parse(row.lastRunAt)) ? row.lastRunAt : null,
    };
  });
}