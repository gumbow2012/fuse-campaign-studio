import { beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/integrations/supabase/client";
import { loadCreatorDashboard } from "./creatorDashboard";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

beforeEach(() => vi.mocked(supabase.functions.invoke).mockReset());

describe("own portfolio reader", () => {
  it("keeps the existing authenticated own-mode request without a caller-supplied owner", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { templates: [], publishedCount: 0 }, error: null });
    const result = await loadCreatorDashboard("current-user", { throwOnError: true });
    expect(supabase.functions.invoke).toHaveBeenCalledWith("creator-portfolio", { body: { mode: "own" } });
    expect(result.templates).toEqual([]);
  });
  it("distinguishes a failed own-mode request from a verified empty portfolio", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { error: "Denied" }, error: null });
    await expect(loadCreatorDashboard("current-user", { throwOnError: true })).rejects.toThrow("Denied");
  });
  it("does not accept an incomplete portfolio response as a verified empty portfolio", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: {}, error: null });
    await expect(loadCreatorDashboard("current-user", { throwOnError: true })).rejects.toThrow();
  });
  it("preserves the existing fallback for other dashboard callers", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { error: "Denied" }, error: null });
    expect((await loadCreatorDashboard("current-user")).templates).toEqual([]);
  });
});