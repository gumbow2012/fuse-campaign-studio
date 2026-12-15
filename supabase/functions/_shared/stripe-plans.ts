import type { StripeBillingMode } from "./stripe.ts";

export type StripePlanKey = "starter" | "pro" | "studio";

export type StripePlanDefinition = {
  key: StripePlanKey;
  name: string;
  priceId: string;
  productId: string;
  monthlyCredits: number;
  price: number;
};

const FALLBACK_PRICE_IDS = {
  starter: "price_1U3fblLgUcIQNya0QNqAaM4O",
  pro: "price_1U3fcgLgUcIQNya0jii3NYvr",
  studio: "price_1U3fdeLgUcIQNya0us0j50pk",
} as const satisfies Record<StripePlanKey, string>;

const FALLBACK_PRODUCT_IDS = {
  starter: "prod_V3nCZzYSlyFsQq",
  pro: "prod_V3nDd2Ho0lRG1l",
  studio: "prod_V3nEl9AGpirSeN",
} as const satisfies Record<StripePlanKey, string>;

const PLAN_META = {
  starter: {
    key: "starter" as const,
    name: "Starter",
    monthlyCredits: 3000,
    price: 25,
  },
  pro: {
    key: "pro" as const,
    name: "Pro",
    monthlyCredits: 18000,
    price: 149,
  },
  studio: {
    key: "studio" as const,
    name: "Studio",
    monthlyCredits: 55000,
    price: 399,
  },
} as const;

function firstNonEmptyEnv(names: string[]) {
  for (const name of names) {
    const value = Deno.env.get(name)?.trim();
    if (value) return value;
  }

  return null;
}

function getPlanEnvValue(
  mode: StripeBillingMode,
  planKey: StripePlanKey,
  kind: "PRICE" | "PRODUCT",
) {
  const upperKey = planKey.toUpperCase();
  const explicitNames = mode === "live"
    ? [`STRIPE_${upperKey}_${kind}_ID_LIVE`, `STRIPE_${upperKey}_${kind}_ID`]
    : [`STRIPE_${upperKey}_${kind}_ID_TEST`];

  const explicitValue = firstNonEmptyEnv(explicitNames);
  if (explicitValue) return explicitValue;

  if (mode === "live") {
    return kind === "PRICE"
      ? FALLBACK_PRICE_IDS[planKey]
      : FALLBACK_PRODUCT_IDS[planKey];
  }

  throw new Error(`${explicitNames[0]} not set`);
}

export function getStripePlans(mode: StripeBillingMode = "live") {
  return {
    starter: {
      ...PLAN_META.starter,
      priceId: getPlanEnvValue(mode, "starter", "PRICE"),
      productId: getPlanEnvValue(mode, "starter", "PRODUCT"),
    },
    pro: {
      ...PLAN_META.pro,
      priceId: getPlanEnvValue(mode, "pro", "PRICE"),
      productId: getPlanEnvValue(mode, "pro", "PRODUCT"),
    },
    studio: {
      ...PLAN_META.studio,
      priceId: getPlanEnvValue(mode, "studio", "PRICE"),
      productId: getPlanEnvValue(mode, "studio", "PRODUCT"),
    },
  } as const satisfies Record<StripePlanKey, StripePlanDefinition>;
}

export type StripePlan = StripePlanDefinition;

const LEGACY_STARTER_PRICE_IDS = new Set([
  "price_1T5gW5AWgNdlZ1x0Qkr6636B",
  "price_1TZc2hAWgNdlZ1x0yUZUWLE7",
]);

export function isLegacyStarterFallbackPrice(plan: StripePlanDefinition, mode: StripeBillingMode) {
  return mode === "live" && plan.key === "starter" && LEGACY_STARTER_PRICE_IDS.has(plan.priceId);
}

/**
 * True when `priceId` is a grandfathered Starter price (the $49 era) that is no
 * longer the current Starter price. The webhook flags these so renewals on a
 * legacy price are reconciled rather than mistaken for the current tier.
 */
export function isLegacyStarterPriceId(
  priceId: string | null | undefined,
  mode: StripeBillingMode = "live",
) {
  return mode === "live" && !!priceId && LEGACY_STARTER_PRICE_IDS.has(priceId);
}

export function planFromKey(
  planKey: string | null | undefined,
  mode: StripeBillingMode = "live",
) {
  const plans = getStripePlans(mode);
  if (!planKey || !(planKey in plans)) return null;
  return plans[planKey as StripePlanKey];
}

export function planFromPriceId(
  priceId: string | null | undefined,
  mode: StripeBillingMode = "live",
) {
  if (!priceId) return null;
  const plans = getStripePlans(mode);
  const direct = Object.values(plans).find((plan) => plan.priceId === priceId);
  if (direct) return direct;
  // Grandfathered Starter prices ($49 era) must still resolve to the Starter
  // plan so a renewal invoice on a legacy price grants Starter credits instead
  // of being silently dropped as an "unmapped plan". The webhook additionally
  // emits a `legacy_starter_price_resolved` audit note for reconciliation.
  // ponytail: legacy payers get CURRENT Starter credits (3000); if a legacy
  // tier carried a different entitlement, confirm the amount with the owner.
  if (mode === "live" && LEGACY_STARTER_PRICE_IDS.has(priceId)) return plans.starter;
  return null;
}

export function planFromProductId(
  productId: string | null | undefined,
  mode: StripeBillingMode = "live",
) {
  if (!productId) return null;
  const plans = getStripePlans(mode);
  return Object.values(plans).find((plan) => plan.productId === productId) ?? null;
}
