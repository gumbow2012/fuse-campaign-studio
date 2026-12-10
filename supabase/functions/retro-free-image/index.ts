/**
 * retro-free-image — the homepage's one free PS2 image.
 *
 * Public on purpose (verify_jwt=false): the whole point is that a logged-out visitor types a
 * scene and gets a PS2 still with no account. The abuse control is the quota, not auth:
 *   - ONE free image per visitor token (a random id the browser keeps in localStorage), and
 *   - a per-IP daily backstop so clearing the token can't mint unlimited free generations.
 * Past the quota the caller gets `{ gated: true }` and the UI shows the sign-up / credits gate.
 *
 * It reuses the SAME retro-ps2 composition retro-engine uses (anchor as ref 1 + RETRO_WORLD
 * prompt — the look is the text+anchor, not the endpoint), but runs exactly ONE generation:
 * no grader, no rerolls, because every extra pass is real money on a free image.
 *
 * The retro-engine seed code is never exposed to the browser — this function is the public
 * front door and the quota is its lock.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, createAdminClient, errorMessage, json } from "../_shared/supabase-admin.ts";
import { runRetroEngineImage } from "../_shared/fal.ts";
import { buildRetroPrompt, RETRO_SIZES } from "../_shared/retro-engine.ts";
import { pickRetroAnchor } from "../_shared/retro-anchors.ts";
import { getRetroEquipStyleGuide } from "../_shared/retro-equip-guide.ts";

const FREE_PER_VISITOR = 1;      // Kade's call 2026-12-10: one free, then the gate.
const IP_DAILY_CAP = 3;          // backstop: a cleared token can't beat this per IP per day.
const MAX_PROMPT = 600;

const clientIp = (req: Request) =>
  (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, MAX_PROMPT) : "";
    const visitorToken = typeof body.visitorToken === "string" ? body.visitorToken.trim() : "";
    if (!prompt) return json({ error: "Describe a scene first." }, 400);
    if (!visitorToken || visitorToken.length < 8) return json({ error: "Missing visitor token." }, 400);

    const admin = createAdminClient();
    const ip = clientIp(req);

    // --- quota gate (before any paid work) ---------------------------------------------
    const { count: usedByToken } = await admin
      .from("free_image_grants")
      .select("id", { count: "exact", head: true })
      .eq("visitor_token", visitorToken);
    if ((usedByToken ?? 0) >= FREE_PER_VISITOR) {
      return json({ gated: true, reason: "quota" });
    }
    if (ip) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { count: usedByIp } = await admin
        .from("free_image_grants")
        .select("id", { count: "exact", head: true })
        .eq("ip", ip)
        .gte("created_at", since);
      if ((usedByIp ?? 0) >= IP_DAILY_CAP) {
        return json({ gated: true, reason: "ip" });
      }
    }
    // ponytail: no cross-request lock — two simultaneous calls on one token could both pass and
    // generate twice. Worst case is one extra free still; the IP cap bounds it. Add a unique
    // partial index or an advisory lock only if that ever shows up as real cost.

    // --- one generation, no grader, no rerolls -----------------------------------------
    const styleGuideUrl = await getRetroEquipStyleGuide(admin);
    const anchorUrl = pickRetroAnchor(prompt, styleGuideUrl).url;
    const { prompt: composed } = buildRetroPrompt(prompt, { hasReferences: false });
    const { url } = await runRetroEngineImage({
      prompt: composed,
      styleGuideUrl: anchorUrl,
      size: RETRO_SIZES["9:16"],
    });
    if (!url) return json({ error: "Generation returned no image. Try again." }, 502);

    // Record the grant only AFTER a successful image — a failed generation must not burn the
    // visitor's one free slot.
    await admin.from("free_image_grants").insert({ visitor_token: visitorToken, ip, prompt, image_url: url });

    return json({ image_url: url, remaining: 0 });
  } catch (error) {
    return json({ error: errorMessage(error) }, 500);
  }
});
