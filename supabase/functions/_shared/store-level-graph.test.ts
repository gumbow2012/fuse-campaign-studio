import { describe, expect, it } from "vitest";
import {
  buildStoreLevelGraph, clipId, isStoreLevelGraph, stillId, storeLevelInputs,
  STORE_LEVEL_IDS, STORE_LEVEL_SLUG, STORE_LEVEL_VERSION,
  storeLevelRunInputs,
} from "./store-level-graph";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const graph = () => buildStoreLevelGraph(A, B);

describe("store level graph", () => {
  it("is 3 inputs + the per-brand avatar + 20 stills + 10 clips", () => {
    const { nodes } = graph();
    const byType = nodes.reduce<Record<string, number>>((acc, n) => {
      const t = String((n as { node_type: string }).node_type);
      acc[t] = (acc[t] ?? 0) + 1;
      return acc;
    }, {});
    expect(byType).toEqual({ user_input: 3, image_gen: 21, video_gen: 10 });
  });

  it("gives every node a unique id on one version", () => {
    const { nodes, edges, version } = graph();
    const ids = [...nodes, ...edges].map((n) => (n as { id: string }).id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const n of nodes) expect((n as { version_id: string }).version_id).toBe(version.id);
    expect(version.id).toBe(STORE_LEVEL_VERSION);
  });

  it("ships as an unreviewed, inactive, admin-only draft", () => {
    const { template, version } = graph();
    expect(version.is_active).toBe(false);
    expect(version.review_status).toBe("Unreviewed");
    expect(template.visibility).toBe("admins");
    // Without a slug neither MCP run tool can address the template at all.
    expect(template.slug).toBe(STORE_LEVEL_SLUG);
  });

  /**
   * The locked sheet feeds the avatar, and the AVATAR anchors the stills. The locked one
   * is a stock man in blank clothes; pointing the stills at it is how the brand's own
   * garments went missing from the wide frames.
   */
  it("anchors the per-brand avatar on all 20 stills, and the locked sheet only on the avatar", () => {
    const { edges } = graph();
    const fromCharacter = edges.filter((e) => (e as { source_node_id: string }).source_node_id === STORE_LEVEL_IDS.character);
    expect(fromCharacter.map((e) => (e as any).target_node_id)).toEqual([STORE_LEVEL_IDS.avatar]);

    const fromAvatar = edges.filter((e) => (e as { source_node_id: string }).source_node_id === STORE_LEVEL_IDS.avatar);
    expect(fromAvatar).toHaveLength(20);
    for (const e of fromAvatar) {
      expect((e as { mapping_logic: { target_param: string } }).mapping_logic.target_param).toBe("image_1");
    }
  });

  it("feeds each clip its own start and end frame", () => {
    const { edges } = graph();
    for (let shot = 1; shot <= 10; shot++) {
      const into = edges.filter((e) => (e as { target_node_id: string }).target_node_id === clipId(shot));
      expect(into.map((e) => [(e as any).source_node_id, (e as any).mapping_logic.target_param])).toEqual([
        [stillId(shot, "a"), "start_frame_image"],
        [stillId(shot, "b"), "end_frame_image"],
      ]);
    }
  });

  it("keeps the end frame in the same room as its start frame", () => {
    const { edges } = graph();
    const pairing = edges.find((e) =>
      (e as any).source_node_id === stillId(3, "a") && (e as any).target_node_id === stillId(3, "b"));
    expect(pairing).toBeDefined();
  });

  it("animates on Kling, never Seedance", () => {
    const { nodes } = graph();
    const clips = nodes.filter((n) => (n as any).node_type === "video_gen");
    for (const clip of clips) {
      expect((clip as any).prompt_config.video_model).toBe("kling-3.0-pro");
      expect((clip as any).prompt_config.generate_audio).toBe(false);
    }
  });

  it("exposes the clips and hides the stills", () => {
    const { nodes } = graph();
    for (const n of nodes) {
      const cfg = (n as any).prompt_config ?? {};
      if ((n as any).node_type === "video_gen") expect(cfg.output_exposed).toBe(true);
      if ((n as any).node_type === "image_gen") expect(cfg.output_exposed).toBe(false);
    }
  });

  it("refuses to build without saved anchor assets", () => {
    expect(() => buildStoreLevelGraph("not-a-uuid", B)).toThrow(/character sheet and logo/);
  });

  it("recognises its own graph", () => {
    expect(isStoreLevelGraph(graph().nodes as any)).toBe(true);
    expect(isStoreLevelGraph([{ id: "x", node_type: "user_input" }])).toBe(false);
  });
});

describe("store level inputs", () => {
  const nodes = graph().nodes as any;

  it("accepts a bare domain and normalises it", () => {
    expect(storeLevelInputs(nodes, { website: "beisbolmxshop.com" })?.website).toBe("https://beisbolmxshop.com/");
  });

  it("rejects a URL carrying credentials or a port", () => {
    expect(() => storeLevelInputs(nodes, { website: "https://a:b@shop.com" })).toThrow(/without credentials/);
    expect(() => storeLevelInputs(nodes, { website: "https://shop.com:8080" })).toThrow(/without credentials/);
  });

  it("rejects a missing or unusable link", () => {
    expect(() => storeLevelInputs(nodes, {})).toThrow();
    expect(() => storeLevelInputs(nodes, { website: "javascript:alert(1)" })).toThrow();
  });
});

describe("run inputs override the seeded placeholders", () => {
  const context = { logo: "system/jobs/abc/store-level/logo.png" } as never;

  it("keys the imported logo by the logo node id", () => {
    // The executor prefers job input over default_asset_id, and it looks the
    // override up by node id. Keyed anywhere else it silently does nothing.
    expect(storeLevelRunInputs(context)[STORE_LEVEL_IDS.logo])
      .toBe("system/jobs/abc/store-level/logo.png");
  });

  it("leaves the locked character sheet on its seeded asset", () => {
    // The anchor is a FUSE fixture, not something a run imports: it must keep
    // coming from the node's default_asset_id.
    expect(storeLevelRunInputs(context)).not.toHaveProperty(STORE_LEVEL_IDS.character);
    expect(storeLevelRunInputs(context)).not.toHaveProperty(STORE_LEVEL_IDS.avatar);
  });
});
