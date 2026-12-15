import {
  corsHeaders,
  createAdminClient,
  errorMessage,
  hasValidBillingSmokeSecret,
  json,
  logAuditEvent,
  getOptionalUser,
  requireTesterUser,
  requireUser,
} from "./supabase-admin.ts";
import {
  isLegacyStarterFallbackPrice,
  isLegacyStarterPriceId,
  planFromKey,
  planFromPriceId,
  planFromProductId,
} from "./stripe-plans.ts";
import {
  creditPackFromKey,
  type CreditPackDefinition,
} from "./stripe-credit-packs.ts";
import {
  creditTopUpPurchaseType,
  quoteCreditTopUp,
  resolveCreditTopUpPurchase,
} from "./credit-pricing.ts";
import {
  type StripeBillingMode,
  createStripeClient,
  findStripeCustomerId,
  getStripePortalConfigurationId,
  getStripeSecretKey,
  getStripeWebhookSecret,
} from "./stripe.ts";
import { metaCheckoutEventId, sendMetaCapiEvent } from "./meta-capi-dispatch.ts";
import { sendMetaCapiPurchase } from "./metaCapi.ts";


type StripeObject = Record<string, any>;

const SUBSCRIPTION_CREDIT_GRANT_EVENTS = new Set([
  "invoice.paid",
  "invoice.payment_succeeded",
]);

const DEFAULT_ZERO_DOLLAR_PLAN_GRANT_ALLOWLIST = new Set(["starter"]);

// Stripe coupon: "FIRSTTIME_26" — 20% off once, first-time Starter subscribers.
const STARTER_WELCOME_COUPON_ID = "zD6itbsg";


function allowedZeroDollarPlanGrants() {
  const raw = Deno.env.get("STRIPE_ZERO_DOLLAR_PLAN_GRANT_ALLOWLIST")?.trim();
  if (!raw) return DEFAULT_ZERO_DOLLAR_PLAN_GRANT_ALLOWLIST;
  if (raw.toLowerCase() === "none") return new Set<string>();
  return new Set(
    raw
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
}

function integerCents(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
  }
  return null;
}

function isZeroDollarSubscriptionInvoice(invoice: StripeObject) {
  const paid = integerCents(invoice.amount_paid);
  const due = integerCents(invoice.amount_due);
  const total = integerCents(invoice.total);

  return paid === 0 && (due === 0 || due === null) && (total === 0 || total === null);
}

function stripeSource(base: string, mode: StripeBillingMode) {
  return mode === "test" ? `${base}-test` : base;
}

function hasActivePaidMembership(profile: { plan?: string | null; subscription_status?: string | null } | null | undefined) {
  return !!profile &&
    profile.plan !== "free" &&
    (profile.subscription_status === "active" || profile.subscription_status === "trialing");
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

function extractInvoiceSubscriptionId(object: StripeObject) {
  return firstString(
    object.subscription,
    object.parent?.subscription_details?.subscription,
    object.lines?.data?.[0]?.parent?.subscription_item_details?.subscription,
  );
}

function extractInvoicePriceId(object: StripeObject) {
  return firstString(
    object.price,
    object.price?.id,
    object.lines?.data?.[0]?.pricing?.price_details?.price,
    object.lines?.data?.[0]?.price?.id,
    object.parent?.subscription_details?.metadata?.price_id,
  );
}

function extractSubscriptionPeriod(subscription: StripeObject) {
  const primaryItem = Array.isArray(subscription.items?.data)
    ? subscription.items.data[0]
    : null;

  return {
    start: typeof subscription.current_period_start === "number"
      ? subscription.current_period_start
      : typeof primaryItem?.current_period_start === "number"
        ? primaryItem.current_period_start
        : null,
    end: typeof subscription.current_period_end === "number"
      ? subscription.current_period_end
      : typeof primaryItem?.current_period_end === "number"
        ? primaryItem.current_period_end
        : null,
  };
}

/**
 * Internal-path allowlist for the post-checkout landing page. An authenticated
 * checkout must return into the APP — never to /auth (which would show the
 * account-creation UI to a user who already has a session).
 */
export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function sanitizeReturnPath(raw: unknown): string | null {

  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value.startsWith("/")) return null;
  if (value.startsWith("//") || value.startsWith("/\\")) return null;
  if (value.startsWith("/auth")) return null;
  if (value.length > 512) return null;
  return value;
}

function billingReturnUrl(
  origin: string,
  mode: StripeBillingMode,
  outcome: "success" | "canceled",
  intent?: { templateId?: string | null; templateName?: string | null; returnPath?: string | null },
) {
  const successPath = intent?.returnPath ?? "/auth";
  const url = new URL(outcome === "success" ? successPath : "/pricing", origin);
  url.searchParams.set(outcome, "true");
  if (outcome === "success") {
    url.searchParams.set("paid", "true");
  }
  if (intent?.templateId) {
    url.searchParams.set("template", intent.templateId);
  }
  if (intent?.templateName) {
    url.searchParams.set("templateName", intent.templateName);
  }
  if (mode === "test") {
    url.searchParams.set("billing_mode", "test");
  }
  // Analytics only: Stripe substitutes the session id so the client pixel can share a
  // deterministic event_id with the server-side CAPI event. Appended raw (unencoded braces).
  if (outcome === "success") {
    return `${url.toString()}&session_id={CHECKOUT_SESSION_ID}`;
  }
  return url.toString();
}


function normalizeCheckoutEmail(value: unknown) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return null;
  return email;
}

async function requireBillingUser(
  req: Request,
  admin: ReturnType<typeof createAdminClient>,
  mode: StripeBillingMode,
) {
  if (mode === "live") {
    return await requireUser(req, admin);
  }

  if (hasValidBillingSmokeSecret(req)) {
    return await requireUser(req, admin);
  }

  return await requireTesterUser(req, admin);
}

function asUnixTimestamp(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return new Date(value * 1000).toISOString();
}

async function findProfileByStripeContext(
  admin: ReturnType<typeof createAdminClient>,
  stripeCustomerId?: string | null,
  email?: string | null,
) {
  if (stripeCustomerId) {
    const byCustomer = await admin
      .from("profiles")
      .select("id, user_id, email, plan, subscription_status, stripe_customer_id, stripe_subscription_id, stripe_price_id, subscription_period_start, subscription_period_end, subscription_cycle_credits")
      .eq("stripe_customer_id", stripeCustomerId)
      .maybeSingle();
    if (byCustomer.data) return byCustomer.data;
  }

  if (email) {
    const byEmail = await admin
      .from("profiles")
      .select("id, user_id, email, plan, subscription_status, stripe_customer_id, stripe_subscription_id, stripe_price_id, subscription_period_start, subscription_period_end, subscription_cycle_credits")
      .eq("email", email.toLowerCase())
      .maybeSingle();
    if (byEmail.data) return byEmail.data;
  }

  return null;
}

async function findProfileByUserId(
  admin: ReturnType<typeof createAdminClient>,
  userId?: string | null,
) {
  if (!userId) return null;

  const { data, error } = await admin
    .from("profiles")
    .select("id, user_id, email, plan, subscription_status, stripe_customer_id, stripe_subscription_id, stripe_price_id, subscription_period_start, subscription_period_end, subscription_cycle_credits")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);

  return data;
}

async function resolveCheckoutIdentity(args: {
  req: Request;
  admin: ReturnType<typeof createAdminClient>;
  mode: StripeBillingMode;
  email?: string | null;
  brandName?: string | null;
}) {
  const optionalUser = await getOptionalUser(args.req, args.admin);
  if (optionalUser?.email) {
    return { id: optionalUser.id, email: optionalUser.email.toLowerCase(), createdFromCheckout: false };
  }

  if (!args.email) {
    const user = await requireBillingUser(args.req, args.admin, args.mode);
    if (!user.email) throw new Error("User not authenticated");
    return { id: user.id, email: user.email.toLowerCase(), createdFromCheckout: false };
  }

  const existingProfile = await findProfileByStripeContext(args.admin, null, args.email);
  if (existingProfile?.user_id && existingProfile.email) {
    return {
      id: existingProfile.user_id,
      email: existingProfile.email.toLowerCase(),
      createdFromCheckout: false,
    };
  }

  const { data, error } = await args.admin.auth.admin.createUser({
    email: args.email,
    email_confirm: true,
    user_metadata: {
      full_name: args.brandName ?? undefined,
      onboarding_source: "template_checkout",
    },
  });

  if (error || !data.user?.id) {
    throw new Error(error?.message ?? "Could not prepare studio access for this email.");
  }

  await args.admin
    .from("profiles")
    .upsert({
      user_id: data.user.id,
      email: args.email,
      name: args.brandName ?? null,
    }, { onConflict: "user_id" });

  await args.admin
    .from("user_roles")
    .upsert({
      user_id: data.user.id,
      role: "user",
    }, { onConflict: "user_id,role" });

  return { id: data.user.id, email: args.email, createdFromCheckout: true };
}

function extractEventUserId(eventType: string, object: StripeObject) {
  return firstString(
    object.client_reference_id,
    object.metadata?.user_id,
    object.subscription_details?.metadata?.user_id,
    object.parent?.subscription_details?.metadata?.user_id,
    eventType.startsWith("customer.subscription") ? object.metadata?.user_id : null,
  );
}

async function resolveCustomerEmailFromStripe(args: {
  stripe: ReturnType<typeof createStripeClient>;
  stripeCustomerId?: string | null;
  existingEmail?: string | null;
}) {
  if (args.existingEmail) return args.existingEmail;
  if (!args.stripeCustomerId) return null;

  try {
    const customer = await args.stripe.customers.retrieve(args.stripeCustomerId);
    if ("deleted" in customer && customer.deleted) return null;
    return customer.email ?? null;
  } catch {
    return null;
  }
}

async function resolveProfileForBillingEvent(args: {
  admin: ReturnType<typeof createAdminClient>;
  stripe: ReturnType<typeof createStripeClient>;
  eventType: string;
  object: StripeObject;
  stripeCustomerId?: string | null;
  customerEmail?: string | null;
}) {
  const userId = extractEventUserId(args.eventType, args.object);

  const byUserId = await findProfileByUserId(args.admin, userId);
  if (byUserId) return byUserId;

  const directMatch = await findProfileByStripeContext(
    args.admin,
    args.stripeCustomerId,
    args.customerEmail,
  );
  if (directMatch) return directMatch;

  const resolvedEmail = await resolveCustomerEmailFromStripe({
    stripe: args.stripe,
    stripeCustomerId: args.stripeCustomerId,
    existingEmail: args.customerEmail,
  });

  if (!resolvedEmail || resolvedEmail === args.customerEmail) {
    return null;
  }

  return await findProfileByStripeContext(
    args.admin,
    args.stripeCustomerId,
    resolvedEmail,
  );
}

async function upsertBillingState(
  admin: ReturnType<typeof createAdminClient>,
  profile: { user_id: string; email: string },
  patch: Record<string, unknown>,
) {
  const { error } = await admin
    .from("profiles")
    .update(patch)
    .eq("user_id", profile.user_id);
  if (error) throw new Error(error.message);
}

async function grantSubscriptionCredits(args: {
  admin: ReturnType<typeof createAdminClient>;
  stripeEventId: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripeInvoiceId: string | null;
  stripePriceId: string;
  billingPeriodStart: string;
  billingPeriodEnd: string;
  creditsGranted: number;
  description: string;
  profile: { user_id: string; email: string };
}) {
  const { admin } = args;
  const { data, error } = await admin.rpc("grant_subscription_credits", {
    p_user_id: args.profile.user_id,
    p_stripe_event_id: args.stripeEventId,
    p_stripe_customer_id: args.stripeCustomerId,
    p_stripe_subscription_id: args.stripeSubscriptionId,
    p_stripe_invoice_id: args.stripeInvoiceId,
    p_stripe_price_id: args.stripePriceId,
    p_billing_period_start: args.billingPeriodStart,
    p_billing_period_end: args.billingPeriodEnd,
    p_credits_granted: args.creditsGranted,
    p_description: args.description,
  });
  if (error) throw new Error(error.message);
  return data;
}

async function applyCreditPackTopup(args: {
  admin: ReturnType<typeof createAdminClient>;
  stripeEventId: string;
  stripeCustomerId: string | null;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId: string | null;
  billingMode: StripeBillingMode;
  pack: CreditPackDefinition;
  profile: { user_id: string; email: string };
  ledgerDescription?: string;
}) {
  const { admin, pack } = args;

  const { data: existing, error: existingError } = await admin
    .from("credit_pack_purchases")
    .select("id, ledger_id, status")
    .eq("stripe_checkout_session_id", args.stripeCheckoutSessionId)
    .maybeSingle();
  if (existingError) throw new Error(existingError.message);
  if (existing?.ledger_id) {
    return { granted: false, purchaseId: existing.id, ledgerId: existing.ledger_id };
  }

  const { data: purchase, error: purchaseError } = existing
    ? await admin
        .from("credit_pack_purchases")
        .update({
          stripe_event_id: args.stripeEventId,
          stripe_payment_intent_id: args.stripePaymentIntentId,
          stripe_customer_id: args.stripeCustomerId,
          status: "pending",
        })
        .eq("id", existing.id)
        .select("id, ledger_id")
        .single()
    : await admin
        .from("credit_pack_purchases")
        .insert({
          user_id: args.profile.user_id,
          pack_key: pack.key,
          credits: pack.credits,
          amount_cents: pack.amountCents,
          currency: pack.currency,
          billing_mode: args.billingMode,
          stripe_checkout_session_id: args.stripeCheckoutSessionId,
          stripe_payment_intent_id: args.stripePaymentIntentId,
          stripe_customer_id: args.stripeCustomerId,
          stripe_event_id: args.stripeEventId,
          status: "pending",
        })
        .select("id, ledger_id")
        .single();
  if (purchaseError || !purchase) {
    throw new Error(purchaseError?.message ?? "Credit pack purchase record failed");
  }
  if (purchase.ledger_id) {
    return { granted: false, purchaseId: purchase.id, ledgerId: purchase.ledger_id };
  }

  const { data: txnRows, error: creditError } = await admin.rpc("apply_credit_transaction", {
    p_user_id: args.profile.user_id,
    p_amount: pack.credits,
    p_type: "topup",
    p_description: args.ledgerDescription ?? `Stripe credit pack: ${pack.name}`,
    p_template_id: null,
    p_project_id: null,
    p_step_id: null,
  });
  if (creditError) throw new Error(creditError.message);
  const txn = Array.isArray(txnRows) ? txnRows[0] : txnRows;
  if (!txn?.ledger_id) throw new Error("Credit top-up did not return a ledger id");

  const { error: updateError } = await admin
    .from("credit_pack_purchases")
    .update({
      status: "fulfilled",
      ledger_id: txn.ledger_id,
      fulfilled_at: new Date().toISOString(),
      failure_reason: null,
    })
    .eq("id", purchase.id);
  if (updateError) throw new Error(updateError.message);

  return {
    granted: true,
    purchaseId: purchase.id,
    ledgerId: txn.ledger_id,
    newBalance: txn.new_balance,
  };
}

/**
 * R3 — referral paid qualification + referrer reward.
 * Best-effort and fully self-contained: any failure is logged and swallowed so
 * billing/membership results are never affected. Amounts always come from
 * referral_program_config (never hardcoded).
 */
async function maybeRewardReferrer(args: {
  admin: ReturnType<typeof createAdminClient>;
  userId: string;
  amountPaidCents: number;
  stripeEventId: string;
}) {
  const { admin, userId, amountPaidCents, stripeEventId } = args;
  try {
    if (!userId || amountPaidCents <= 0) return;

    const { data: config } = await admin
      .from("referral_program_config")
      .select("enabled, referrer_bonus_credits_on_paid")
      .limit(1)
      .maybeSingle();

    const rewardCredits = Number(config?.referrer_bonus_credits_on_paid ?? 0);
    if (!config?.enabled || !Number.isFinite(rewardCredits) || rewardCredits <= 0) return;

    const { data: attribution } = await admin
      .from("referral_attributions")
      .select("id, referrer_user_id, referred_user_id")
      .eq("referred_user_id", userId)
      .eq("status", "ATTRIBUTED")
      .maybeSingle();
    if (!attribution?.id || !attribution.referrer_user_id) return;

    // Idempotency: UNIQUE(attribution_id, reward_type) makes the second event a no-op.
    const { data: insertedRows, error: insertError } = await admin
      .from("referral_rewards")
      .upsert(
        {
          attribution_id: attribution.id,
          referrer_user_id: attribution.referrer_user_id,
          referred_user_id: attribution.referred_user_id,
          reward_type: "referrer_qualified",
          credits_amount: rewardCredits,
          stripe_event_id: stripeEventId,
        },
        { onConflict: "attribution_id,reward_type", ignoreDuplicates: true },
      )
      .select("id");

    if (insertError) throw new Error(insertError.message);
    const created = Array.isArray(insertedRows) ? insertedRows[0] : insertedRows;
    if (!created?.id) return; // already rewarded

    const { error: creditError } = await admin.rpc("apply_credit_transaction", {
      p_user_id: attribution.referrer_user_id,
      p_amount: rewardCredits,
      p_type: "adjustment",
      p_description: "Referral reward — referred member qualified",
      p_template_id: null,
      p_project_id: null,
      p_step_id: null,
    });
    if (creditError) throw new Error(creditError.message);

    const nowIso = new Date().toISOString();
    await admin
      .from("referral_attributions")
      .update({ status: "REWARDED", qualified_at: nowIso, rewarded_at: nowIso })
      .eq("id", attribution.id);

    await admin.from("user_notifications").insert({
      user_id: attribution.referrer_user_id,
      type: "referral",
      title: "🎁 Referral qualified",
      body: `You earned ${rewardCredits.toLocaleString()} FUSE credits.`,
      action_label: "View referrals",
      action_url: "/referrals",
      metadata: { attribution_id: attribution.id, credits_amount: rewardCredits },
    });
  } catch (error) {
    console.error("[referrals] paid qualification failed", errorMessage(error));
  }
}

export function createCheckoutHandler(mode: StripeBillingMode) {

  return async (req: Request) => {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const admin = createAdminClient();
    const requestId = crypto.randomUUID();
    let userId: string | null = null;
    let userEmail: string | null = null;

    try {
      const body = await req.json().catch(() => ({})) as {
        planKey?: string;
        priceId?: string;
        email?: string;
        brandName?: string;
        templateId?: string;
        templateName?: string;
        returnPath?: string;
      };
      const returnPath = sanitizeReturnPath(body.returnPath);


      const checkoutEmail = normalizeCheckoutEmail(body.email);
      if (typeof body.email === "string" && body.email.trim() && !checkoutEmail) {
        throw new Error("Enter a valid checkout email.");
      }
      const brandName = typeof body.brandName === "string" && body.brandName.trim()
        ? body.brandName.trim()
        : null;
      const templateId = typeof body.templateId === "string" && body.templateId.trim()
        ? body.templateId.trim()
        : null;
      const templateName = typeof body.templateName === "string" && body.templateName.trim()
        ? body.templateName.trim()
        : null;
      // ---- Guest (checkout-first) detection -------------------------------
      // A visitor with no FUSE identity (or only an anonymous session) buys
      // WITHOUT any account being pre-created. Stripe collects the email.
      const callerUser = await getOptionalUser(req, admin);
      const callerIsRealUser = Boolean(callerUser && !(callerUser as any).is_anonymous && callerUser.email);
      const priorProfile = !callerIsRealUser && checkoutEmail
        ? await findProfileByStripeContext(admin, null, checkoutEmail)
        : null;
      const guestMode = !callerIsRealUser && !priorProfile?.user_id;

      const checkoutIdentity = guestMode
        ? { id: null as string | null, email: null as string | null, createdFromCheckout: false }
        : await resolveCheckoutIdentity({
            req,
            admin,
            mode,
            email: checkoutEmail,
            brandName,
          });
      userId = checkoutIdentity.id;
      userEmail = checkoutIdentity.email;


      const requestedPlanKey = typeof body.planKey === "string" ? body.planKey : null;
      const requestedPriceId = typeof body.priceId === "string" ? body.priceId : null;
      const plan = planFromKey(requestedPlanKey, mode) ?? planFromPriceId(requestedPriceId, mode);
      if (!plan) throw new Error("Unsupported subscription tier");
      if (isLegacyStarterFallbackPrice(plan, mode)) {
        throw new Error("Starter checkout is blocked because the live Stripe price still points to the old $49/month price. Create a $25/month Stripe price and set STRIPE_STARTER_PRICE_ID_LIVE before taking payment.");
      }

      await logAuditEvent({
        eventType: "stripe.checkout.requested",
        message: `Checkout requested for ${plan.key}.`,
        source: stripeSource("stripe-checkout", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          user_id: checkoutIdentity.id,
          email: checkoutIdentity.email,
          created_from_checkout: checkoutIdentity.createdFromCheckout,
          requested_plan_key: requestedPlanKey,
          requested_price_id: requestedPriceId,
          template_id: templateId,
          template_name: templateName,
          price_id: plan.priceId,
          plan_key: plan.key,
          origin: req.headers.get("origin"),
        },
      }, admin);

      const stripe = createStripeClient(getStripeSecretKey(mode));
      const { data: profile } = checkoutIdentity.id
        ? await admin
            .from("profiles")
            .select("stripe_customer_id, stripe_subscription_id, plan, subscription_status")
            .eq("user_id", checkoutIdentity.id)
            .maybeSingle()
        : { data: null as null };

      const customerId = guestMode
        ? null
        : await findStripeCustomerId({
            stripe,
            storedCustomerId: profile?.stripe_customer_id ?? null,
            email: checkoutIdentity.email,
          });

      if (!guestMode && customerId && customerId !== profile?.stripe_customer_id && checkoutIdentity.id) {
        await admin
          .from("profiles")
          .update({ stripe_customer_id: customerId })
          .eq("user_id", checkoutIdentity.id);
      }

      // 20% off first month for first-time Starter subscribers only.
      const hasPriorPaidSubscription = Boolean(profile?.stripe_subscription_id) ||
        hasActivePaidMembership(profile) ||
        (typeof profile?.plan === "string" && profile.plan !== "free" && !!profile.plan);
      const applyStarterWelcomeCoupon = plan.key === "starter" && !hasPriorPaidSubscription;

      const origin = req.headers.get("origin") || "https://example.com";

      const utm = {
        utm_source: (typeof body.utm_source === "string" ? body.utm_source : "").slice(0, 200),
        utm_medium: (typeof body.utm_medium === "string" ? body.utm_medium : "").slice(0, 200),
        utm_campaign: (typeof body.utm_campaign === "string" ? body.utm_campaign : "").slice(0, 200),
        utm_content: (typeof body.utm_content === "string" ? body.utm_content : "").slice(0, 200),
        fbclid: (typeof body.fbclid === "string" ? body.fbclid : "").slice(0, 200),
      };

      // Guest path: create a server-owned intent + one-time claim nonce so the
      // paid session can be claimed after return, without pre-creating a user.
      let guestIntent: { id: string; nonce: string } | null = null;
      if (guestMode) {
        const nonceBytes = new Uint8Array(32);
        crypto.getRandomValues(nonceBytes);
        const nonce = Array.from(nonceBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
        const nonceHash = await sha256Hex(nonce);
        const guestReturnTo = returnPath ??
          (templateName ? `/app/templates?template=${encodeURIComponent(templateName)}` : "/app/templates");

        const { data: intentRow, error: intentError } = await admin
          .from("checkout_intents")
          .insert({
            template_id: templateId,
            template_name: templateName,
            plan_key: plan.key,
            return_to: guestReturnTo,
            claim_nonce_hash: nonceHash,
            ...utm,
          })
          .select("id")
          .single();
        if (intentError || !intentRow?.id) {
          throw new Error(intentError?.message ?? "Could not start guest checkout.");
        }
        guestIntent = { id: intentRow.id as string, nonce };
      }

      const session = await stripe.checkout.sessions.create({
        customer: customerId ?? undefined,
        customer_email: customerId
          ? undefined
          : (guestMode ? (checkoutEmail ?? undefined) : (checkoutIdentity.email ?? undefined)),
        ...(guestMode ? {} : { client_reference_id: checkoutIdentity.id ?? undefined }),
        line_items: [{ price: plan.priceId, quantity: 1 }],
        mode: "subscription",
        // Stripe rejects discounts + allow_promotion_codes together.
        ...(applyStarterWelcomeCoupon
          ? { discounts: [{ coupon: STARTER_WELCOME_COUPON_ID }] }
          : { allow_promotion_codes: true }),

        metadata: {
          user_id: checkoutIdentity.id ?? "",
          plan_key: plan.key,
          price_id: plan.priceId,
          billing_mode: mode,
          template_id: templateId ?? "",
          template_name: templateName ?? "",
          fuse_checkout_intent_id: guestIntent?.id ?? "",
          checkout_email: checkoutEmail ?? "",
          fbc: (typeof body.fbc === "string" ? body.fbc : "") || "",
          fbp: (typeof body.fbp === "string" ? body.fbp : "") || "",
          meta_client_ip: (req.headers.get("x-forwarded-for") || "").split(",")[0].trim(),
          meta_user_agent: req.headers.get("user-agent") || "",
          ...utm,
        },
        subscription_data: {
          metadata: {
            user_id: checkoutIdentity.id ?? "",
            plan_key: plan.key,
            price_id: plan.priceId,
            monthly_credits: String(plan.monthlyCredits),
            billing_mode: mode,
            template_id: templateId ?? "",
            template_name: templateName ?? "",
            fuse_checkout_intent_id: guestIntent?.id ?? "",
          },
        },
        success_url: guestIntent
          ? `${origin}/welcome?session_id={CHECKOUT_SESSION_ID}`
          : billingReturnUrl(origin, mode, "success", { templateId, templateName, returnPath }),
        cancel_url: billingReturnUrl(origin, mode, "canceled", { templateId, templateName, returnPath }),

      });

      if (guestIntent) {
        await admin
          .from("checkout_intents")
          .update({ stripe_session_id: session.id })
          .eq("id", guestIntent.id);
      }


      await logAuditEvent({
        eventType: "stripe.checkout.created",
        message: `Checkout session created for ${plan.key}.`,
        source: stripeSource("stripe-checkout", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          user_id: checkoutIdentity.id,
          email: checkoutIdentity.email,
          created_from_checkout: checkoutIdentity.createdFromCheckout,
          plan_key: plan.key,
          price_id: plan.priceId,
          template_id: templateId,
          template_name: templateName,
          stripe_customer_id: customerId ?? null,
          stripe_checkout_session_id: session.id,
        },
      }, admin);

      if (guestIntent) {
        // httpOnly claim cookie (primary) + body token fallback for cross-origin
        // fetches where the cookie cannot be stored.
        return new Response(
          JSON.stringify({ url: session.url, claimToken: guestIntent.nonce, guest: true }),
          {
            status: 200,
            headers: {
              ...corsHeaders,
              "Content-Type": "application/json",
              "Set-Cookie": `fuse_claim=${guestIntent.nonce}; Path=/; Max-Age=7200; HttpOnly; Secure; SameSite=Lax`,
            },
          },
        );
      }

      return json({ url: session.url });

    } catch (error) {
      await logAuditEvent({
        eventType: "stripe.checkout.failed",
        message: errorMessage(error),
        severity: "error",
        source: stripeSource("stripe-checkout", mode),
        requestId,
        errorCode: "checkout_failed",
        metadata: {
          billing_mode: mode,
          user_id: userId,
          email: userEmail,
          origin: req.headers.get("origin"),
        },
      }, admin);

      return json({ error: errorMessage(error) }, 500);
    }
  };
}

export function createCreditCheckoutHandler(mode: StripeBillingMode) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const admin = createAdminClient();
    const requestId = crypto.randomUUID();
    let userId: string | null = null;
    let userEmail: string | null = null;

    try {
      const user = await requireBillingUser(req, admin, mode);
      userId = user.id;
      userEmail = user.email ?? null;
      if (!user.email) throw new Error("User not authenticated");

      const body = await req.json().catch(() => ({})) as { packKey?: string; credits?: number | string };

      // New flow: the client submits ONLY a credits integer; the server is the
      // sole price authority via quoteCreditTopUp. Legacy { packKey } flow is
      // preserved unchanged for older clients.
      const hasCredits = body.credits !== undefined && body.credits !== null && body.credits !== "";
      let pack: CreditPackDefinition;
      let purchaseType: "preset" | "custom" | null = null;
      let pricingVersion: string | null = null;
      if (hasCredits) {
        const quote = quoteCreditTopUp(body.credits);
        purchaseType = creditTopUpPurchaseType(quote.credits);
        pricingVersion = quote.pricingVersion;
        pack = {
          key: purchaseType === "preset" ? `preset_${quote.credits}` : "custom",
          name: `${quote.credits.toLocaleString("en-US")} FUSE Credits`,
          credits: quote.credits,
          amountCents: quote.amountCents,
          currency: "usd",
        } as CreditPackDefinition;
      } else {
        const legacyPack = creditPackFromKey(typeof body.packKey === "string" ? body.packKey : null);
        if (!legacyPack) throw new Error("Unsupported credit pack");
        pack = legacyPack;
      }

      const stripe = createStripeClient(getStripeSecretKey(mode));
      const { data: profile } = await admin
        .from("profiles")
        .select("plan, subscription_status, stripe_customer_id")
        .eq("user_id", user.id)
        .maybeSingle();


      const customerId = await findStripeCustomerId({
        stripe,
        storedCustomerId: profile?.stripe_customer_id ?? null,
        email: user.email,
      });

      if (customerId && customerId !== profile?.stripe_customer_id) {
        await admin
          .from("profiles")
          .update({ stripe_customer_id: customerId })
          .eq("user_id", user.id);
      }

      const origin = req.headers.get("origin") || "https://example.com";
      const session = await stripe.checkout.sessions.create({
        customer: customerId ?? undefined,
        customer_email: customerId ? undefined : user.email,
        client_reference_id: user.id,
        mode: "payment",
        allow_promotion_codes: true,
        line_items: [{
          quantity: 1,
          price_data: purchaseType
            ? {
              currency: pack.currency,
              unit_amount: pack.amountCents,
              product_data: {
                name: pack.name,
                description: "One-time FUSE credit top-up",
              },
            }
            : {
              currency: pack.currency,
              unit_amount: pack.amountCents,
              product_data: {
                name: `${pack.name} Credit Pack`,
                description: `${pack.credits} Fuse credits`,
              },
            },
        }],
        metadata: purchaseType
          ? {
            checkout_type: "credit_topup",
            user_id: user.id,
            credits: String(pack.credits),
            amount_cents: String(pack.amountCents),
            pricing_version: pricingVersion,
            purchase_type: purchaseType,
            billing_mode: mode,
            fbc: (typeof body.fbc === "string" ? body.fbc : "") || "",
            fbp: (typeof body.fbp === "string" ? body.fbp : "") || "",
            meta_client_ip: (req.headers.get("x-forwarded-for") || "").split(",")[0].trim(),
            meta_user_agent: req.headers.get("user-agent") || "",
            utm_source: (typeof body.utm_source === "string" ? body.utm_source : "").slice(0, 200),
            utm_medium: (typeof body.utm_medium === "string" ? body.utm_medium : "").slice(0, 200),
            utm_campaign: (typeof body.utm_campaign === "string" ? body.utm_campaign : "").slice(0, 200),
            utm_content: (typeof body.utm_content === "string" ? body.utm_content : "").slice(0, 200),
            fbclid: (typeof body.fbclid === "string" ? body.fbclid : "").slice(0, 200),
          }
          : {
            checkout_type: "credit_pack",
            user_id: user.id,
            pack_key: pack.key,
            credits: String(pack.credits),
            amount_cents: String(pack.amountCents),
            billing_mode: mode,
            fbc: (typeof body.fbc === "string" ? body.fbc : "") || "",
            fbp: (typeof body.fbp === "string" ? body.fbp : "") || "",
            meta_client_ip: (req.headers.get("x-forwarded-for") || "").split(",")[0].trim(),
            meta_user_agent: req.headers.get("user-agent") || "",
            utm_source: (typeof body.utm_source === "string" ? body.utm_source : "").slice(0, 200),
            utm_medium: (typeof body.utm_medium === "string" ? body.utm_medium : "").slice(0, 200),
            utm_campaign: (typeof body.utm_campaign === "string" ? body.utm_campaign : "").slice(0, 200),
            utm_content: (typeof body.utm_content === "string" ? body.utm_content : "").slice(0, 200),
            fbclid: (typeof body.fbclid === "string" ? body.fbclid : "").slice(0, 200),
          },
        payment_intent_data: {
          metadata: purchaseType
            ? {
              checkout_type: "credit_topup",
              user_id: user.id,
              credits: String(pack.credits),
              pricing_version: pricingVersion,
              purchase_type: purchaseType,
              billing_mode: mode,
            }
            : {
              checkout_type: "credit_pack",
              user_id: user.id,
              pack_key: pack.key,
              credits: String(pack.credits),
              billing_mode: mode,
            },
        },
        success_url: billingReturnUrl(origin, mode, "success"),
        cancel_url: billingReturnUrl(origin, mode, "canceled"),
      });

      await logAuditEvent({
        eventType: "stripe.credit_pack.checkout.created",
        message: `Credit pack checkout created for ${pack.key}.`,
        source: stripeSource("stripe-credit-checkout", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          user_id: user.id,
          email: user.email,
          pack_key: pack.key,
          credits: pack.credits,
          amount_cents: pack.amountCents,
          stripe_customer_id: customerId ?? null,
          stripe_checkout_session_id: session.id,
        },
      }, admin);

      return json({ url: session.url });
    } catch (error) {
      await logAuditEvent({
        eventType: "stripe.credit_pack.checkout.failed",
        message: errorMessage(error),
        severity: "error",
        source: stripeSource("stripe-credit-checkout", mode),
        requestId,
        errorCode: "credit_checkout_failed",
        metadata: {
          billing_mode: mode,
          user_id: userId,
          email: userEmail,
          origin: req.headers.get("origin"),
        },
      }, admin);

      return json({ error: errorMessage(error) }, 500);
    }
  };
}

export function createCustomerPortalHandler(mode: StripeBillingMode) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const admin = createAdminClient();
    const requestId = crypto.randomUUID();
    let userId: string | null = null;
    let userEmail: string | null = null;

    try {
      const user = await requireBillingUser(req, admin, mode);
      userId = user.id;
      userEmail = user.email ?? null;
      if (!user.email) throw new Error("User not authenticated");

      await logAuditEvent({
        eventType: "stripe.portal.requested",
        message: "Customer portal session requested.",
        source: stripeSource("stripe-customer-portal", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          user_id: user.id,
          email: user.email,
          origin: req.headers.get("origin"),
        },
      }, admin);

      // Pre-migration subscribers live on the legacy billing account; new customers on the
      // current one. Serve each from the account that holds their customer, and never create a
      // phantom customer (or overwrite the stored id) for someone who exists on legacy.
      const LEGACY_BILLING_ACCOUNT_ID = "acct_1U3RpULgUcIQNya0";
      const liveKey = getStripeSecretKey(mode);
      const legacyKey = mode === "live" ? (Deno.env.get("STRIPE_SECRET_KEY_LIVE_LEGACY")?.trim() || null) : null;
      const { data: profile } = await admin
        .from("profiles")
        .select("stripe_customer_id, stripe_price_id")
        .eq("user_id", user.id)
        .maybeSingle();

      // A subscriber whose plan price is a legacy-account price is looked up on legacy first.
      let legacyFirst = false;
      if (legacyKey && profile?.stripe_price_id) {
        const { data: priceRow } = await admin
          .from("billing_prices")
          .select("stripe_account_id")
          .eq("stripe_price_id", profile.stripe_price_id)
          .maybeSingle();
        legacyFirst = priceRow?.stripe_account_id === LEGACY_BILLING_ACCOUNT_ID;
      }

      let stripe = createStripeClient(legacyFirst && legacyKey ? legacyKey : liveKey);
      let onLegacyAccount = legacyFirst && !!legacyKey;
      let customerId = await findStripeCustomerId({
        stripe,
        storedCustomerId: profile?.stripe_customer_id ?? null,
        email: user.email,
      });

      // Not where we looked first? Try the other account before ever creating anything.
      if (!customerId && legacyKey) {
        const other = createStripeClient(onLegacyAccount ? liveKey : legacyKey);
        const otherId = await findStripeCustomerId({
          stripe: other,
          storedCustomerId: profile?.stripe_customer_id ?? null,
          email: user.email,
        });
        if (otherId) {
          stripe = other;
          customerId = otherId;
          onLegacyAccount = !onLegacyAccount;
        }
      }

      if (!customerId) {
        // Truly new: always created on the current account, never on legacy.
        if (onLegacyAccount) {
          stripe = createStripeClient(liveKey);
          onLegacyAccount = false;
        }
        const createdCustomer = await stripe.customers.create({
          email: user.email,
          metadata: {
            user_id: user.id,
            billing_mode: mode,
          },
        });
        customerId = createdCustomer.id;
      }

      // Keep the stored id pointing at the customer that actually holds the subscription
      // (this also repairs any profile previously overwritten with a phantom id).
      if (customerId !== profile?.stripe_customer_id) {
        await admin
          .from("profiles")
          .update({ stripe_customer_id: customerId })
          .eq("user_id", user.id);
      }

      const origin = req.headers.get("origin") || "https://example.com";
      const portalSession = await stripe.billingPortal.sessions.create({
        customer: customerId,
        // The configured portal id belongs to the current account; legacy uses its default.
        configuration: onLegacyAccount ? undefined : (getStripePortalConfigurationId(mode) ?? undefined),
        return_url: new URL("/billing", origin).toString(),
      });


      await logAuditEvent({
        eventType: "stripe.portal.created",
        message: "Customer portal session created.",
        source: stripeSource("stripe-customer-portal", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          user_id: user.id,
          email: user.email,
          stripe_customer_id: customerId,
          portal_configuration: getStripePortalConfigurationId(mode) ?? null,
        },
      }, admin);

      return json({ url: portalSession.url });
    } catch (error) {
      await logAuditEvent({
        eventType: "stripe.portal.failed",
        message: errorMessage(error),
        severity: "error",
        source: stripeSource("stripe-customer-portal", mode),
        requestId,
        errorCode: "portal_failed",
        metadata: {
          billing_mode: mode,
          user_id: userId,
          email: userEmail,
          origin: req.headers.get("origin"),
        },
      }, admin);

      return json({ error: errorMessage(error) }, 500);
    }
  };
}

export function createStripeWebhookHandler(mode: StripeBillingMode) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const requestId = crypto.randomUUID();
    const admin = createAdminClient();
    let verifiedEventId: string | null = null;
    let eventRecorded = false;

    try {
      const signature = req.headers.get("stripe-signature");
      if (!signature) throw new Error("Missing stripe-signature header");

      const rawBody = await req.text();
      // Two Stripe accounts send live events here: the legacy billing account (existing
      // subscribers; STRIPE_WEBHOOK_SECRET_LIVE + STRIPE_SECRET_KEY_LIVE_LEGACY) and the current
      // account (new customers; STRIPE_WEBHOOK_SECRET_LIVE_NEW + STRIPE_SECRET_KEY_LIVE). Verify
      // with each secret in turn and use the API key of whichever account signed the event.
      const candidates: Array<{ secret: string; apiKey: string }> = [
        { secret: getStripeWebhookSecret(mode), apiKey: getStripeSecretKey(mode) },
      ];
      if (mode === "live") {
        const legacyKey = Deno.env.get("STRIPE_SECRET_KEY_LIVE_LEGACY")?.trim();
        if (legacyKey) candidates[0] = { secret: candidates[0].secret, apiKey: legacyKey };
        const newSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET_LIVE_NEW")?.trim();
        if (newSecret) candidates.push({ secret: newSecret, apiKey: getStripeSecretKey(mode) });
      }
      let stripe = createStripeClient(candidates[0].apiKey);
      let event: Awaited<ReturnType<typeof stripe.webhooks.constructEventAsync>> | null = null;
      let lastVerifyError: unknown = null;
      for (const candidate of candidates) {
        try {
          const client = createStripeClient(candidate.apiKey);
          event = await client.webhooks.constructEventAsync(rawBody, signature, candidate.secret);
          stripe = client;
          break;
        } catch (err) {
          lastVerifyError = err;
        }
      }
      if (!event) throw lastVerifyError ?? new Error("Webhook signature verification failed");

      await logAuditEvent({
        eventType: "stripe.webhook.received",
        message: `Webhook received: ${event.type}`,
        source: stripeSource("stripe-webhook", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          stripe_event_id: event.id,
          stripe_event_type: event.type,
        },
      }, admin);

      const object = event.data.object as StripeObject;
      const stripeCustomerId = typeof object.customer === "string" ? object.customer : null;
      const stripeSubscriptionId =
        typeof object.subscription === "string"
          ? object.subscription
          : event.type.startsWith("invoice.")
            ? extractInvoiceSubscriptionId(object)
        : typeof object.id === "string" && event.type.startsWith("customer.subscription")
          ? object.id
          : null;
      const stripeInvoiceId =
        typeof object.id === "string" && event.type.startsWith("invoice.") ? object.id : null;
      const stripePriceId =
        event.type.startsWith("invoice.")
          ? extractInvoicePriceId(object)
          : typeof object.price === "string"
            ? object.price
            : typeof object.price?.id === "string"
              ? object.price.id
              : null;
      const customerEmail =
        typeof object.customer_email === "string"
          ? object.customer_email
          : typeof object.customer_details?.email === "string"
            ? object.customer_details.email
            : typeof object.receipt_email === "string"
              ? object.receipt_email
              : null;

      const { error: eventError } = await admin.from("billing_events").insert({
        stripe_event_id: event.id,
        billing_mode: mode,
        stripe_livemode: event.livemode ?? mode === "live",
        event_type: event.type,
        stripe_customer_id: stripeCustomerId,
        stripe_subscription_id: stripeSubscriptionId,
        stripe_invoice_id: stripeInvoiceId,
        stripe_price_id: stripePriceId,
        payload: event as unknown as Record<string, unknown>,
      });
      if (!eventError) {
        verifiedEventId = event.id;
        eventRecorded = true;
      }
      if (eventError) {
        if (eventError.code === "23505") {
          await logAuditEvent({
            eventType: "stripe.webhook.duplicate",
            message: `Duplicate webhook ignored: ${event.type}`,
            source: stripeSource("stripe-webhook", mode),
            requestId,
            metadata: {
              billing_mode: mode,
              stripe_event_id: event.id,
              stripe_event_type: event.type,
            },
          }, admin);
          return json({ received: true, duplicate: true }, 200);
        }
        throw new Error(eventError.message);
      }

      if (event.type === "checkout.session.completed") {
        const session = object;
        if (session.metadata?.checkout_type === "credit_topup") {
          // Server-side re-verification: NEVER trust client-supplied price.
          const resolved = resolveCreditTopUpPurchase(session);
          if (!resolved.ok) {
            await logAuditEvent({
              eventType: "stripe.credit_topup.verification_failed",
              message: `Credit top-up refused: ${resolved.reason}`,
              severity: "error",
              source: stripeSource("stripe-webhook", mode),
              requestId,
              errorCode: "credit_topup_verification_failed",
              metadata: {
                billing_mode: mode,
                stripe_event_id: event.id,
                stripe_checkout_session_id: session.id,
                amount_total: session.amount_total ?? null,
                currency: session.currency ?? null,
                metadata_credits: session.metadata?.credits ?? null,
              },
            }, admin);
            return json({ received: true, granted: false }, 200);
          }

          const customerId = typeof session.customer === "string" ? session.customer : null;
          const profile = await resolveProfileForBillingEvent({
            admin,
            stripe,
            eventType: event.type,
            object: session,
            stripeCustomerId: customerId,
            customerEmail,
          });
          if (!profile) throw new Error("Profile not found for credit top-up purchase");

          await upsertBillingState(admin, profile, {
            stripe_customer_id: customerId ?? profile.stripe_customer_id,
          });

          const purchasePack: CreditPackDefinition = {
            key: resolved.purchase.key,
            name: "Credit Top-Up",
            credits: resolved.purchase.credits,
            amountCents: resolved.purchase.amountCents,
            currency: "usd",
          };

          const grantResult = await applyCreditPackTopup({
            admin,
            stripeEventId: event.id,
            stripeCustomerId: customerId,
            stripeCheckoutSessionId: session.id,
            stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
            billingMode: mode,
            pack: purchasePack,
            profile,
            ledgerDescription: "Stripe credit top-up",
          });

          try {
            if (mode === "live") {
              await sendMetaCapiPurchase({
                email: customerEmail,
                value: resolved.purchase.amountCents / 100,
                currency: "USD",
                eventId: metaCheckoutEventId("Purchase", String(session.id)),
                eventSourceUrl: "https://fuse-us.com",
                externalId: session.metadata?.user_id || session.client_reference_id || undefined,
                fbc: session.metadata?.fbc || undefined,
                fbp: session.metadata?.fbp || undefined,
                clientIp: session.metadata?.meta_client_ip || undefined,
                userAgent: session.metadata?.meta_user_agent || undefined,
              });
            }
          } catch (_capiError) {
            // analytics must never affect billing
          }


          // First-party ad attribution — best-effort; never blocks billing.
          try {
            await admin.from("sale_attribution").insert({
              user_id: session.metadata?.user_id || session.client_reference_id || null,
              stripe_session_id: session.id,
              checkout_type: session.metadata?.checkout_type || "credit_topup",
              amount_cents: typeof session.amount_total === "number" ? session.amount_total : null,
              currency: (session.currency || "usd").toUpperCase(),
              utm_source: session.metadata?.utm_source || null,
              utm_medium: session.metadata?.utm_medium || null,
              utm_campaign: session.metadata?.utm_campaign || null,
              utm_content: session.metadata?.utm_content || null,
              fbclid: session.metadata?.fbclid || null,
            });
          } catch (_attributionError) {
            // attribution is best-effort; never blocks billing
          }

          return json({ received: true, granted: grantResult.granted }, 200);
        }

        if (session.metadata?.checkout_type === "credit_pack") {
          const pack = creditPackFromKey(
            typeof session.metadata?.pack_key === "string" ? session.metadata.pack_key : null,
          );
          if (!pack) throw new Error("Unknown credit pack in checkout session");

          const customerId = typeof session.customer === "string" ? session.customer : null;
          const profile = await resolveProfileForBillingEvent({
            admin,
            stripe,
            eventType: event.type,
            object: session,
            stripeCustomerId: customerId,
            customerEmail,
          });
          if (!profile) throw new Error("Profile not found for credit pack purchase");

          await upsertBillingState(admin, profile, {
            stripe_customer_id: customerId ?? profile.stripe_customer_id,
          });

          const grantResult = await applyCreditPackTopup({
            admin,
            stripeEventId: event.id,
            stripeCustomerId: customerId,
            stripeCheckoutSessionId: session.id,
            stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
            billingMode: mode,
            pack,
            profile,
          });

          // Additive analytics only — never blocks or fails the webhook.
          try {
            if (mode === "live") {
              await sendMetaCapiPurchase({
                email: customerEmail,
                value: typeof session.amount_total === "number"
                  ? session.amount_total / 100
                  : pack.amountCents / 100,
                currency: (session.currency ?? pack.currency ?? "usd").toUpperCase(),
                eventId: metaCheckoutEventId("Purchase", String(session.id)),
                eventSourceUrl: "https://fuse-us.com",
                externalId: session.metadata?.user_id || session.client_reference_id || undefined,
                fbc: session.metadata?.fbc || undefined,
                fbp: session.metadata?.fbp || undefined,
                clientIp: session.metadata?.meta_client_ip || undefined,
                userAgent: session.metadata?.meta_user_agent || undefined,
              });
            }
          } catch (_capiError) {
            // analytics must never affect billing
          }



          // First-party ad attribution — best-effort; never blocks billing.
          try {
            await admin.from("sale_attribution").insert({
              user_id: session.metadata?.user_id || session.client_reference_id || null,
              stripe_session_id: session.id,
              checkout_type: session.metadata?.checkout_type || "credit_pack",
              amount_cents: typeof session.amount_total === "number" ? session.amount_total : null,
              currency: (session.currency || "usd").toUpperCase(),
              utm_source: session.metadata?.utm_source || null,
              utm_medium: session.metadata?.utm_medium || null,
              utm_campaign: session.metadata?.utm_campaign || null,
              utm_content: session.metadata?.utm_content || null,
              fbclid: session.metadata?.fbclid || null,
            });
          } catch (_attributionError) {
            // attribution is best-effort; never blocks billing
          }

          return json({ received: true, granted: grantResult.granted }, 200);
        }

        const subscriptionId = typeof session.subscription === "string" ? session.subscription : null;
        const customerId = typeof session.customer === "string" ? session.customer : null;
        const plan = planFromPriceId(
          typeof session.metadata?.price_id === "string" ? session.metadata.price_id : null,
          mode,
        );
        const profile = await resolveProfileForBillingEvent({
          admin,
          stripe,
          eventType: event.type,
          object: session,
          stripeCustomerId: customerId,
          customerEmail,
        });
        if (profile) {
          await upsertBillingState(admin, profile, {
            stripe_customer_id: customerId ?? profile.stripe_customer_id,
            stripe_subscription_id: subscriptionId ?? profile.stripe_subscription_id,
            stripe_price_id: plan?.priceId ?? profile.stripe_price_id,
          });
        }
        // Additive analytics only — fire-and-forget, never blocks or fails the webhook.
        try {
          if (mode === "live") {
            const purchaseValue = typeof session.amount_total === "number"
              ? session.amount_total / 100
              : (plan?.price ?? null);
            const currency = String(session.currency ?? "usd").toUpperCase();
            sendMetaCapiEvent({
              eventName: "Purchase",
              eventId: metaCheckoutEventId("Purchase", String(session.id)),
              value: purchaseValue,
              currency,
              email: customerEmail,
              externalId: profile?.user_id ?? null,
              orderId: String(session.id),
              contentType: "product",
            });
            sendMetaCapiEvent({
              eventName: "Subscribe",
              eventId: metaCheckoutEventId("Subscribe", String(session.id)),
              value: purchaseValue,
              currency,
              email: customerEmail,
              externalId: profile?.user_id ?? null,
              orderId: String(session.id),
            });
          }
        } catch (_capiError) {
          // analytics must never affect billing
        }

        // First-party ad attribution — best-effort; never blocks billing.
        try {
          await admin.from("sale_attribution").insert({
            user_id: session.metadata?.user_id || session.client_reference_id || null,
            stripe_session_id: session.id,
            checkout_type: session.metadata?.checkout_type || "subscription",
            amount_cents: typeof session.amount_total === "number" ? session.amount_total : null,
            currency: (session.currency || "usd").toUpperCase(),
            utm_source: session.metadata?.utm_source || null,
            utm_medium: session.metadata?.utm_medium || null,
            utm_campaign: session.metadata?.utm_campaign || null,
            utm_content: session.metadata?.utm_content || null,
            fbclid: session.metadata?.fbclid || null,
          });
        } catch (_attributionError) {
          // attribution is best-effort; never blocks billing
        }

        return json({ received: true }, 200);
      }

      if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated") {
        const eventSubscription = object;
        // Out-of-order protection: Stripe does NOT guarantee webhook ordering,
        // so a stale `.updated` (an older past_due/canceled snapshot) could
        // otherwise overwrite a newer active state and silently downgrade a
        // paying subscriber (lost plan + cycle credits). Re-fetch the
        // authoritative current subscription and persist THAT, which makes
        // delivery order irrelevant. A transient fetch error throws so Stripe
        // retries with a fresh read rather than writing stale data.
        // ponytail: still one check-then-write per event; genuinely concurrent
        // deliveries for the same subscription could interleave — add a
        // monotonic event-timestamp watermark column if that surfaces.
        const subscription = typeof eventSubscription.id === "string"
          ? ((await stripe.subscriptions.retrieve(eventSubscription.id)) as StripeObject)
          : eventSubscription;
        const billingPeriod = extractSubscriptionPeriod(subscription);
        const plan = planFromPriceId(subscription.items?.data?.[0]?.price?.id ?? null, mode)
          ?? planFromProductId(subscription.items?.data?.[0]?.price?.product ?? null, mode);
        const profile = await resolveProfileForBillingEvent({
          admin,
          stripe,
          eventType: event.type,
          object: subscription,
          stripeCustomerId,
          customerEmail,
        });
        if (profile) {
          await upsertBillingState(admin, profile, {
            stripe_customer_id: stripeCustomerId ?? profile.stripe_customer_id,
            stripe_subscription_id: subscription.id ?? profile.stripe_subscription_id,
            stripe_price_id: plan?.priceId ?? profile.stripe_price_id,
            subscription_period_start: asUnixTimestamp(billingPeriod.start),
            subscription_period_end: asUnixTimestamp(billingPeriod.end),
            subscription_cycle_credits: plan?.monthlyCredits ?? profile.subscription_cycle_credits ?? 0,
            plan: plan?.key && subscription.status !== "canceled" && subscription.status !== "incomplete_expired"
              ? plan.key
              : "free",
            subscription_status: subscription.status ?? "inactive",
          });
        }
        return json({ received: true }, 200);
      }

      if (event.type === "customer.subscription.deleted") {
        const subscription = object;
        const billingPeriod = extractSubscriptionPeriod(subscription);
        const profile = await resolveProfileForBillingEvent({
          admin,
          stripe,
          eventType: event.type,
          object: subscription,
          stripeCustomerId,
          customerEmail,
        });
        if (profile) {
          await upsertBillingState(admin, profile, {
            stripe_customer_id: stripeCustomerId ?? profile.stripe_customer_id,
            stripe_subscription_id: subscription.id ?? profile.stripe_subscription_id,
            stripe_price_id: null,
            subscription_period_start: asUnixTimestamp(billingPeriod.start),
            subscription_period_end: asUnixTimestamp(billingPeriod.end),
            subscription_cycle_credits: 0,
            plan: "free",
            subscription_status: "inactive",
          });
        }
        return json({ received: true }, 200);
      }

      if (SUBSCRIPTION_CREDIT_GRANT_EVENTS.has(event.type)) {
        const invoice = object;
        const subscriptionId = typeof invoice.subscription === "string" ? invoice.subscription : stripeSubscriptionId;
        if (!subscriptionId) return json({ received: true }, 200);

        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
        const item = subscription.items.data[0];
        const billingPeriod = extractSubscriptionPeriod(subscription);
        const plan = planFromPriceId(item?.price?.id ?? null, mode)
          ?? planFromProductId(item?.price?.product ?? null, mode);
        if (!plan) {
          await logAuditEvent({
            eventType: "stripe.subscription_invoice.unmapped_plan",
            message: "Subscription invoice paid but no matching Stripe plan was configured.",
            severity: "warning",
            source: stripeSource("stripe-webhook", mode),
            requestId,
            metadata: {
              billing_mode: mode,
              stripe_event_id: event.id,
              stripe_event_type: event.type,
              stripe_subscription_id: subscription.id,
              stripe_invoice_id: typeof invoice.id === "string" ? invoice.id : null,
              stripe_price_id: item?.price?.id ?? null,
              stripe_product_id: item?.price?.product ?? null,
            },
          }, admin);
          return json({ received: true, skipped: "unmapped plan" }, 200);
        }

        // A renewal on a grandfathered Starter price resolved to the current
        // Starter plan — grant proceeds, but flag it so the owner can reconcile
        // whether the legacy tier's credit entitlement differs.
        if (isLegacyStarterPriceId(item?.price?.id ?? null, mode)) {
          await logAuditEvent({
            eventType: "stripe.subscription_invoice.legacy_starter_price_resolved",
            message: "Subscription invoice on a legacy Starter price was granted current Starter credits.",
            severity: "warning",
            source: stripeSource("stripe-webhook", mode),
            requestId,
            metadata: {
              billing_mode: mode,
              stripe_event_id: event.id,
              stripe_subscription_id: subscription.id,
              stripe_invoice_id: typeof invoice.id === "string" ? invoice.id : null,
              stripe_price_id: item?.price?.id ?? null,
              resolved_plan: plan.key,
              credits_granted: plan.monthlyCredits,
            },
          }, admin);
        }

        const customerId = typeof invoice.customer === "string" ? invoice.customer : stripeCustomerId;
        const profile = await resolveProfileForBillingEvent({
          admin,
          stripe,
          eventType: event.type,
          object: invoice,
          stripeCustomerId: customerId,
          customerEmail,
        });
        if (!profile) throw new Error("Profile not found for subscription invoice");

        if (isZeroDollarSubscriptionInvoice(invoice) && !allowedZeroDollarPlanGrants().has(plan.key)) {
          await upsertBillingState(admin, profile, {
            stripe_customer_id: customerId ?? profile.stripe_customer_id,
            stripe_subscription_id: subscription.id,
            stripe_price_id: plan.priceId,
            subscription_period_start: asUnixTimestamp(billingPeriod.start),
            subscription_period_end: asUnixTimestamp(billingPeriod.end),
            subscription_cycle_credits: 0,
            plan: "free",
            subscription_status: "inactive",
          });

          await logAuditEvent({
            eventType: "stripe.subscription_invoice.zero_dollar_blocked",
            message: "Zero-dollar subscription invoice did not grant paid-plan credits.",
            severity: "warning",
            source: stripeSource("stripe-webhook", mode),
            requestId,
            metadata: {
              billing_mode: mode,
              stripe_event_id: event.id,
              stripe_event_type: event.type,
              stripe_customer_id: customerId,
              stripe_subscription_id: subscription.id,
              stripe_invoice_id: typeof invoice.id === "string" ? invoice.id : null,
              stripe_price_id: plan.priceId,
              plan: plan.key,
              amount_paid: integerCents(invoice.amount_paid),
              amount_due: integerCents(invoice.amount_due),
              total: integerCents(invoice.total),
              subtotal: integerCents(invoice.subtotal),
              allowed_zero_dollar_plans: Array.from(allowedZeroDollarPlanGrants()),
            },
          }, admin);

          return json({ received: true, skipped: "zero dollar invoice blocked" }, 200);
        }

        await upsertBillingState(admin, profile, {
          stripe_customer_id: customerId ?? profile.stripe_customer_id,
          stripe_subscription_id: subscription.id,
          stripe_price_id: plan.priceId,
          subscription_period_start: asUnixTimestamp(billingPeriod.start),
          subscription_period_end: asUnixTimestamp(billingPeriod.end),
          subscription_cycle_credits: plan.monthlyCredits,
          plan: plan.key,
          subscription_status: subscription.status ?? "active",
        });

        const grantResult = await grantSubscriptionCredits({
          admin,
          stripeEventId: event.id,
          stripeCustomerId: customerId ?? profile.stripe_customer_id ?? "",
          stripeSubscriptionId: subscription.id,
          stripeInvoiceId: typeof invoice.id === "string" ? invoice.id : null,
          stripePriceId: plan.priceId,
          billingPeriodStart: new Date((billingPeriod.start ?? 0) * 1000).toISOString(),
          billingPeriodEnd: new Date((billingPeriod.end ?? 0) * 1000).toISOString(),
          creditsGranted: plan.monthlyCredits,
          description: `Stripe monthly grant for ${plan.name}`,
          profile,
        });

        // Referral qualification (R3) — best-effort, never breaks billing.
        await maybeRewardReferrer({
          admin,
          userId: profile.user_id,
          amountPaidCents: integerCents(invoice.amount_paid) ?? 0,
          stripeEventId: event.id,
        });

        // Additive analytics only — never blocks or fails the webhook.

        try {
          if (mode === "live" && invoice.billing_reason === "subscription_cycle") {
            const amountPaidCents = integerCents(invoice.amount_paid) ?? 0;
            const invoiceEventId = typeof invoice.id === "string" && invoice.id
              ? invoice.id
              : (typeof invoice.payment_intent === "string" && invoice.payment_intent
                ? invoice.payment_intent
                : `sub_${subscription.id}_${event.id}`);
            await sendMetaCapiPurchase({
              email: customerEmail,
              value: amountPaidCents / 100,
              currency: String(invoice.currency ?? "usd").toUpperCase(),
              eventId: invoiceEventId,
              eventSourceUrl: "https://fuse-us.com",
            });
          }
        } catch (_capiError) {
          // analytics must never affect billing
        }

        return json({ received: true, granted: grantResult?.granted ?? false }, 200);

      }

      if (event.type === "invoice.payment_failed") {
        const invoice = object;
        const customerId = typeof invoice.customer === "string" ? invoice.customer : stripeCustomerId;
        const profile = await resolveProfileForBillingEvent({
          admin,
          stripe,
          eventType: event.type,
          object: invoice,
          stripeCustomerId: customerId,
          customerEmail,
        });
        if (profile) {
          await upsertBillingState(admin, profile, {
            stripe_customer_id: customerId ?? profile.stripe_customer_id,
            subscription_status: "past_due",
          });
        }
        return json({ received: true }, 200);
      }

      await logAuditEvent({
        eventType: "stripe.webhook.ignored",
        message: `Webhook ignored: ${event.type}`,
        source: stripeSource("stripe-webhook", mode),
        requestId,
        metadata: {
          billing_mode: mode,
          stripe_event_id: event.id,
          stripe_event_type: event.type,
        },
      }, admin);
      return json({ received: true, ignored: event.type }, 200);
    } catch (error) {
      // Processing failed after we recorded the event: remove our de-dup row so Stripe's
      // automatic retry is processed instead of being rejected as a duplicate.
      if (eventRecorded && verifiedEventId) {
        try {
          await admin
            .from("billing_events")
            .delete()
            .eq("stripe_event_id", verifiedEventId)
            .eq("billing_mode", mode);
        } catch (cleanupError) {
          console.error("billing_events cleanup failed:", errorMessage(cleanupError));
        }
      }
      await logAuditEvent({
        eventType: "stripe.webhook.failed",
        message: errorMessage(error),
        severity: "error",
        source: stripeSource("stripe-webhook", mode),
        requestId,
        errorCode: "webhook_failed",
        metadata: {
          billing_mode: mode,
          method: req.method,
        },
      }, admin);
      return json({ error: errorMessage(error) }, 400);
    }
  };
}
