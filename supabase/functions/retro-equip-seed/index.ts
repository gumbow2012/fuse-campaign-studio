import { corsHeaders, createAdminClient, errorMessage, hasValidRetroSeedCode, json, requireTesterUser } from "../_shared/supabase-admin.ts";
import { buildRetroEquipGraph, RETRO_EQUIP_GUIDE_PATH, RETRO_EQUIP_TEMPLATE_ID, RETRO_EQUIP_VERSION_ID } from "../_shared/retro-equip-graph.ts";

import { getRetroEquipStyleGuide } from "../_shared/retro-equip-guide.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const admin = createAdminClient();
  try {
    // x-runner-code is the existing lab-runner convention: it lets the seed be driven from a
    // script before the Workbench button ships. Falls back to the normal tester session.
    const user = hasValidRetroSeedCode(req) ? null : await requireTesterUser(req, admin);
    const isUpload = req.headers.get("content-type")?.startsWith("multipart/form-data") === true;
    const form = isUpload ? await req.formData() : null;
    if (!form && (await req.json()).action !== "status") return json({ error: "Use status or upload a style image" }, 400);
    const guide = form?.get("styleGuide");
    const graph = buildRetroEquipGraph();

    if (form) {
      if (!(guide instanceof File) || guide.type !== "image/png" || guide.size > 8 * 1024 * 1024) {
        return json({ error: "Upload an approved PNG style image up to 8 MB" }, 400);
      }
      const signature = new Uint8Array(await guide.slice(0, 8).arrayBuffer());
      if (signature.length !== 8 || !signature.every((byte, i) => byte === [137, 80, 78, 71, 13, 10, 26, 10][i])) {
        return json({ error: "The style reference must be a valid PNG" }, 400);
      }
      const existingGuide = await getRetroEquipStyleGuide(admin).catch(() => null);
      if (!existingGuide) {
        const { error } = await admin.storage.from("fuse-assets")
          .upload(RETRO_EQUIP_GUIDE_PATH, guide, { contentType: "image/png", upsert: false });
        if (error) await getRetroEquipStyleGuide(admin);
      }
      // Insert missing draft rows only. Repeated seeds preserve editor changes and publication state.
      const options = { onConflict: "id", ignoreDuplicates: true };
      const inserts = [
        () => admin.from("fuse_templates").upsert({ ...graph.template, created_by: user?.id ?? null }, options),
        () => admin.from("template_versions").upsert(graph.version, options),
        () => admin.from("nodes").upsert(graph.nodes, options),
        () => admin.from("edges").upsert(graph.edges, options),
      ];
      for (const insert of inserts) {
        const { error } = await insert();
        if (error) throw error;
      }
    }

    const [version, nodes, edges] = await Promise.all([
      admin.from("template_versions").select("id,is_active,review_status").eq("id", RETRO_EQUIP_VERSION_ID).maybeSingle(),
      admin.from("nodes").select("id").eq("version_id", RETRO_EQUIP_VERSION_ID),
      admin.from("edges").select("id").eq("version_id", RETRO_EQUIP_VERSION_ID),
    ]);
    for (const result of [version, nodes, edges]) {
      if (result.error) throw result.error;
    }
    const nodeIds = new Set(nodes.data?.map(({ id }) => id));
    const edgeIds = new Set(edges.data?.map(({ id }) => id));
    return json({
      template_id: RETRO_EQUIP_TEMPLATE_ID,
      version: version.data,
      ready: !!version.data && !!(await getRetroEquipStyleGuide(admin).catch(() => null))
        && graph.nodes.every(({ id }) => nodeIds.has(id))
        && graph.edges.every(({ id }) => edgeIds.has(id)),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message
      : typeof error === "object" && error !== null && "message" in error ? String(error.message)
      : errorMessage(error);
    return json({ error: message }, /access|auth|token/i.test(message) ? 403 : 400);
  }
});
