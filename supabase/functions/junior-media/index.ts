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
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { fal } from "npm:@fal-ai/client";
import { runImageEdit, TEXT_IMAGE_MODEL } from "../_shared/fal.ts";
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

// ---------- Claude (primary writer when ANTHROPIC_API_KEY is set) ----------
const CLAUDE_MODEL = () => Deno.env.get("ANTHROPIC_MODEL")?.trim() || "claude-opus-5-5";

async function claudeFetch(body: Record<string, unknown>, beta = "server-side-fallback-2026-07-01"): Promise<any> {
  const key = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  if (!key) return null;
  const send = (auth: Record<string, string>) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", "anthropic-beta": beta, ...auth },
    body: JSON.stringify({ fallbacks: "default", ...body }),
  });
  let res = await send({ "x-api-key": key });
  if (res.status === 401) res = await send({ authorization: `Bearer ${key}` }); // user-linked keys
  if (!res.ok) throw new Error(`Claude ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const out = await res.json();
  if (out?.stop_reason === "refusal") throw new Error("Claude declined this request.");
  return out;
}

// Gemini-style schema (Type.OBJECT etc.) -> JSON Schema for Claude structured outputs.
function toJsonSchema(g: any): any {
  if (!g || typeof g !== "object") return g;
  const out: any = { type: String(g.type).toLowerCase() };
  if (g.enum) out.enum = g.enum;
  if (g.items) out.items = toJsonSchema(g.items);
  if (g.properties) {
    out.properties = Object.fromEntries(Object.entries(g.properties).map(([k, v]) => [k, toJsonSchema(v)]));
    out.required = g.required ?? [];
    out.additionalProperties = false;
  }
  return out;
}

async function askClaudeJson(prompt: string, schema: unknown, maxTokens = 16000): Promise<Record<string, any> | null> {
  const body = await claudeFetch({
    model: CLAUDE_MODEL(),
    max_tokens: maxTokens,
    output_config: { format: { type: "json_schema", schema: toJsonSchema(schema) } },
    messages: [{ role: "user", content: prompt }],
  });
  if (!body) return null;
  const text = (body.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("");
  return JSON.parse(text);
}

// Generate, and if the copy uses banned phrases, regenerate once naming them.
async function askJsonClean(args: { prompt: string; schema: any; maxOutputTokens?: number; temperature?: number }): Promise<any> {
  const first = await askGeminiJson(args);
  const hits = bannedHits(JSON.stringify(first));
  if (!hits.length) return first;
  const second = await askGeminiJson({ ...args, prompt: `${args.prompt}\n\nYOUR LAST DRAFT USED BANNED PHRASES: ${hits.join(", ")}. Do not use them or anything like them.` });
  return { ...second, banned_hits: bannedHits(JSON.stringify(second)) };
}

async function askGeminiJson(args: {
  prompt: string;
  schema: unknown;
  maxOutputTokens?: number;
  temperature?: number;
  images?: { mimeType: string; data: string }[]; // base64, for vision
}): Promise<Record<string, any>> {
  // Text-only writing goes to Claude first; vision and failures fall back to Gemini.
  if (!args.images?.length) {
    try {
      const c = await askClaudeJson(args.prompt, args.schema, Math.max(args.maxOutputTokens ?? 0, 16000));
      if (c) return c;
    } catch (e) { console.warn("claude json failed, using gemini:", errorMessage(e)); }
  }
  const apiKey = geminiKey();
  if (!apiKey) throw new Error("Gemini is not configured (missing GEMINI_API_KEY).");
  const ai = new GoogleGenAI({ apiKey });
  const parts: any[] = [{ text: args.prompt }, ...(args.images ?? []).map((inlineData) => ({ inlineData }))];
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= GEMINI_ATTEMPTS; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts }] as any,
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
      return JSON.parse(raw) as Record<string, any>;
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

// ---------- Claude (site builder — better HTML than flash; opt-in via key) ----------
async function askClaudeHtml(prompt: string): Promise<string | null> {
  const body = await claudeFetch({
    model: Deno.env.get("ANTHROPIC_SITE_MODEL")?.trim() || CLAUDE_MODEL(),
    max_tokens: 32000,
    messages: [{ role: "user", content: prompt }],
  });
  if (!body) return null; // not configured -> caller falls back to Gemini
  const text = (body.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("").trim();
  return text || null;
}

// Claude + Anthropic's server-side web search. Returns the final text plus every page it read.
async function askClaudeWebSearch(prompt: string): Promise<{ text: string; sources: { title: string; uri: string }[]; queries: string[] } | null> {
  const key = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  if (!key) return null;
  const messages: any[] = [{ role: "user", content: prompt }];
  const sources = new Map<string, string>();
  const queries: string[] = [];
  let text = "";
  for (let turn = 0; turn < 3; turn++) { // pause_turn = server tool loop paused; resend to continue
    const send = (auth: Record<string, string>) => fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json", "anthropic-version": "2023-06-01",
        "anthropic-beta": "server-side-fallback-2026-07-01", ...auth,
      },
      body: JSON.stringify({
        model: Deno.env.get("ANTHROPIC_RESEARCH_MODEL")?.trim() || "claude-opus-5-5",
        max_tokens: 16000,
        fallbacks: "default",
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 6 }],
        messages,
      }),
    });
    let res = await send({ "x-api-key": key });
    if (res.status === 401) res = await send({ authorization: `Bearer ${key}` }); // user-linked keys
    if (!res.ok) throw new Error(`Claude ${res.status} (key ${key.startsWith("sk-ant-") ? "looks valid" : "is NOT an sk-ant- key"}, len ${key.length}): ${(await res.text()).slice(0, 160)}`);
    const body = await res.json();
    for (const b of body?.content ?? []) {
      if (b?.type === "server_tool_use" && b?.input?.query) queries.push(String(b.input.query));
      if (b?.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const r of b.content) if (r?.url) sources.set(r.url, String(r.title ?? ""));
      }
      if (b?.type === "text") {
        text += b.text;
        for (const c of b.citations ?? []) if (c?.url) sources.set(c.url, String(c.title ?? ""));
      }
    }
    if (body?.stop_reason === "refusal") return null;
    if (body?.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: body.content });
  }
  return { text: text.trim(), sources: [...sources].map(([uri, title]) => ({ title, uri })), queries };
}

// ---------- Foreplay: long-running winning video ads (1 Foreplay credit per ad returned) ----------
function foreplayNiche(niche: string | null): string[] {
  const n = (niche ?? "").toLowerCase();
  if (/taco|restaurant|food|grocery|bakery|cafe|coffee|bar\b/.test(n)) return ["food/drink"];
  if (/tire|weld|electric|plumb|floor|roof|cemetery|repair|clean|landscap|hvac|auto/.test(n)) return ["service business"];
  return [];
}

async function fetchForeplay(niche: string | null, query: string, limit = 10): Promise<{ ads: any[]; note: string }> {
  const key = Deno.env.get("FOREPLAY_API_KEY")?.trim();
  if (!key) return { ads: [], note: "Foreplay not connected (FOREPLAY_API_KEY)." };
  const qs = new URLSearchParams({ display_format: "video", order: "longest_running", running_duration_min_days: "21", limit: String(limit) });
  if (query) qs.set("query", query);
  for (const n of foreplayNiche(niche)) qs.append("niches", n);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`https://public.api.foreplay.co/api/discovery/ads?${qs}`, { headers: { Authorization: key }, signal: controller.signal });
    if (!res.ok) return { ads: [], note: `Foreplay ${res.status}.` };
    const body = await res.json();
    const ads = (body?.data ?? []).map((a: any) => ({
      id: a.id, brand: a.name, headline: a.headline, description: String(a.description ?? "").slice(0, 300),
      transcript: String(a.full_transcription ?? a.cards?.[0]?.full_transcription ?? "").slice(0, 700),
      video: a.video ?? a.cards?.[0]?.video ?? null, thumbnail: a.thumbnail ?? a.cards?.[0]?.thumbnail ?? null,
      running_days: a.running_duration?.days ?? a.running_duration ?? null, platform: a.publisher_platform, link: a.link_url,
    }));
    return { ads, note: `Pulled ${ads.length} long-running video ads from Foreplay${query ? ` for "${query}"` : ""}.` };
  } catch (e) {
    return { ads: [], note: `Foreplay error (${errorMessage(e)}).` };
  } finally {
    clearTimeout(timer);
  }
}

function foreplayBlock(ads: any[]): string {
  if (!ads.length) return "";
  return `\nLONG-RUNNING VIDEO ADS (still running after weeks = they convert). Study hooks, pacing and structure; never copy words:\n${
    ads.map((a, i) => `${i + 1}. ${a.brand ?? ""}, running ${a.running_days ?? "?"} days. Headline: ${a.headline ?? ""}. Transcript: ${a.transcript || a.description || "(no audio)"}`).join("\n")
  }\n`;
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

// ---------- swipe file (winning references) ----------
function platformFromUrl(url: string): string {
  const u = url.toLowerCase();
  if (u.includes("instagram.com")) return "instagram";
  if (u.includes("tiktok.com")) return "tiktok";
  if (u.includes("youtube.com") || u.includes("youtu.be")) return "youtube";
  if (/^https?:\/\//.test(u)) return "web";
  return "other";
}

// Best-effort page meta: title + og:image + a little text. Social video pages
// return almost nothing scrapeable — that's expected; the note carries them.
async function fetchPageMeta(url: string): Promise<{ title?: string; thumb?: string; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { redirect: "follow", signal: controller.signal, headers: { "User-Agent": UA } });
    const html = res.ok ? await res.text() : "";
    const og = (p: string) =>
      html.match(new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=["']([^"']+)["']`, "i"))?.[1] ||
      html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:${p}["']`, "i"))?.[1];
    const title = og("title") || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
    const thumb = og("image");
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 2500);
    return { title: title?.trim(), thumb, text };
  } catch {
    return { text: "" };
  } finally {
    clearTimeout(timer);
  }
}

const SWIPE_ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    hook: { type: Type.STRING },
    format: { type: Type.STRING },
    pacing: { type: Type.STRING },
    why_it_works: { type: Type.STRING },
  },
  required: ["hook", "format", "why_it_works"],
};

// Pull references for a brand: global (null niche) + any whose niche shares a
// meaningful word with the brand's (so "tacos" matches "local taco truck").
function nicheWords(s: string | null): string[] {
  return (s ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
}
async function getSwipes(admin: ReturnType<typeof createAdminClient>, niche: string | null): Promise<any[]> {
  const { data } = await admin.from("junior_swipe").select("id,url,platform,niche,note,title,thumb,analysis").order("created_at", { ascending: false }).limit(50);
  const all = data ?? [];
  const brandWords = nicheWords(niche);
  const overlaps = (sw: string | null) =>
    nicheWords(sw).some((w) => brandWords.some((bw) => bw === w || bw.startsWith(w) || w.startsWith(bw)));
  return all.filter((s) => !s.niche || overlaps(s.niche)).slice(0, 8);
}

function swipeBlock(swipes: any[]): string {
  if (!swipes.length) return "";
  const lines = swipes.map((s, i) => {
    const a = s.analysis ?? {};
    const ev = { video_inspected: "video watched, note is observed", page_text: "page text read", caption_only: "caption only, video NOT inspected", notes_only: "Kade's note only" }[a.evidence as string] ?? "unverified analysis";
    const bits = [a.hook && `hook: ${a.hook}`, a.format && `format: ${a.format}`, a.why_it_works && `why: ${a.why_it_works}`].filter(Boolean).join("; ");
    return `REF ${i + 1} [${s.platform ?? "?"}] [evidence: ${ev}] ${s.title ?? s.url}${s.note ? `. Kade's note (observed): ${s.note}` : ""}${bits ? ` (analysis: ${bits})` : ""}`;
  });
  return `\nWINNING REFERENCES Kade hand-picked. Trust Kade's notes and anything marked page text read; treat "caption only" / "unverified" analysis as a guess, never as a fact about what the video shows. Mirror hooks, formats and pacing; do not copy:\n${lines.join("\n")}\n`;
}

// ---------- prompts ----------
const BANNED = ["hits different", "gatekeep", "if you know you know", "the real deal", "made with love", "made with heart", "come hungry", "leave happy", "leave as family", "taste the tradition", "elevate", "unlock", "next level", "game changer", "authentic", "experience", "journey", "vibes", "say less", "mouthwatering", "irresistible", "look no further", "your new favorite"];

// Banned phrases (and em dashes) found in customer-facing text. Tags/attributes stripped first.
function bannedHits(text: string): string[] {
  const t = text.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").toLowerCase();
  const hits = BANNED.filter((w) => new RegExp(`\\b${w.replace(/ /g, "\\s+")}`, "i").test(t));
  if (t.includes("\u2014")) hits.push("em dash");
  return hits;
}

const HOUSE_RULES = `
You write short-form video scripts for a done-for-you content studio that films local businesses and makes them look cinematic.
Rules:
- Make the mundane iconic: take the business and drop it into an unexpected, nostalgic, shareable world (food-trailer, PS2/retro game, anime, before/after transformation, boss-battle, day-in-the-life).
- The owner / a human is the hero. Warmth beats polish.
- Hook in the first 2 seconds. Works on mute (text carries it). One idea, one CTA per video.
- Never mention "AI" or name any tool. Speak in videos, shots, scenes.
- Vertical 9:16, 15-22 seconds each.
PRODUCTION REALITY: Junior films alone on an iPhone. No crew, no gimbal, no lights, no drone. Every shot must be something one person can film with a phone during normal open hours, with only the people the business facts say exist (the owner, staff that are clearly there, real customers who agree). Game UI, titles and effects are added in the edit. Anything beyond that must be listed as a need, never assumed.
VOICE — this is what separates us from AI slop:
- Write like a person from that neighborhood talks: short, plain, specific. Owner lines sound like the owner (Spanish or Spanglish is fine when it fits). Read every line out loud; if nobody would say it, cut it.
- Specific beats generic: a real dish, a real price, a real hour, a real detail ("we press the tortillas by hand", "open till 9"). Never generic praise.
- BANNED words/phrases: ${BANNED.join(", ")}. No em dashes. No exclamation-mark spam.
- On-screen text: max 6 words, no emoji. Captions: one or two plain sentences, max 2 hashtags.
- NEVER invent offers, discounts, freebies, prices, menu items, awards or claims. Only use the offer/menu/facts given below; if there is no offer, the CTA is simply where/when to come or the phone number.
`;

function researchPrompt(niche: string, location: string | null, ads: any[], swipes: any[] = []): string {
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
${swipeBlock(swipes)}
Return a research report: the hooks, offers, formats, and emotional angles that convert for this niche, and 3-5 concrete video concepts tailored to it.`;
}

const CONCEPTS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    concepts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          format: { type: Type.STRING },
          hook: { type: Type.STRING },
          logline: { type: Type.STRING },
          why_it_works: { type: Type.STRING },
          inspired_by: { type: Type.STRING },
          needs_to_film: { type: Type.STRING },
        },
        required: ["title", "format", "hook", "logline", "why_it_works", "inspired_by", "needs_to_film"],
      },
    },
  },
  required: ["concepts"],
};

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

function scriptsPrompt(brand: any, research: any, swipes: any[] = []): string {
  return `${HOUSE_RULES}
Write a 3-video content package for this business, grounded in the niche research.
${swipeBlock(swipes)}

BUSINESS:
name: ${brand.name}
niche: ${brand.niche ?? "?"}
location: ${brand.location ?? "?"}
known for / hook: ${brand.hook ?? "?"}
offer to push: ${brand.deal ?? "?"}
what we can film: ${brand.filmable ?? "whatever is on site"}
${brandFacts(brand)}

NICHE RESEARCH:
${JSON.stringify({ ...(research ?? {}), foreplay_ads: undefined }, null, 1)}
${foreplayBlock(research?.foreplay_ads ?? [])}

Produce exactly 3 videos, one of each type: "showcase" (reach), "founder" (trust), "offer" (sales).
The "founder" video is the owner talking straight to the iPhone camera, store-owner style: it MUST open with a hook that disrupts the scroll in the first 1-2 seconds (a pattern interrupt: an odd action, a blunt line, an unexpected sound or prop, a mid-sentence start), then the owner's real story or point in their own words, then one plain CTA. Its "client" lines are required.
For EACH video give:
- hook: exactly what happens and is said/shown in the first 2 seconds, and why it stops the scroll.
- general: the concept + full narration/voiceover script (what the video says/shows).
- client: lines for the OWNER to say on camera, ONLY if a talking-owner shot fits that video; otherwise null.
- shots: an ordered shot list — each { time, shot, frame, on_screen_text, audio, notes }.
    "frame" = one vivid sentence describing exactly what the viewer SEES in that frame (subject, angle, lighting, motion) so it can be storyboarded.
- b_roll: 6-10 extra iPhone clips Junior should grab on the day for this video (each: what to film + how, e.g. "tortilla hitting the comal, macro, phone flat on the counter, 3s"). Only things that exist at the business.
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
                frame: { type: Type.STRING },
                on_screen_text: { type: Type.STRING },
                audio: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
              required: ["time", "shot", "frame", "on_screen_text"],
            },
          },
          hook: { type: Type.STRING },
          b_roll: { type: Type.ARRAY, items: { type: Type.STRING } },
          caption: { type: Type.STRING },
        },
        required: ["title", "type", "hook", "general", "shots", "b_roll", "caption"],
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

// ---------- brand content: site crawl + Instagram + grounded web research ----------
const ASSET_BUCKET = "fuse-assets"; // PRIVATE bucket: hand out long-lived signed URLs, never public URLs
const SIGNED_TTL = 60 * 60 * 24 * 365 * 5; // 5 years
// Browsers (and image models) can't use HEIC/HEIF; the admin converts on upload, older rows may still have them.
const WEB_IMAGE = (a: any) => /^image\/(jpe?g|png|webp|gif|avif)$/i.test(String(a?.type ?? "")) || (!a?.type && !/\.(heic|heif)(\?|$)/i.test(String(a?.url ?? "")));

async function signedAssetUrl(admin: ReturnType<typeof createAdminClient>, path: string): Promise<string | null> {
  const { data } = await admin.storage.from(ASSET_BUCKET).createSignedUrl(path, SIGNED_TTL);
  return data?.signedUrl ?? null;
}

// "/object/public/fuse-assets/<path>" URLs (uploads, older rows) 404 on a private bucket.
async function fixAssetUrl(admin: ReturnType<typeof createAdminClient>, url: string): Promise<string> {
  const m = url.match(/\/storage\/v1\/object\/public\/fuse-assets\/([^?]+)/);
  return m ? (await signedAssetUrl(admin, decodeURIComponent(m[1]))) ?? url : url;
}
const IMG_EXT = /\.(jpe?g|png|webp|avif|gif)(\?|#|$)/i;

function absUrl(u: string, base: URL): string | null {
  try {
    const x = new URL(u.trim().replace(/&amp;/g, "&"), base);
    return x.protocol === "http:" || x.protocol === "https:" ? x.toString() : null;
  } catch {
    return null;
  }
}

function extractImageUrls(html: string, base: URL): string[] {
  const found: string[] = [];
  const push = (u?: string | null) => { if (u) { const a = absUrl(u, base); if (a) found.push(a); } };
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*>/gi)) push(m[0].match(/content=["']([^"']+)["']/i)?.[1]);
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const srcset = tag.match(/\s(?:data-)?srcset=["']([^"']+)["']/i)?.[1];
    if (srcset) push(srcset.split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean).pop());
    push(tag.match(/\s(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i)?.[1]);
  }
  for (const m of html.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) if (IMG_EXT.test(m[1])) push(m[1]);
  const junk = /(favicon|sprite|pixel|spacer|1x1|blank\.|facebook\.com\/tr|google-analytics|doubleclick|gravatar|\.svg(\?|$))/i;
  return [...new Set(found)].filter((u) => !junk.test(u)).slice(0, 40);
}

// Same-site pages likely to hold the menu / services / prices.
function discoverPages(html: string, base: URL): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = absUrl(m[1], base);
    if (!href) continue;
    const u = new URL(href);
    if (u.host !== base.host) continue;
    const label = `${(m[2] ?? "").replace(/<[^>]+>/g, " ")} ${u.pathname}`;
    if (/menu|services?|pricing|prices|offers?|specials?|catering|products?|shop|book/i.test(label)) out.push(u.toString());
  }
  return [...new Set(out)].filter((u) => u !== base.toString()).slice(0, 3);
}

async function fetchHtml(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { redirect: "follow", signal: controller.signal, headers: { "User-Agent": UA } });
    return res.ok ? await res.text() : "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

function htmlText(html: string, max = 5000): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function igHandle(h: string | null): string | null {
  const m = (h ?? "").trim().match(/(?:instagram\.com\/)?@?([A-Za-z0-9._]{1,30})/);
  return m?.[1] ?? null;
}

// Apify instagram-scraper (same actor + APIFY_TOKEN as import-instagram-video).
async function scrapeInstagram(handle: string): Promise<{ posts: { image: string; caption: string; url: string }[]; note: string }> {
  const token = Deno.env.get("APIFY_TOKEN")?.trim();
  if (!token) return { posts: [], note: "Instagram scraping isn't configured (APIFY_TOKEN)." };
  try {
    const res = await fetch(
      `https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=90`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directUrls: [`https://www.instagram.com/${handle}/`], resultsType: "posts", resultsLimit: 24, addParentData: false }),
      },
    );
    if (!res.ok) return { posts: [], note: `Instagram scrape failed (${res.status}).` };
    const items = (await res.json().catch(() => [])) as any[];
    const posts = items
      .filter((i) => typeof i?.displayUrl === "string")
      .map((i) => ({ image: i.displayUrl as string, caption: String(i.caption ?? "").slice(0, 600), url: String(i.url ?? "") }));
    const note = posts.length
      ? `Pulled ${posts.length} Instagram posts from @${handle}.`
      : items[0]?.error ? `@${handle} is private or unavailable.` : `No Instagram posts found for @${handle}.`;
    return { posts, note };
  } catch (error) {
    return { posts: [], note: `Instagram scrape error (${errorMessage(error)}).` };
  }
}

// ---------- Instagram inspiration: hashtag search -> top reels -> Gemini actually watches them ----------
const NICHE_TAGS: Record<string, string[]> = {
  "taco truck / pop-up": ["tacotruck", "taqueria"],
  restaurant: ["restaurantmarketing", "foodreels"],
  "mexican grocery": ["carniceria", "mercado"],
  "tire shop": ["tireshop", "tires"],
  welding: ["welding", "welder"],
  electrician: ["electrician", "electricalwork"],
  plumber: ["plumber", "plumbing"],
  flooring: ["flooring", "floorinstall"],
  roofing: ["roofing", "roofer"],
  cemetery: ["headstones", "memorials"],
};

function nicheTags(niche: string | null): string[] {
  const n = (niche ?? "").toLowerCase().trim();
  return NICHE_TAGS[n] ?? (n ? [n.replace(/[^a-z0-9]/g, "")].filter(Boolean) : []);
}

const REEL_WATCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    what_happens: { type: Type.STRING },
    hook_first_2s: { type: Type.STRING },
    on_screen_text: { type: Type.STRING },
    format: { type: Type.STRING },
    why_it_works: { type: Type.STRING },
    how_to_adapt: { type: Type.STRING },
    usefulness: { type: Type.INTEGER },
  },
  required: ["what_happens", "hook_first_2s", "on_screen_text", "format", "why_it_works", "how_to_adapt", "usefulness"],
};

async function fetchHashtagReels(tags: string[], perTag = 20): Promise<{ reels: any[]; note: string }> {
  const token = Deno.env.get("APIFY_TOKEN")?.trim();
  if (!token) return { reels: [], note: "Instagram search isn't configured (APIFY_TOKEN)." };
  try {
    const res = await fetch(
      `https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=75`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directUrls: tags.map((t) => `https://www.instagram.com/explore/tags/${encodeURIComponent(t)}/`), resultsType: "posts", resultsLimit: perTag, addParentData: false }),
      },
    );
    if (!res.ok) return { reels: [], note: `Instagram search failed (${res.status}).` };
    const items = (await res.json().catch(() => [])) as any[];
    const seen = new Set<string>();
    const reels = items
      .filter((i) => typeof i?.videoUrl === "string" && i.url && !seen.has(i.url) && seen.add(i.url))
      .map((i) => ({
        url: String(i.url), video: String(i.videoUrl), thumb: i.displayUrl ?? null, owner: i.ownerUsername ?? "",
        caption: String(i.caption ?? "").slice(0, 400), views: Number(i.videoPlayCount ?? i.videoViewCount ?? 0),
        likes: Number(i.likesCount ?? 0), seconds: Number(i.videoDuration ?? 0),
      }))
      .sort((a, b) => (b.views || b.likes * 30) - (a.views || a.likes * 30));
    return { reels, note: `Searched #${tags.join(" #")}: ${items.length} posts, ${reels.length} reels.` };
  } catch (e) {
    return { reels: [], note: `Instagram search error (${errorMessage(e)}).` };
  }
}

async function watchReel(reel: any, niche: string | null): Promise<Record<string, any> | null> {
  const res = await fetch(reel.video).catch(() => null);
  if (!res?.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > 15 * 1024 * 1024) return null; // inline video limit + worker memory
  return await askGeminiJson({
    prompt: `Watch this Instagram reel (from @${reel.owner}, ${reel.views || "?"} views, ${reel.likes} likes). We make short videos for local businesses (${niche ?? "local business"}).
Describe ONLY what you actually see and hear. what_happens: shot by shot with rough timestamps. hook_first_2s: exactly what the viewer sees/hears first. on_screen_text: the text that appears, verbatim. format: one short label. why_it_works: one sentence. how_to_adapt: how a small local ${niche ?? "business"} could shoot its own version with a phone. usefulness: 1-10 for that purpose (low if it's a big brand, a meme unrelated to the business, or not about the product).
Caption: ${reel.caption}`,
    schema: REEL_WATCH_SCHEMA,
    images: [{ mimeType: "video/mp4", data: encodeBase64(buf) }],
    temperature: 0.3,
  }).catch(() => null);
}

// Copy images into the public bucket so the site never hotlinks expiring CDN URLs.
async function copyImages(
  admin: ReturnType<typeof createAdminClient>,
  brandId: string,
  candidates: { url: string; source: string }[],
): Promise<{ url: string; source: string; source_url: string }[]> {
  const saved: { url: string; source: string; source_url: string; i: number }[] = [];
  await Promise.all(candidates.slice(0, 16).map(async (c, i) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(c.url, { signal: controller.signal, headers: { "User-Agent": UA } });
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!res.ok || !type.startsWith("image/") || type.includes("svg")) return;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length < 8_000 || bytes.length > 10_000_000) return; // icons / oversized
      const path = `junior/${brandId}/scraped-${i}.${type.split("/")[1].replace("jpeg", "jpg")}`;
      const { error } = await admin.storage.from(ASSET_BUCKET).upload(path, bytes, { contentType: type, upsert: true });
      if (error) return;
      const signed = await signedAssetUrl(admin, path);
      if (signed) saved.push({ url: signed, source: c.source, source_url: c.url, i });
    } catch { /* skip unreadable image */ } finally {
      clearTimeout(timer);
    }
  }));
  return saved.sort((a, b) => a.i - b.i).map(({ i: _i, ...rest }) => rest);
}

const CONTENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    tagline: { type: Type.STRING },
    phone: { type: Type.STRING },
    address: { type: Type.STRING },
    hours: { type: Type.STRING },
    menu_items: {
      type: Type.ARRAY,
      items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, price: { type: Type.STRING }, description: { type: Type.STRING }, category: { type: Type.STRING } }, required: ["name"] },
    },
    services: {
      type: Type.ARRAY,
      items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, price: { type: Type.STRING }, description: { type: Type.STRING } }, required: ["name"] },
    },
    offers: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["menu_items", "services", "offers"],
};

const CONTENT_RULES = `Report ONLY what the sources actually show — never invent items, prices, hours or offers. Leave a field empty when it isn't stated.
Food businesses: put dishes/drinks in menu_items (category = section like Tacos, Drinks). Every other business: put what they sell as services (and physical products in menu_items). offers = current deals, specials, promos, discounts.`;

function contentPrompt(brand: any, sources: string): string {
  return `Extract what this business actually sells from the SOURCES below.
BUSINESS: ${brand.name}${brand.niche ? ` (${brand.niche})` : ""}${brand.location ? `, ${brand.location}` : ""}
${CONTENT_RULES}

SOURCES:
"""${sources}"""`;
}

function mergeContent(a: any, b: any) {
  const byName = (x: any[] = [], y: any[] = []) => {
    const seen = new Set(x.map((i) => String(i?.name ?? "").toLowerCase()));
    return [...x, ...y.filter((i) => i?.name && !seen.has(String(i.name).toLowerCase()))];
  };
  return {
    tagline: a.tagline || b.tagline || "", phone: a.phone || b.phone || "", address: a.address || b.address || "", hours: a.hours || b.hours || "",
    menu_items: byName(a.menu_items, b.menu_items), services: byName(a.services, b.services),
    offers: [...new Set([...(a.offers ?? []), ...(b.offers ?? [])])],
  };
}

// No site (or a thin one): Gemini with Google Search grounding finds the business
// on Maps / Yelp / delivery apps / directories. Sources are kept.
async function researchBusinessOnline(
  brand: any,
): Promise<{ data: any; sources: { title: string; uri: string }[]; queries?: string[]; error?: string } | null> {
  const prompt = `Find the real business "${brand.name}"${brand.location ? ` in ${brand.location}` : ""}${brand.handle ? ` (Instagram ${brand.handle})` : ""}${brand.niche ? `, a ${brand.niche}` : ""}${brand.website ? ` (website ${brand.website})` : ""}.
Search the web: Google Maps, Yelp, DoorDash / Uber Eats / Grubhub, Facebook, Toast / Square / Clover menus, directories, review sites.
IDENTITY CHECK: many businesses share similar names. Only use a page if it is clearly THIS business: same city${brand.location ? ` (${brand.location})` : ""} AND a matching street address or phone number. Ignore similarly named places in other cities/states, area-code or phone-directory pages, and anything you cannot tie to this exact location. Put every page you actually used in used_sources, and every page you looked at but rejected in rejected_sources with a short reason.
For each fact give the URL that states it in field_sources (empty if unknown). Do not combine facts from different businesses.
${CONTENT_RULES}
Return ONLY a JSON object, no prose:
{"tagline":"","phone":"","address":"","hours":"","menu_items":[{"name":"","price":"","description":"","category":""}],"services":[{"name":"","price":"","description":""}],"offers":[""],"field_sources":{"phone":"","address":"","hours":"","menu":"","offers":""},"used_sources":[""],"rejected_sources":[{"url":"","reason":""}]}`;
  // 1) Claude web search when ANTHROPIC_API_KEY is set (cites real pages).
  let claudeNote = "";
  try {
    const c = await askClaudeWebSearch(prompt);
    if (!c) claudeNote = "claude: no key";
    else if (!c.sources.length) claudeNote = "claude: no sources";
    else {
      const json = c.text.slice(c.text.indexOf("{"), c.text.lastIndexOf("}") + 1);
      if (json) return { data: JSON.parse(json), sources: c.sources, queries: c.queries, by: "claude" } as any;
      claudeNote = "claude: no JSON in answer";
    }
  } catch (e) { claudeNote = `claude: ${errorMessage(e)}`; }
  // 2) Gemini + Google Search grounding. Raw REST so the google_search tool is unambiguous.
  const apiKey = geminiKey();
  if (!apiKey) return null;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { data: null, sources: [], error: `search ${res.status}: ${body?.error?.message ?? ""}`.slice(0, 200) };
    const cand = body?.candidates?.[0] ?? {};
    const raw = (cand?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("").trim();
    const gm = cand?.groundingMetadata ?? {};
    const sources = (gm.groundingChunks ?? [])
      .map((c: any) => ({ title: String(c?.web?.title ?? ""), uri: String(c?.web?.uri ?? "") }))
      .filter((s: any) => s.uri);
    // Hard rule: nothing from "research" is accepted unless it actually came from the web.
    if (!sources.length) return { data: null, sources: [], error: `no web sources — answer discarded as unverified; ${claudeNote}` };
    const json = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
    return { data: json ? JSON.parse(json) : null, sources, queries: gm.webSearchQueries ?? [] };
  } catch (error) {
    return { data: null, sources: [], error: errorMessage(error) };
  }
}

// ---------- vision: analyze dropped + scraped images ----------
function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function loadImage(url: string): Promise<{ mimeType: string; data: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": UA } });
    const mimeType = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!res.ok || !mimeType.startsWith("image/") || mimeType.includes("svg")) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 7_000_000) return null;
    return { mimeType, data: toBase64(bytes) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const ASSET_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    palette: { type: Type.ARRAY, items: { type: Type.STRING } },
    vibe: { type: Type.STRING },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.NUMBER },
          kind: { type: Type.STRING, enum: ["logo", "product", "food", "storefront", "interior", "people", "menu_board", "work_sample", "other"] },
          description: { type: Type.STRING },
          text_in_image: { type: Type.STRING },
          use_for: { type: Type.STRING, enum: ["hero", "gallery", "menu", "logo", "skip"] },
        },
        required: ["index", "kind", "description", "use_for"],
      },
    },
    menu: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { name: { type: Type.STRING }, price: { type: Type.STRING }, image_index: { type: Type.NUMBER } },
        required: ["name", "price", "image_index"],
      },
    },
    notices: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { text: { type: Type.STRING }, image_index: { type: Type.NUMBER } },
        required: ["text", "image_index"],
      },
    },
  },
  required: ["palette", "vibe", "items", "menu", "notices"],
};

// ---------- hero script (second-by-second, storyboardable) ----------
const HERO_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    logline: { type: Type.STRING },
    concept: { type: Type.STRING },
    duration_seconds: { type: Type.NUMBER },
    beats: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          t_start: { type: Type.NUMBER },
          t_end: { type: Type.NUMBER },
          frame: { type: Type.STRING },
          action: { type: Type.STRING },
          camera: { type: Type.STRING },
          on_screen_text: { type: Type.STRING },
          vo: { type: Type.STRING },
          sound: { type: Type.STRING },
          transition: { type: Type.STRING },
        },
        required: ["t_start", "t_end", "frame", "action", "camera"],
      },
    },
    cast: { type: Type.ARRAY, items: { type: Type.STRING } },
    props: { type: Type.ARRAY, items: { type: Type.STRING } },
    locations: { type: Type.ARRAY, items: { type: Type.STRING } },
    director_notes: { type: Type.STRING },
    production: {
      type: Type.OBJECT,
      properties: {
        effort: { type: Type.STRING, enum: ["low", "medium", "high"] },
        shoot_time: { type: Type.STRING },
        edit_time: { type: Type.STRING },
        needs: { type: Type.ARRAY, items: { type: Type.STRING } },
        risks: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ["effort", "shoot_time", "edit_time", "needs", "risks"],
    },
    simple_version: {
      type: Type.OBJECT,
      properties: { summary: { type: Type.STRING }, shots: { type: Type.ARRAY, items: { type: Type.STRING } } },
      required: ["summary", "shots"],
    },
    b_roll: { type: Type.ARRAY, items: { type: Type.STRING } },
    caption: { type: Type.STRING },
  },
  required: ["title", "logline", "concept", "duration_seconds", "beats", "production", "simple_version", "b_roll", "caption"],
};

// Compact brand facts every writer prompt gets: real items + visual identity.
// What an output was built from. If any part changes later, the output is flagged as needing an update.
function inputsSnapshot(brand: any, swipes: any[]) {
  const h = (v: unknown) => { let x = 5381; for (const ch of JSON.stringify(v ?? null)) x = ((x << 5) + x + ch.charCodeAt(0)) | 0; return (x >>> 0).toString(36); };
  return {
    brief: h([brand.name, brand.niche, brand.location, brand.hook, brand.deal, brand.filmable, brand.package]),
    facts: h([brand.content?.address, brand.content?.phone, brand.content?.hours, brand.content?.menu_items, brand.content?.offers, brand.asset_analysis?.photo_menu, brand.asset_analysis?.photo_notices, brand.asset_analysis?.photo_confirmed]),
    research_at: brand.research?.generated_at ?? null,
    refs: swipes.map((s) => s.url).sort(),
  };
}

function staleReasons(saved: any, now: ReturnType<typeof inputsSnapshot>): string[] | null {
  if (!saved) return null;
  const was = saved.inputs;
  if (!was) return ["made before version tracking; regenerate to be safe"];
  const r: string[] = [];
  if (was.brief !== now.brief) r.push("the brief changed");
  if (was.facts !== now.facts) r.push("business facts changed");
  if (was.research_at !== now.research_at) r.push("niche research was re-run");
  const added = now.refs.filter((u: string) => !was.refs.includes(u)).length, removed = was.refs.filter((u: string) => !now.refs.includes(u)).length;
  if (added || removed) r.push(`references changed (${added} added, ${removed} removed)`);
  return r.length ? r : null;
}

function brandFacts(brand: any): string {
  const c = brand.content ?? {};
  const a = brand.asset_analysis ?? {};
  const items = [...(c.menu_items ?? []), ...(c.services ?? [])].slice(0, 25)
    .map((i: any) => `${i.name}${i.price ? ` (${i.price})` : ""}${i.description ? ` — ${i.description}` : ""}`);
  const fs = c.field_sources ?? {};
  const src = (k: string) => (fs[k] ? ` [source: ${fs[k]}]` : c.method === "site" ? " [source: their website]" : " [UNCONFIRMED: do not state as fact]");
  return [
    "BUSINESS FACTS (the single source of truth for every output; never contradict, never add to them):",
    c.address ? `ADDRESS: ${c.address}${src("address")}` : "ADDRESS: unknown",
    c.phone ? `PHONE: ${c.phone}${src("phone")}` : "PHONE: unknown",
    c.hours ? `HOURS: ${c.hours}${src("hours")}` : "HOURS: unknown, do not state hours",
    items.length ? `MENU / SERVICES (use these exact names, never invent)${src("menu")}: ${items.join("; ")}` : "MENU: unknown, do not name dishes beyond what the business shows on film",
    c.offers?.length ? `CURRENT OFFERS${src("offers")}: ${c.offers.join("; ")}` : "OFFERS: none known, do not invent one",
    a.photo_menu?.length
      ? a.photo_confirmed
        ? `MENU READ OFF THEIR OWN MENU BOARD (confirmed by Kade): ${a.photo_menu.map((m: any) => `${m.name}${m.price ? ` (${m.price})` : ""}`).join("; ")}`
        : `MENU READ OFF THEIR OWN MENU BOARD (dish names may be used; prices NOT yet confirmed, never state a price from this list): ${a.photo_menu.map((m: any) => m.name).join("; ")}`
      : "",
    a.photo_notices?.length
      ? `POSTED NOTICES SEEN IN THEIR PHOTOS (${a.photo_confirmed ? "confirmed" : "UNCONFIRMED, do not state these dates"}): ${a.photo_notices.map((n: any) => n.text).join("; ")}`
      : "",
    a.vibe ? `VISUAL VIBE (from their real photos): ${a.vibe}` : "",
    a.palette?.length ? `BRAND PALETTE: ${a.palette.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

// ---------- actions ----------
async function handle(action: string, payload: any, admin: ReturnType<typeof createAdminClient>) {
  switch (action) {
    case "list": {
      const { data, error } = await admin.from("junior_brands").select("id,name,niche,location,website,site_slug,site_published,site_locked,created_at,hero_title:hero->>title,scripts_at:scripts->>generated_at,research_at:research->>generated_at").order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return { brands: data ?? [] };
    }
    case "get": {
      const { data, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const now = inputsSnapshot(data, await getSwipes(admin, data.niche ?? null));
      return { brand: { ...data, stale: { scripts: staleReasons(data.scripts, now), hero: staleReasons(data.hero, now) } } };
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
      const swipes = await getSwipes(admin, brand.niche ?? null);
      const fp = await fetchForeplay(brand.niche, payload.query ?? String(brand.niche ?? "").split(/[\/,(]/)[0].trim());
      const report = await askGeminiJson({ prompt: researchPrompt(brand.niche ?? "local business", brand.location, ads, swipes) + foreplayBlock(fp.ads) + `\n${brandFacts(brand)}\nDo not restate or second-guess these business facts; the report is about the niche.`, schema: RESEARCH_SCHEMA, temperature: 0.5 });
      const research = { ...report, source_note: `${note} ${fp.note}`, ads_sampled: ads.length, foreplay_ads: fp.ads, references_used: swipes.map((s) => ({ url: s.url, platform: s.platform, title: s.title, note: s.note })), generated_at: new Date().toISOString() };
      await admin.from("junior_brands").update({ research }).eq("id", brand.id);
      return { research };
    }
    case "scripts": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const swipes = await getSwipes(admin, brand.niche ?? null);
      const out = await askJsonClean({ prompt: scriptsPrompt(brand, brand.research, swipes), schema: SCRIPTS_SCHEMA, maxOutputTokens: 16384, temperature: 0.8 });
      const scripts = {
        videos: out.videos ?? [],
        references_used: swipes.map((s) => ({ url: s.url, platform: s.platform, title: s.title, thumb: s.thumb, note: s.note })),
        inputs: inputsSnapshot(brand, swipes),
        generated_at: new Date().toISOString(),
      };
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
    case "patch_site": {
      // Small exact edits to a draft without regenerating it. Each find must match exactly once.
      const { data: brand, error } = await admin.from("junior_brands").select("site_html").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      let html: string = brand.site_html ?? "";
      for (const e of (Array.isArray(payload.edits) ? payload.edits : [])) {
        const n = html.split(String(e.find)).length - 1;
        if (n !== 1) throw new Error(`Edit not applied: text found ${n} times: ${String(e.find).slice(0, 60)}`);
        html = html.replace(String(e.find), () => String(e.replace));
      }
      await admin.from("junior_brands").update({ site_html: html }).eq("id", payload.id);
      return { length: html.length, banned_hits: bannedHits(html) };
    }
    case "build_site": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const c = brand.content ?? {};
      const a = brand.asset_analysis ?? {};
      // Real photos, best first: vision-tagged hero/gallery/menu, then anything else we hold. Never videos.
      const analyzed = (a.items ?? []).filter((i: any) => i.url && i.use_for !== "skip" && i.kind !== "logo")
        .sort((x: any, y: any) => ["hero", "gallery", "menu"].indexOf(x.use_for) - ["hero", "gallery", "menu"].indexOf(y.use_for))
        .map((i: any) => ({ url: i.url, kind: i.kind, use_for: i.use_for, shows: i.description }));
      const known = new Set(analyzed.map((i: any) => i.url));
      const rest = [
        ...(Array.isArray(brand.assets) ? brand.assets : []).filter((x: any) => x?.url && WEB_IMAGE(x)).map((x: any) => x.url),
        ...(c.images ?? []).map((x: any) => x.url),
      ].filter((u: string) => !known.has(u)).map((url: string) => ({ url }));
      const photos = [...analyzed, ...rest].slice(0, 14);
      const prompt = `You are a senior web designer building the real public website for a local business. Customers will see this page.
Build a single-page, mobile-first website. Return ONLY a complete valid HTML document (<!DOCTYPE html>...), no markdown, no explanation. Inline all CSS in a <style> tag. No external JS. Google Fonts via <link> is allowed.
DESIGN: it must look like a real, confident local brand, not a template or an AI demo. One strong display font + one text font, a palette from the brand colours, generous spacing, big real photography, short copy. No gradients-on-everything, no glassmorphism, no emoji, no "badge" labels, no icon soup. If there are few or no photos, lean on bold typography and colour blocks instead of empty image boxes.
COPY: plain and specific, in the voice of the business. Banned words/phrases: ${BANNED.join(", ")}. No em dashes. Never claim popularity, crowds, lines, "best", awards or anything not in the facts below.
CONVERSION RULES (mobile first, the visitor is deciding whether to come now):
- If POSTED NOTICES are marked confirmed (closures, holiday dates), show them as a full-width banner at the very top of the page, exactly as posted.
- Hero: real padding (at least 20px each side), text sits on a dark scrim over the photo so it is always readable. Headline + ONE short line with the days/hours. For restaurants, food trucks and anything people visit, the primary button is "Get directions" (Google Maps link with the address); calling is the secondary button. Do not stack more than one call button in the first screen besides the sticky call bar.
- Closures are one-off: the banner and the open-now script must use full dates WITH a year (if the notice shows no year, use the next upcoming occurrence from today, ${new Date().toISOString().slice(0, 10)}), so they expire on their own and never repeat next year. Hide the banner after the end date.
- Directly under the hero buttons, an "open now" line computed by a tiny inline <script> from the real hours ("Open now, until 9 PM" / "Closed today, open Tuesday at noon"). Skip it if hours are unknown.
- Menu/services: list EVERY confirmed item with its price as given, grouped sensibly. This is the most important section after the hero. If there is a menu photo, show it beside the list.
- Keep it short: hero, menu/services, photos, location + hours (with directions), review button, footer. No stat blocks that repeat the hours or address.
NEVER put internal material on the page: no video concepts, scripts, shot lists, hooks, storyboards, audit notes, "concept", "featured video", marketing strategy or anything addressed to us rather than to customers.

Must include: a hero with the name + a strong headline + a primary call-to-action (call / order / book), the offer, what they're known for, a menu/services section, location + hours, and a sticky click-to-call button. Use their vibe/colors.
Use the REAL menu/services, prices, phone, address and hours below exactly — never invent items, prices or contact details; if something is missing, leave that bit out (a menu with no prices is fine; a menu with made-up prices is not).
NEVER write testimonials, reviews, star ratings, review counts or customer names — none are provided. Instead include a "Love it? Leave us a review" button (link to a Google search for the business name + location).
Use the REAL PHOTOS below (their own food / work / storefront) as <img> tags — the hero photo as the hero background, the rest in a gallery and beside menu items. Use the logo in the header if given. Never use stock photos or placeholder image services.

BUSINESS:
${JSON.stringify({ name: brand.name, niche: brand.niche, location: brand.location, hook: brand.hook, deal: brand.deal, package: brand.package, instagram: brand.handle }, null, 1)}
CONTACT: ${JSON.stringify({ phone: c.phone ?? "", address: c.address ?? "", hours: c.hours ?? "", tagline: c.tagline ?? "" })}
${brandFacts(brand)}
LOGO URL: ${a.logo_url ?? "(none)"}
REAL PHOTOS (best first): ${JSON.stringify(photos)}
AUDIT of their old site to beat: ${JSON.stringify(brand.audit ?? {}, null, 1)}
DETECTED BRAND COLORS: ${JSON.stringify(a.palette?.length ? a.palette : brand.audit?.colors ?? [])}`;
      let builtBy = "claude";
      let html = await askClaudeHtml(prompt).catch(() => null);
      if (!html) { builtBy = "gemini"; html = await askGeminiText({ prompt, maxOutputTokens: 32768, temperature: 0.5 }); }
      html = html.replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/i, "").trim();
      const hits = bannedHits(html);
      if (hits.length && builtBy === "claude") {
        const fixed = await askClaudeHtml(`Rewrite ONLY the visible copy of this HTML page to remove these banned phrases: ${hits.join(", ")} (em dash means replace every \u2014 with a comma, colon or period). Change nothing else. Return the complete HTML document only.\n\n${html}`).catch(() => null);
        if (fixed) html = fixed.replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/i, "").trim();
      }
      const slug = brand.site_slug || `${slugify(brand.name)}-${brand.id.slice(0, 6)}`;
      await admin.from("junior_brands").update({ site_html: html, site_slug: slug }).eq("id", brand.id);
      return { slug, length: html.length, built_by: builtBy, banned_hits: bannedHits(html) };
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
    case "scrape": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const handle = igHandle(brand.handle);
      const notes: string[] = [];
      const crawl = (async () => {
        if (!brand.website) return { text: "", images: [] as string[], pages: [] as string[] };
        const parsed = normalizeTargetUrl(brand.website);
        if ("error" in parsed) return { text: "", images: [], pages: [] };
        const home = await fetchHtml(parsed.url.toString());
        if (!home) return { text: "", images: [], pages: [] };
        const extra = discoverPages(home, parsed.url);
        const pages = [parsed.url.toString(), ...extra];
        const htmls = [home, ...(await Promise.all(extra.map(fetchHtml)))];
        const images = [...new Set(htmls.flatMap((h, i) => extractImageUrls(h, new URL(pages[i]))))];
        const text = htmls.map((h, i) => `PAGE ${pages[i]}:\n${htmlText(h)}`).join("\n\n").slice(0, 14000);
        return { text, images, pages };
      })();
      const [site, ig] = await Promise.all([crawl, handle ? scrapeInstagram(handle) : Promise.resolve({ posts: [], note: "No Instagram handle on file." })]);
      notes.push(!brand.website ? "No website on file." : site.text ? `Crawled ${site.pages.length} page(s) of the website.` : "Couldn't load the website.");
      notes.push(ig.note);

      const sourceText = [site.text, ig.posts.length ? `INSTAGRAM CAPTIONS:\n${ig.posts.map((p) => `- ${p.caption}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
      let extracted: any = {};
      if (sourceText.trim().length > 200) {
        extracted = await askGeminiJson({ prompt: contentPrompt(brand, sourceText), schema: CONTENT_SCHEMA, temperature: 0.2 }).catch(() => ({}));
      }
      let sources: { title: string; uri: string }[] = site.pages.map((uri) => ({ title: "website", uri }));
      if (handle && ig.posts.length) sources.push({ title: "instagram", uri: `https://www.instagram.com/${handle}/` });
      let method = sourceText.trim().length > 200 ? "site" : "none";
      let fieldSources: Record<string, string> = {};
      let rejected: any[] = [];
      if ((extracted.menu_items?.length ?? 0) + (extracted.services?.length ?? 0) < 3) {
        const found = await researchBusinessOnline(brand);
        if (found?.data) {
          extracted = mergeContent(extracted, found.data);
          fieldSources = found.data.field_sources ?? {};
          rejected = Array.isArray(found.data.rejected_sources) ? found.data.rejected_sources.filter((r: any) => r?.url) : [];
          // Keep only pages the model says it actually used (identity-matched); fall back to all cited.
          const used = new Set((found.data.used_sources ?? []).filter((u: any) => typeof u === "string" && u));
          const cited = found.sources.filter((s) => /^https?:\/\//.test(s.uri));
          sources = [...sources, ...(used.size ? cited.filter((s) => used.has(s.uri)) : cited)];
          for (const u of used) if (/^https?:\/\//.test(u as string) && !sources.some((s) => s.uri === u)) sources.push({ title: "used", uri: u as string });
          method = method === "site" ? "site+research" : "research";
          notes.push(`Searched the web (${(found.queries ?? []).join(" | ") || "query"}) — ${found.sources.length} source(s); verify items before publishing.`);
        } else {
          notes.push(`Web research: nothing verified${found?.error ? ` (${found.error})` : ""}.`);
        }
      }
      const images = await copyImages(admin, brand.id, [
        ...site.images.slice(0, 8).map((url) => ({ url, source: "website" })),
        ...ig.posts.map((p) => ({ url: p.image, source: "instagram" })),
        ...site.images.slice(8).map((url) => ({ url, source: "website" })),
      ]);
      notes.push(`Saved ${images.length} photo(s).`);
      const content = {
        ...mergeContent(extracted, {}), images,
        instagram: ig.posts.slice(0, 12).map((p) => ({ url: p.url, caption: p.caption })),
        sources, method, notes, generated_at: new Date().toISOString(),
        field_sources: fieldSources, rejected_sources: rejected.slice(0, 20),
      };
      await admin.from("junior_brands").update({ content }).eq("id", brand.id);
      return { content };
    }
    case "remove_asset": {
      const { data: brand, error } = await admin.from("junior_brands").select("assets").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const assets = (Array.isArray(brand.assets) ? brand.assets : []).filter((_: any, i: number) => i !== Number(payload.index));
      await admin.from("junior_brands").update({ assets }).eq("id", payload.id);
      return { assets };
    }
    case "add_assets": {
      // Files are uploaded browser-side to the public fuse-assets bucket; we just attach them.
      const incoming = (Array.isArray(payload.assets) ? payload.assets : [])
        .filter((x: any) => typeof x?.url === "string" && /^https?:\/\//.test(x.url))
        .map((x: any) => ({ url: x.url, name: String(x.name ?? "").slice(0, 120), type: String(x.type ?? "") }));
      for (const a of incoming) a.url = await fixAssetUrl(admin, a.url);
      const { data: brand, error } = await admin.from("junior_brands").select("assets").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const prev = Array.isArray(brand.assets) ? brand.assets : [];
      const assets = [...prev, ...incoming.filter((a: any) => !prev.some((p: any) => p.name && p.name === a.name))];
      const { error: upErr } = await admin.from("junior_brands").update({ assets }).eq("id", payload.id);
      if (upErr) throw new Error(upErr.message);
      return { assets };
    }
    case "analyze_assets": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const isVideo = (x: any) => String(x?.type ?? "").startsWith("video/") || /\.(mp4|mov|webm|m4v)(\?|$)/i.test(String(x?.url ?? ""));
      const pool = [
        ...(Array.isArray(brand.assets) ? brand.assets : []).filter((x: any) => x?.url).map((x: any) => ({ ...x, source: "uploaded" })),
        ...(brand.content?.images ?? []).map((x: any) => ({ url: x.url, name: x.source, source: "scraped" })),
      ];
      const videos = pool.filter(isVideo);
      const loaded = (await Promise.all(pool.filter((x) => !isVideo(x)).slice(0, 12).map(async (x) => {
        const img = await loadImage(x.url);
        return img ? { x, img } : null;
      }))).filter(Boolean) as { x: any; img: { mimeType: string; data: string } }[];
      if (!loaded.length) throw new Error("No readable images yet — drop some in or run Scrape first.");
      const result = await askGeminiJson({
        prompt: `You are the art director for a local business: ${brand.name}${brand.niche ? ` (${brand.niche})` : ""}.
Below are ${loaded.length} of its real images, numbered 0..${loaded.length - 1} in order. For EACH image return {index, kind, description, text_in_image, use_for}:
- kind: logo | product | food | storefront | interior | people | menu_board | work_sample | other
- use_for: "hero" (strong, sharp, appetizing/impressive, works as a full-width banner), "gallery", "menu" (shows a specific item), "logo", or "skip" (blurry, text-heavy flyer, meme, unrelated, low quality)
- text_in_image: any readable text (prices, item names, slogans), else empty.
Also return the brand palette (3-5 hex colors seen across the logo/photos) and a one-sentence visual vibe.
menu: read EVERY menu board, price list or sign in the photos and transcribe each item exactly as written: {name, price (exactly as written, "" if none), image_index}. Include meat/filling choices as items if listed.
notices: any posted notice (closures, holiday dates, hours changes, "cash only", specials) transcribed exactly as written, {text, image_index}. Do not guess a year that isn't shown.`,
        images: loaded.map((l) => l.img),
        schema: ASSET_SCHEMA,
        maxOutputTokens: 8192,
        temperature: 0.2,
      });
      const items = (result.items ?? [])
        .map((it: any) => ({ ...it, url: loaded[it.index]?.x.url, source: loaded[it.index]?.x.source }))
        .filter((it: any) => it.url);
      const asset_analysis = {
        palette: result.palette ?? [], vibe: result.vibe ?? "",
        logo_url: items.find((i: any) => i.kind === "logo")?.url ?? null,
        items, videos: videos.map((v: any) => ({ url: v.url, name: v.name })),
        photo_menu: result.menu ?? [], photo_notices: result.notices ?? [], photo_confirmed: false,
        generated_at: new Date().toISOString(),
      };
      await admin.from("junior_brands").update({ asset_analysis }).eq("id", brand.id);
      return { asset_analysis };
    }
    case "concepts": {
      // Multiple-choice hero concepts after research; Kade picks one, then hero + storyboard run on it.
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      if (!brand.research) throw new Error("Run Research first.");
      const prompt = `${HOUSE_RULES}
Pitch 5 DIFFERENT hero video concepts for this business so the owner can pick one. Each must be genuinely distinct (different format: POV, owner story, process/ASMR, skit, street interview, before/after, day-in-the-life...). Each must be filmable by one person with a phone at this business, 15-22 seconds.
For each: title, format, hook (first 2 seconds: what we see and the on-screen line), logline (one or two plain sentences), why_it_works (tie to the research or a reference ad), inspired_by (which reference/research point), needs_to_film (shot list in a few words).
BUSINESS:
name: ${brand.name}
niche: ${brand.niche ?? "?"}
location: ${brand.location ?? "?"}
known for / hook: ${brand.hook ?? "?"}
offer to push: ${brand.deal ?? "?"}
what we can film: ${brand.filmable ?? "whatever is on site"}
${brandFacts(brand)}

NICHE RESEARCH: ${JSON.stringify({ ...brand.research, foreplay_ads: undefined, concepts: undefined })}
${foreplayBlock(brand.research?.foreplay_ads ?? [])}
${payload.direction ? `DIRECTION FROM KADE: ${payload.direction}` : ""}`;
      const out = await askGeminiJson({ prompt, schema: CONCEPTS_SCHEMA, maxOutputTokens: 8000, temperature: 0.9 });
      const research = { ...brand.research, concepts: (out.concepts ?? []).slice(0, 6), concepts_at: new Date().toISOString() };
      await admin.from("junior_brands").update({ research }).eq("id", brand.id);
      return { concepts: research.concepts };
    }
    case "hero": {
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const swipes = await getSwipes(admin, brand.niche ?? null);
      const picked = Number.isInteger(payload.concept) ? brand.research?.concepts?.[payload.concept] : null;
      if (Number.isInteger(payload.concept) && !picked) throw new Error("That concept no longer exists; regenerate concepts.");
      const prompt = `${HOUSE_RULES}
Write the HERO video for this business: the single flagship piece, fully thought out, shot-ready. This is a director's shooting script.
${swipeBlock(swipes)}
BUSINESS:
name: ${brand.name}
niche: ${brand.niche ?? "?"}
location: ${brand.location ?? "?"}
known for / hook: ${brand.hook ?? "?"}
offer to push: ${brand.deal ?? "?"}
what we can film: ${brand.filmable ?? "whatever is on site"}
${brandFacts(brand)}

NICHE RESEARCH: ${JSON.stringify({ ...(brand.research ?? {}), foreplay_ads: undefined })}
${foreplayBlock(brand.research?.foreplay_ads ?? [])}
${payload.direction ? `DIRECTION FROM KADE: ${payload.direction}` : ""}
${picked ? `APPROVED CONCEPT (build exactly this, keep its hook): ${JSON.stringify(picked)}` : ""}

Break it down into beats of 2-3 seconds each, 6-9 beats total (t_start/t_end in seconds, contiguous from 0 to duration_seconds, 15-22s total). Fewer, stronger shots beat many rushed ones. For every beat give:
- frame: exactly what the viewer sees (subject, framing, lighting, colour) — vivid enough to storyboard
- action: what happens / moves in the beat
- camera: shot size + movement + lens feel (e.g. "macro, slow push-in, 100mm feel")
- on_screen_text (works on mute), vo (voiceover or owner line, else empty), sound (music / SFX hits), transition into the next beat
Then: cast, props, locations, director_notes (how to shoot it well, pitfalls), and the post caption.
production: honest effort estimate for Junior alone on an iPhone: effort (low/medium/high), shoot_time, edit_time, needs (every person, time of day, prop or permission that must be arranged, e.g. "a regular customer willing to be on camera", "footage at 9 PM close"), risks.
simple_version: a fallback cut of the same idea that one person can shoot in under 30 minutes during one normal visit, 4-6 shots.
b_roll: 6-10 extra iPhone clips to grab on the day (what + how).`;
      const hero = await askJsonClean({ prompt, schema: HERO_SCHEMA, maxOutputTokens: 16384, temperature: 0.8 });
      const saved = {
        ...hero,
        approved_concept: picked ?? null,
        references_used: swipes.map((s) => ({ url: s.url, platform: s.platform, title: s.title, note: s.note })),
        inputs: inputsSnapshot(brand, swipes),
        generated_at: new Date().toISOString(),
      };
      await admin.from("junior_brands").update({ hero: saved }).eq("id", brand.id);
      return { hero: saved };
    }
    case "storyboard": {
      // Real frames via fal Nano Banana Pro (~$0.15 each). Only runs on an explicit button press.
      const target = payload.target === "scripts" ? "scripts" : "hero";
      const { data: brand, error } = await admin.from("junior_brands").select("*").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const doc = target === "hero" ? brand.hero : brand.scripts;
      if (!doc) throw new Error(`Write the ${target === "hero" ? "hero script" : "scripts"} first.`);
      const slots: { beat: any; frame: string; camera: string }[] = target === "hero"
        ? (doc.beats ?? []).map((b: any) => ({ beat: b, frame: b.frame, camera: b.camera }))
        : (doc.videos ?? []).flatMap((v: any) => (v.shots ?? []).map((sh: any) => ({ beat: sh, frame: sh.frame, camera: sh.shot })));
      for (const x of slots) if (x.beat.image) x.beat.image = await fixAssetUrl(admin, x.beat.image);
      const todo = slots.filter((x) => x.frame && (payload.redo || !x.beat.image));
      const MAX = 30;
      if (todo.length > MAX) throw new Error(`${todo.length} frames is over the ${MAX}-frame cap.`);
      // Brand's own photos as references so food / truck / storefront look like theirs.
      const tagged = (brand.asset_analysis?.items ?? []).filter((i: any) => i.url && ["food", "product", "storefront", "interior", "work_sample", "people"].includes(i.kind) && i.use_for !== "skip");
      const heicUrls = new Set((brand.assets ?? []).filter((x: any) => !WEB_IMAGE(x)).map((x: any) => x.url));
      const refs = [...tagged.map((i: any) => i.url), ...(brand.content?.images ?? []).map((i: any) => i.url)].filter((u: string) => !heicUrls.has(u)).slice(0, 3);
      const style = `Vertical 9:16 storyboard frame for a short-form video about ${brand.name}${brand.niche ? `, a ${brand.niche}` : ""}${brand.location ? ` in ${brand.location}` : ""}. Photorealistic, shot on a phone or small cinema camera, natural practical light, real people and real places, slightly imperfect like real footage. No text, no captions, no logos, no watermarks, no split screens.`;
      let made = 0;
      const failures: string[] = [];
      await Promise.all(todo.map(async (x, i) => {
        const prompt = `${style}\nShot: ${x.frame}\nCamera: ${x.camera ?? ""}${refs.length ? "\nMatch the real business shown in the reference photos (their food, truck/storefront, colours); do not copy the photos' framing." : ""}`;
        try {
          let url: string;
          if (refs.length) url = await runImageEdit(prompt, refs, "9:16");
          else {
            const r: any = await fal.run(TEXT_IMAGE_MODEL, { input: { prompt, aspect_ratio: "9:16", output_format: "png" } });
            url = (r?.data ?? r)?.images?.[0]?.url;
            if (!url) throw new Error("no image url");
          }
          // Keep our own copy; provider URLs are not permanent.
          const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
          const path = `junior/${brand.id}/storyboard-${target}-${Date.now()}-${i}.png`;
          const up = await admin.storage.from(ASSET_BUCKET).upload(path, bytes, { contentType: "image/png", upsert: true });
          x.beat.image = (!up.error && (await signedAssetUrl(admin, path))) || url;
          made++;
        } catch (e) { failures.push(errorMessage(e).slice(0, 120)); }
      }));
      await admin.from("junior_brands").update(target === "hero" ? { hero: doc } : { scripts: doc }).eq("id", brand.id);
      return { target, frames: made, failed: failures.length, errors: failures.slice(0, 3), est_usd: +(made * 0.15).toFixed(2), with_refs: refs.length };
    }
    case "ig_inspo": {
      // Search Instagram hashtags, take the most-viewed reels, have Gemini watch them, save the useful ones to the swipe file.
      const { data: brand, error } = await admin.from("junior_brands").select("id,niche").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const tags = (Array.isArray(payload.hashtags) && payload.hashtags.length ? payload.hashtags : nicheTags(brand.niche))
        .map((t: string) => String(t).replace(/^#/, "").trim().toLowerCase()).filter(Boolean).slice(0, 3);
      if (!tags.length) throw new Error("No hashtags for this niche; pass some.");
      const { reels, note } = await fetchHashtagReels(tags);
      const { data: existing } = await admin.from("junior_swipe").select("url");
      const known = new Set((existing ?? []).map((r: any) => r.url));
      const queue = reels.filter((r) => !known.has(r.url) && (!r.seconds || r.seconds <= 90)).slice(0, Math.min(Number(payload.limit) || 10, 10));
      const { data: full } = await admin.from("junior_brands").select("research").eq("id", brand.id).single();
      await admin.from("junior_brands").update({ research: { ...(full?.research ?? {}), ig_queue: queue, ig_tags: tags, ig_note: note } }).eq("id", brand.id);
      return { note, tags, considered: reels.length, queued: queue.length };
    }
    case "ig_watch": {
      // Watch the next few queued reels (memory-bounded: 3 videos per call). Call until remaining = 0.
      const { data: brand, error } = await admin.from("junior_brands").select("id,niche,research").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      const queue: any[] = brand.research?.ig_queue ?? [];
      const tags: string[] = brand.research?.ig_tags ?? [];
      const batch = queue.slice(0, 3);
      const watched = await Promise.all(batch.map(async (r) => ({ r, a: await watchReel(r, brand.niche).catch(() => null) })));
      const saved: any[] = [];
      for (const { r, a } of watched) {
        if (!a || Number(a.usefulness) < 5) continue;
        const row = {
          url: r.url, platform: "instagram", niche: brand.niche ?? null,
          title: `@${r.owner}${r.views ? ` · ${r.views.toLocaleString()} views` : ""}`, thumb: r.thumb,
          note: `AUTO (video watched by Gemini, #${tags.join(" #")}): ${a.what_happens}`,
          analysis: { hook: a.hook_first_2s, format: a.format, why_it_works: a.why_it_works, on_screen_text: a.on_screen_text, how_to_adapt: a.how_to_adapt, usefulness: a.usefulness, views: r.views, likes: r.likes, evidence: "video_inspected", source: "ig_hashtag" },
        };
        const { data } = await admin.from("junior_swipe").insert(row).select().single();
        if (data) saved.push({ url: r.url, title: row.title, format: a.format, hook: a.hook_first_2s, usefulness: a.usefulness });
      }
      const remaining = queue.slice(batch.length);
      await admin.from("junior_brands").update({ research: { ...brand.research, ig_queue: remaining } }).eq("id", brand.id);
      return { watched: watched.filter((w) => w.a).length, skipped: watched.filter((w) => !w.a || Number(w.a.usefulness) < 5).length, saved, remaining: remaining.length };
    }
    case "confirm_photo_facts": {
      const { data: brand, error } = await admin.from("junior_brands").select("asset_analysis").eq("id", payload.id).single();
      if (error) throw new Error(error.message);
      if (!brand.asset_analysis) throw new Error("Analyze the photos first.");
      const asset_analysis = { ...brand.asset_analysis, photo_confirmed: payload.confirmed !== false,
        ...(Array.isArray(payload.photo_menu) ? { photo_menu: payload.photo_menu } : {}),
        ...(Array.isArray(payload.photo_notices) ? { photo_notices: payload.photo_notices } : {}) };
      await admin.from("junior_brands").update({ asset_analysis }).eq("id", payload.id);
      return { asset_analysis };
    }
    case "list_swipe": {
      const { data, error } = await admin.from("junior_swipe").select("*").order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return { swipe: data ?? [] };
    }
    case "add_swipe": {
      const url = String(payload.url ?? "").trim();
      if (!/^https?:\/\//i.test(url)) throw new Error("A full http(s) URL is required.");
      const platform = platformFromUrl(url);
      const meta = await fetchPageMeta(url);
      // We never watch social video here: label what the analysis is actually based on.
      const isVideoPlatform = /instagram|tiktok|youtube|facebook/i.test(platform ?? "");
      const hasText = String(meta.text ?? "").trim().length > 80;
      // "video_inspected" only when the caller actually watched it (e.g. frames checked in a browser).
      const evidence = payload.evidence === "video_inspected" ? "video_inspected" : !hasText ? "notes_only" : isVideoPlatform ? "caption_only" : "page_text";
      // Analyze the reference: scrapeable page text if we got it, else Kade's note.
      let analysis: Record<string, unknown> | null = null;
      try {
        analysis = await askGeminiJson({
          prompt: `${HOUSE_RULES}
Analyze this hand-picked WINNING piece of short-form content so it can guide future scripts. Extract its hook, format, pacing, and why it works. Keep each field one tight sentence.
URL: ${url} (${platform})
Kade's note on why he likes it: ${payload.note ?? "(none)"}
Page title: ${meta.title ?? "?"}
Scraped text (may be empty for social video, lean on the note then): """${meta.text}"""
EVIDENCE: ${evidence === "video_inspected" ? "the video was watched; Kade's note describes what it actually shows, trust it over the caption" : evidence === "notes_only" ? "only Kade's note is available" : evidence === "caption_only" ? "only the caption/page text; you CANNOT see the video" : "page text"}. Never describe visuals, shots or an opening you cannot see. Prefix any inferred field with "(inferred)".`,
          schema: SWIPE_ANALYSIS_SCHEMA,
          temperature: 0.4,
        });
      } catch { /* analysis is best-effort */ }
      const row = {
        url, platform, niche: payload.niche?.trim() || null,
        note: payload.note?.trim() || null, title: meta.title ?? null, thumb: meta.thumb ?? null,
        analysis: analysis ? { ...analysis, evidence } : { evidence },
      };
      const { data, error } = await admin.from("junior_swipe").insert(row).select().single();
      if (error) throw new Error(error.message);
      return { swipe: data };
    }
    case "delete_swipe": {
      const { error } = await admin.from("junior_swipe").delete().eq("id", payload.id);
      if (error) throw new Error(error.message);
      return { ok: true };
    }
    case "refresh_all": {
      // Daily cron: re-run research for every published brand so ideas stay current.
      const { data: brands } = await admin.from("junior_brands").select("id,niche,location").eq("site_published", true);
      const results: any[] = [];
      for (const brand of brands ?? []) {
        try {
          const { ads, note } = await fetchAdLibrary(brand.niche ?? "local business", brand.location);
          const swipes = await getSwipes(admin, brand.niche ?? null);
          const report = await askGeminiJson({ prompt: researchPrompt(brand.niche ?? "local business", brand.location, ads, swipes), schema: RESEARCH_SCHEMA, temperature: 0.5 });
          const research = { ...report, source_note: note, ads_sampled: ads.length, references_used: swipes.map((s) => ({ url: s.url, platform: s.platform, title: s.title, note: s.note })), generated_at: new Date().toISOString() };
          await admin.from("junior_brands").update({ research }).eq("id", brand.id);
          results.push({ id: brand.id, ok: true });
        } catch (e) {
          results.push({ id: brand.id, ok: false, error: errorMessage(e) });
        }
      }
      return { refreshed: results.length, results };
    }
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const admin = createAdminClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");
    // Daily cron may call refresh_all with the shared secret instead of an admin session.
    const cronSecret = Deno.env.get("JUNIOR_CRON_SECRET")?.trim();
    const isCron = action === "refresh_all" && cronSecret && req.headers.get("x-cron-secret") === cronSecret;
    if (!isCron) {
      try {
        await requireAdminUser(req, admin);
      } catch {
        return json({ error: "Admin access required." }, 403);
      }
    }
    if (!action) return json({ error: "Missing action." }, 400);
    const result = await handle(action, body, admin);
    return json(result);
  } catch (error) {
    return json({ error: errorMessage(error) }, 500);
  }
});
