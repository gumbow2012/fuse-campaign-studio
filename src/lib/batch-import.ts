import JSZip from "jszip";

export type BatchFrame = { sid: string; path: string; bytes: number; sha256: string };
export type BatchClip = {
  order: number;
  campaign_order: number;
  level: string;
  campaign_title: string;
  shot: number;
  clip_id: string;
  start_frame_id: string;
  end_frame_id: string;
  start_frame_path: string;
  end_frame_path: string;
  generation_prompt: string;
  room_override: string;
  requested_model: string;
  render_duration_s: number;
  retime_to_s: number;
  campaign_duration_s: number;
  aspect_ratio: string;
  audio: { generate_audio: boolean };
};
export type BatchCampaign = { id: string; title: string; fingerprint: string; clips: BatchClip[] };
export type BatchPackage = {
  name: string;
  campaigns: BatchCampaign[];
  frameCount: number;
  readFrame: (path: string) => Promise<File>;
};
export type NativeBatchItem = {
  kind: "video";
  prompt: string;
  model: "seedance-2.5";
  duration: 4;
  aspect_ratio: "9:16";
  start_image_url: string;
  end_image_url: string;
  resolution: "1080p";
  generate_audio: false;
};

// The existing upload helper does not re-encode images at or below this limit.
const MAX_FRAME_BYTES = 9 * 1024 * 1024;
const safePath = (path: unknown): path is string =>
  typeof path === "string" && path.length < 300 && !path.startsWith("/") &&
  !path.includes("\\") && !path.split("/").some((part) => part === ".." || part === "." || part === "");
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const safeId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9_.-]{0,79}$/i.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Validate the complete queue before any source upload or generation request. */
export function parseBatchMetadata(rawQueue: unknown, rawFrames: unknown) {
  if (!Array.isArray(rawQueue) || !rawQueue.length || rawQueue.length > 100) throw new Error("The queue must contain 1–100 clips.");
  if (!Array.isArray(rawFrames) || rawFrames.length !== rawQueue.length * 2) throw new Error("The package must contain exactly two approved frames per clip.");
  const frames = new Map<string, BatchFrame>();
  const frameIds = new Set<string>();
  for (const value of rawFrames) {
    if (!record(value) || !nonempty(value.sid) || !safePath(value.path) ||
      !value.path.endsWith(".png") || !Number.isInteger(value.bytes) || Number(value.bytes) < 8 ||
      Number(value.bytes) > MAX_FRAME_BYTES || typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(value.sha256)) {
      throw new Error("Every approved PNG needs a relative path, byte count and SHA-256 fingerprint (maximum 9 MB).");
    }
    if (frames.has(value.path) || frameIds.has(value.sid)) throw new Error("The approved frame manifest contains duplicates.");
    frames.set(value.path, value as BatchFrame);
    frameIds.add(value.sid);
  }
  const clipIds = new Set<string>();
  const usedPaths = new Set<string>();
  const clips: BatchClip[] = rawQueue.map((value) => {
    if (!record(value) || !safeId(value.clip_id) || !safeId(value.level) ||
      !nonempty(value.campaign_title) || !nonempty(value.generation_prompt) || value.generation_prompt.length > 2500 ||
      !Number.isInteger(value.order) || !Number.isInteger(value.campaign_order) || !Number.isInteger(value.shot) ||
      !safePath(value.start_frame_path) || !safePath(value.end_frame_path) || !nonempty(value.room_override)) {
      throw new Error("Each clip needs safe IDs, its prepared motion prompt (up to 2,500 characters), scene, campaign order and both approved frame paths.");
    }
    if (String(value.requested_model).toLowerCase().replace(/[ -]/g, "") !== "seedance2.5" ||
      value.render_duration_s !== 4 || value.retime_to_s !== 3 || value.campaign_duration_s !== 30 ||
      value.aspect_ratio !== "9:16" || !record(value.audio) || value.audio.generate_audio !== false) {
      throw new Error("This batch requires Seedance 2.5, 4-second silent 9:16 clips, and 3-second edit slots in a 30-second campaign.");
    }
    if (clipIds.has(value.clip_id)) throw new Error("The queue contains duplicate clip IDs.");
    clipIds.add(value.clip_id);
    for (const [pathKey, idKey] of [["start_frame_path", "start_frame_id"], ["end_frame_path", "end_frame_id"]]) {
      const path = value[pathKey] as string;
      if (!frames.has(path) || frames.get(path)!.sid !== value[idKey] || usedPaths.has(path)) {
        throw new Error("Every approved frame must appear once, with its original matching frame ID.");
      }
      usedPaths.add(path);
    }
    return value as BatchClip;
  });
  const groups = new Map<string, BatchClip[]>();
  for (const clip of clips.sort((a, b) => a.campaign_order - b.campaign_order || a.shot - b.shot)) {
    groups.set(clip.level, [...(groups.get(clip.level) ?? []), clip]);
  }
  const campaignOrders = new Set<number>();
  for (const group of groups.values()) {
    if (group.length !== 10 || group.some((clip, index) => clip.shot !== index + 1 ||
      clip.campaign_title !== group[0].campaign_title || clip.campaign_order !== group[0].campaign_order)) {
      throw new Error("Each campaign must contain its ten ordered shots (1–10) in one native batch.");
    }
    if (campaignOrders.has(group[0].campaign_order)) throw new Error("Campaign order values must be unique.");
    campaignOrders.add(group[0].campaign_order);
  }
  return { frames, groups };
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
}

export async function importBatchPackage(file: File, progress: (message: string) => void): Promise<BatchPackage> {
  if (file.size > 600 * 1024 * 1024) throw new Error("Import a campaign ZIP smaller than 600 MB.");
  progress("Reading campaign package…");
  const archive = await JSZip.loadAsync(await file.arrayBuffer());
  const queuePaths = Object.keys(archive.files).filter((path) => path.split("/").at(-1) === "fuse-video-batch-queue.json");
  if (queuePaths.length !== 1) throw new Error("Choose the prepared ZIP containing one fuse-video-batch-queue.json.");
  const queuePath = queuePaths[0];
  const root = queuePath.slice(0, -"fuse-video-batch-queue.json".length);
  const getEntry = (path: string) => {
    const entry = archive.file(root + path);
    if (!entry || !safePath(root + path) || (entry.unsafeOriginalName && entry.unsafeOriginalName !== root + path)) throw new Error(`Missing or unsafe package file: ${path}`);
    return entry;
  };
  const { frames, groups } = parseBatchMetadata(
    JSON.parse(await getEntry("fuse-video-batch-queue.json").async("string")),
    JSON.parse(await getEntry("chatgpt-frames.json").async("string")),
  );
  let checked = 0;
  for (const frame of frames.values()) {
    const bytes = await getEntry(frame.path).async("arraybuffer");
    const signature = new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength));
    if (bytes.byteLength !== frame.bytes || [137, 80, 78, 71, 13, 10, 26, 10].some((value, i) => signature[i] !== value) ||
      await digest(bytes) !== frame.sha256.toLowerCase()) throw new Error(`Approved frame verification failed: ${frame.sid}`);
    progress(`Verified approved images: ${++checked}/${frames.size}`);
  }
  const campaigns: BatchCampaign[] = [];
  for (const [id, clips] of groups) {
    const fingerprint = await digest(new TextEncoder().encode(JSON.stringify(clips.map((clip) => [
      clip.clip_id, clip.generation_prompt, frames.get(clip.start_frame_path)!.sha256.toLowerCase(),
      frames.get(clip.end_frame_path)!.sha256.toLowerCase(), "seedance-2.5", 4, "9:16", "1080p", false,
    ]))).buffer);
    campaigns.push({ id, title: clips[0].campaign_title, fingerprint, clips });
  }
  return {
    name: file.name, campaigns, frameCount: frames.size,
    readFrame: async (path) => {
      const frame = frames.get(path);
      if (!frame) throw new Error("This image is not in the approved manifest.");
      return new File([await getEntry(path).async("arraybuffer")], path.split("/").at(-1)!, { type: "image/png" });
    },
  };
}

export function nativeBatchItems(campaign: BatchCampaign, uploads: Record<string, string>): NativeBatchItem[] {
  if (campaign.clips.length !== 10) throw new Error("A campaign needs exactly ten clips.");
  return campaign.clips.map((clip) => {
    const start = uploads[clip.start_frame_path];
    const end = uploads[clip.end_frame_path];
    if (!start || !end || start === end) throw new Error(`${clip.clip_id} is missing one of its two approved frames.`);
    return { kind: "video", prompt: clip.generation_prompt, model: "seedance-2.5", duration: 4,
      aspect_ratio: "9:16", start_image_url: start, end_image_url: end, resolution: "1080p", generate_audio: false };
  });
}

export type BatchHistoryCandidate = {
  generation_id: string;
  prompt: string;
  status: string;
  kind?: string;
  created_at?: string | null;
  input_settings?: {
    model: string;
    start_image_url: string;
    end_image_url: string;
    duration: number;
    resolution: string;
    aspect_ratio: string;
    generate_audio: boolean;
  } | null;
};
/** A missing or ambiguous match stays unresolved; it never authorizes a new charge. */
export function matchBatchHistory(items: NativeBatchItem[], candidates: BatchHistoryCandidate[], submittedAt: string) {
  const submittedTime = Date.parse(submittedAt);
  const idCounts = new Map<string, number>();
  for (const candidate of candidates) idCounts.set(candidate.generation_id, (idCounts.get(candidate.generation_id) ?? 0) + 1);
  return items.map((item) => {
    if (!Number.isFinite(submittedTime)) return null;
    if (items.filter((other) => other.prompt.trim() === item.prompt.trim()).length !== 1) return null;
    const matches = candidates.filter((candidate) => {
      const settings = candidate.input_settings;
      const created = Date.parse(candidate.created_at ?? "");
      return !!candidate.generation_id && idCounts.get(candidate.generation_id) === 1 && candidate.kind === "video" &&
        candidate.prompt?.trim() === item.prompt.trim() && Number.isFinite(created) && created >= submittedTime - 5 * 60_000 &&
        !!settings && settings.model === item.model && settings.start_image_url === item.start_image_url &&
        settings.end_image_url === item.end_image_url && settings.duration === item.duration &&
        settings.resolution === item.resolution && settings.aspect_ratio === item.aspect_ratio && settings.generate_audio === item.generate_audio;
    });
    return matches.length === 1 ? matches[0] : null;
  });
}

export function isSubmittedBatch(stage: string) {
  return ["submitting", "unknown", "submitted"].includes(stage);
}
