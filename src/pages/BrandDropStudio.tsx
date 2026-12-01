import { useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Check, Globe, Loader2, Upload } from "lucide-react";
import SiteShell from "@/components/mvp/SiteShell";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { uploadRunInputFile } from "@/services/runInputUpload";

type Setup = { ready: boolean; version_id: string };
async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    const response = (error as { context?: Response }).context;
    const detail = response instanceof Response ? await response.clone().json().catch(() => null) : null;
    throw new Error(detail?.error ?? (name === "brand-drop-setup" ? "Brand Drop setup is unavailable. The backend deployment must finish before this template can run." : error.message));
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}
function ProductDrop({ label, file, onChange, disabled }: { label: string; file: File | null; onChange: (f: File) => void; disabled: boolean }) {
  const [preview, setPreview] = useState("");
  useEffect(() => { if (!file) return; const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  const choose = (candidate?: File) => { if (!disabled && candidate && /image\/(jpeg|png|webp)/.test(candidate.type)) onChange(candidate); };
  return <label onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); choose(e.dataTransfer.files[0]); }} className="group relative flex min-h-64 cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-dashed border-border bg-card/50 p-6 transition hover:border-cyan-400/70">
    <input aria-label={label} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={disabled} onChange={e => choose(e.target.files?.[0])} />
    {preview ? <img src={preview} alt={label} className="h-44 w-full object-contain" /> : <Upload className="h-8 w-8 text-muted-foreground" />}
    <span className="font-medium">{label}</span><span className="max-w-full truncate text-xs text-muted-foreground">{file ? file.name : "Drop a photo or click to choose"}</span>
  </label>;
}
export default function BrandDropStudio() {
  const navigate = useNavigate();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [hat, setHat] = useState<File | null>(null);
  const [shirt, setShirt] = useState<File | null>(null);
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const attempt = useRef<string | null>(sessionStorage.getItem("brand-drop-attempt"));
  useEffect(() => { void invoke<Setup>("brand-drop-setup", { action: "status" }).then(setSetup).catch(e => setError(e.message)); }, []);
  const configure = async (file?: File) => {
    if (!file || busy) return;
    setBusy(true); setError(""); setStage("Saving the built-in story reference…");
    try {
      if (file.size > 150 * 1024 * 1024) throw new Error("Use a storyboard ZIP under 150 MB.");
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter(entry => !entry.dir && /(?:^|\/)(?:0[1-9]|1[0-9]|20)[-_].*\.(png|jpe?g|webp)$/i.test(entry.name)).sort((a,b) => a.name.localeCompare(b.name));
      if (entries.length !== 20 || entries.some((entry,i) => Number(entry.name.split("/").pop()?.slice(0,2)) !== i + 1)) throw new Error("The ZIP must contain one image for every frame numbered 01 through 20.");
      const urls: string[] = [];
      for (const [index,entry] of entries.entries()) {
        setStage(`Saving fixed frame ${index + 1} of 20…`);
        const blob = await entry.async("blob");
        if (blob.size > 12 * 1024 * 1024) throw new Error("Each storyboard frame must be under 12 MB.");
        const ext = entry.name.split(".").pop()?.toLowerCase();
        urls.push(await uploadRunInputFile(new File([blob],entry.name.split("/").pop()!,{type:ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg"})));
      }
      setStage("Saving the permanent storyboard…");
      setSetup(await invoke<Setup>("brand-drop-setup", {action:"seed",storyboard_urls:urls}));
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); setStage(""); }
  };
  const generate = async () => {
    if (!setup?.ready || !hat || !shirt || !website.trim() || submitting.current) return;
    submitting.current = true; setBusy(true); setError(""); setStage("Uploading your hat and shirt…");
    attempt.current ??= crypto.randomUUID();
    sessionStorage.setItem("brand-drop-attempt", attempt.current);
    try {
      const [hatUrl, shirtUrl] = await Promise.all([uploadRunInputFile(hat), uploadRunInputFile(shirt)]);
      setStage("Reading your site, finding the logo and matching product images…");
      const result = await invoke<{ jobId?: string; job_id?: string; runId?: string }>("start-template-run", { versionId: setup.version_id, requestId: attempt.current, inputs: { hat: hatUrl, shirt: shirtUrl, website: website.trim() } });
      const id = result.jobId ?? result.job_id ?? result.runId;
      if (!id) throw new Error("The request returned no run ID. Check your runs before trying again.");
      sessionStorage.removeItem("brand-drop-attempt"); attempt.current = null;
      navigate(`/app/runs/${encodeURIComponent(id)}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { submitting.current = false; setBusy(false); setStage(""); }
  };
  return <SiteShell><main className="mx-auto max-w-4xl px-5 py-12">
    <div className="mb-8 flex items-center gap-2 text-xs font-medium uppercase tracking-widest text-cyan-300"><span className="h-2 w-2 rounded-full bg-cyan-300" /> Brand Drop · Seedance 2.5</div>
    <h1 className="font-display text-3xl font-semibold sm:text-4xl">Your brand. The whole film.</h1>
    <p className="mt-4 max-w-2xl text-muted-foreground">Drop your hat and shirt, then add your store link. FUSE imports your brand assets, replaces the merchandise, posters and logos in all 20 fixed storyboard frames, and animates the sequence into a 30-second Holiday Sale film with synchronized sound.</p>
    {setup?.ready ? <>
      <div className="mt-8 grid gap-4 sm:grid-cols-2"><ProductDrop label="Hat" file={hat} onChange={setHat} disabled={busy} /><ProductDrop label="Shirt / top" file={shirt} onChange={setShirt} disabled={busy} /></div>
      <p className="mt-3 text-xs text-muted-foreground">Use clear product photos. A front-and-back shirt image gives the film both sides.</p>
      <label className="mt-8 block text-sm font-medium" htmlFor="brand-drop-site">Website link</label>
      <div className="mt-2 flex items-center gap-3 rounded-xl border border-border bg-card px-4"><Globe className="h-5 w-5 text-muted-foreground" /><input id="brand-drop-site" type="url" value={website} disabled={busy} onChange={e => setWebsite(e.target.value)} placeholder="https://yourbrand.com" className="w-full bg-transparent py-4 outline-none" /></div>
      <div className="my-6 flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">{["20 fixed reference frames", "Automatic brand import", "One continuous audio mix", "Full 9:16 video", "Holiday Sale"].map(text => <span key={text} className="flex items-center gap-1"><Check className="h-3 w-3 text-cyan-300" />{text}</span>)}</div>
      <Button size="lg" onClick={generate} disabled={busy || !hat || !shirt || !website.trim()}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}{busy ? "Preparing your film…" : "Generate full film"}</Button>
      <p className="mt-3 text-xs text-muted-foreground">Generation continues after you leave. No timeline editing or separate export is required.</p>
    </> : setup ? <div className="mt-8 rounded-2xl border border-border p-6"><h2 className="font-medium">Set up the story once</h2><p className="my-3 text-sm text-muted-foreground">Save the ZIP of 20 numbered storyboard frames inside this template. Future runs only need the hat, shirt and website.</p><input aria-label="Template storyboard ZIP" type="file" accept=".zip,application/zip" disabled={busy} onChange={e => void configure(e.target.files?.[0])} /></div> : !error ? <Loader2 className="mt-8 animate-spin" /> : null}
    {stage && <p role="status" className="mt-4 text-sm text-cyan-200">{stage}</p>}
    {error && <div role="alert" className="mt-5 rounded-xl border border-red-400/30 bg-red-400/10 p-4 text-sm">{error}{attempt.current && <><p className="mt-2"><Link to={`/app/runs/${attempt.current}`} className="underline">Check this attempt</Link></p><Button variant="ghost" className="mt-2" onClick={() => { sessionStorage.removeItem("brand-drop-attempt"); attempt.current = null; setError(""); }}>Start a new attempt</Button></>}</div>}
  </main></SiteShell>;
}
