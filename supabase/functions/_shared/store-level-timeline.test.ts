import { describe, expect, it } from "vitest";
import { storeLevelTimeline } from "./store-level-timeline.ts";
import { STORE_LEVEL_FPS, STORE_LEVEL_TOTAL_FRAMES, storeLevelEdl } from "./store-level-shots.ts";
import { clipId } from "./store-level-graph.ts";

describe("Store Level: the timeline a customer actually gets", () => {
  it("cuts the reel to 20.0s, not the 50s of raw clips", () => {
    const total = storeLevelTimeline().reduce((ms, r) => ms + r.trimEndMs, 0);
    expect(total).toBe(20_000);
    // The untrimmed seed is what shipped before; it must not be what we produce.
    expect(total).not.toBe(10 * 5_000);
  });

  it("covers all ten clips, in shot order, addressed by real node id", () => {
    const rows = storeLevelTimeline();
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rows.map((r) => r.nodeId)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((shot) => clipId(shot)),
    );
    // Shot 10's id is the one hand-rolled parsers keep getting wrong.
    expect(rows[9].nodeId.endsWith("e57100")).toBe(true);
    expect(new Set(rows.map((r) => r.nodeId)).size).toBe(10);
  });

  it("matches the EDL frame-for-frame, so the cut equals the spec", () => {
    const edl = storeLevelEdl();
    storeLevelTimeline().forEach((row, i) => {
      expect(row.trimEndMs).toBe(edl[i].minSourceMs);
      expect(Math.round((row.trimEndMs / 1000) * STORE_LEVEL_FPS)).toBe(edl[i].frames);
    });
    const frames = storeLevelTimeline()
      .reduce((n, r) => n + Math.round((r.trimEndMs / 1000) * STORE_LEVEL_FPS), 0);
    expect(frames).toBe(STORE_LEVEL_TOTAL_FRAMES);
  });

  it("never asks for more than a 5s clip holds", () => {
    for (const row of storeLevelTimeline()) {
      expect(row.trimEndMs).toBeGreaterThan(0);
      expect(row.trimEndMs).toBeLessThanOrEqual(5_000);
    }
  });
});
