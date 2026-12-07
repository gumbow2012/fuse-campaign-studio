import { RETRO_EQUIP_GUIDE_PATH } from "./retro-equip-graph.ts";
import type { createAdminClient } from "./supabase-admin.ts";

export async function getRetroEquipStyleGuide(admin: ReturnType<typeof createAdminClient>) {
  const { data, error } = await admin.storage.from("fuse-assets").createSignedUrl(RETRO_EQUIP_GUIDE_PATH, 21600);
  if (error || !data?.signedUrl) {
    throw new Error("Retro Outfit Equip needs an approved PS2 style image. Ask a FUSE admin to upload it in Template Workbench.");
  }
  return data.signedUrl;
}
