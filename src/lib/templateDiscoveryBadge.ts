/** Presentation-only discovery window; independent of catalog filters/order. */
export const TEMPLATE_NEW_WINDOW_DAYS = 14;

/** The public catalog has created_at, but no trending/featured flag. */
export function templateDiscoveryBadge(
  template: { created_at?: string | null },
  now = Date.now(),
): "new" | null {
  if (!template.created_at) return null;
  const created = Date.parse(template.created_at);
  const age = now - created;
  return Number.isFinite(age) && age >= 0 && age <= TEMPLATE_NEW_WINDOW_DAYS * 24 * 60 * 60 * 1000
    ? "new"
    : null;
}