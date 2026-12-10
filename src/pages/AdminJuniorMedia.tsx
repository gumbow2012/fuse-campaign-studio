import { useEffect, useMemo, useState } from "react";
import SiteShell from "@/components/mvp/SiteShell";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Loader2, Search, FileText, Gauge, Globe, Plus, Trash2, ExternalLink, Lock, LockOpen, RefreshCw, Bookmark,
} from "lucide-react";

type BrandRow = {
  id: string; name: string; niche: string | null; location: string | null; website: string | null;
  site_slug: string | null; site_published: boolean; site_locked: boolean; created_at: string;
};
type Brand = BrandRow & {
  handle: string | null; package: string | null; hook: string | null; deal: string | null;
  filmable: string | null; assets: { name?: string; url?: string }[];
  research: any; scripts: any; audit: any; site_html: string | null;
};

const NICHES = ["Taco truck / pop-up","Restaurant","Mexican grocery","Tire shop","Welding","Electrician","Plumber","Flooring","Roofing","Cemetery","Other"];
const EMPTY = { name:"", handle:"", niche:"", location:"", website:"", package:"", hook:"", deal:"", filmable:"", assets:"" };

async function call(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke("junior-media", { body: { action, ...payload } });
  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return data;
}

export default function AdminJuniorMedia() {
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [selected, setSelected] = useState<Brand | null>(null);
  const [form, setForm] = useState({ ...EMPTY });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [swipes, setSwipes] = useState<any[]>([]);
  const [swipeForm, setSwipeForm] = useState({ url: "", note: "", niche: "" });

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
    setBusy("save"); setErr(null);
    try {
      const assets = form.assets.split("\n").map((l) => l.trim()).filter(Boolean).map((url) => ({ url, name: url.split("/").pop() }));
      const d = await call("save_brand", { ...form, assets });
      setForm({ ...EMPTY }); await loadList(); setSelected(d.brand);
    } catch (e) { setErr(String(e)); } finally { setBusy(null); }
  }

  async function run(action: string) {
    if (!selected) return;
    setBusy(action); setErr(null);
    try { await call(action, { id: selected.id }); await openBrand(selected.id); await loadList(); }
    catch (e) { setErr(String(e)); } finally { setBusy(null); }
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

  return (
    <SiteShell>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Junior Media</h1>
            <p className="text-sm text-muted-foreground">Research → scripts → site audit → rebuilt site, per brand.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadList()}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button>
        </div>

        {err && <div className="mb-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700">{err}</div>}

        <div className="grid gap-6 md:grid-cols-[320px_1fr]">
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
                    </button>
                    <button onClick={() => void removeBrand(b.id)} className="text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </CardContent>
            </Card>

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
                <div className="space-y-2 pt-1">
                  {swipes.map((s) => (
                    <div key={s.id} className="flex gap-2 rounded-md border p-2">
                      {s.thumb && <img src={s.thumb} alt="" className="h-12 w-12 flex-none rounded object-cover" />}
                      <div className="min-w-0 flex-1">
                        <a href={s.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-xs text-primary underline">{s.platform ?? "link"}<ExternalLink className="h-3 w-3 flex-none" /></a>
                        <div className="truncate text-xs text-muted-foreground">{s.niche ?? "global"}{s.note ? ` · ${s.note}` : ""}</div>
                        {s.analysis?.hook && <div className="truncate text-[11px] text-muted-foreground">hook: {s.analysis.hook}</div>}
                      </div>
                      <button onClick={() => void removeSwipe(s.id)} className="flex-none text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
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
                  <CardContent className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={!!busy} onClick={() => void run("research")}>{busy === "research" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}Research niche</Button>
                    <Button size="sm" disabled={!!busy} onClick={() => void run("scripts")}>{busy === "scripts" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}Make scripts</Button>
                    <Button size="sm" disabled={!!busy || !selected.website} onClick={() => void run("audit")}>{busy === "audit" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Gauge className="mr-2 h-4 w-4" />}Audit site</Button>
                    <Button size="sm" disabled={!!busy} onClick={() => void run("build_site")}>{busy === "build_site" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Globe className="mr-2 h-4 w-4" />}Build site</Button>
                  </CardContent>
                </Card>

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
                  <Card><CardHeader className="pb-2"><CardTitle className="text-base">Scripts &amp; storyboard ({selected.scripts.videos.length} videos)</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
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
                          <p className="whitespace-pre-wrap text-sm">{v.general}</p>
                          {v.client && <div className="mt-2 rounded bg-muted p-2 text-sm"><b>Owner reads:</b> {v.client}</div>}
                          {Array.isArray(v.shots) && v.shots.length > 0 && (
                            <div className="mt-3 flex gap-3 overflow-x-auto pb-2">
                              {v.shots.map((s: any, j: number) => (
                                <div key={j} className="w-36 flex-none">
                                  <div className="relative flex aspect-[9/16] flex-col justify-between overflow-hidden rounded-md border bg-gradient-to-b from-zinc-800 to-black p-2 text-white">
                                    <span className="self-start rounded bg-black/50 px-1 text-[10px]">{s.time}</span>
                                    {s.on_screen_text && <span className="text-center text-sm font-extrabold uppercase leading-tight drop-shadow">{s.on_screen_text}</span>}
                                    <span className="text-[10px] leading-tight text-zinc-300">{s.frame}</span>
                                  </div>
                                  <div className="mt-1 text-[11px] leading-snug text-muted-foreground"><b>{s.shot}</b>{s.audio ? ` · ${s.audio}` : ""}</div>
                                </div>
                              ))}
                            </div>
                          )}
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
                        <a href={siteUrl!} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-primary underline"><ExternalLink className="h-4 w-4" />/s/{selected.site_slug}</a>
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
