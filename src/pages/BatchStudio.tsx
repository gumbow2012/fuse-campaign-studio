import { CreditCost } from "@/components/credits/CreditCost";
import { useCreditAction } from "@/hooks/useCreditAction";
import { useCallback, useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { ArrowLeft, CheckCircle2, Download, Film, FolderOpen, Loader2, Play, RefreshCw, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import SiteShell from "@/components/mvp/SiteShell";
import PageMeta from "@/components/mvp/PageMeta";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, supabase } from "@/integrations/supabase/client";
import { uploadRunInputFile } from "@/services/runInputUpload";
import {
  importBatchPackage, isSubmittedBatch, matchBatchHistory, nativeBatchItems,
  type BatchHistoryCandidate, type BatchPackage, type NativeBatchItem,
} from "@/lib/batch-import";

type ClipReceipt = { clipId: string; generationId?: string; status: string; error?: string };
type Receipt = {
  version: 1;
  userId: string;
  fingerprint: string;
  campaignId: string;
  title: string;
  requestId: string;
  stage: "sources" | "prepared" | "submitting" | "unknown" | "submitted";
  uploads: Record<string, string>;
  items: NativeBatchItem[];
  clips: ClipReceipt[];
  submittedAt?: string;
  baselineGenerationIds?: string[];
  updatedAt: string;
};
type Estimate = { can_run: boolean; estimated_credits: number; credit_balance: number; confirmation_code: string; confirmation_expires_at: string };
type Generation = BatchHistoryCandidate & { output_url?: string; preview_url?: string; public_failure?: { message?: string; title?: string }; error?: string };
type BatchStatus = { generations: Generation[]; next_poll_after_seconds?: number };
type StartResult = { results: Array<{ index: number; generation_id?: string; status: string; error?: string }> };
type History = { generations: Array<{ id: string; createdAt?: string; kind?: string; promptPreview?: string }>; next_cursor?: unknown };

const PREFIX = "fuse.native-batch.v1.";
const storageKey = (userId: string, fingerprint: string) => `${PREFIX}${userId}.${fingerprint}`;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const pending = (status: string) => ["queued", "running", "unknown"].includes(status);

function readReceipt(userId: string, fingerprint: string): Receipt | undefined {
  const raw = localStorage.getItem(storageKey(userId, fingerprint));
  if (!raw) return;
  const value = JSON.parse(raw) as Receipt;
  if (value.version !== 1 || value.userId !== userId || value.fingerprint !== fingerprint ||
    !["sources", "prepared", "submitting", "unknown", "submitted"].includes(value.stage) ||
    !Array.isArray(value.clips) || value.clips.length !== 10 || !Array.isArray(value.items) ||
    !value.uploads || typeof value.uploads !== "object") {
    throw new Error("The saved batch receipt needs recovery. Do not start this campaign again.");
  }
  return value;
}

/** All receipt writes share this lock, including late status and recovery responses. */
async function withReceiptLock<T>(saved: Pick<Receipt, "userId" | "fingerprint">, task: () => T | Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error("Use a browser with Web Locks support to protect this batch from duplicate submissions.");
  return navigator.locks.request(storageKey(saved.userId, saved.fingerprint), task);
}

/** Use the application's existing signed-in session; no API keys are created. */
async function nativeApi<T>(userId: string, path: string, body?: unknown): Promise<T> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session || data.session.user.id !== userId) throw new Error("Sign in to the same FUSE account to continue this batch.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/fuse-mcp${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${data.session.access_token}`, "x-fuse-client": "chatgpt" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: controller.signal,
    });
    const result = await response.json();
    if (!result || typeof result !== "object") throw new Error("FUSE returned an incomplete response.");
    if (!response.ok || result.error) throw new Error(typeof result.error === "string" ? result.error : result.error?.user_safe_message ?? result.error?.message ?? `FUSE request failed (${response.status}).`);
    return result as T;
  } finally {
    clearTimeout(timeout);
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function BatchStudio() {
  const { user, profile, refreshProfile } = useAuth();
  const userId = user?.id;
  const activeUserId = useRef(userId);
  activeUserId.current = userId;
  const [imported, setImported] = useState<BatchPackage | null>(null);
  const [selected, setSelected] = useState("");
  const [receipts, setReceipts] = useState<Record<string, Receipt>>({});
  const receiptsRef = useRef<Record<string, Receipt>>({});
  const [estimate, setEstimate] = useState<{ fingerprint: string; value: Estimate } | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [outputs, setOutputs] = useState<Record<string, Generation>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const pollingRef = useRef(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const campaign = imported?.campaigns.find((entry) => entry.fingerprint === selected);
  const receipt = receipts[selected];
  const currentEstimate = estimate?.fingerprint === selected ? estimate.value : null;
  const creditAction = useCreditAction();
  const hasSubmitted = !!receipt && isSubmittedBatch(receipt.stage);
  const readyCount = receipt?.clips.filter((clip) => clip.status === "complete").length ?? 0;

  useEffect(() => {
    const saved: Record<string, Receipt> = {};
    try {
      if (userId) {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)!;
          if (!key.startsWith(`${PREFIX}${userId}.`)) continue;
          const fingerprint = key.slice(`${PREFIX}${userId}.`.length);
          const value = readReceipt(userId, fingerprint);
          if (value) saved[fingerprint] = value;
        }
      }
    } catch {
      setError("Saved batch receipts could not be read. Restore browser storage before starting a campaign.");
    }
    receiptsRef.current = saved;
    setReceipts(saved);
    setEstimate(null);
    setOutputs({});
  }, [userId]);

  const saveReceipt = useCallback((next: Receipt) => {
    const updated = { ...next, updatedAt: new Date().toISOString() };
    // This synchronous durable marker MUST succeed before a paid request is sent.
    localStorage.setItem(storageKey(next.userId, next.fingerprint), JSON.stringify(updated));
    if (activeUserId.current === next.userId) {
      receiptsRef.current = { ...receiptsRef.current, [next.fingerprint]: updated };
      setReceipts(receiptsRef.current);
    }
    return updated;
  }, []);

  useEffect(() => {
    if (!campaign || !imported) { setPreviews({}); return; }
    setPreviews({});
    let canceled = false;
    const urls: Record<string, string> = {};
    void (async () => {
      for (const clip of campaign.clips) {
        for (const path of [clip.start_frame_path, clip.end_frame_path]) {
          const file = await imported.readFrame(path);
          if (canceled) return;
          urls[path] = URL.createObjectURL(file);
        }
      }
      if (!canceled) setPreviews({ ...urls });
    })().catch((err) => { if (!canceled) setError(message(err)); });
    return () => { canceled = true; Object.values(urls).forEach(URL.revokeObjectURL); };
  }, [campaign, imported]);

  async function work(task: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try { await task(); } catch (err) { setError(message(err)); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function withCampaignLock(task: () => Promise<void>) {
    if (!user || !campaign) throw new Error("Sign in and import the prepared campaign ZIP first.");
    if (!navigator.locks) throw new Error("Use a browser with Web Locks support to protect this batch from duplicate submissions.");
    await navigator.locks.request(storageKey(user.id, campaign.fingerprint), { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error("This campaign is being handled in another tab. Check that tab before continuing.");
      await task();
    });
  }

  async function onImport(file: File) {
    await work(async () => {
      const result = await importBatchPackage(file, setProgress);
      setImported(result);
      setSelected(result.campaigns[0].fingerprint);
      setEstimate(null);
      setProgress(`${result.frameCount} approved images verified. ${result.campaigns.length} campaign${result.campaigns.length === 1 ? "" : "s"} ready to prepare.`);
    });
  }

  async function prepare() {
    await work(() => withCampaignLock(async () => {
      if (!user || !campaign || !imported) return;
      let saved = readReceipt(user.id, campaign.fingerprint);
      if (saved && isSubmittedBatch(saved.stage)) throw new Error("This campaign already has a submission receipt. Recover its status before any further action.");
      saved ??= {
        version: 1, userId: user.id, fingerprint: campaign.fingerprint, campaignId: campaign.id, title: campaign.title,
        requestId: crypto.randomUUID(), stage: "sources", uploads: {}, items: [],
        clips: campaign.clips.map((clip) => ({ clipId: clip.clip_id, status: "not submitted" })), updatedAt: new Date().toISOString(),
      };
      saveReceipt(saved);
      let uploaded = 0;
      for (const clip of campaign.clips) {
        for (const path of [clip.start_frame_path, clip.end_frame_path]) {
          setProgress(`Preparing approved images: ${uploaded + 1}/20`);
          if (!saved.uploads[path]) {
            const { data } = await supabase.auth.getSession();
            if (data.session?.user.id !== user.id) throw new Error("The signed-in account changed. Resume using the original account.");
            const url = await uploadRunInputFile(await imported.readFrame(path));
            if (!url.startsWith(`${SUPABASE_URL}/storage/v1/object/public/fuse-assets/${user.id}/`)) throw new Error("The upload did not return an owned FUSE asset reference.");
            saved = saveReceipt({ ...saved, uploads: { ...saved.uploads, [path]: url } });
          }
          uploaded++;
        }
      }
      const items = nativeBatchItems(campaign, saved.uploads);
      const result = await nativeApi<Estimate>(user.id, "/api/generate/batch/prepare", { items });
      if (!result.confirmation_code || !result.confirmation_expires_at || typeof result.estimated_credits !== "number") throw new Error("FUSE did not return a complete batch estimate. No generation was submitted.");
      saveReceipt({ ...saved, items, stage: "prepared" });
      if (activeUserId.current !== user.id) return;
      setEstimate({ fingerprint: campaign.fingerprint, value: result });
      setProgress("All 20 source images are ready. Review the batch estimate below.");
    }));
  }

  async function generate() {
    await work(() => withCampaignLock(async () => {
      if (!user || !campaign || !currentEstimate?.can_run) return;
      if (Date.parse(currentEstimate.confirmation_expires_at) <= Date.now()) throw new Error("The estimate expired. Prepare the batch again to refresh it.");
      const saved = readReceipt(user.id, campaign.fingerprint);
      if (!saved || saved.stage !== "prepared" || saved.items.length !== 10) throw new Error("Prepare this campaign before generating it. Existing submissions cannot be repeated.");
      const history = await nativeApi<History>(user.id, "/api/generations?limit=50");
      if (!Array.isArray(history.generations)) throw new Error("FUSE could not read the generation history. No new render was submitted.");
      const submitting = saveReceipt({ ...saved, stage: "submitting", submittedAt: new Date().toISOString(),
        baselineGenerationIds: history.generations.map((entry) => entry.id) });
      setProgress("Submitting one native batch of 10 clips. Keep this page open.");
      try {
        const result = await nativeApi<StartResult>(user.id, "/api/generate/batch", {
          items: saved.items, confirmation_code: currentEstimate.confirmation_code,
        });
        if (!Array.isArray(result.results)) throw new Error("The batch response was incomplete.");
        const idCounts = new Map<string, number>();
        result.results.forEach((item) => { if (item.generation_id) idCounts.set(item.generation_id, (idCounts.get(item.generation_id) ?? 0) + 1); });
        const clips = saved.clips.map((clip, index) => {
          const matches = result.results.filter((item) => item.index === index);
          const item = matches.length === 1 ? matches[0] : null;
          const generationId = item?.generation_id && idCounts.get(item.generation_id) === 1 ? item.generation_id : undefined;
          return { ...clip, generationId, status: generationId ? item!.status : "unknown", error: item?.error };
        });
        saveReceipt({ ...submitting, clips, stage: clips.every((clip) => clip.generationId) ? "submitted" : "unknown" });
        if (activeUserId.current !== user.id) return;
        setEstimate(null);
        setProgress(`${clips.filter((clip) => clip.generationId).length}/10 generation IDs received. Status will update automatically.`);
        void refreshProfile();
      } catch (err) {
        const latest = readReceipt(saved.userId, saved.fingerprint) ?? submitting;
        saveReceipt({ ...latest, stage: latest.clips.every((clip) => clip.generationId) ? "submitted" : "unknown" });
        throw new Error(`Submission needs status recovery. It will not be sent again. ${message(err)}`);
      }
    }));
  }

  const refreshStatus = useCallback(async (saved: Receipt) => {
    const ids = saved.clips.flatMap((clip) => clip.generationId ? [clip.generationId] : []);
    if (!ids.length) return [];
    const result = await nativeApi<BatchStatus>(saved.userId, "/api/generations/batch-status", { generation_ids: ids });
    if (!Array.isArray(result.generations)) throw new Error("FUSE did not return the batch status.");
    if (activeUserId.current === saved.userId) {
      setOutputs((previous) => ({ ...previous, ...Object.fromEntries(result.generations.map((entry) => [entry.generation_id, entry])) }));
    }
    await withReceiptLock(saved, () => {
      // Read inside the lock so an older poll cannot overwrite another tab's recovered IDs.
      const latest = readReceipt(saved.userId, saved.fingerprint) ?? saved;
      saveReceipt({ ...latest, clips: latest.clips.map((clip) => {
        const generation = result.generations.find((entry) => entry.generation_id === clip.generationId);
        if (!generation || (!pending(clip.status) && pending(generation.status))) return clip;
        return { ...clip, status: generation.status, error: generation.public_failure?.message ?? generation.public_failure?.title ?? generation.error };
      }) });
    });
    return result.generations;
  }, [saveReceipt]);

  useEffect(() => {
    if (!receipt || !hasSubmitted || !receipt.clips.some((clip) => clip.generationId && (pending(clip.status) || !outputs[clip.generationId]))) return;
    const fingerprint = receipt.fingerprint;
    let refreshedOnce = false;
    const poll = async () => {
      if (busyRef.current || pollingRef.current) return;
      const saved = receiptsRef.current[fingerprint];
      if (!saved) return;
      if (refreshedOnce && !saved.clips.some((clip) => clip.generationId && pending(clip.status))) return;
      pollingRef.current = true;
      try { await refreshStatus(saved); refreshedOnce = true; }
      catch (err) { setError(`Status check: ${message(err)} Your generation IDs are retained.`); }
      finally { pollingRef.current = false; }
    };
    void poll();
    const timer = setInterval(() => { void poll(); }, 15_000);
    return () => clearInterval(timer);
    // Receipt updates must not create an immediate polling loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, hasSubmitted, receipt?.clips.map((clip) => clip.generationId).join(","), refreshStatus]);

  async function recover() {
    await work(async () => {
      if (!user || !receipt) return;
      let saved = readReceipt(user.id, receipt.fingerprint) ?? receipt;
      if (!isSubmittedBatch(saved.stage)) return;
      setProgress("Checking the existing generation history. No new renders are being submitted.");
      if (saved.clips.some((clip) => !clip.generationId)) {
        const history = await nativeApi<History>(user.id, "/api/generations?limit=50");
        if (!Array.isArray(history.generations)) throw new Error("FUSE did not return the generation history. Keep this receipt and retry the status check.");
        const baseline = new Set(saved.baselineGenerationIds ?? []);
        const since = Date.parse(saved.submittedAt ?? saved.updatedAt) - 5 * 60_000;
        const candidates = history.generations.filter((entry) => entry.kind === "video" && !baseline.has(entry.id) &&
          Date.parse(entry.createdAt ?? "") >= since && saved.items.some((item) =>
            !entry.promptPreview || item.prompt.startsWith(entry.promptPreview.replace(/…$/, "").trimEnd())));
        const details: Generation[] = [];
        for (const candidate of candidates) {
          details.push(await nativeApi<Generation>(user.id, `/api/generations/${encodeURIComponent(candidate.id)}`));
        }
        saved = await withReceiptLock(saved, () => {
          const latest = readReceipt(saved.userId, saved.fingerprint) ?? saved;
          const matches = matchBatchHistory(latest.items, details, latest.submittedAt ?? "");
          const existingIds = new Set(latest.clips.flatMap((clip) => clip.generationId ? [clip.generationId] : []));
          const clips = latest.clips.map((clip, index) => {
            const matched = matches[index];
            if (clip.generationId || !matched || existingIds.has(matched.generation_id)) return clip;
            existingIds.add(matched.generation_id);
            return { ...clip, generationId: matched.generation_id, status: matched.status, error: undefined };
          });
          return saveReceipt({ ...latest, clips, stage: clips.every((clip) => clip.generationId) ? "submitted" : "unknown" });
        });
      }
      await refreshStatus(saved);
      const unresolved = saved.clips.filter((clip) => !clip.generationId).length;
      setProgress(unresolved
        ? `${unresolved} clip${unresolved === 1 ? "" : "s"} still have an unresolved submission. Keep this receipt; generation remains blocked to prevent duplicate charges.`
        : "All ten generation IDs are linked to the original campaign. Status recovered.");
    });
  }

  function downloadReceipt() {
    if (receipt) downloadBlob(new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" }), `${receipt.campaignId}-batch-receipt.json`);
  }

  async function downloadClips() {
    await work(async () => {
      if (!receipt || readyCount !== 10) return;
      const fresh = await refreshStatus(receipt);
      const zip = new JSZip();
      const manifest: Array<{ clip_id: string; path: string; generation_id: string }> = [];
      for (const [index, clip] of receipt.clips.entries()) {
        const generation = fresh.find((entry) => entry.generation_id === clip.generationId);
        if (generation?.status !== "complete" || !generation.output_url) throw new Error(`${clip.clipId} is not ready to download.`);
        setProgress(`Downloading completed clips: ${index + 1}/10`);
        const response = await fetch(generation.output_url);
        if (!response.ok) throw new Error(`Could not download ${clip.clipId}. Refresh status and retry the download.`);
        const blob = await response.blob();
        if (!blob.size) throw new Error(`The download for ${clip.clipId} was empty.`);
        const path = `clips/${clip.clipId}.mp4`;
        zip.file(path, blob);
        manifest.push({ clip_id: clip.clipId, path, generation_id: clip.generationId! });
      }
      zip.file("downloaded-clips.json", JSON.stringify(manifest, null, 2));
      zip.file("batch-receipt.json", JSON.stringify(readReceipt(receipt.userId, receipt.fingerprint) ?? receipt, null, 2));
      zip.file("README.txt", "These are ten original 4-second silent Seedance 2.5 clips. Use the prepared campaign assembler with downloaded-clips.json to preserve the full interval, retime each clip to 3 seconds, and export the exact 30-second campaign. The clips have not yet been assembled.\n");
      downloadBlob(await zip.generateAsync({ type: "blob", compression: "STORE" }), `${receipt.campaignId}-seedance-clips.zip`);
      setProgress("All ten clips downloaded with their assembly manifest. Ready for the 30-second final edit.");
    });
  }

  const savedOnly = Object.values(receipts).filter((item) => !imported?.campaigns.some((entry) => entry.fingerprint === item.fingerprint));
  const shownClips = campaign?.clips.map((clip) => ({ id: clip.clip_id, clip })) ?? receipt?.clips.map((item) => ({ id: item.clipId, clip: undefined })) ?? [];

  return <SiteShell>
    <PageMeta title="Batch Studio | FUSE" description="Animate approved image pairs in native FUSE batches." path="/app/lab/batch" noindex />
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <Link to="/app/lab/studio" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Generation Studio</Link>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs uppercase tracking-[0.2em] text-cyan-300">FUSE / Batch</p><h1 className="mt-2 text-3xl font-semibold">Animate approved image pairs</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Import your prepared package, choose a campaign, and run its ten clips together. Every shot keeps its own start frame, end frame and motion prompt.</p></div>
        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm"><p>{profile?.name || user?.email || "Sign in to continue"}</p><p className="mt-1 text-xs text-muted-foreground">Seedance 2.5 · 1080p · 9:16 · Silent</p></div>
      </header>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex items-center gap-3"><FolderOpen className="h-6 w-6 text-cyan-300" /><div><h2 className="break-all font-medium">{imported ? imported.name : "Prepared campaign package"}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{imported ? `${imported.frameCount} approved PNGs verified · ${imported.campaigns.length} campaigns` : "Upload the full project ZIP or a single-campaign ZIP. Importing does not start a render."}</p></div></div>
        <input ref={picker} type="file" accept=".zip,application/zip" className="hidden" aria-label="Import prepared campaign ZIP" onChange={(event) => { const file = event.target.files?.[0]; if (file) void onImport(file); event.target.value = ""; }} />
        <Button variant="outline" disabled={busy} onClick={() => picker.current?.click()}><Upload /> Import campaign ZIP</Button>
      </section>

      {(progress || busy) && <p role="status" className="flex items-center gap-2 text-sm text-cyan-200">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{progress}</p>}
      {error && <div role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-4 text-sm text-amber-100">{error}</div>}

      {(imported || Object.keys(receipts).length > 0) && <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-2"><h2 className="mb-3 text-xs uppercase tracking-widest text-muted-foreground">Campaigns</h2>
          {imported?.campaigns.map((entry, index) => <button key={entry.fingerprint} disabled={busy} onClick={() => { setSelected(entry.fingerprint); setError(""); }}
            className={`w-full rounded-xl border p-4 text-left transition-colors ${selected === entry.fingerprint ? "border-cyan-300/40 bg-cyan-300/5" : "border-white/10 hover:bg-white/5"}`}>
            <span className="text-xs text-cyan-200">{String(index + 1).padStart(2, "0")} / {entry.id.toUpperCase()}</span><span className="mt-1 block text-sm font-medium">{entry.title}</span>
            <span className="mt-2 block text-xs text-muted-foreground">{receipts[entry.fingerprint] && isSubmittedBatch(receipts[entry.fingerprint].stage) ? `${receipts[entry.fingerprint].clips.filter((clip) => clip.status === "complete").length}/10 clips ready` : "10 clips · 30-second final edit"}</span>
          </button>)}
          {savedOnly.map((entry) => <button key={entry.fingerprint} disabled={busy} onClick={() => { setSelected(entry.fingerprint); setError(""); }} className={`w-full rounded-xl border p-4 text-left ${selected === entry.fingerprint ? "border-cyan-300/40 bg-cyan-300/5" : "border-white/10"}`}>
            <span className="text-xs text-cyan-200">Saved / {entry.campaignId.toUpperCase()}</span><span className="mt-1 block text-sm">{entry.title}</span><span className="mt-2 block text-xs text-muted-foreground">{entry.stage} · recover existing batch</span>
          </button>)}
        </aside>

        <section className="min-w-0 space-y-5">
          {(campaign || receipt) && <>
            <div className="rounded-2xl border border-white/10 p-5">
              <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-semibold">{campaign?.title ?? receipt?.title}</h2><p className="mt-1 text-sm text-muted-foreground">10 × 4-second source clips → 10 × 3-second edit slots → 30 seconds</p></div>
                {readyCount === 10 && <span className="inline-flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="h-4 w-4" /> All source clips ready</span>}</div>
              {!hasSubmitted && <div className="mt-5 flex flex-wrap items-center gap-3">
                <Button variant="outline" disabled={busy || !campaign || !user} onClick={() => void prepare()}><Film /> {receipt?.stage === "prepared" ? "Refresh batch estimate" : "Prepare 10-clip batch"}</Button>
                {currentEstimate && <><span className="text-sm">Estimate: <strong>{currentEstimate.estimated_credits} credits</strong> · balance {currentEstimate.credit_balance}</span><Button disabled={busy || (!currentEstimate.can_run && !creditAction.insufficient(currentEstimate.estimated_credits))} onClick={() => creditAction.commit(currentEstimate.estimated_credits, () => void generate())}><Play /> {creditAction.insufficient(currentEstimate.estimated_credits) ? "Need" : "Generate 10 clips"} <CreditCost amount={currentEstimate.estimated_credits} insufficient={creditAction.insufficient(currentEstimate.estimated_credits)} /></Button></>}
                {currentEstimate && !currentEstimate.can_run && <p className="w-full text-sm text-amber-200">Your balance is below this batch estimate. <Link className="underline" to="/account">Manage account</Link></p>}
              </div>}
              {hasSubmitted && <div className="mt-5 space-y-3">
                <p className="text-sm">{readyCount}/10 clips ready · {receipt!.clips.filter((clip) => clip.generationId).length}/10 generation IDs recorded</p>
                {receipt!.stage !== "submitted" && <p className="text-sm text-amber-200">Submission recovery is required. This campaign is locked against another generation request.</p>}
                <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => void recover()}><RefreshCw /> Recover / refresh status</Button><Button variant="outline" onClick={downloadReceipt}><Download /> Save receipt</Button><Button disabled={busy || readyCount !== 10} onClick={() => void downloadClips()}><Download /> Download 10 clips + manifest</Button></div>
              </div>}
              {!campaign && !hasSubmitted && <p className="mt-4 text-sm text-muted-foreground">Import the same package to continue preparing this campaign.</p>}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{shownClips.map(({ id, clip }, index) => {
              const saved = receipt?.clips.find((entry) => entry.clipId === id);
              const output = saved?.generationId ? outputs[saved.generationId] : undefined;
              return <article key={id} className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                {clip && <div className="grid grid-cols-2 gap-px bg-white/10">{[["Start", clip.start_frame_path], ["End", clip.end_frame_path]].map(([label, path]) => <div key={path} className="relative aspect-[9/13] bg-zinc-950">
                  {previews[path] && <img src={previews[path]} alt={`${id} ${label.toLowerCase()} frame`} className="h-full w-full object-contain" loading="lazy" />}
                  <span className="absolute bottom-2 left-2 rounded bg-black/80 px-2 py-1 text-[10px] uppercase tracking-wider text-white">{label}</span></div>)}</div>}
                <div className="space-y-2 p-3"><div className="flex items-center justify-between gap-2"><h3 className="font-mono text-xs uppercase">{String(index + 1).padStart(2, "0")} · {id}</h3><span className="text-xs text-cyan-200">{saved?.status ?? "Ready"}</span></div>
                  {clip && <><p className="line-clamp-2 text-xs text-muted-foreground">{clip.room_override}</p><details className="text-xs text-muted-foreground"><summary className="cursor-pointer py-1">Prepared motion prompt</summary><p className="mt-2 whitespace-pre-wrap leading-relaxed">{clip.generation_prompt}</p></details></>}
                  {saved?.generationId && <p className="break-all font-mono text-[10px] text-muted-foreground" title="Generation ID">{saved.generationId}</p>}
                  {saved?.error && <p className="text-xs text-amber-200">{saved.error}</p>}
                  {output?.status === "complete" && output.output_url && <a href={output.output_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-cyan-200 underline"><Play className="h-3 w-3" /> Preview generated clip</a>}
                </div>
              </article>;
            })}</div>
          </>}
        </section>
      </div>}
    </main>
  </SiteShell>;
}
