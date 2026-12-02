// Owner-scoped node-level retry: re-run ONLY the failed steps of a run (completed outputs untouched),
// then resume the graph. Never re-runs completed nodes, never re-charges completed outputs.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { runGraphJob } from "../_shared/executor.ts";
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;

  const userClient = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);

  const b = await req.json().catch(() => ({})) as any;
  const runId = b.run_id ?? b.job_id ?? b.jobId;
  if (!runId) return json({ error: "run_id required" }, 400);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: job } = await admin.from("execution_jobs").select("id,user_id,status").eq("id", runId).maybeSingle();
  if (!job) return json({ error: "not found" }, 404);
  if (job.user_id !== user.id) return json({ error: "forbidden" }, 403);
  if (!["failed", "partial"].includes(job.status)) return json({ status: job.status, retried: false, reason: "run is not in a retryable state" });

  // reset ONLY failed steps -> pending (completed steps keep their outputs)
  const { data: reset } = await admin.from("execution_steps")
    .update({ status: "pending", error_log: null, output_payload: null, output_asset_id: null, started_at: null, completed_at: null })
    .eq("job_id", runId).eq("status", "failed").select("id");
  const resetCount = reset?.length ?? 0;
  if (resetCount === 0) return json({ status: job.status, retried: false, reason: "no failed steps to retry" });

  await admin.from("execution_jobs").update({ status: "running", error_log: null, completed_at: null }).eq("id", runId);

  // Ownership was verified above; resume directly rather than calling an admin-only
  // endpoint with an anonymous token, which left pending retries idle.
  EdgeRuntime.waitUntil(runGraphJob(admin, runId));
  return json({ status: "running", retried: true, reset_steps: resetCount, resumed: true });
});
