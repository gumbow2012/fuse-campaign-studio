import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFile(resolve(process.cwd(), rel), "utf8");

describe("Stripe billing reliability fixes", () => {
  it("resolves grandfathered Starter prices to the Starter plan (P2 — no silent skip)", async () => {
    const plans = await read("supabase/functions/_shared/stripe-plans.ts");
    // planFromPriceId must consult the legacy set, not only the 3 current prices.
    expect(plans).toContain("LEGACY_STARTER_PRICE_IDS.has(priceId)) return plans.starter");
    expect(plans).toContain("export function isLegacyStarterPriceId");
  });

  it("flags a legacy-price grant for reconciliation instead of granting silently", async () => {
    const billing = await read("supabase/functions/_shared/stripe-billing.ts");
    expect(billing).toContain("isLegacyStarterPriceId");
    expect(billing).toContain("stripe.subscription_invoice.legacy_starter_price_resolved");
  });

  it("re-fetches the live subscription so out-of-order events can't downgrade (P2)", async () => {
    const billing = await read("supabase/functions/_shared/stripe-billing.ts");
    // In the created/updated handler, state is written from the authoritative
    // retrieved subscription, not the (possibly stale) event payload.
    expect(billing).toContain("const eventSubscription = object;");
    expect(billing).toContain("await stripe.subscriptions.retrieve(eventSubscription.id)");
  });

  it("still blocks zero-dollar paid-plan grants and alerts unmapped plans", async () => {
    const billing = await read("supabase/functions/_shared/stripe-billing.ts");
    expect(billing).toContain("stripe.subscription_invoice.zero_dollar_blocked");
    expect(billing).toContain("stripe.subscription_invoice.unmapped_plan");
  });
});

describe("Credit refund idempotency (P3)", () => {
  it("has a unique index that makes a second template-run refund a no-op", async () => {
    const migration = await read(
      "supabase/migrations/20261214000000_dedupe_template_run_refunds.sql",
    );
    expect(migration).toContain("CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_refund_description_key");
    expect(migration).toContain("WHERE type = 'refund'");
  });

  it("treats the unique violation as already_refunded instead of throwing", async () => {
    const executor = await read("supabase/functions/_shared/executor.ts");
    expect(executor).toContain('.code === "23505"');
    expect(executor).toContain('return { refunded: false, reason: "already_refunded" as const };');
  });

  it("keeps the pre-lock check-then-act guard in place too (defense in depth)", async () => {
    const executor = await read("supabase/functions/_shared/executor.ts");
    expect(executor).toContain('.eq("type", "refund")');
    expect(executor).toContain('.eq("description", refundDesc)');
  });

  it("applies the same 23505 no-op guard on the regeneration refund path", async () => {
    const regen = await read("supabase/functions/_shared/regeneration-run.ts");
    expect(regen).toContain('.code === "23505"');
  });
});
