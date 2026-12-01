import { File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import {
  importBatchPackage, isSubmittedBatch, matchBatchHistory, nativeBatchItems, parseBatchMetadata,
  type BatchCampaign, type BatchClip, type BatchFrame, type BatchHistoryCandidate,
} from "./batch-import";

beforeAll(() => { vi.stubGlobal("crypto", webcrypto); vi.stubGlobal("File", NodeFile); });
afterAll(() => { vi.unstubAllGlobals(); });

// A real, tiny PNG keeps these tests independent of the customer's approved assets.
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6S0AAAAASUVORK5CYII=", "base64"));
const sha = async (bytes: Uint8Array) => Buffer.from(await webcrypto.subtle.digest("SHA-256", bytes)).toString("hex");

function fixture(level = "lv02", campaignOrder = 1) {
  const frames: BatchFrame[] = [];
  const queue: BatchClip[] = Array.from({ length: 10 }, (_, index) => {
    const id = `${level}-${String(index + 1).padStart(2, "0")}`;
    for (const side of ["a", "b"]) frames.push({ sid: id + side, path: `frames/${level}/${id}${side}.png`, bytes: png.byteLength, sha256: "a".repeat(64) });
    return {
      order: (campaignOrder - 1) * 10 + index + 1, campaign_order: campaignOrder, level, campaign_title: `Campaign ${level}`, shot: index + 1,
      clip_id: id, start_frame_id: id + "a", end_frame_id: id + "b", start_frame_path: `frames/${level}/${id}a.png`,
      end_frame_path: `frames/${level}/${id}b.png`, generation_prompt: `Exact approved motion for ${id}; preserve the product.`,
      room_override: `Distinct scene ${index + 1}`, requested_model: "Seedance 2.5", render_duration_s: 4,
      retime_to_s: 3, campaign_duration_s: 30, aspect_ratio: "9:16", audio: { generate_audio: false },
    };
  });
  return { frames, queue };
}

async function zipFixture(parts: ReturnType<typeof fixture>[], change?: "pixels" | "unsafe-path" | "missing-frame") {
  const zip = new JSZip();
  const root = "Prepared-Campaigns/";
  const hash = await sha(png);
  const frames = parts.flatMap((part) => part.frames.map((frame) => ({ ...frame, sha256: hash })));
  zip.file(root + "chatgpt-frames.json", JSON.stringify(frames));
  zip.file(root + "fuse-video-batch-queue.json", JSON.stringify(parts.flatMap((part) => part.queue)));
  frames.forEach((frame, index) => {
    if (index === 0 && change === "missing-frame") return;
    const bytes = png.slice();
    if (index === 0 && change === "pixels") bytes[bytes.length - 5] ^= 1;
    const path = root + (index === 0 && change === "unsafe-path" ? "extra/../" : "") + frame.path;
    zip.file(path, bytes);
  });
  return new File([await zip.generateAsync({ type: "arraybuffer" })], "campaign.zip", { type: "application/zip" });
}

describe("approved batch import", () => {
  it("preserves prepared campaign order, shot order and the complete motion prompt", () => {
    const first = fixture();
    const second = fixture("lv09", 2);
    const parsed = parseBatchMetadata([...second.queue].reverse().concat([...first.queue].reverse()), [...first.frames, ...second.frames]);
    expect([...parsed.groups.keys()]).toEqual(["lv02", "lv09"]);
    expect(parsed.groups.get("lv02")?.map((clip) => clip.shot)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(parsed.groups.get("lv02")?.[0].generation_prompt).toBe(first.queue[0].generation_prompt);
  });

  it("rejects a missing B frame or a mismatched approved frame identity", () => {
    const { queue, frames } = fixture();
    expect(() => parseBatchMetadata([{ ...queue[0], end_frame_path: undefined }, ...queue.slice(1)], frames)).toThrow();
    expect(() => parseBatchMetadata([{ ...queue[0], end_frame_id: queue[1].end_frame_id }, ...queue.slice(1)], frames)).toThrow();
  });

  it("rejects reused frames, changed render settings and images that would be re-encoded", () => {
    const { queue, frames } = fixture();
    expect(() => parseBatchMetadata([{ ...queue[0], end_frame_id: queue[0].start_frame_id, end_frame_path: queue[0].start_frame_path }, ...queue.slice(1)], frames)).toThrow();
    for (const delta of [
      { audio: { generate_audio: true } }, { render_duration_s: 3 }, { retime_to_s: 4 },
      { campaign_duration_s: 20 }, { aspect_ratio: "16:9" }, { requested_model: "Kling 3" },
    ]) expect(() => parseBatchMetadata([{ ...queue[0], ...delta }, ...queue.slice(1)], frames)).toThrow();
    expect(() => parseBatchMetadata(queue, [{ ...frames[0], bytes: 10 * 1024 * 1024 }, ...frames.slice(1)])).toThrow();
  });

  it("rejects incomplete campaigns, duplicate shot identities and unsafe manifest paths", () => {
    const { queue, frames } = fixture();
    expect(() => parseBatchMetadata(queue.slice(0, 9), frames.slice(0, 18))).toThrow();
    expect(() => parseBatchMetadata([{ ...queue[0], clip_id: queue[1].clip_id }, ...queue.slice(1)], frames)).toThrow();
    expect(() => parseBatchMetadata([{ ...queue[0], clip_id: "../outside" }, ...queue.slice(1)], frames)).toThrow();
    expect(() => parseBatchMetadata([{ ...queue[0], generation_prompt: "x".repeat(2501) }, ...queue.slice(1)], frames)).toThrow();
    expect(() => parseBatchMetadata(queue, [{ ...frames[0], path: "../outside.png" }, ...frames.slice(1)])).toThrow();
  });

  it("detects changed image bytes, missing archive images and sanitized traversal entries before upload", async () => {
    for (const change of ["pixels", "missing-frame", "unsafe-path"] as const) {
      await expect(importBatchPackage(await zipFixture([fixture()], change), () => {})).rejects.toThrow();
    }
  });

  it("keeps the same receipt identity and original bytes in full and single-campaign ZIPs", async () => {
    const first = fixture();
    const full = await importBatchPackage(await zipFixture([first, fixture("lv09", 2)]), () => {});
    const single = await importBatchPackage(await zipFixture([first]), () => {});
    expect(full.frameCount).toBe(40);
    expect(single.frameCount).toBe(20);
    expect(full.campaigns[0].fingerprint).toBe(single.campaigns[0].fingerprint);
    const file = await single.readFrame(first.queue[0].end_frame_path);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(png);
    expect(file.type).toBe("image/png");
  });
});

describe("native batch submission and conservative recovery", () => {
  const { queue } = fixture();
  const campaign: BatchCampaign = { id: "lv02", title: "Campaign", fingerprint: "fingerprint", clips: queue };
  const uploads = Object.fromEntries(queue.flatMap((clip) => [[clip.start_frame_path, `https://owned/${clip.start_frame_id}`], [clip.end_frame_path, `https://owned/${clip.end_frame_id}`]]));
  const submittedAt = "2026-12-01T12:00:00.000Z";
  const candidate = (index: number, generationId = `generation-${index}`): BatchHistoryCandidate => {
    const item = nativeBatchItems(campaign, uploads)[index];
    return {
      generation_id: generationId, kind: "video", prompt: item.prompt, status: "running", created_at: "2026-12-01T12:00:01.000Z",
      input_settings: { model: item.model, start_image_url: item.start_image_url, end_image_url: item.end_image_url,
        duration: item.duration, resolution: item.resolution, aspect_ratio: item.aspect_ratio, generate_audio: item.generate_audio },
    };
  };

  it("sends explicit A/B anchors, the unchanged prompt and all approved render settings", () => {
    const items = nativeBatchItems(campaign, uploads);
    expect(items).toHaveLength(10);
    expect(items[0]).toEqual({ kind: "video", prompt: queue[0].generation_prompt, model: "seedance-2.5", duration: 4,
      aspect_ratio: "9:16", resolution: "1080p", generate_audio: false,
      start_image_url: uploads[queue[0].start_frame_path], end_image_url: uploads[queue[0].end_frame_path] });
    expect(items[0]).not.toHaveProperty("reference_image_urls");
    const withoutB = { ...uploads };
    delete withoutB[queue[0].end_frame_path];
    expect(() => nativeBatchItems(campaign, withoutB)).toThrow();
    expect(() => nativeBatchItems(campaign, { ...uploads, [queue[0].end_frame_path]: uploads[queue[0].start_frame_path] })).toThrow();
  });

  it("binds a unique exact generation and leaves ambiguous prompts or generation IDs unresolved", () => {
    const items = nativeBatchItems(campaign, uploads);
    const matches = matchBatchHistory(items, [candidate(0), candidate(1, "duplicate-a"), candidate(1, "duplicate-b")], submittedAt);
    expect(matches[0]?.generation_id).toBe("generation-0");
    expect(matches.slice(1)).toEqual(Array(9).fill(null));
    expect(matchBatchHistory([items[0], items[0]], [candidate(0)], submittedAt)).toEqual([null, null]);
    expect(matchBatchHistory(items.slice(0, 2), [candidate(0, "same-id"), candidate(1, "same-id")], submittedAt)).toEqual([null, null]);
  });

  it("rejects missing metadata and any changed source, model or output setting", () => {
    const item = nativeBatchItems(campaign, uploads)[0];
    const good = candidate(0);
    expect(matchBatchHistory([item], [{ ...good, input_settings: null }], submittedAt)).toEqual([null]);
    for (const delta of [
      { model: "seedance-2.0" }, { start_image_url: "https://owned/another-a" }, { end_image_url: "https://owned/another-b" },
      { duration: 8 }, { resolution: "720p" }, { aspect_ratio: "16:9" }, { generate_audio: true },
    ]) expect(matchBatchHistory([item], [{ ...good, input_settings: { ...good.input_settings!, ...delta } }], submittedAt)).toEqual([null]);
  });

  it("requires full video identity and a valid recent creation time", () => {
    const item = nativeBatchItems(campaign, uploads)[0];
    const good = candidate(0);
    for (const delta of [
      { kind: "image" }, { prompt: good.prompt.slice(0, 20) }, { generation_id: "" },
      { created_at: null }, { created_at: "not-a-date" }, { created_at: "2026-12-01T11:54:59.999Z" },
    ]) expect(matchBatchHistory([item], [{ ...good, ...delta }], submittedAt)).toEqual([null]);
    expect(matchBatchHistory([item], [good], "not-a-date")).toEqual([null]);
  });

  it("blocks uncertain and already submitted campaigns from another generation request", () => {
    expect(["submitting", "unknown", "submitted"].map(isSubmittedBatch)).toEqual([true, true, true]);
    expect(["sources", "prepared"].map(isSubmittedBatch)).toEqual([false, false]);
  });
});
