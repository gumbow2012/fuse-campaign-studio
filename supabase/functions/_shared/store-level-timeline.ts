/**
 * Store Level: turn a freshly seeded edit project into the actual reel.
 *
 * `create_edit_project_for_run` seeds one segment per clip, untrimmed. For Store
 * Level that is ten 5s clips back to back — fifty seconds of walking, not the
 * 20.0s cut the template is built around. The EDL *is* the product here: the
 * clips are raw material and the beat pattern is what makes it read as a game.
 * Until this ran, `storeLevelEdl()` had no consumer anywhere and every customer
 * got the raw material.
 *
 * Position is written explicitly rather than trusted. The seeding RPC happens to
 * emit clips in shot order today, but nothing in its contract promises that, and
 * a reordered reel is a silent defect nobody would trace back to here.
 */
import type { createAdminClient } from "./supabase-admin.ts";
import { STORE_LEVEL_TEMPLATE, clipId } from "./store-level-graph.ts";
import { storeLevelEdl } from "./store-level-shots.ts";

export type StoreLevelTimelineRow = {
  /** The clip node this segment must come from. */
  nodeId: string;
  /** Timeline order, 0-based. */
  position: number;
  /** Head of the 5s clip to keep, in ms. */
  trimEndMs: number;
};

/** Pure: the timeline the editor must hold for a Store Level run. */
export function storeLevelTimeline(): StoreLevelTimelineRow[] {
  return storeLevelEdl().map((segment, index) => ({
    nodeId: clipId(segment.shotId),
    position: index,
    trimEndMs: segment.minSourceMs,
  }));
}

/**
 * Apply that timeline to a project that was JUST created.
 *
 * Never call this on an existing project: it would overwrite a cut the customer
 * made by hand. Both seeding call sites guard on having just created the row.
 *
 * Non-fatal by design. If this fails the customer still has every clip on a
 * working timeline, which is worth far more than failing their results page.
 */
export async function applyStoreLevelEdl(
  admin: ReturnType<typeof createAdminClient>,
  projectId: string,
  templateId: string | null | undefined,
): Promise<void> {
  if (templateId !== STORE_LEVEL_TEMPLATE) return;
  try {
    const want = new Map(storeLevelTimeline().map((r) => [r.nodeId, r]));
    const { data: segments, error } = await admin
      .from("campaign_edit_segments")
      .select("id,source_node_id")
      .eq("project_id", projectId);
    if (error) throw new Error(error.message);

    let applied = 0;
    for (const segment of segments ?? []) {
      const row = want.get(String((segment as { source_node_id: unknown }).source_node_id));
      if (!row) continue;
      const { error: updateError } = await admin
        .from("campaign_edit_segments")
        .update({ trim_start_ms: 0, trim_end_ms: row.trimEndMs, position: row.position })
        .eq("id", (segment as { id: string }).id);
      if (updateError) throw new Error(updateError.message);
      applied++;
    }
    // A partial apply is a broken reel, and silence is how that ships. Say so.
    if (applied !== want.size) {
      console.error(JSON.stringify({
        at: "applyStoreLevelEdl", projectId,
        message: `cut ${applied} of ${want.size} segments; timeline is not the reel`,
      }));
    }
  } catch (error) {
    console.error(JSON.stringify({
      at: "applyStoreLevelEdl", projectId,
      message: error instanceof Error ? error.message : String(error),
    }));
  }
}
