/**
 * junior-media — the Junior Media admin pipeline (one function, many actions).
 *
 *   save_brand | list | get | delete            intake + CRUD
 *   research                                      Meta Ad Library + Gemini niche playbook
 *   scripts                                       general + client-read + shot list (3 videos)
 *   audit                                         crawl current site -> CRO / gap report
 *   build_site                                    rebuilt one-page site HTML (served at /s/<slug>)
 *   publish | lock                               toggle the live site
 *
 * Admin-only. Gemini (same pattern as campaign-director). Meta Ad Library is
 * best-effort: when the token has no archive access it degrades to a Gemini
 * niche playbook, so research always returns something useful.
 */

import { GoogleGenAI, Type } from "https://esm.sh/@google/genai@1.29.0";
import {
  corsHeaders,
  createAdminClient,
  errorMessage,
  json,
  requireAdminUser,
} from "../_shared/supabase-admin.ts";
import { extractColorCandidates, extractFromHtml, normalizeTargetUrl } from "../_shared/brand-import.ts";

const GEMINI_MODEL =
  Deno.env.get("GEMINI_SCRIPT_MODEL")?.trim() ||
  Deno.env.get("GEMINI_ANALYSIS_MODEL")?.trim() ||
  "gemini-3.6-flash"; // matches every other function in this repo (2.5 is deprecated)
const GRAPH_VERSION = Deno.env.get("GRAPH_VERSION")?.trim() || "v21.0";
const META_TOKEN =
  Deno.env.get("META_AD_LIBRARY_TOKEN")?.trim() || Deno.env.get("META_CAPI_ACCESS_TOKEN")?.trim() || null;
const FETCH_TIMEOUT_MS = 9000;
const UA = "Mozilla/5.0 (compatible; FUSE-JuniorMedia/1.0; +https://fuse-us.com)";

// ---------- Gemini ----------
function geminiKey() {
  return Deno.env.get("GEMINI_API_KEY")?.trim() || null;
}
const GEMINI_ATTEMPTS = 3;

async function askGeminiJson(args: {
  prompt: string;
  schema: unknown;
  maxOutputTokens?: number;
  temperature?: number;
}): Promise<Record<string, unknown>> {
  const apiKey = geminiKey();
  if (!apiKey) throw new Error("Gemini is not configured (missing GEMINI_API_KEY).");
  const ai = new GoogleGenAI({ apiKey });
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= GEMINI_ATTEMPTS; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts: [{ text: args.prompt }] }] as any,
        config: {
          responseMimeType: "application/json",
          responseSchema: args.schema as any,
          maxOutputTokens: args.maxOutputTokens ?? 8192,
          temperature: args.temperature ?? 0.4,
          thinkingConfig: { thinkingLevel: "low" } as any,
        },
      });
      let raw = (response.text ?? "").trim();
      raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
      if (!raw) throw new Error("Gemini returned nothing.");
      return JSON.parse(raw) as Record<string, unknown>;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(errorMessage(lastError) || "Gemini could not produce a readable answer.");
}

async function askGeminiText(args: { prompt: string; maxOutputTokens?: number; temperature?: number }): Promise<string> {
  const apiKey = geminiKey();
  if (!apiKey) throw new Error("Gemini is not configured (missing GEMINI_API_KEY).");
  const ai = new GoogleGenAI({ apiKey });
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= GEMINI_ATTEMPTS; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts: [{ text: args.prompt }] }] as any,
        config: {
          maxOutputTokens: args.maxOutputTokens ?? 16384,
          temperature: args.temperature ?? 0.6,
          thinkingConfig: { thinkingLevel: "low" } as any,
        },
      });
      const raw = (response.text ?? "").trim();
      if (!raw) throw new Error("Gemini returned nothing.");
      return raw;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(errorMessage(lastError) || "Gemini could not produce a readable answer.");
}

// ---------- Meta Ad Library (best-effort) ----------
async function fetchAdLibrary(niche: string, location: string | null): Promise<{ ads: any[]; note: string }> {
  if (!META_TOKEN) return { ads: [], note: "No Meta token set — using Gemini niche playbook only." };
  const terms = encodeURIComponent(niche);
  const url =
    `https://graph.facebook.com/${GRAPH_VERSION}/ads_archive` +
    `?search_terms=${terms}&ad_reached_countries=%5B%22US%22%5D&ad_active_status=ALL&ad_type=ALL` +
    `&fields=ad_creative_bodies,ad_creative_link_titles,ad_creative_link_descriptions,page_name,ad_delivery_start_time` +
    `&limit=30&access_token=${META_TOKEN}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.error) {
      return { ads: [], note: `Ad Library unavailable (${body?.error?.message ?? res.status}) — using Gemini playbook.` };
    }
    const ads = Array.isArray(body?.data) ? body.data : [];
    return { ads, note: ads.length ? `Pulled ${ads.length} live ads from the Meta Ad Library.` : "No live ads found — using Gemini playbook." };
  } catch (error) {
    return { ads: [], note: `Ad Library error (${errorMessage(error)}) — using Gemini playbook.` };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- prompts ----------
const HOUSE_RULES = `
You write short-form video scripts for a done-for-you content studio that films local businesses and makes them look cinematic.
Rules:
- Make the mundane iconic: take the business and drop it into an unexpected, nostalgic, shareable world (food-trailer, PS2/retro game, anime, before/after transformation, boss-battle, day-in-the-life).
- The owner / a human is the hero. Warmth beats polish.
- Hook in the first 2 seconds. Works on mute (text carries it). One idea, one CTA per video.
- Never mention "AI" or name any tool. Speak in videos, shots, scenes.
- Vertical 9:16, 15-22 seconds each.
`;

function researchPrompt(niche: string, location: string | null, ads: any[]): string {
  const adText = ads.length
    ? ads
        .slice(0, 30)
        .map((a, i) => {
          const bodies = (a.ad_creative_bodies ?? []).join(" | ");
          const titles = (a.ad_creative_link_titles ?? []).join(" | ");
          return `AD ${i + 1} [${a.page_name ?? "?"}]: ${bodies} ${titles}`.trim();
        })
        .join("\n")
    : "(no live ads available)";
  return `${HOUSE_RULES}
Analyze what WORKS in short-form content + ads for this niche: "${niche}"${location ? ` in/near ${location}` : ""}.
Below are real ads currently running in this niche (may be empty). Use them if present; otherwise use your own knowledge of proven content for this niche.

REAL ADS:
${adText}

Return a research report: the hooks, offers, formats, and emotional angles that convert for this niche, and 3-5 concrete video concepts tailored to it.`;
}

const RESEARCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    winning_hooks: { type: Type.ARRAY, items: { type: Type.STRING } },
    winning_offers: { type: Type.ARRAY, items: { type: Type.STRING } },
    winning_formats: { type: Type.ARRAY, items: { type: Type.STRING } },
    emotional_angles: { type: Type.ARRAY, items: { type: Type.STRING } },
    video_concepts: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["summary", "winning_hooks", "winning_formats", "video_concepts"],
};

function scriptsPrompt(brand: any, research: any): string {
  return `${HOUSE_RULES}
Write a 3-video content package for this business, grounded in the niche research.

BUSINESS:
name: ${brand.name}
niche: ${brand.niche ?? "?"}
location: ${brand.location ?? "?"}
known for / hook: ${brand.hook ?? "?"}
offer to push: ${brand.deal ?? "?"}
what we can film: ${brand.filmable ?? "whatever is on site"}

NICHE RESEARCH:
${JSON.stringify(research ?? {}, null, 1)}

Produce exactly 3 videos, one of each type: "showcase" (reach), "story" (loyalty), "offer" (sales).
For EACH video give:
- general: the concept + full narration/voiceover script (what the video says/shows).
- client: lines for the OWNER to say on camera, ONLY if a talking-owner shot fits that video; otherwise null.
- shots: an ordered shot list — each { time, shot, on_screen_text, audio, notes }.
- caption: the post caption with 2-4 hashtags.`;
}

const SCRIPTS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    videos: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          type: { type: Type.STRING },
          general: { type: Type.STRING },
          client: { type: Type.STRING, nullable: true },
          shots: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                time: { type: Type.STRING },
                shot: { type: Type.STRING },
                on_screen_text: { type: Type.STRING },
                audio: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
              required: ["time", "shot", "on_screen_text"],
            },
          },
          caption: { type: Type.STRING },
        },
        required: ["title", "type", "general", "shots", "caption"],
      },
    },
  },
  required: ["videos"],
};

const AUDIT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    score: { type: Type.NUMBER },
    summary: { type: Type.STRING },
    whats_bad: { type: Type.ARRAY, items: { type: Type.STRING } },
    whats_missing: { type: Type.ARRAY, items: { type: Type.STRING } },
    cro_issues: { type: Type.ARRAY, items: { type: Type.STRING } },
    quick_wins: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendation: { type: Type.STRING },
  },
  required: ["score", "summary", "whats_bad", "cro_issues", "recommendation"],
};

// ---------- site crawl ----------
async function crawlSite(website: string): Promise<{ ok: boolean; status: number; title?: string; text: string; colors: string[] }> {
  const parsed = normalizeTargetUrl(website);
  if ("error" in parsed) return { ok: false, status: 0, text: parsed.error, colors: [] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(parsed.url.toString(), { redirect: "follow", signal: controller.signal, headers: { "User-Agent": UA } });
    const html = res.ok ? await res.text() : "";
    const info = html ? extractFromHtml(html, parsed.url) : ({} as any);
    const colors = html ? extractColorCandidates(html).slice(0, 8) : [];
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 6000);
    return { ok: res.ok, status: res.status, title: info?.title, text, colors };
  } catch (error) {
    return { ok: false, status: 0, text: errorMessage(error), colors: [] };
  } finally {
    clearTimeout(timer);
  }
}

function slugify(s: string): string {
  return (s || "brand").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "brand";
}

// ---------- actions ----------
async function handle(action: string, payload: any, admin: ReturnType<typeof createAdminClient>) {
  switch (action) {
    case "list": {
      const { data, error } = await admin.from("junior_brands").select("id,name,niche,location,website,site_slug,site_published,site_locked,created_at").order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return { brands: data ?? [] };
    }
    case "get": {
      const { data, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      return { brand: data };
    }
    case "save_brand": {
      const row = {
        name: payload.name, handle: payload.handle ?? null, niche: payload.niche ?? null,
        location: payload.location ?? null, website: payload.website ?? null, package: payload.package ?? null,
        hook: payload.hook ?? null, deal: payload.deal ?? null, filmable: payload.filmable ?? null,
        assets: payload.assets ?? [],
      };
      if (payload.id) {
        const { data, error } = await admin.from("junior_brands").update(row).eq("id", payload.id).select().single();
        if (error) throw new Error(error.message);
        return { brand: data };
      }
      const { data, error } = await admin.from("junior_brands").insert(row).select().single();
      if (error) throw new Error(error.message);
      return { brand: data };
    }
    case "delete": {
      const { error } = await admin.from("junior_brands").delete().eq("id", payload.id);
      if (error) throw new Error(error.message);
      return { ok: true };
    }
    case "research": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const { ads, note } = await fetchAdLibrary(brand.niche ?? payload.niche ?? "local business", brand.location);
      const report = await askGeminiJson({ prompt: researchPrompt(brand.niche ?? "local business", brand.location, ads), schema: RESEARCH_SCHEMA, temperature: 0.5 });
      const research = { ...report, source_note: note, ads_sampled: ads.length, generated_at: new Date().toISOString() };
      await admin.from("junior_brands").update({ research }).eq("id", brand.id);
      return { research };
    }
    case "scripts": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const out = await askGeminiJson({ prompt: scriptsPrompt(brand, brand.research), schema: SCRIPTS_SCHEMA, maxOutputTokens: 16384, temperature: 0.8 });
      const scripts = { videos: out.videos ?? [], generated_at: new Date().toISOString() };
      await admin.from("junior_brands").update({ scripts }).eq("id", brand.id);
      return { scripts };
    }
    case "audit": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      if (!brand.website) throw new Error("No website on file to audit.");
      const crawl = await crawlSite(brand.website);
      const prompt = `${HOUSE_RULES}
You are a conversion (CRO) expert auditing a local business website so we can rebuild it better.
URL: ${brand.website} (fetch status ${crawl.status}${crawl.ok ? "" : " — could not load, audit from the niche + what a site like this usually gets wrong"}).
Page title: ${crawl.title ?? "?"}
Detected colors: ${crawl.colors.join(", ") || "none"}
Page text (truncated):
"""${crawl.text}"""

Score it 0-100. List what's bad, what's missing, the CRO issues, quick wins, and a one-line recommendation for the rebuild.`;
      const report = await askGeminiJson({ prompt, schema: AUDIT_SCHEMA, temperature: 0.3 });
      const audit = { ...report, url: brand.website, fetch_status: crawl.status, colors: crawl.colors, generated_at: new Date().toISOString() };
      await admin.from("junior_brands").update({ audit }).eq("id", brand.id);
      return { audit };
    }
    case "build_site": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const assetUrls = Array.isArray(brand.assets) ? brand.assets.map((a: any) => a?.url).filter(Boolean) : [];
      const prompt = `${HOUSE_RULES}
Build a single-page, mobile-first lead-generation website for this local business. Return ONLY a complete valid HTML document (<!DOCTYPE html>...), no markdown, no explanation. Inline all CSS in a <style> tag. No external JS/CSS/fonts except system fonts. Make it look premium and modern.

Must include: a hero with the name + a strong headline + a primary call-to-action (call / order / book), the offer, what they're known for, a menu/services section, social proof placeholder, location + hours, and a sticky click-to-call button. Use their vibe/colors.

BUSINESS:
${JSON.stringify({ name: brand.name, niche: brand.niche, location: brand.location, hook: brand.hook, deal: brand.deal, package: brand.package }, null, 1)}
IMAGE URLS you may use in <img> tags (optional): ${JSON.stringify(assetUrls)}
AUDIT of their old site to beat: ${JSON.stringify(brand.audit ?? {}, null, 1)}
DETECTED BRAND COLORS: ${JSON.stringify(brand.audit?.colors ?? [])}`;
      let html = await askGeminiText({ prompt, maxOutputTokens: 32768, temperature: 0.5 });
      html = html.replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/i, "").trim();
      const slug = brand.site_slug || `${slugify(brand.name)}-${brand.id.slice(0, 6)}`;
      await admin.from("junior_brands").update({ site_html: html, site_slug: slug }).eq("id", brand.id);
      return { slug, length: html.length };
    }
    case "publish": {
      const { error } = await admin.from("junior_brands").update({ site_published: payload.published !== false }).eq("id", payload.id);
      if (error) throw new Error(error.message);
      return { ok: true, published: payload.published !== false };
    }
    case "lock": {
      const { error } = await admin.from("junior_brands").update({ site_locked: payload.locked === true }).eq("id", payload.id);
      if (error) throw new Error(error.message);
      return { ok: true, locked: payload.locked === true };
    }
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const admin = createAdminClient();
    try {
      await requireAdminUser(req, admin);
    } catch {
      return json({ error: "Admin access required." }, 403);
    }
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");
    if (!action) return json({ error: "Missing action." }, 400);
    const result = await handle(action, body, admin);
    return json(result);
  } catch (error) {
    return json({ error: errorMessage(error) }, 500);
  }
});
