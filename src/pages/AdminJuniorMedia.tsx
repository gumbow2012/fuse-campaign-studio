import { useEffect, useMemo, useState } from "react";
import SiteShell from "@/components/mvp/SiteShell";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { uploadRunInputFile } from "@/services/runInputUpload";
import {
  Loader2, Search, FileText, Gauge, Globe, Plus, Trash2, ExternalLink, Lock, LockOpen, RefreshCw, Bookmark, Download, Sparkles, Upload, Clapperboard, ScanSearch, Check,
} from "lucide-react";

type BrandRow = {
  id: string; name: string; niche: string | null; location: string | null; website: string | null;
  site_slug: string | null; site_published: boolean; site_locked: boolean; created_at: string;
  hero_title?: string | null; scripts_at?: string | null; research_at?: string | null;
};
type Brand = BrandRow & {
  handle: string | null; package: string | null; hook: string | null; deal: string | null;
  filmable: string | null; assets: { name?: string; url?: string }[];
  research: any; scripts: any; audit: any; site_html: string | null;
  content: any; asset_analysis: any; hero: any; stale?: { scripts: string[] | null; hero: string[] | null };
};

const NICHES = ["Taco truck / pop-up","Restaurant","Mexican grocery","Tire shop","Welding","Electrician","Plumber","Flooring","Roofing","Cemetery","Other"];
const EMPTY = { name:"", handle:"", niche:"", location:"", website:"", package:"", hook:"", deal:"", filmable:"", assets:"" };

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

// Print-styled hero script -> browser "Save as PDF". No PDF dependency.
const PRINT_CSS = `body{font:12px/1.45 -apple-system,Helvetica,sans-serif;color:#111;margin:32px}
    h1{font-size:22px;margin:0}h2{font-size:13px;font-weight:400;color:#555;margin:4px 0 16px}h3{font-size:13px;margin:18px 0 6px}
    table{width:100%;border-collapse:collapse}td{border-top:1px solid #ddd;padding:8px;vertical-align:top}
    td.t{width:56px;font-weight:700;white-space:nowrap}
    .frame{width:110px;aspect-ratio:9/16;background:linear-gradient(160deg,#27272a,#09090b);color:#fff;border-radius:6px;padding:6px;font-size:8px;font-weight:800;display:flex;flex-direction:column;justify-content:space-between}
    .frame span{font-weight:400;font-size:7.5px;color:#d4d4d8}tr{break-inside:avoid}
    .video{break-before:page}.video:first-of-type{break-before:auto}.box{background:#f4f4f5;border-radius:6px;padding:8px;margin:8px 0}`;

function openPrint(title: string, body: string) {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(`<!DOCTYPE html><html><head><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>${body}</body></html>`);
  w.document.close();
  w.onload = () => w.print();
  setTimeout(() => w.print(), 600);
}

// The 3-video package as a shoot pack: hook, owner lines, shots with frames, b-roll checklist.
function printScripts(brand: Brand) {
  const vids = brand.scripts?.videos ?? [];
  if (!vids.length) return;
  const frame = (s: any) => s.image
    ? `<img src="${esc(s.image)}" style="width:110px;aspect-ratio:9/16;object-fit:cover;border-radius:6px;display:block">`
    : `<div class="frame">${esc(s.on_screen_text ? String(s.on_screen_text).toUpperCase() : "")}<span>${esc(s.frame)}</span></div>`;
  const body = vids.map((v: any, i: number) => `<section class="video">
    <h1>${i + 1}. ${esc(v.title)}</h1><h2>${esc(brand.name)} · ${esc(v.type)} · filmed on iPhone</h2>
    ${v.hook ? `<div class="box"><b>Hook (first 2s):</b> ${esc(v.hook)}</div>` : ""}
    <p style="white-space:pre-wrap">${esc(v.general)}</p>
    ${v.client ? `<div class="box"><b>Owner says:</b> ${esc(v.client)}</div>` : ""}
    <table>${(v.shots ?? []).map((s: any) => `<tr><td class="t">${esc(s.time)}</td><td>${frame(s)}</td>
      <td><b>${esc(s.shot)}</b><br>${esc(s.frame)}${s.on_screen_text ? `<br><b>Text</b> ${esc(s.on_screen_text)}` : ""}${s.audio ? `<br><b>Audio</b> ${esc(s.audio)}` : ""}${s.notes ? `<br><b>Notes</b> ${esc(s.notes)}` : ""}</td></tr>`).join("")}</table>
    ${v.b_roll?.length ? `<h3>B-roll checklist</h3><ul>${v.b_roll.map((x: string) => `<li>☐ ${esc(x)}</li>`).join("")}</ul>` : ""}
    ${v.caption ? `<h3>Caption</h3><p>${esc(v.caption)}</p>` : ""}
  </section>`).join("");
  openPrint(`${brand.name} — 3 scripts`, body);
}

function printHero(brand: Brand) {
  const h = brand.hero;
  const w = window.open("", "_blank");
  if (!w || !h) return;
  const beats = (h.beats ?? []).map((b: any) => `
    <tr><td class="t">${esc(b.t_start)}–${esc(b.t_end)}s</td>
      <td>${b.image ? `<img src="${esc(b.image)}" style="width:110px;aspect-ratio:9/16;object-fit:cover;border-radius:6px;display:block">` : `<div class="frame">${esc(b.on_screen_text ? b.on_screen_text.toUpperCase() : "")}<span>${esc(b.frame)}</span></div>`}</td>
      <td><b>Action</b> ${esc(b.action)}<br><b>Camera</b> ${esc(b.camera)}${b.vo ? `<br><b>VO</b> “${esc(b.vo)}”` : ""}${b.sound ? `<br><b>Sound</b> ${esc(b.sound)}` : ""}${b.transition ? `<br><b>Cut</b> ${esc(b.transition)}` : ""}</td></tr>`).join("");
  const list = (t: string, xs?: string[]) => (xs?.length ? `<h3>${t}</h3><ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  w.document.write(`<!DOCTYPE html><html><head><title>${esc(brand.name)} — ${esc(h.title)}</title><style>
    body{font:12px/1.45 -apple-system,Helvetica,sans-serif;color:#111;margin:32px}
    h1{font-size:22px;margin:0}h2{font-size:13px;font-weight:400;color:#555;margin:4px 0 16px}h3{font-size:13px;margin:18px 0 6px}
    table{width:100%;border-collapse:collapse}td{border-top:1px solid #ddd;padding:8px;vertical-align:top}
    td.t{width:56px;font-weight:700;white-space:nowrap}
    .frame{width:110px;aspect-ratio:9/16;background:linear-gradient(160deg,#27272a,#09090b);color:#fff;border-radius:6px;padding:6px;font-size:8px;font-weight:800;display:flex;flex-direction:column;justify-content:space-between}
    .frame span{font-weight:400;font-size:7.5px;color:#d4d4d8}tr{break-inside:avoid}
  </style></head><body>
    <h1>${esc(h.title)}</h1><h2>${esc(brand.name)} · ${esc(h.duration_seconds)}s · ${esc(h.logline)}</h2>
    <p>${esc(h.concept)}</p>
    <table>${beats}</table>
    ${list("Cast", h.cast)}${list("Props", h.props)}${list("Locations", h.locations)}
    ${h.director_notes ? `<h3>Director notes</h3><p>${esc(h.director_notes)}</p>` : ""}
    ${h.production ? `<h3>Effort: ${esc(h.production.effort)} · shoot ${esc(h.production.shoot_time)} · edit ${esc(h.production.edit_time)}</h3>` : ""}
    ${list("Needs arranging", h.production?.needs)}${list("Risks", h.production?.risks)}
    ${h.simple_version ? `<h3>Simple version (one visit)</h3><p>${esc(h.simple_version.summary)}</p><ol>${(h.simple_version.shots ?? []).map((x: string) => `<li>${esc(x)}</li>`).join("")}</ol>` : ""}
    ${list("B-roll to grab (iPhone)", h.b_roll)}
    ${h.caption ? `<h3>Caption</h3><p>${esc(h.caption)}</p>` : ""}
    ${h.references_used?.length ? `<h3>References</h3><ul>${h.references_used.map((r: any) => `<li>${esc(r.title || r.url)} — ${esc(r.url)}</li>`).join("")}</ul>` : ""}
  </body></html>`);
  w.document.close();
  w.onload = () => w.print();
  setTimeout(() => w.print(), 600);
}

async function call(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke("junior-media", { body: { action, ...payload } });
  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return data;
}

export default function AdminJuniorMedia() {
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [selected, setSelected] = useState<Brand | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => setPick(null), [selected?.id]);
  const [form, setForm] = useState({ ...EMPTY });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [swipes, setSwipes] = useState<any[]>([]);
  const [swipeForm, setSwipeForm] = useState({ url: "", note: "", niche: "" });
  const [view, setView] = useState<"brands" | "swipe">("brands");

  const siteUrl = useMemo(() => (selected?.site_slug ? `${window.location.origin}/s/${selected.site_slug}` : null), [selected?.site_slug]);

  async function loadList() {
    try { const d = await call("list"); setBrands(d.brands ?? []); } catch (e) { setErr(String(e)); }
  }
  async function loadSwipes() {
    try { const d = await call("list_swipe"); setSwipes(d.swipe ?? []); } catch (e) { setErr(String(e)); }
  }
  async function addSwipe() {
    if (!swipeForm.url.trim()) return;
    setBusy("swipe"); setErr(null);
    try { await call("add_swipe", swipeForm); setSwipeForm({ url: "", note: "", niche: "" }); await loadSwipes(); }
    catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }
  async function removeSwipe(id: string) {
    try { await call("delete_swipe", { id }); await loadSwipes(); } catch (e) { setErr(String(e)); }
  }
  async function openBrand(id: string) {
    setErr(null);
    try { const d = await call("get", { id }); setSelected(d.brand); } catch (e) { setErr(String(e)); }
  }
  useEffect(() => { void loadList(); void loadSwipes(); }, []);

  async function saveBrand() {
    const dupes = brands.filter((b) => b.name.trim().toLowerCase() === form.name.trim().toLowerCase());
    if (dupes.length && !confirm(`You already have ${dupes.length} brand(s) named "${form.name}". Add another anyway?`)) return;
    setBusy("save"); setErr(null);
    try {
      const assets = form.assets.split("\n").map((l) => l.trim()).filter(Boolean).map((url) => ({ url, name: url.split("/").pop() }));
      const d = await call("save_brand", { ...form, assets });
      setForm({ ...EMPTY }); await loadList(); setSelected(d.brand);
    } catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  // Instagram: search hashtags, then watch the queued reels 3 at a time (each call stays under the worker memory limit).
  async function igInspo() {
    if (!selected) return;
    setErr(null);
    try {
      setBusy("ig_inspo");
      const q = await call("ig_inspo", { id: selected.id });
      let remaining = q.queued ?? 0, guard = 0;
      while (remaining > 0 && guard++ < 5) {
        setBusy(`ig_watch:${remaining}`);
        remaining = (await call("ig_watch", { id: selected.id })).remaining ?? 0;
      }
    } catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  // Approve a concept: hero script from it, then storyboard frames (~$0.15 each, confirmed first).
  async function approveConcept() {
    if (!selected || pick === null) return;
    const c = selected.research?.concepts?.[pick];
    if (!c || !confirm(`Build "${c.title}"?\n\nWrites the hero script, then makes ~6-9 storyboard frames with Nano Banana Pro (about $1-1.40).`)) return;
    if (!confirmOverwrite("hero")) return;
    setErr(null);
    try {
      setBusy("approve:script");
      await call("hero", { id: selected.id, concept: pick });
      setBusy("approve:frames");
      await call("storyboard", { id: selected.id, target: "hero", redo: true });
      await openBrand(selected.id); await loadList();
    } catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  // Frames already paid for that a rewrite would throw away.
  function paidFrames(doc: "hero" | "scripts"): number {
    if (!selected) return 0;
    const items = doc === "hero" ? (selected.hero?.beats ?? []) : (selected.scripts?.videos ?? []).flatMap((v: any) => v.shots ?? []);
    return items.filter((x: any) => x.image).length;
  }
  function confirmOverwrite(doc: "hero" | "scripts"): boolean {
    const n = paidFrames(doc);
    const title = doc === "hero" ? `the hero "${selected?.hero?.title}"` : "the 3 scripts";
    return !n || confirm(`This replaces ${title} and its ${n} storyboard frames (about $${(n * 0.15).toFixed(2)} already spent). Continue?`);
  }

  async function run(action: string, extra: Record<string, unknown> = {}) {
    if (!selected) return;
    setBusy(action + (extra.target ? `:${extra.target}` : "")); setErr(null);
    try { await call(action, { id: selected.id, ...extra }); await openBrand(selected.id); await loadList(); }
    catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  async function addFiles(files: FileList | File[]) {
    if (!selected) return;
    const isHeic = (f: File) => /heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name);
    const list = Array.from(files).filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/") || isHeic(f));
    if (!list.length) return;
    setBusy("upload"); setErr(null);
    try {
      const assets = [];
      for (let f of list) {
        if (isHeic(f)) {
          // iPhone photos: browsers can't display HEIC, so store a JPEG.
          const heic2any = (await import("heic2any")).default;
          const out = await heic2any({ blob: f, toType: "image/jpeg", quality: 0.88 });
          f = new File([Array.isArray(out) ? out[0] : out], f.name.replace(/\.(heic|heif)$/i, ".jpg"), { type: "image/jpeg" });
        }
        assets.push({ url: await uploadRunInputFile(f), name: f.name, type: f.type });
      }
      await call("add_assets", { id: selected.id, assets });
      await openBrand(selected.id);
    } catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  async function toggle(action: "publish" | "lock", value: boolean) {
    if (!selected) return;
    setBusy(action); setErr(null);
    try {
      await call(action, action === "publish" ? { id: selected.id, published: value } : { id: selected.id, locked: value });
      await openBrand(selected.id); await loadList();
    } catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  async function removeBrand(id: string) {
    if (!confirm("Delete this brand?")) return;
    try { await call("delete", { id }); if (selected?.id === id) setSelected(null); await loadList(); } catch (e) { setErr(String(e)); }
  }

  const swipeCard = (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base"><Bookmark className="h-4 w-4" />Swipe file</CardTitle>
                <p className="text-xs text-muted-foreground">Links to content you love. The engine learns their hooks &amp; formats. Leave niche blank for global.</p>
              </CardHeader>
              <CardContent className="space-y-2">
                <Input placeholder="Paste a link (IG, TikTok, YouTube, a page…)" value={swipeForm.url} onChange={(e) => setSwipeForm({ ...swipeForm, url: e.target.value })} />
                <Textarea placeholder="Why you like it (the hook, the energy…)" rows={2} value={swipeForm.note} onChange={(e) => setSwipeForm({ ...swipeForm, note: e.target.value })} />
                <select className="w-full rounded-md border bg-background px-3 py-2 text-sm" value={swipeForm.niche} onChange={(e) => setSwipeForm({ ...swipeForm, niche: e.target.value })}>
                  <option value="">Global (all brands)</option>{NICHES.map((n) => <option key={n}>{n}</option>)}
                </select>
                <Button className="w-full" size="sm" disabled={!swipeForm.url.trim() || busy === "swipe"} onClick={() => void addSwipe()}>
                  {busy === "swipe" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Save example
                </Button>
                <div className="grid gap-2 pt-1 sm:grid-cols-2 lg:grid-cols-3">
                  {swipes.map((s) => (
                    <div key={s.id} className="flex gap-2 rounded-md border p-2">
                      {s.thumb && <img src={s.thumb} alt="" className="h-12 w-12 flex-none rounded object-cover" />}
                      <div className="min-w-0 flex-1">
                        <a href={s.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-xs text-primary underline">{s.platform ?? "link"}<ExternalLink className="h-3 w-3 flex-none" /></a>
                        <div className="truncate text-xs text-muted-foreground">{s.niche ?? "global"}{s.note ? ` · ${s.note}` : ""}</div>
                        {s.analysis?.hook && <div className="line-clamp-2 text-[11px] text-muted-foreground">hook: {s.analysis.hook}</div>}
                        {s.analysis?.evidence && <div className="text-[10px] text-muted-foreground">{s.analysis.evidence === "video_inspected" ? "video watched" : s.analysis.evidence.replace("_", " ")}{s.analysis.format ? ` · ${s.analysis.format}` : ""}</div>}
                      </div>
                      <button onClick={() => void removeSwipe(s.id)} className="flex-none text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
  );

  const allImg = (xs: any[]) => xs.length > 0 && xs.every((x: any) => x.image);
  const heroBeats = selected?.hero?.beats ?? [];
  const scriptShots = (selected?.scripts?.videos ?? []).flatMap((v: any) => v.shots ?? []);
  const missing = (xs: any[]) => xs.filter((x: any) => !x.image).length;
  const steps = !selected ? [] : [
    { key: "scrape", label: "Scrape", done: !!selected.content, busy: (b: string) => b === "scrape", onClick: () => void run("scrape") },
    { key: "research", label: "Research niche", done: !!selected.research, busy: (b: string) => b === "research" || b === "concepts" || b.startsWith("ig_"), onClick: () => void run("research").then(() => igInspo()).then(() => run("concepts")) },
    { key: "pick", label: "Pick concept", done: !!selected.hero?.approved_concept, disabled: !selected.research?.concepts?.length, busy: () => false, onClick: () => document.getElementById("concepts-anchor")?.scrollIntoView({ behavior: "smooth" }) },
    { key: "hero", label: "Hero script", done: !!selected.hero, busy: (b: string) => b === "hero" || b.startsWith("approve"), onClick: () => { if (confirmOverwrite("hero")) void run("hero"); } },
    { key: "hero_frames", label: "Hero frames", cost: selected.hero && missing(heroBeats) ? `$${(missing(heroBeats) * 0.15).toFixed(2)}` : undefined, done: allImg(heroBeats), disabled: !selected.hero, title: "Nano Banana Pro, about $0.15 per frame. Only missing frames are made.", busy: (b: string) => b === "storyboard:hero", onClick: () => { const n = missing(heroBeats); if (n && confirm(`Generate ${n} hero frames with Nano Banana Pro (about $${(n * 0.15).toFixed(2)})?`)) void run("storyboard", { target: "hero" }); } },
    { key: "scripts", label: "3 scripts", done: !!selected.scripts, busy: (b: string) => b === "scripts", onClick: () => { if (confirmOverwrite("scripts")) void run("scripts"); } },
    { key: "script_frames", label: "Script frames", cost: selected.scripts && missing(scriptShots) ? `$${(missing(scriptShots) * 0.15).toFixed(2)}` : undefined, done: allImg(scriptShots), disabled: !selected.scripts, title: "Nano Banana Pro, about $0.15 per frame. Only missing frames are made.", busy: (b: string) => b === "storyboard:scripts", onClick: () => { const n = missing(scriptShots); if (n && confirm(`Generate ${n} script frames with Nano Banana Pro (about $${(n * 0.15).toFixed(2)})?`)) void run("storyboard", { target: "scripts" }); } },
    ...(selected.website ? [{ key: "audit", label: "Audit their site", done: !!selected.audit, busy: (b: string) => b === "audit", onClick: () => void run("audit") }] : []),
    { key: "site", label: "Build site", done: !!selected.site_html, busy: (b: string) => b === "build_site", onClick: () => { if (!selected.site_html || confirm("Rebuild the site? The current draft is replaced.")) void run("build_site"); } },
  ];
  const nextStep = steps.find((s: any) => !s.done && !s.disabled)?.key ?? null;
  const siteStatus = selected?.site_html ? (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Badge variant={selected.site_published ? "default" : "secondary"}>Site: {selected.site_published ? "live" : "draft, offline"}</Badge>
      <button className="text-primary underline" onClick={() => { const u = URL.createObjectURL(new Blob([selected.site_html!], { type: "text/html" })); window.open(u, "_blank"); }}>Preview draft</button>
      <button className="text-primary underline" onClick={() => document.getElementById("site-anchor")?.scrollIntoView({ behavior: "smooth" })}>Publish settings</button>
    </div>
  ) : null;

  return (
    <SiteShell>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Junior Media</h1>
            <p className="text-sm text-muted-foreground">Research → scripts → site audit → rebuilt site, per brand.</p>
          </div>
          <div className="flex gap-2">
            <Button variant={view === "brands" ? "default" : "outline"} size="sm" onClick={() => setView("brands")}>Brands</Button>
            <Button variant={view === "swipe" ? "default" : "outline"} size="sm" onClick={() => setView("swipe")}><Bookmark className="mr-2 h-4 w-4" />Swipe file ({swipes.length})</Button>
            <Button variant="outline" size="sm" onClick={() => { void loadList(); void loadSwipes(); }}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button>
          </div>
        </div>

        {err && <div className="mb-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700">{err}</div>}

        {view === "swipe" && swipeCard}
        <div className={view === "swipe" ? "hidden" : "grid gap-6 md:grid-cols-[320px_minmax(0,1fr)]"}>
          {/* LEFT: new brand + list */}
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">New brand</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                <Input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <Input placeholder="@handle" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} />
                <select className="w-full rounded-md border bg-background px-3 py-2 text-sm" value={form.niche} onChange={(e) => setForm({ ...form, niche: e.target.value })}>
                  <option value="">Niche…</option>{NICHES.map((n) => <option key={n}>{n}</option>)}
                </select>
                <Input placeholder="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
                <Input placeholder="Website (optional)" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
                <Input placeholder="Package (e.g. 3 videos + website)" value={form.package} onChange={(e) => setForm({ ...form, package: e.target.value })} />
                <Input placeholder="Hook / character" value={form.hook} onChange={(e) => setForm({ ...form, hook: e.target.value })} />
                <Input placeholder="Deal to push" value={form.deal} onChange={(e) => setForm({ ...form, deal: e.target.value })} />
                <Textarea placeholder="What we can film" rows={2} value={form.filmable} onChange={(e) => setForm({ ...form, filmable: e.target.value })} />
                <Textarea placeholder="Asset URLs (one per line)" rows={2} value={form.assets} onChange={(e) => setForm({ ...form, assets: e.target.value })} />
                <Button className="w-full" disabled={!form.name || busy === "save"} onClick={() => void saveBrand()}>
                  {busy === "save" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Add brand
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">Brands</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {brands.length === 0 && <p className="text-sm text-muted-foreground">No brands yet.</p>}
                {brands.map((b) => (
                  <div key={b.id} className={`flex items-center justify-between rounded-md border p-2 ${selected?.id === b.id ? "border-primary bg-muted" : ""}`}>
                    <button className="flex-1 text-left" onClick={() => void openBrand(b.id)}>
                      <div className="text-sm font-medium">{b.name}</div>
                      <div className="text-xs text-muted-foreground">{b.niche ?? "—"} · {b.location ?? "—"}{b.site_published ? " · live" : ""}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {[b.research_at && "research", b.hero_title && `hero: ${b.hero_title}`, b.scripts_at && "scripts", b.site_slug && (b.site_published ? "site live" : "site draft")].filter(Boolean).join(" · ") || "empty"} · added {new Date(b.created_at).toLocaleDateString()}
                      </div>
                    </button>
                    <button onClick={() => void removeBrand(b.id)} className="text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </CardContent>
            </Card>

          </div>

          {/* RIGHT: pipeline */}
          <div className="space-y-6">
            {!selected && <Card><CardContent className="py-16 text-center text-muted-foreground">Pick a brand, or add one.</CardContent></Card>}
            {selected && (
              <>
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center justify-between text-lg">
                      {selected.name}
                      <span className="text-xs font-normal text-muted-foreground">{selected.niche} · {selected.location}</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {siteStatus}
                    <div className="flex flex-wrap gap-2">{steps.map((s, i) => (
                      <Button key={s.key} size="sm" variant={s.key === nextStep ? "default" : "outline"} disabled={!!busy || s.disabled} title={s.title} onClick={s.onClick}>
                        {busy && s.busy(busy) ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : s.done ? <Check className="mr-1 h-4 w-4 text-green-500" /> : <span className="mr-1.5 text-xs opacity-60">{i + 1}</span>}
                        {s.label}{s.cost ? <span className="ml-1.5 rounded bg-amber-500/20 px-1 text-[10px] text-amber-600">{s.cost}</span> : null}
                      </Button>
                    ))}</div>
                    {nextStep && <p className="text-xs text-muted-foreground">Next: <b>{steps.find((s) => s.key === nextStep)?.label}</b>{nextStep === "pick" ? " (choose one in the concepts card below)" : ""}</p>}
                  </CardContent>
                </Card>


                {selected.content && (
                  <Card><CardHeader className="pb-2"><CardTitle className="text-base">What they sell <span className="text-xs font-normal text-muted-foreground">({selected.content.method} · {new Date(selected.content.generated_at).toLocaleString()})</span></CardTitle></CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <ul className="text-xs text-muted-foreground">{(selected.content.notes ?? []).map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>
                      {selected.content.tagline && <p className="italic">“{selected.content.tagline}”</p>}
                      <div className="grid gap-1 sm:grid-cols-3">
                        <div><b>Phone</b> {selected.content.phone || "—"}</div>
                        <div><b>Address</b> {selected.content.address || "—"}</div>
                        <div><b>Hours</b> {selected.content.hours || "—"}</div>
                      </div>
                      {[...(selected.content.menu_items ?? []), ...(selected.content.services ?? [])].length > 0 ? (
                        <ul className="grid gap-x-4 sm:grid-cols-2">
                          {[...(selected.content.menu_items ?? []), ...(selected.content.services ?? [])].map((m: any, i: number) => (
                            <li key={i} className="flex justify-between border-b py-1"><span>{m.category ? <span className="text-muted-foreground">{m.category} · </span> : null}{m.name}</span><span className="font-medium">{m.price}</span></li>
                          ))}
                        </ul>
                      ) : selected.asset_analysis?.photo_menu?.length ? (
                        <div><div className="mb-1 text-xs text-muted-foreground">Read off their menu board photo ({selected.asset_analysis.photo_confirmed ? "confirmed" : "not confirmed yet"})</div>
                          <ul className="grid gap-x-4 sm:grid-cols-2">{selected.asset_analysis.photo_menu.map((m: any, i: number) => <li key={i} className="flex justify-between border-b py-1"><span>{m.name}</span><span className="font-medium">{m.price}</span></li>)}</ul></div>
                      ) : <p className="text-muted-foreground">No menu or services found online. Add their Instagram handle or drop a photo of the menu board.</p>}
                      {selected.content.offers?.length > 0 && <div><b>Offers:</b> {selected.content.offers.join(" · ")}</div>}
                      {selected.content.sources?.length > 0 && (
                        <details><summary className="cursor-pointer text-xs text-muted-foreground">{selected.content.sources.length} sources</summary>
                          <ul className="mt-1 space-y-0.5 text-xs">{selected.content.sources.map((s: any, i: number) => <li key={i}><a href={s.uri} target="_blank" rel="noreferrer" className="text-primary underline">{s.title || s.uri}</a></li>)}</ul>
                        </details>
                      )}
                    </CardContent>
                  </Card>
                )}

                <Card><CardHeader className="pb-2"><CardTitle className="text-base">Photos &amp; video</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <label
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
                      onDrop={(e) => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}
                      className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center text-sm text-muted-foreground hover:bg-muted"
                    >
                      <input type="file" multiple accept="image/*,video/*,.heic,.heif" className="hidden" onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
                      {busy === "upload" ? <Loader2 className="mb-2 h-6 w-6 animate-spin" /> : <Upload className="mb-2 h-6 w-6" />}
                      Drop in-store photos, food, logo, menu board, videos, or click to pick
                    </label>
                    {(() => {
                      const tags = new Map<string, any>((selected.asset_analysis?.items ?? []).map((it: any) => [it.url, it]));
                      const all = [
                        ...(selected.assets ?? []).map((a: any, idx: number) => ({ url: a.url, type: a.type, name: a.name, src: "uploaded", idx })).filter((a: any) => a.url),
                        ...(selected.content?.images ?? []).map((a: any) => ({ url: a.url, src: a.source })),
                      ];
                      if (!all.length) return null;
                      return (
                        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                          {all.map((a, i) => {
                            const t = tags.get(a.url);
                            const video = String(a.type ?? "").startsWith("video/") || /\.(mp4|mov|webm|m4v)(\?|$)/i.test(a.url);
                            const heic = /heic|heif/i.test(String(a.type ?? "")) || /\.(heic|heif)$/i.test(String((a as any).name ?? ""));
                            return (
                              <div key={i} className="overflow-hidden rounded-md border text-[10px]" title={t?.description}>
                                {heic ? <div className="flex aspect-square w-full items-center justify-center bg-muted p-2 text-center text-destructive">HEIC can't display. Remove and drop it again (it converts to JPEG now).</div>
                                  : video ? <video src={a.url} className="aspect-square w-full object-cover" muted /> : <img src={a.url} alt="" className="aspect-square w-full object-cover" loading="lazy" />}
                                <div className="flex justify-between px-1 py-0.5"><span>{t ? `${t.kind} → ${t.use_for}` : a.src}</span>
                                  {(a as any).idx !== undefined && <button type="button" className="text-muted-foreground hover:text-destructive" title="Remove" disabled={!!busy} onClick={() => void run("remove_asset", { index: (a as any).idx })}>✕</button>}</div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                    <div className="flex items-center gap-3">
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run("analyze_assets")}>{busy === "analyze_assets" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Analyze photos</Button>
                      {selected.asset_analysis && (
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          {(selected.asset_analysis.palette ?? []).map((c: string) => <span key={c} className="h-4 w-4 rounded-sm border" style={{ background: c }} title={c} />)}
                          <span className="ml-1">{selected.asset_analysis.vibe}</span>
                          {(selected.asset_analysis.photo_menu?.length > 0 || selected.asset_analysis.photo_notices?.length > 0) && (
                            <div className="mt-2 w-full rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs text-foreground">
                              <div className="mb-1 flex items-center justify-between font-medium">
                                <span>Read off their photos {selected.asset_analysis.photo_confirmed ? "(confirmed)" : "(not confirmed: prices and dates stay out of everything until you confirm)"}</span>
                                <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={!!busy} onClick={() => void run("confirm_photo_facts", { confirmed: !selected.asset_analysis.photo_confirmed })}>{selected.asset_analysis.photo_confirmed ? "Unconfirm" : "Confirm these"}</Button>
                              </div>
                              {selected.asset_analysis.photo_menu?.length > 0 && <div><b>Menu:</b> {selected.asset_analysis.photo_menu.map((m: any) => `${m.name}${m.price ? ` ${m.price}` : ""}`).join(" · ")}</div>}
                              {selected.asset_analysis.photo_notices?.length > 0 && <div className="mt-1"><b>Posted notices:</b> {selected.asset_analysis.photo_notices.map((n: any) => n.text).join(" · ")}</div>}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>

                {selected.hero && (
                  <Card><CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between text-base">
                      <span>Hero script — {selected.hero.title} <span className="text-xs font-normal text-muted-foreground">({selected.hero.duration_seconds}s)</span></span>
                      <Button size="sm" variant="outline" onClick={() => printHero(selected)}><Download className="mr-2 h-4 w-4" />PDF</Button>
                    </CardTitle>
                  </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      {selected.stale?.hero && <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-xs"><b>Needs update:</b> {selected.stale.hero.join("; ")}. Built {new Date(selected.hero.generated_at).toLocaleString()} from {(selected.hero.references_used ?? []).length} references.</div>}
                      <p className="font-medium">{selected.hero.logline}</p>
                      <p className="text-muted-foreground">{selected.hero.concept}</p>
                      <div className="flex gap-2 overflow-x-auto pb-2">
                        {(selected.hero.beats ?? []).map((b: any, i: number) => (
                          <div key={i} className="w-36 shrink-0 space-y-1 text-xs">
                            <div className="relative flex aspect-[9/16] flex-col justify-between overflow-hidden rounded-md bg-gradient-to-b from-zinc-800 to-zinc-950 bg-cover bg-center p-2 text-white" style={b.image ? { backgroundImage: `url(${b.image})` } : undefined} title={b.frame}>
                              <span className="self-start rounded bg-black/50 px-1 text-[10px]">{b.t_start}–{b.t_end}s</span>
                              {b.on_screen_text && <span className="text-center text-[11px] font-bold uppercase drop-shadow">{b.on_screen_text}</span>}
                              {!b.image ? <span className="text-[10px] text-zinc-300">{b.frame}</span> : <span />}
                            </div>
                            <div><b>Action</b> {b.action}</div>
                            <div><b>Camera</b> {b.camera}</div>
                            {b.vo && <div><b>VO</b> “{b.vo}”</div>}
                            {b.sound && <div className="text-muted-foreground">{b.sound}</div>}
                          </div>
                        ))}
                      </div>
                      {selected.hero.director_notes && <p><b>Director notes:</b> {selected.hero.director_notes}</p>}
                      {selected.hero.production && <div className="rounded-md border p-2"><b>Effort: {selected.hero.production.effort}</b> · shoot {selected.hero.production.shoot_time} · edit {selected.hero.production.edit_time}
                        {selected.hero.production.needs?.length > 0 && <div><b>Needs arranging:</b> {selected.hero.production.needs.join("; ")}</div>}
                        {selected.hero.production.risks?.length > 0 && <div className="text-muted-foreground"><b>Risks:</b> {selected.hero.production.risks.join("; ")}</div>}</div>}
                      {selected.hero.simple_version && <div className="rounded-md border p-2"><b>Simple version (one visit, under 30 min):</b> {selected.hero.simple_version.summary}<ol className="list-decimal pl-5">{(selected.hero.simple_version.shots ?? []).map((s: string, i: number) => <li key={i}>{s}</li>)}</ol></div>}
                      {selected.hero.b_roll?.length > 0 && <div><b>B-roll to grab:</b><ul className="list-disc pl-5">{selected.hero.b_roll.map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>}
                      {selected.hero.caption && <p><b>Caption:</b> {selected.hero.caption}</p>}
                    </CardContent>
                  </Card>
                )}

                {selected.research && (
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0">
                      <CardTitle id="concepts-anchor" className="text-base">Pick a hero concept</CardTitle>
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run("concepts")}>{busy === "concepts" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}{selected.research.concepts?.length ? "New options" : "Get concepts"}</Button>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      {!selected.research.concepts?.length && <p className="text-muted-foreground">Research is done. Get 5 concept options, pick one, and the full hero script + storyboard is built from it.</p>}
                      {(selected.research.concepts ?? []).map((c: any, i: number) => {
                        const chosen = selected.hero?.approved_concept?.title === c.title;
                        return (
                          <label key={i} className={`flex cursor-pointer gap-3 rounded-md border p-3 ${pick === i ? "border-primary bg-primary/5" : ""}`}>
                            <input type="radio" name="concept" className="mt-1" checked={pick === i} onChange={() => setPick(i)} />
                            <div className="space-y-1">
                              <div className="font-medium">{String.fromCharCode(65 + i)}. {c.title} <span className="text-xs font-normal text-muted-foreground">· {c.format}</span>{chosen && <span className="ml-2 rounded bg-green-600/15 px-1.5 text-xs text-green-600">approved</span>}</div>
                              <div><b>Hook:</b> {c.hook}</div>
                              <div className="text-muted-foreground">{c.logline}</div>
                              <div className="text-xs text-muted-foreground"><b>Why:</b> {c.why_it_works} · <b>Film:</b> {c.needs_to_film}</div>
                            </div>
                          </label>
                        );
                      })}
                      {(selected.research.concepts ?? []).length > 0 && (
                        <Button size="sm" disabled={!!busy || pick === null} onClick={() => void approveConcept()}>
                          {busy?.startsWith("approve") ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Clapperboard className="mr-2 h-4 w-4" />}
                          {busy === "approve:frames" ? "Making storyboard frames…" : busy === "approve:script" ? "Writing hero script…" : "Approve & build storyboard"}
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                )}
                {selected.research && (
                  <Card><CardHeader className="pb-2"><CardTitle className="text-base">Niche research</CardTitle></CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      <p className="text-muted-foreground">{selected.research.source_note}</p>
                      <p>{selected.research.summary}</p>
                      {Array.isArray(selected.research.winning_hooks) && <div><b>Hooks:</b> {selected.research.winning_hooks.join(" · ")}</div>}
                      {Array.isArray(selected.research.winning_offers) && <div><b>Offers:</b> {selected.research.winning_offers.join(" · ")}</div>}
                      {Array.isArray(selected.research.video_concepts) && <ul className="list-disc pl-5">{selected.research.video_concepts.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul>}
                    </CardContent></Card>
                )}

                {selected.scripts?.videos?.length > 0 && (
                  <Card><CardHeader className="pb-2"><CardTitle className="flex items-center justify-between text-base"><span>Scripts &amp; storyboard ({selected.scripts.videos.length} videos)</span><Button size="sm" variant="outline" onClick={() => printScripts(selected)}><Download className="mr-2 h-4 w-4" />PDF</Button></CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                      {selected.stale?.scripts && <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-xs"><b>Needs update:</b> {selected.stale.scripts.join("; ")}. Built {new Date(selected.scripts.generated_at).toLocaleString()}.</div>}
                      {Array.isArray(selected.scripts.references_used) && selected.scripts.references_used.length > 0 && (
                        <div className="rounded-md border bg-muted/40 p-2">
                          <div className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground"><Bookmark className="h-3 w-3" />References it drew from</div>
                          <div className="flex flex-wrap gap-2">
                            {selected.scripts.references_used.map((r: any, i: number) => (
                              <a key={i} href={r.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-xs text-primary underline">
                                {r.platform ?? "link"}{r.note ? `: ${String(r.note).slice(0, 32)}` : ""}<ExternalLink className="h-3 w-3" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                      {selected.scripts.videos.map((v: any, i: number) => (
                        <div key={i} className="rounded-md border p-3">
                          <div className="mb-1 flex items-center gap-2"><Badge>{v.type}</Badge><span className="font-semibold">{v.title}</span></div>
                          {v.hook && <div className="mb-1 rounded bg-primary/10 p-2 text-sm"><b>Hook (first 2s):</b> {v.hook}</div>}
                          <p className="whitespace-pre-wrap text-sm">{v.general}</p>
                          {v.client && <div className="mt-2 rounded bg-muted p-2 text-sm"><b>Owner reads:</b> {v.client}</div>}
                          {Array.isArray(v.shots) && v.shots.length > 0 && (
                            <div className="mt-3 flex gap-3 overflow-x-auto pb-2">
                              {v.shots.map((s: any, j: number) => (
                                <div key={j} className="w-36 flex-none">
                                  <div className="relative flex aspect-[9/16] flex-col justify-between overflow-hidden rounded-md border bg-gradient-to-b from-zinc-800 to-black bg-cover bg-center p-2 text-white" style={s.image ? { backgroundImage: `url(${s.image})` } : undefined} title={s.frame}>
                                    <span className="self-start rounded bg-black/50 px-1 text-[10px]">{s.time}</span>
                                    {s.on_screen_text && <span className="text-center text-sm font-extrabold uppercase leading-tight drop-shadow">{s.on_screen_text}</span>}
                                    {!s.image ? <span className="text-[10px] leading-tight text-zinc-300">{s.frame}</span> : <span />}
                                  </div>
                                  <div className="mt-1 text-[11px] leading-snug text-muted-foreground"><b>{s.shot}</b>{s.audio ? ` · ${s.audio}` : ""}</div>
                                </div>
                              ))}
                            </div>
                          )}
                          {v.b_roll?.length > 0 && <div className="mt-2 text-sm"><b>B-roll to grab (iPhone):</b><ul className="list-disc pl-5">{v.b_roll.map((s: string, k: number) => <li key={k}>{s}</li>)}</ul></div>}
                          {v.caption && <p className="mt-2 text-xs text-muted-foreground">{v.caption}</p>}
                        </div>
                      ))}
                    </CardContent></Card>
                )}

                {selected.audit && (
                  <Card><CardHeader className="pb-2"><CardTitle className="text-base">Site audit — score {selected.audit.score}/100</CardTitle></CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      <p>{selected.audit.summary}</p>
                      {Array.isArray(selected.audit.whats_bad) && <div><b>Bad:</b><ul className="list-disc pl-5">{selected.audit.whats_bad.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                      {Array.isArray(selected.audit.cro_issues) && <div><b>CRO issues:</b><ul className="list-disc pl-5">{selected.audit.cro_issues.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                      {Array.isArray(selected.audit.quick_wins) && <div><b>Quick wins:</b><ul className="list-disc pl-5">{selected.audit.quick_wins.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                      <p className="font-medium">{selected.audit.recommendation}</p>
                    </CardContent></Card>
                )}

                {selected.site_slug && (
                  <Card><CardHeader className="pb-2"><CardTitle className="text-base">Rebuilt site</CardTitle></CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex items-center gap-2 text-sm">
                        <a id="site-anchor" href={siteUrl!} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-primary underline"><ExternalLink className="h-4 w-4" />/s/{selected.site_slug}</a>
                        <Badge variant={selected.site_published ? "default" : "secondary"}>{selected.site_published ? "live" : "draft"}</Badge>
                        {selected.site_locked && <Badge variant="destructive">locked</Badge>}
                      </div>
                      {selected.site_html && <iframe title="preview" srcDoc={selected.site_html} className="h-96 w-full rounded-md border" />}
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant={selected.site_published ? "secondary" : "default"} disabled={!!busy} onClick={() => void toggle("publish", !selected.site_published)}>{selected.site_published ? "Unpublish" : "Publish"}</Button>
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void toggle("lock", !selected.site_locked)}>{selected.site_locked ? <><LockOpen className="mr-2 h-4 w-4" />Unlock</> : <><Lock className="mr-2 h-4 w-4" />Lock</>}</Button>
                      </div>
                    </CardContent></Card>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </SiteShell>
  );
}
