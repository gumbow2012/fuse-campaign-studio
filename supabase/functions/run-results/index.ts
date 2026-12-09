// Owner-scoped results for ANY run incl. partial/failed: signed completed outputs + failed step ids + friendly error.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { reconcileRunningSteps } from "../_shared/executor.ts";
import { BRAND_DROP_TEMPLATE } from "../_shared/brand-drop.ts";
import { reviewBrandDropVideo } from "../_shared/brand-drop-video-review.ts";
import { applyStoreLevelEdl } from "../_shared/store-level-timeline.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const keyOf = (u: string) => (u?.match(/\/object\/(?:public|sign)\/fuse-assets\/(.+)$/)?.[1] ?? u ?? "").split("?")[0];
const isVideo = (t: string, u: string) => t === "generated_video" || /\.mp4($|\?)/i.test(u ?? "");
const TRANSIENT = /(50[0-9]|gateway timeout|downstream_service_unavailable|timed out|timeout|429|temporarily|unavailable)/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
  const url = Deno.env.get("SUPABASE_URL")!;

  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);

  const b = await req.json().catch(() => ({})) as any;
  const runId = b.run_id ?? b.job_id;
  if (!runId) return json({ error: "run_id required" }, 400);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: job } = await admin.from("execution_jobs").select("id,user_id,status,template_id,retry_count").eq("id", runId).maybeSingle();
  if (!job) return json({ error: "not found" }, 404);
  if (job.user_id !== user.id) return json({ error: "forbidden" }, 403);
  if (job.template_id === BRAND_DROP_TEMPLATE && ["running","queued"].includes(job.status)) {
    EdgeRuntime.waitUntil(reconcileRunningSteps(admin,runId).catch(error=>console.error("Brand Drop recovery failed",error)));
  }

  if(job.template_id===BRAND_DROP_TEMPLATE && job.status==="complete") {
    EdgeRuntime.waitUntil(reviewBrandDropVideo(admin,runId).catch(error=>console.error("Brand Drop audiovisual review failed",error)));
  }

  const { data: steps } = await admin.from("execution_steps")
    .select("id,node_id,status,output_asset_id,error_log,completed_at,created_at")
    .eq("job_id", runId).order("completed_at", { ascending: true, nullsFirst: false });

  const rows = steps ?? [];
  const completed = rows.filter((s) => s.status === "complete" && s.output_asset_id);
  const failedRows = rows.filter((s) => s.status === "failed");

  const ids = completed.map((s) => s.output_asset_id);
  const assetMap = new Map<string, any>();
  if (ids.length) {
    const { data: assets } = await admin.from("assets").select("id,supabase_storage_url,asset_type").in("id", ids);
    for (const a of assets ?? []) assetMap.set(a.id, a);
  }
  const outputs = [];
  let n = 0, videoCount = 0;
  for (const s of completed) {
    const a = assetMap.get(s.output_asset_id); if (!a) continue;
    const { data: signed } = await admin.storage.from("fuse-assets").createSignedUrl(keyOf(a.supabase_storage_url), 3600);
    const vid = isVideo(a.asset_type, a.supabase_storage_url); if (vid) videoCount++;
    n++;
    outputs.push({ type: vid ? "video" : "image", url: signed?.signedUrl ?? null, label: `Output ${n}`, step_id: s.id, node_id: s.node_id });
  }

  let editProjectId: string | null = null;
  const { data: proj } = await admin.from("campaign_edit_projects").select("id").eq("execution_job_id", runId).maybeSingle();
  editProjectId = proj?.id ?? null;
  if (!editProjectId && videoCount >= 1) {
    const { data: created } = await admin.rpc("create_edit_project_for_run", { p_job_id: runId });
    editProjectId = (created as string) ?? null;
    // Only on the project we just created — never on one the customer has edited.
    if (editProjectId) await applyStoreLevelEdl(admin, editProjectId, job.template_id);
  }

  const total = completed.length + failedRows.length;
  const derived = job.status === "complete" ? "complete"
    : completed.length > 0 ? "partial"
    : rows.some((s) => ["running", "pending"].includes(s.status)) ? "running" : "failed";

  // customer-friendly error mapping
  let error_summary: string | null = null, is_transient = false;
  if (failedRows.length) {
    is_transient = failedRows.some((s) => TRANSIENT.test(s.error_log ?? ""));
    error_summary = is_transient
      ? (job.retry_count >= 3
          ? `${failedRows.length} clip(s) couldn't be generated — a video provider was temporarily unavailable and automatic retries didn't succeed. You weren't charged for the clips that didn't finish. You can retry them anytime.`
          : `${failedRows.length} clip(s) are waiting on a video provider that was briefly unavailable. We'll retry these automatically — you won't be charged for clips that don't finish.`)
      : `${failedRows.length} clip(s) couldn't be generated. You weren't charged for the missing ones — you can retry them.`;
  }

  return json({
    run_id: runId, status: job.status, derived_status: derived,
    counts: { completed: completed.length, failed: failedRows.length, total },
    has_video: videoCount > 0, editable: editProjectId != null, edit_project_id: editProjectId,
    outputs, failed_steps: failedRows.map((s) => ({ step_id: s.id, node_id: s.node_id })),
    error_summary, is_transient, retry_count: job.retry_count ?? 0,
  });
});
