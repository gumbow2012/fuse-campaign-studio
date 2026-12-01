import { corsHeaders, createAdminClient, errorMessage, json, requireTesterUser } from "../_shared/supabase-admin.ts";
import { extractFuseAssetPath } from "../_shared/asset-access.ts";
import { storyboardSourceId } from "../_shared/brand-drop-storyboard.ts";
import { BRAND_DROP_TEMPLATE, BRAND_DROP_VERSION, buildBrandDropGraph } from "../_shared/brand-drop.ts";

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const admin = createAdminClient();
  try {
    const user = await requireTesterUser(req, admin);
    const body = await req.json().catch(() => ({}));
    if (body.action === "seed") {
      if (!Array.isArray(body.storyboard_urls) || body.storyboard_urls.length !== 20) throw new Error("Upload the 20 numbered storyboard images first.");
      const assetIds: string[] = [];
      for (let i = 0; i < 20; i++) {
        const path = extractFuseAssetPath(String(body.storyboard_urls[i] ?? ""));
        if (!path?.startsWith(`${user.id}/run-inputs/`) || path.split("/").some(p => !p || p === "." || p === "..") || /[%?\\\\]/.test(path) || !/\.(png|jpg|jpeg|webp)$/i.test(path)) throw new Error("Upload each storyboard image to your own account.");
        const { data: file, error: downloadError } = await admin.storage.from("fuse-assets").download(path);
        if (downloadError || !file || file.size > 12 * 1024 * 1024) throw new Error(`Storyboard frame ${i + 1} is missing or too large.`);
        const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
        const valid = (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) ||
          (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
          (new TextDecoder().decode(bytes.slice(0,4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8,12)) === "WEBP");
        if (!valid) throw new Error(`Storyboard frame ${i + 1} must be a real PNG, JPG or WebP image.`);
        const url = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/fuse-assets/${path}`;
        const { data: existing } = await admin.from("nodes").select("default_asset_id").eq("id", storyboardSourceId(i + 1)).maybeSingle();
        let assetId = existing?.default_asset_id;
        const asset = {asset_type:"image",supabase_storage_url:url,metadata:{purpose:"brand-drop-fixed-storyboard",frame:i + 1}};
        if (!assetId) {
          const {data,error} = await admin.from("assets").insert(asset).select("id").single();
          if (error || !data) throw new Error(error?.message ?? "Storyboard could not be saved.");
          assetId = data.id;
        } else {
          const {error} = await admin.from("assets").update(asset).eq("id",assetId);
          if (error) throw new Error(error.message);
        }
        assetIds.push(assetId);
      }
      const graph = buildBrandDropGraph(assetIds);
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
    return json({ ready: nodes?.length === 44 && Array.from({length:20},(_,i) => storyboardSourceId(i+1)).every(id => Boolean(nodes.find(n => n.id === id)?.default_asset_id)), template_id: BRAND_DROP_TEMPLATE, version_id: BRAND_DROP_VERSION });
  } catch (error) { return json({ error: errorMessage(error) }, /auth|access|token/i.test(errorMessage(error)) ? 403 : 400); }
});
