import { supabase } from "@/integrations/supabase/client";

// Votes only. Never connected to credits, billing or payments.
const db = supabase as unknown as {
  rpc: (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>;
  from: (t: string) => any;
};

export async function fetchRoadmapCounts(): Promise<Record<string, number>> {
  const { data, error } = await db.rpc("roadmap_vote_counts");
  if (error) throw new Error(error.message);
  const out: Record<string, number> = {};
  for (const row of (data as { item_key: string; votes: number }[]) ?? []) out[row.item_key] = Number(row.votes);
  return out;
}

export async function fetchMyRoadmapVotes(userId: string): Promise<string[]> {
  const { data, error } = await db.from("roadmap_votes").select("item_key").eq("user_id", userId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { item_key: string }[]).map((r) => r.item_key);
}

export async function setRoadmapVote(userId: string, itemKey: string, voted: boolean) {
  const q = voted
    ? db.from("roadmap_votes").upsert({ user_id: userId, item_key: itemKey }, { onConflict: "user_id,item_key", ignoreDuplicates: true })
    : db.from("roadmap_votes").delete().eq("user_id", userId).eq("item_key", itemKey);
  const { error } = await q;
  if (error) throw new Error(error.message);
}
