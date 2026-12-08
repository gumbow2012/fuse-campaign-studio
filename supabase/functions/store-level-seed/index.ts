// STORE LEVEL — admin-only, idempotent draft seed.
//
// Creates (or reports) the draft template, an INACTIVE version, and the 34-node
// graph using fixed ids. Never touches any other template. No provider calls,
// so this costs nothing to run and nothing to re-run.
//
// POST {"action":"status"}
// POST {"action":"seed","character_url":"<fuse-assets url>","logo_url":"<fuse-assets url>"}
//
// Both images must already be uploaded to the caller's own run-inputs/ folder.
// On a re-seed the urls may be omitted: the assets already hanging off the two
// user_input nodes are reused, so a graph change does not mean re-uploading.
//
// The character sheet is the consistency anchor — the locked low-poly player
// model. The logo is only a placeholder; every run swaps in the real one from
// the store import, which is why neither node is `required`.
import { corsHeaders, createAdminClient, errorMessage, json, requireTesterUser } from "../_shared/supabase-admin.ts";
import { ownRunInputImagePath } from "../_shared/asset-access.ts";
import { buildStoreLevelGraph, STORE_LEVEL_IDS, STORE_LEVEL_TEMPLATE, STORE_LEVEL_VERSION } from "../_shared/store-level-graph.ts";

// Expected shape read off the builder, not hardcoded, so adding a shot cannot
// leave this reporting "ready" against a stale count.
const SHAPE = buildStoreLevelGraph("00000000-0000-0000-0000-000000000000", "00000000-0000-0000-0000-000000000000");

/** Upload adopted as a fixed template asset: must be the caller's own, and a real image. */
async function adoptAsset(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  nodeId: string,
  rawUrl: unknown,
  purpose: string,
) {
  const { data: node } = await admin.from("nodes").select("default_asset_id").eq("id", nodeId).maybeSingle();
  const existing = node?.default_asset_id as string | undefined;
  if (rawUrl === undefined || rawUrl === null || rawUrl === "") {
    if (existing) return existing;
    throw new Error(`Upload the ${purpose} first.`);
  }

  const path = ownRunInputImagePath(rawUrl, userId);
  if (!path) throw new Error(`Upload the ${purpose} to your own account as a PNG, JPG or WebP.`);

  const { data: file, error: downloadError } = await admin.storage.from("fuse-assets").download(path);
  if (downloadError || !file || file.size > 12 * 1024 * 1024) {
    throw new Error(`The ${purpose} is missing or larger than 12 MB.`);
  }
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const text = new TextDecoder();
  const isImage = (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) ||
    (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    (text.decode(bytes.slice(0, 4)) === "RIFF" && text.decode(bytes.slice(8, 12)) === "WEBP");
  if (!isImage) throw new Error(`The ${purpose} must be a real PNG, JPG or WebP image.`);

  const asset = {
    asset_type: "image",
    supabase_storage_url: `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/fuse-assets/${path}`,
    metadata: { purpose },
  };
  if (existing) {
    const { error } = await admin.from("assets").update(asset).eq("id", existing);
    if (error) throw new Error(error.message);
    return existing;
  }
  const { data, error } = await admin.from("assets").insert(asset).select("id").single();
  if (error || !data) throw new Error(error?.message ?? `The ${purpose} could not be saved.`);
  return data.id as string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const admin = createAdminClient();
  try {
    const user = await requireTesterUser(req, admin);
    const body = await req.json().catch(() => ({}));

    const status = async () => {
      const [{ data: template }, { data: version }, { count: nodeCount }, { count: edgeCount }, { data: anchors }] =
        await Promise.all([
          admin.from("fuse_templates").select("id, name, visibility").eq("id", STORE_LEVEL_TEMPLATE).maybeSingle(),
          admin.from("template_versions").select("id, is_active, review_status").eq("id", STORE_LEVEL_VERSION).maybeSingle(),
          admin.from("nodes").select("id", { count: "exact", head: true }).eq("version_id", STORE_LEVEL_VERSION),
          admin.from("edges").select("id", { count: "exact", head: true }).eq("version_id", STORE_LEVEL_VERSION),
          admin.from("nodes").select("id, default_asset_id").in("id", [STORE_LEVEL_IDS.character, STORE_LEVEL_IDS.logo]),
        ]);
      const assetFor = (id: string) => anchors?.find((n) => n.id === id)?.default_asset_id ?? null;
      return {
        template_id: STORE_LEVEL_TEMPLATE,
        version_id: STORE_LEVEL_VERSION,
        template_exists: !!template,
        version: version ?? null,
        nodes: nodeCount ?? 0,
        edges: edgeCount ?? 0,
        expected_nodes: SHAPE.nodes.length,
        expected_edges: SHAPE.edges.length,
        character_asset: assetFor(STORE_LEVEL_IDS.character),
        logo_asset: assetFor(STORE_LEVEL_IDS.logo),
      };
    };

    if (body.action === "seed") {
      const characterAssetId = await adoptAsset(admin, user.id, STORE_LEVEL_IDS.character, body.character_url, "player model sheet");
      const logoAssetId = await adoptAsset(admin, user.id, STORE_LEVEL_IDS.logo, body.logo_url, "logo placeholder");
      const graph = buildStoreLevelGraph(characterAssetId, logoAssetId);

      // Upserts on fixed ids: a partial earlier seed is completed, never duplicated.
      // Template and version ignore duplicates so a re-seed cannot un-publish a
      // version an admin has already reviewed; nodes and edges do overwrite, which
      // is the whole point of re-seeding after a prompt or wiring change.
      const steps: Array<[string, () => PromiseLike<{ error: { message: string } | null }>]> = [
        ["fuse_templates", () => admin.from("fuse_templates").upsert({ ...graph.template, created_by: user.id }, { onConflict: "id", ignoreDuplicates: true })],
        ["template_versions", () => admin.from("template_versions").upsert({ ...graph.version, is_active: false }, { onConflict: "id", ignoreDuplicates: true })],
        ["nodes", () => admin.from("nodes").upsert(graph.nodes, { onConflict: "id" })],
        ["edges", () => admin.from("edges").upsert(graph.edges, { onConflict: "id" })],
      ];
      for (const [name, run] of steps) {
        const { error } = await run();
        if (error) throw new Error(`${name}: ${error.message}`);
      }

      const after = await status();
      return json({
        seeded: after.nodes === after.expected_nodes && after.edges === after.expected_edges &&
          !!after.character_asset && !!after.logo_asset,
        ...after,
      });
    }

    const current = await status();
    return json({
      ready: current.nodes === current.expected_nodes && current.edges === current.expected_edges &&
        !!current.character_asset && !!current.logo_asset,
      ...current,
    });
  } catch (error) {
    const message = errorMessage(error);
    return json({ error: message }, /auth|access|token/i.test(message) ? 403 : 400);
  }
});
