import { corsHeaders, createAdminClient, errorMessage, json, requireTesterUser } from "../_shared/supabase-admin.ts";
import { extractFuseAssetPath } from "../_shared/asset-access.ts";
import { probeMp4 } from "../_shared/mp4-source-audio-finish.ts";
import { BRAND_DROP_IDS, BRAND_DROP_TEMPLATE, BRAND_DROP_VERSION, buildBrandDropGraph } from "../_shared/brand-drop.ts";

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const admin = createAdminClient();
  try {
    const user = await requireTesterUser(req, admin);
    const body = await req.json().catch(() => ({}));
    if (body.action === "seed") {
      const path = extractFuseAssetPath(String(body.reference_url ?? ""));
      if (!path?.startsWith(`${user.id}/run-inputs/`) || !/\.(mp4|mov)$/i.test(path)) throw new Error("Upload the story reference to your own account first.");
      const { data: file, error: downloadError } = await admin.storage.from("fuse-assets").download(path);
      if (downloadError || !file || file.size > 60 * 1024 * 1024) throw new Error("Reference video is missing or too large.");
      const meta = probeMp4(new Uint8Array(await file.arrayBuffer()));
      if (meta.duration_ms < 1800 || meta.duration_ms > 30200 || meta.width < 300 || meta.height < 300 || meta.width > 6000 || meta.height > 6000) throw new Error("Use a 1.8–30.2 second reference video, at least 300 pixels per side.");
      const { data: existing } = await admin.from("nodes").select("default_asset_id").eq("id", BRAND_DROP_IDS.reference).maybeSingle();
      let assetId = existing?.default_asset_id;
      const url = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/fuse-assets/${path}`;
      if (!assetId) {
        const { data, error } = await admin.from("assets").insert({ asset_type: "video", supabase_storage_url: url, metadata: { purpose: "brand-drop-story-reference", duration_ms: meta.duration_ms } }).select("id").single();
        if (error || !data) throw new Error(error?.message ?? "Reference could not be saved."); assetId = data.id;
      } else {
        const { error } = await admin.from("assets").update({ supabase_storage_url: url, metadata: { purpose: "brand-drop-story-reference", duration_ms: meta.duration_ms } }).eq("id", assetId);
        if (error) throw new Error(error.message);
      }
      const graph = buildBrandDropGraph(assetId);
      for (const [table, rows, ignoreDuplicates] of [
        ["fuse_templates", { ...graph.template, created_by: user.id }, true],
        ["template_versions", graph.version, true], ["nodes", graph.nodes, false], ["edges", graph.edges, false],
      ] as const) {
        const { error } = await admin.from(table).upsert(rows, { onConflict: "id", ignoreDuplicates });
        if (error) throw new Error(`${table}: ${error.message}`);
      }
    }
    const { data: nodes, error } = await admin.from("nodes").select("id, default_asset_id").eq("version_id", BRAND_DROP_VERSION);
    if (error) throw new Error(error.message);
    return json({ ready: nodes?.length === 5 && Boolean(nodes.find(n => n.id === BRAND_DROP_IDS.reference)?.default_asset_id), template_id: BRAND_DROP_TEMPLATE, version_id: BRAND_DROP_VERSION });
  } catch (error) { return json({ error: errorMessage(error) }, /auth|access|token/i.test(errorMessage(error)) ? 403 : 400); }
});
