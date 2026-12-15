-- P3 — prevent duplicate credit refunds for a failed template run.
--
-- Root cause: refundJobCreditsIfNeeded() (supabase/functions/_shared/executor.ts)
-- does a check-then-act — it SELECTs for an existing refund row, then calls
-- apply_credit_transaction() to insert one. apply_credit_transaction locks the
-- profile row FOR UPDATE, so two concurrent failure deliveries (e.g. a provider
-- redelivering its failure webhook) are serialized on the balance update — but
-- because the "already refunded?" check ran BEFORE the lock and there is no DB
-- uniqueness on refund rows, BOTH deliveries pass the check and BOTH insert a
-- refund, double-crediting the account.
--
-- Fix: a UNIQUE partial index on refund ledger rows. The refund description
-- encodes the job id ("Refund template run credits (<jobId>)"), so
-- (user_id, type, description) is unique per job. The second concurrent insert
-- now raises 23505; the edge function treats that as "already_refunded".
--
-- SAFETY: this CREATE UNIQUE INDEX will FAIL if production already contains
-- duplicate template-run refund rows. Before applying, run the detection query
-- in docs/fuse-reconciliation.sql (section "duplicate template-run refunds").
-- Resolving any existing duplicates is an owner-approved, read-reviewed step —
-- this migration does NOT delete data.

CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_refund_description_key
  ON public.credit_ledger (user_id, type, description)
  WHERE type = 'refund';
