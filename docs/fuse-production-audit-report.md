# FUSE AI Studio — Production Audit & Repair Report

Branch: `fix/fuse-production-reliability` · Base: `main` @ `aaef1fb7` · Repo: `gumbow2012/fuse-campaign-studio` · Prod: https://fuse-us.com
Scope: the 13-phase spec in `~/Downloads/fuse-production-audit-spec.md`.
Read-only reconciliation/monitoring SQL ships alongside this report at `docs/fuse-reconciliation.sql`.

> **Everything in this branch is code-only and local.** No production deploy, no
> migration applied, no Stripe/credit/refund mutation, no secret rotation was
> performed. Items needing owner action are collected in §G.

---

## A. Executive summary

FUSE's billing/credit core is, on inspection, **well-built** — event-id webhook
dedup, invoice-id-keyed grant idempotency, a `SELECT … FOR UPDATE` credit RPC,
zero-dollar-invoice blocking, and unmapped-plan alerting all already exist. The
audit found a small number of **real correctness/security defects** around the
edges of that core, plus one **critical committed credential**, and fixed each
with a minimal change + regression test.

| Area | State |
|---|---|
| **Production environment identity** | Resolved (was the genuine open question). Prod = Supabase `ykrrwgkxgidoavtzcumk` (config.toml). The Lovable/workspace-reachable DB is a **stale dev sandbox**, not prod. |
| **Security — hardcoded worker auth bypass** | **Fixed in source.** Deployed bundle not currently exploitable; committed key must be treated as compromised (§G). |
| **Billing — legacy price renewals silently skipped** | Fixed + flagged for reconciliation. Likely RM Santos cause. |
| **Billing — out-of-order subscription events could downgrade a paying user** | Fixed (re-fetch authoritative state). |
| **Credits — duplicate refund on concurrent failure delivery** | Fixed (unique index + idempotent handling). Migration owner-deployed. |
| **Product/garment identity ("sweater → hoodie")** | Fixed (subtype preservation) + tests. |
| **Financial reconciliation, the two customer accounts, live generation rates, real-data monitoring** | **Blocked** on production DB access (§G). Delivered as runnable read-only SQL. |

**Customer impact:** the legacy-price fix restores renewal credits for any
grandfathered Starter subscriber (the "credits not renewed" class). The
out-of-order fix prevents silent downgrades. The refund fix stops credit
over-granting. **Revenue impact** cannot be quantified without prod data.

**Production readiness:** the code changes are low-risk and reviewable; the
one migration and the security key handling need owner steps before/at deploy.

---

## B. Issue register

### ISSUE-1 — Hardcoded worker API key + user-impersonation bypass (CRITICAL, security)
- **Evidence:** `cloudflare-worker/src/auth.ts` (pre-fix) hardcoded a `fuse_sk_live_…`-shaped static key and accepted a caller-supplied `X-User-Id` beside it — any holder of the key authenticated **as any user id they chose**. The key is in git history (commits incl. `0fa85b89`), so it is compromised regardless of use.
- **Root cause:** a service bypass was wired to a literal instead of the existing `FUSE_API_KEY` secret, and it trusted a client-asserted identity.
- **Mitigating fact:** the **deployed** artifact (`wrangler.toml main = bundle.js`) is JWT-only and does **not** contain this bypass — so production is **not currently exploitable through it**. A rebuild from `src` would have shipped it.
- **Fix:** read the key from `env.FUSE_API_KEY` only, constant-time compare, bypass disabled when the secret is unset. `bundle.js` left untouched (already safe).
- **Tests:** n/a (Deno worker); verified by inspection + confirming no key copies remain in the working tree.
- **Deploy status:** fixed locally; **owner must** treat the old key as compromised (ensure `FUSE_API_KEY` is never set to it; rotate if ever set in the CF worker env; review worker access logs).

### ISSUE-2 — Legacy Starter price renewals granted no credits (HIGH, billing)
- **Evidence:** `stripe-plans.ts` defined `LEGACY_STARTER_PRICE_IDS` but `planFromPriceId` matched only the 3 current prices. A renewal invoice on a legacy price → no price match → (unless the legacy price shared the current product) `planFromProductId` also missed → webhook hit the "unmapped plan" branch and returned without granting. The customer paid; only an audit warning was written.
- **Root cause:** the legacy price set was declared but never consulted in resolution.
- **Fix:** `planFromPriceId` now resolves legacy Starter prices to the Starter plan; the webhook emits `stripe.subscription_invoice.legacy_starter_price_resolved` so the owner can reconcile the legacy credit entitlement.
- **Files:** `supabase/functions/_shared/stripe-plans.ts`, `supabase/functions/_shared/stripe-billing.ts`.
- **Tests:** `src/lib/stripeBillingReliability.test.ts`.
- **Deploy status:** fixed locally; deploys with the edge functions. **Owner decision:** confirm whether the legacy tier's monthly credits differ from current Starter (3000) — code grants Starter credits.

### ISSUE-3 — Out-of-order subscription events could downgrade an active subscriber (HIGH, billing)
- **Evidence:** `customer.subscription.created/updated` wrote `subscription_status`/`plan`/`subscription_cycle_credits` straight from the event payload. Stripe does not guarantee delivery order; a stale `.updated` (older `past_due`/`canceled` snapshot) arriving after a newer `active` one would overwrite good state — appearing as lost plan + no renewal credits.
- **Root cause:** trusting a point-in-time event snapshot for a last-writer-wins state write.
- **Fix:** re-fetch the authoritative subscription from Stripe at processing time and persist that, making delivery order irrelevant. Residual truly-concurrent race marked for a future monotonic-timestamp watermark.
- **Files:** `supabase/functions/_shared/stripe-billing.ts`.
- **Tests:** `src/lib/stripeBillingReliability.test.ts`.

### ISSUE-4 — Duplicate credit refund on concurrent failure delivery (HIGH, credits)
- **Evidence:** `executor.ts::refundJobCreditsIfNeeded` (and `regeneration-run.ts`) checked for an existing refund **before** the `apply_credit_transaction` row lock, with no DB uniqueness on refund rows. Two concurrent failure deliveries (provider webhook redelivery) both pass the check and both insert a refund → over-credit.
- **Root cause:** check-then-act with the idempotency check outside the serializing lock.
- **Fix:** unique partial index on refund ledger rows (keyed by the job id embedded in the description); both refund paths treat `23505` as `already_refunded`.
- **Files:** `supabase/migrations/20261214000000_dedupe_template_run_refunds.sql`, `supabase/functions/_shared/executor.ts`, `supabase/functions/_shared/regeneration-run.ts`.
- **Tests:** `src/lib/stripeBillingReliability.test.ts`.
- **Deploy status:** fixed locally. **Owner must** run `docs/fuse-reconciliation.sql §5` first — the index creation fails if duplicate refunds already exist; resolving any is owner-approved.

### ISSUE-5 — Garment subtype lost → product identity change (HIGH, generation quality)
- **Evidence:** `src/lib/productCategories.ts::classifyProduct` collapsed every top to `rawType || "tee"`. A "Crewneck Sweater" with no explicit type string became `"tee"`; `masterProductLock.ts` then wrote `Product: tee` into the prompt — the reported "sweater became a hoodie". Polos/tanks/dresses/zip-hoodies/footwear were unmatched entirely.
- **Root cause:** a blanket generic fallback discarded the subtype detectable in the title.
- **Fix:** most-specific-first subtype detection (zip hoodie > hoodie > crewneck > sweater > …) preserved as `productType`; expanded garment coverage per the spec list; explicit `rawType` still wins.
- **Files:** `src/lib/productCategories.ts`.
- **Tests:** `src/lib/productCategories.test.ts` (9 behavioral tests incl. sweater-vs-hoodie).

---

## C. Financial reconciliation (READ-ONLY — not run; owner access required)

The connected Supabase/Lovable tools reach only the stale sandbox, which has
**0** `checkout_intents` / `usage_charges` / `refund_events` and none of the
named customers — so no real reconciliation could be computed here. Deliverable:
`docs/fuse-reconciliation.sql`, SELECT-only, to run on prod:

- §1 balance vs ledger (`profiles.credits_balance` vs `SUM(credit_ledger.amount)`) — the core discrepancy check.
- §2 active subscribers with no grant for the current period — "credits not renewed".
- §3 paid invoices on non-current price ids — legacy/unmapped renewals.
- §4 paid invoices with no linked profile — guest/email-mismatch.
- §5 duplicate template-run refunds — **run before the ISSUE-4 migration.**
- §6 failed-run debits never refunded — credits eaten by failures.
- §7–§8 stuck generations + current generation health.
- §9 per-customer support lookup (RM Santos, Arvee Digital) — do not merge accounts.

**No** refunds, balance edits, cancellations, or bulk corrections were made.

---

## D. Generation reliability (code review; live rates blocked)

- The "96 projects / 41 failed" figures are the **sandbox's** frozen March data — **not** current production rates. Current rates require §7–§8 SQL on prod.
- `generation-failure.ts` is a mature, customer-safe failure taxonomy (raw provider text never reaches customers; policy vs transient disambiguated conservatively).
- `retry-failed-run` explicitly never re-runs completed nodes nor re-charges completed outputs (addresses the Phase 7 "retry must not recharge" concern).
- Refund-on-failure exists for both normal (`executor.ts`) and regen (`regeneration-run.ts`) paths; ISSUE-4 hardened both against duplicates.
- **Open (review-only, not changed):** no single dedicated abandoned-job *reaper* was found in the functions scanned — recommend a scheduled sweep that fails+refunds jobs stuck in `queued/running` past a provider-specific deadline (query in §7 identifies them). Retry bounding uses `projects.attempts/max_attempts`; confirm every provider path honors it. These need prod telemetry to tune safely.

## E. Customer resolutions (DO NOT send external comms)

**RM Santos / Utol Worldwide** — "credits not renewed", output/export errors, product-identity change, prior cancellation query.
- *Confirmed issue (code):* two independent code defects explain the reports — ISSUE-2 (legacy/unmapped renewal → no credits) and ISSUE-5 (garment identity swap). Both now fixed.
- *Root cause:* pending prod confirmation — run §9 for their account + §2/§3 to see if their subscription sits on a legacy/unmapped price and whether grants are missing.
- *Remaining info needed:* their account email → `user_id`, their `stripe_price_id`, and whether `billing_events` shows `unmapped_plan`/`legacy_starter_price_resolved` for them.
- *Suggested response (draft, hold):* acknowledge the missed renewal credits, confirm a one-time credit correction once reconciled, and note the garment-fidelity fix.

**Arvee Digital** — cannot complete a purchase.
- *Confirmed issue:* **not reproducible from code alone** — no evidence yet that the failure occurred within FUSE. `create-checkout`/`create-credit-checkout` return useful errors and the webhook handles guest→profile linking.
- *Remaining info needed:* run §4 (paid-but-unlinked) and search `billing_events` / the `stripe.webhook.*` and `stripe.credit_topup.verification_failed` audit entries for their customer id; capture the exact checkout error, plan/price, auth state, device/browser.
- *Suggested response (draft, hold):* ask for the email used and the error seen; offer a direct checkout link once the price/plan is confirmed available.

---

## F. Technical delivery

- **Branch:** `fix/fuse-production-reliability` (worktree `~/Downloads/fuse-prod-reliability`).
- **Commits (grouped by category):** P6 garment subtype; P2 legacy price + out-of-order; P3 refund idempotency (migration + code); P9 worker auth; P3/P5 regen refund guard; docs.
- **Files changed:** `src/lib/productCategories.ts`, `supabase/functions/_shared/{stripe-plans,stripe-billing,executor,regeneration-run}.ts`, `cloudflare-worker/src/auth.ts`, `supabase/migrations/20261214000000_dedupe_template_run_refunds.sql`, plus tests and `docs/`.
- **Migrations:** 1 new (`20261214000000`), additive unique index only — no destructive/irreversible change.
- **Test results:** new `productCategories.test.ts` (9) + `stripeBillingReliability.test.ts` (8) pass. `tsc --noEmit` clean. `eslint` clean on changed files. `vite build` succeeds. Full `vitest` suite: **8 pre-existing failures across 6 files** (SiteShell/react-query harness, and contract tests reading files this branch does not touch) — confirmed present on `main`, unrelated to this branch.
- **Deploy checklist (owner):** verify on prod `ykrrwgkxgidoavtzcumk`; apply migration `20261214000000` **after** §5 shows no duplicate refunds; redeploy edge functions (note: pushing `main` redeploys ALL functions and resets `verify_jwt` from `config.toml` — declare every flag); the `SUPABASE_ACCESS_TOKEN` GitHub secret is reported expired, so CI deploy may 401 → Kade deploys via CLI; `.github/workflows` unchanged (PAT lacks workflow scope anyway).
- **Rollback:** revert the branch's commits; the migration's index can be dropped with `DROP INDEX IF EXISTS credit_ledger_refund_description_key;` (no data change).

## G. Remaining blockers

**Fixed + verified (local):** ISSUE-1 (source), ISSUE-2, ISSUE-3, ISSUE-5, ISSUE-4 code paths. Tests/typecheck/lint/build green.

**Fixed + awaiting deploy:** all edge-function + worker changes (owner CLI deploy); migration `20261214000000` (owner-apply after §5).

**Owner-decision required:**
1. **Production DB access** — grant the Supabase MCP token access to `ykrrwgkxgidoavtzcumk`, or run `docs/fuse-reconciliation.sql` yourself, so §C/§E/§D-live can be completed. *This is the top blocker.*
2. **Compromised worker key (ISSUE-1)** — treat the committed key as burned: never set `FUSE_API_KEY` to it, rotate if it was ever set in the CF worker env, review worker access logs.
3. **Legacy Starter credit entitlement (ISSUE-2)** — confirm whether legacy-price subscribers should get current Starter credits (3000) or a different amount.
4. **Any duplicate refunds found by §5** — resolving existing duplicates before the index is an owner-approved data step (not done here).

**Confirmed, awaiting access:** RM Santos / Arvee Digital root causes (code causes identified; prod confirmation pending §9/§4).

**Suspected, needs evidence/telemetry:** abandoned-job reaper + per-provider retry bounding (Phase 5) — tune against live generation telemetry.
