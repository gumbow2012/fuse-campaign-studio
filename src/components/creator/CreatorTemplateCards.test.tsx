import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CreatorTemplateCards from "./CreatorTemplateCards";
import { loadCreatorAnalytics, loadCreatorDashboard } from "@/services/creatorDashboard";

vi.mock("@/services/creatorDashboard", () => ({
  loadCreatorDashboard: vi.fn(), loadCreatorAnalytics: vi.fn(),
}));

const portfolio = {
  templates: [{ id: "mine", name: "Hat Film", description: null, preview_url: null, created_at: null, updated_at: null, review_status: "approved" }],
  publishedCount: 1, reviewBuckets: { draft: 0, submitted: 0, approved: 1, rejected: 0 },
  reviewStatusTracked: true, creditsEarned: 0,
};
const analytics = {
  totalRuns: 42, runsLast30d: 10, runsLast7d: 2, successfulRuns: 38, failedRuns: 4,
  successRate: 38 / 42, templateCount: 1, daily: [],
  perTemplate: [{ template_id: "mine", name: "Hat Film", runs: 42, successfulRuns: 38, lastRunAt: "2026-12-05T12:00:00Z" }],
};

beforeEach(() => {
  vi.mocked(loadCreatorDashboard).mockReset().mockResolvedValue(portfolio);
  vi.mocked(loadCreatorAnalytics).mockReset().mockResolvedValue(analytics);
});
afterEach(cleanup);

describe("creator template reads", () => {
  it("renders existing owner-only counts", async () => {
    render(<CreatorTemplateCards userId="creator-a" />);
    expect(await screen.findByText("42")).toBeInTheDocument();
    expect(screen.getByText("38")).toBeInTheDocument();
    expect(loadCreatorDashboard).toHaveBeenCalledWith("creator-a", { throwOnError: true });
  });
  it("does not render metrics when the owned portfolio is empty", async () => {
    vi.mocked(loadCreatorDashboard).mockResolvedValue({ ...portfolio, templates: [], publishedCount: 0 });
    render(<CreatorTemplateCards userId="creator-a" />);
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.queryByText("42")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("definition")).toHaveLength(0);
  });
  it("keeps usage unavailable instead of showing zero after a failed read", async () => {
    vi.mocked(loadCreatorAnalytics).mockRejectedValue(new Error("Unavailable"));
    render(<CreatorTemplateCards userId="creator-a" />);
    await screen.findByRole("button");
    expect(screen.queryAllByRole("definition")).toHaveLength(0);
  });
  it("shows a failed portfolio read rather than claiming an empty portfolio", async () => {
    vi.mocked(loadCreatorDashboard).mockRejectedValue(new Error("Unavailable"));
    render(<CreatorTemplateCards userId="creator-a" />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
  it("clears old numbers when accounts change and rejects stale reads", async () => {
    let finishOld: ((value: typeof portfolio) => void) | undefined;
    vi.mocked(loadCreatorDashboard).mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    const view = render(<CreatorTemplateCards userId="creator-a" />);
    vi.mocked(loadCreatorDashboard).mockResolvedValue({ ...portfolio, templates: [], publishedCount: 0 });
    view.rerender(<CreatorTemplateCards userId="creator-b" />);
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    await act(async () => { finishOld?.(portfolio); });
    expect(screen.queryByText("42")).not.toBeInTheDocument();
    view.rerender(<CreatorTemplateCards userId={null} />);
    expect(screen.queryAllByRole("definition")).toHaveLength(0);
    expect(loadCreatorDashboard).toHaveBeenCalledTimes(2);
  });
});