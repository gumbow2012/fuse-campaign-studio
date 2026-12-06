import { describe, expect, it } from "vitest";
import { applyVoteToggle } from "./roadmap";
import { rankLeaderboard } from "./leaderboard";

describe("roadmap vote toggle", () => {
  it("adds exactly one vote, then removes it", () => {
    const a = applyVoteToggle({ x: 4 }, new Set(), "x");
    expect(a.counts.x).toBe(5);
    expect(a.mine.has("x")).toBe(true);
    const b = applyVoteToggle(a.counts, a.mine, "x");
    expect(b.counts.x).toBe(4);
    expect(b.mine.has("x")).toBe(false);
  });
});

describe("leaderboard", () => {
  it("ranks featured creators first and carries no private fields", () => {
    const rows = rankLeaderboard([
      { id: "1", name: "A", creator: { handle: "a", displayName: "A", verificationStatus: "creator" }, earnings: 999 } as never,
      { id: "2", name: "B", creator: { handle: "b", displayName: "B", verificationStatus: "featured" } },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["2", "1"]);
    expect(Object.keys(rows[0]).sort()).toEqual(["badge", "creatorHandle", "creatorName", "id", "name", "rank", "slug"]);
  });
});
