-- FUSE AI Studio — READ-ONLY reconciliation & monitoring (Phases 3, 10, 13).
--
-- WHY THIS IS A SQL FILE: the audit's connected Supabase/Lovable tools can only
-- reach a stale DEV/sandbox project. Production is the project in
-- supabase/config.toml (ref ykrrwgkxgidoavtzcumk) — confirmed by AGENTS.md
-- ("Production graph backend is the one in supabase/config.toml"). Run these on
-- PRODUCTION, where the owner has access.
--
-- EVERY query below is SELECT-only. Nothing here mutates data. Do NOT convert a
-- finding into a refund/balance edit/cancellation without owner sign-off.
--
-- Column names come from the migrations (prod source of truth). If prod has
-- drifted, the error lists the real columns — adjust and re-run.

-- =====================================================================
-- 0. ENVIRONMENT SANITY — prove you are on PRODUCTION before trusting anything.
--    Prod should show real customers and recent billing activity. The sandbox
--    shows ~7 test users, 0 checkout_intents/usage_charges/refund_events, and
--    projects frozen at 2026-03-10.
-- =====================================================================
SELECT
  (SELECT count(*) FROM auth.users)                                   AS total_users,
  (SELECT max(created_at) FROM auth.users)                            AS last_signup,
  (SELECT count(*) FROM profiles WHERE subscription_status = 'active') AS active_subs,
  (SELECT count(*) FROM billing_events)                               AS billing_events,
  (SELECT max(created_at) FROM billing_events)                        AS last_billing_event,
  (SELECT count(*) FROM usage_charges)                                AS usage_charges,
  (SELECT count(*) FROM subscription_period_grants)                   AS sub_grants;

-- =====================================================================
-- 1. BALANCE vs LEDGER — the authoritative credit reconciliation.
--    profiles.credits_balance must equal SUM(credit_ledger.amount). Any nonzero
--    diff means the stored balance and the ledger disagree (the core symptom).
-- =====================================================================
SELECT
  p.user_id,
  p.email,
  p.plan,
  p.subscription_status,
  p.credits_balance                                   AS stored_balance,
  COALESCE(l.ledger_total, 0)                          AS ledger_total,
  p.credits_balance - COALESCE(l.ledger_total, 0)      AS diff   -- expected 0
FROM profiles p
LEFT JOIN (
  SELECT user_id, SUM(amount) AS ledger_total
  FROM credit_ledger GROUP BY user_id
) l ON l.user_id = p.user_id
WHERE p.credits_balance <> COALESCE(l.ledger_total, 0)
ORDER BY abs(p.credits_balance - COALESCE(l.ledger_total, 0)) DESC;

-- =====================================================================
-- 2. MISSING SUBSCRIPTION GRANTS — active paid subscribers with NO monthly
--    grant recorded for the current period. This is "credits not renewed".
--    A legacy-price renewal that silently skipped shows up here.
-- =====================================================================
SELECT
  p.user_id, p.email, p.plan, p.subscription_status,
  p.stripe_subscription_id, p.stripe_price_id,
  p.subscription_period_start, p.subscription_period_end,
  g.last_grant_period_end
FROM profiles p
LEFT JOIN (
  SELECT stripe_subscription_id, max(billing_period_end) AS last_grant_period_end
  FROM subscription_period_grants GROUP BY stripe_subscription_id
) g ON g.stripe_subscription_id = p.stripe_subscription_id
WHERE p.subscription_status = 'active'
  AND p.plan <> 'free'
  AND (g.last_grant_period_end IS NULL
       OR g.last_grant_period_end < COALESCE(p.subscription_period_start, now()))
ORDER BY p.subscription_period_end NULLS FIRST;

-- =====================================================================
-- 3. UNMAPPED / LEGACY PRICE RENEWALS — paid subscription invoices whose price
--    id is NOT one of the 3 current plan prices. These either silently skipped
--    (pre-fix) or now resolve via the legacy-starter mapping (post-fix).
--    Replace the price-id list with the LIVE values from your Stripe env vars.
-- =====================================================================
SELECT
  be.created_at, be.event_type, be.stripe_customer_id,
  be.stripe_subscription_id, be.stripe_invoice_id, be.stripe_price_id
FROM billing_events be
WHERE be.event_type IN ('invoice.paid','invoice.payment_succeeded')
  AND be.stripe_price_id IS NOT NULL
  AND be.stripe_price_id NOT IN (
    -- current live prices (fallbacks shown; use your STRIPE_*_PRICE_ID_LIVE):
    'price_1U3fblLgUcIQNya0QNqAaM4O',  -- starter
    'price_1U3fcgLgUcIQNya0jii3NYvr',  -- pro
    'price_1U3fdeLgUcIQNya0us0j50pk'   -- studio
  )
ORDER BY be.created_at DESC;

-- =====================================================================
-- 4. PAYMENTS WITHOUT A LINKED PROFILE — successful invoices whose customer id
--    maps to no profile (guest checkout / email mismatch / unlinked account).
-- =====================================================================
SELECT DISTINCT be.stripe_customer_id, be.event_type, be.created_at, be.stripe_invoice_id
FROM billing_events be
LEFT JOIN profiles p ON p.stripe_customer_id = be.stripe_customer_id
WHERE be.event_type IN ('invoice.paid','invoice.payment_succeeded','checkout.session.completed')
  AND be.stripe_customer_id IS NOT NULL
  AND p.user_id IS NULL
ORDER BY be.created_at DESC;

-- =====================================================================
-- 5. DUPLICATE TEMPLATE-RUN REFUNDS — MUST be empty before applying migration
--    20261214000000 (the unique index will fail otherwise). Each row = a job
--    that was refunded more than once (credits over-granted).
-- =====================================================================
SELECT user_id, description, count(*) AS refund_rows, SUM(amount) AS total_refunded
FROM credit_ledger
WHERE type = 'refund'
GROUP BY user_id, description
HAVING count(*) > 1
ORDER BY count(*) DESC;

-- =====================================================================
-- 6. FAILED GENERATIONS THAT KEPT THE CREDITS — run_template debits with no
--    matching refund. Cross-check against failed jobs: a failed job here means
--    credits were consumed by a failure without restoration.
--    (jobId is embedded in both descriptions: "...(<jobId>)".)
-- =====================================================================
SELECT
  d.user_id,
  d.description                                  AS debit_description,
  d.amount                                       AS debited,
  d.created_at
FROM credit_ledger d
WHERE d.type = 'run_template' AND d.amount < 0
  AND NOT EXISTS (
    SELECT 1 FROM credit_ledger r
    WHERE r.user_id = d.user_id
      AND r.type = 'refund'
      AND r.description = 'Refund template run credits ' ||
          substring(d.description from '\(([^)]*)\)$')  -- not exact; see note
  )
ORDER BY d.created_at DESC
LIMIT 500;
-- NOTE: section 6 is a heuristic (descriptions differ between debit and
-- refund). For an exact answer join credit_ledger to execution_jobs on the
-- job id and filter execution_jobs.status = 'failed'.

-- =====================================================================
-- 7. STUCK GENERATIONS — never resolved. A generation must never hang forever.
-- =====================================================================
SELECT id, user_id, status, created_at, updated_at, now() - updated_at AS age
FROM projects
WHERE status IN ('queued','running','pending')
  AND updated_at < now() - interval '2 hours'
ORDER BY updated_at ASC;

SELECT id, user_id, status, provider, provider_model, created_at, updated_at
FROM studio_generations
WHERE status IN ('queued','running','pending','processing')
  AND updated_at < now() - interval '2 hours'
ORDER BY updated_at ASC;

-- =====================================================================
-- 8. GENERATION HEALTH (Phase 10 dashboard numbers) — CURRENT, not historical.
-- =====================================================================
SELECT
  status, count(*) AS n,
  round(100.0 * count(*) / NULLIF(sum(count(*)) OVER (), 0), 1) AS pct
FROM projects
WHERE created_at > now() - interval '30 days'
GROUP BY status ORDER BY n DESC;

SELECT provider, status, count(*) AS n
FROM studio_generations
WHERE created_at > now() - interval '30 days'
GROUP BY provider, status ORDER BY provider, n DESC;

-- =====================================================================
-- 9. SUPPORT LOOKUP — one customer. Fill in the email. Covers the two
--    complainants (RM Santos / Utol Worldwide, Arvee Digital).
--    NB: do NOT merge accounts on similar name/email — inspect each match.
-- =====================================================================
-- Step 1 — find the account(s). Inspect EACH match separately; never merge.
SELECT user_id, email, plan, subscription_status, credits_balance,
       stripe_customer_id, stripe_subscription_id, stripe_price_id,
       subscription_period_start, subscription_period_end
FROM profiles
WHERE email ILIKE '%REPLACE_WITH_CUSTOMER_EMAIL%';

-- Step 2 — per matched user_id, run individually:
--   SELECT * FROM credit_ledger WHERE user_id = '<uid>' ORDER BY created_at DESC;
--   SELECT * FROM subscription_period_grants WHERE user_id = '<uid>' ORDER BY billing_period_end DESC;
--   SELECT * FROM credit_pack_purchases WHERE user_id = '<uid>' ORDER BY created_at DESC;
--   SELECT * FROM usage_charges WHERE user_id = '<uid>' ORDER BY created_at DESC;
--   SELECT created_at,event_type,stripe_price_id,stripe_invoice_id FROM billing_events
--     WHERE stripe_customer_id = '<their stripe_customer_id>' ORDER BY created_at DESC;
