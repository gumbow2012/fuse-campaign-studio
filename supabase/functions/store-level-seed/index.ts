// STORE LEVEL — admin-only, idempotent draft seed.
//
// Creates (or reports) the draft template, an INACTIVE version, and the graph
// using fixed ids. Never touches any other template. No provider calls, so this
// costs nothing to run and nothing to re-run.
//
//   POST {"action":"status"}                      → what exists vs what is expected
//   POST multipart/form-data                      → seed (see fields below)
//        characterSheet=@player-sheet-anchor.png  the locked player model
//        logoPlaceholder=@placeholder.png         stand-in, swapped per run
//
// Both files may be omitted on a re-seed: whatever is already pinned to the two
// user_input nodes is reused, so a prompt or wiring change does not mean
// re-uploading the anchor.
//
// These two images are FUSE fixtures, not customer uploads — the same category
// as the retro style guide. They are handed over as bytes and written to fixed
// template paths, so there is no question of whose folder they came from.
//
// x-runner-code is the existing lab-runner convention: it lets the seed be
// driven from a script before a Workbench button ships. Falls back to a normal
// tester session.
import {
  corsHeaders, createAdminClient, errorMessage, hasValidRunnerCode, json, requireTesterUser,
} from "../_shared/supabase-admin.ts";
import {
  buildStoreLevelGraph, STORE_LEVEL_IDS, STORE_LEVEL_TEMPLATE, STORE_LEVEL_VERSION,
} from "../_shared/store-level-graph.ts";

/** Fixed, template-owned. Not in any user's folder. */
const FIXTURE_PATH: Record<string, string> = {
  [STORE_LEVEL_IDS.character]: "store-level/player-sheet-anchor.png",
  [STORE_LEVEL_IDS.logo]: "store-level/logo-placeholder.png",
};
const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_BYTES = 8 * 1024 * 1024;

// Expected shape read off the builder, not hardcoded, so adding a shot cannot
// leave this reporting "ready" against a stale count.
const SHAPE = buildStoreLevelGraph(
  "00000000-0000-0000-0000-000000000000",
  "00000000-0000-0000-0000-000000000000",
);

/**
 * Pin one fixture to its node. The bytes are written once: an anchor that is
 * already in place is never silently replaced, because every seeded template
 * and every past run references it.
 */
async function pinFixture(
  admin: ReturnType<typeof createAdminClient>,
  nodeId: string,
  file: unknown,
  purpose: string,
) {
  const { data: node } = await admin.from("nodes").select("default_asset_id").eq("id", nodeId).maybeSingle();
  const existing = node?.default_asset_id as string | undefined;
  const path = FIXTURE_PATH[nodeId];

  if (!(file instanceof File)) {
    if (existing) return existing;
    throw new Error(`Upload the ${purpose} as a PNG.`);
  }
  if (file.size === 0 || file.size > MAX_BYTES) throw new Error(`The ${purpose} must be a PNG up to 8 MB.`);
  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (signature.length !== 8 || !signature.every((byte, i) => byte === PNG_MAGIC[i])) {
    throw new Error(`The ${purpose} must be a valid PNG.`);
  }

  const { error: uploadError } = await admin.storage.from("fuse-assets")
    .upload(path, file, { contentType: "image/png", upsert: false });
  // A duplicate means the fixture is already in place; anything else is real.
  if (uploadError && !/exists/i.test(uploadError.message)) throw new Error(uploadError.message);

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
    const user = hasValidRunnerCode(req) ? null : await requireTesterUser(req, admin);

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
      const shape = {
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
      return {
        ...shape,
        ready: shape.nodes === shape.expected_nodes && shape.edges === shape.expected_edges &&
          !!shape.character_asset && !!shape.logo_asset,
      };
    };

    if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await req.formData();
      const characterAssetId = await pinFixture(admin, STORE_LEVEL_IDS.character, form.get("characterSheet"), "player model sheet");
      const logoAssetId = await pinFixture(admin, STORE_LEVEL_IDS.logo, form.get("logoPlaceholder"), "logo placeholder");
      const graph = buildStoreLevelGraph(characterAssetId, logoAssetId);

      // Upserts on fixed ids: a partial earlier seed is completed, never duplicated.
      // Template and version ignore duplicates so a re-seed cannot un-publish a
      // version an admin has already reviewed; nodes and edges do overwrite, which
      // is the whole point of re-seeding after a prompt or wiring change.
      const steps: Array<[string, () => PromiseLike<{ error: { message: string } | null }>]> = [
        ["fuse_templates", () => admin.from("fuse_templates").upsert({ ...graph.template, created_by: user?.id ?? null }, { onConflict: "id", ignoreDuplicates: true })],
        ["template_versions", () => admin.from("template_versions").upsert({ ...graph.version, is_active: false }, { onConflict: "id", ignoreDuplicates: true })],
        ["nodes", () => admin.from("nodes").upsert(graph.nodes, { onConflict: "id" })],
        ["edges", () => admin.from("edges").upsert(graph.edges, { onConflict: "id" })],
      ];
      for (const [name, run] of steps) {
        const { error } = await run();
        if (error) throw new Error(`${name}: ${error.message}`);
      }
      return json({ seeded: true, ...(await status()) });
    }

    return json(await status());
  } catch (error) {
    const message = errorMessage(error);
    return json({ error: message }, /auth|access|token/i.test(message) ? 403 : 400);
  }
});
