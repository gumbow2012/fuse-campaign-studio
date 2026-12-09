import { RETRO_EQUIP_GUIDE_PATH } from "./retro-equip-graph.ts";
import type { createAdminClient } from "./supabase-admin.ts";

/**
 * A signed URL for the locked PS2 style image.
 *
 * MEASURED 2026-12-09 (job a07eafbf): this threw "needs an approved PS2 style image"
 * part-way through a run, after sixteen frames had already used the very same object.
 * The anchor was never missing — signing it by hand straight afterwards succeeded five
 * times out of five. One transient storage call had failed, and the old code read ANY
 * error as proof the asset did not exist, so it told the operator to go upload a file
 * that was already there. Fourteen steps died on it: four stills and all ten clips.
 *
 * So: retry a few times, and when it still will not sign, say what actually happened
 * instead of asserting a cause. Only a genuine not-found blames the missing upload.
 */
export async function getRetroEquipStyleGuide(admin: ReturnType<typeof createAdminClient>) {
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await admin.storage
      .from("fuse-assets")
      .createSignedUrl(RETRO_EQUIP_GUIDE_PATH, 21600);
    if (data?.signedUrl) return data.signedUrl;

    last = error?.message ?? "no signed URL returned";
    // A real not-found will not heal on a retry, and it IS the operator's problem.
    const status = (error as { statusCode?: string | number } | null)?.statusCode;
    if (String(status) === "404" || /not.?found/i.test(last)) {
      throw new Error(
        "Retro Outfit Equip needs an approved PS2 style image. Ask a FUSE admin to upload it in Template Workbench.",
      );
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
  throw new Error("Could not sign the PS2 style image after 3 tries: " + last);
}
