import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CreatorEarningsOverview from "@/components/creator/CreatorEarningsOverview";
import { useCreatorEarnings } from "@/hooks/useCreatorEarnings";
import { loadCreatorEarnings, type CreatorEarningsData } from "@/services/creatorEarnings";

const session = vi.hoisted(() => ({ user: { id: "creator-a" }, loading: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => session }));
vi.mock("@/services/creatorEarnings", async (original) => ({
  ...await original<typeof import("@/services/creatorEarnings")>(),
  loadCreatorEarnings: vi.fn(),
}));
const load = vi.mocked(loadCreatorEarnings);
const balances: CreatorEarningsData = { pendingCents: 1234, availableCents: 5678, paidCents: 9012, earnings: [], payouts: [] };
function mount(userId = "creator-a") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><CreatorEarningsOverview userId={userId} /></QueryClientProvider>);
  return { ...view, client, change: (id: string) => view.rerender(<QueryClientProvider client={client}><CreatorEarningsOverview userId={id} /></QueryClientProvider>) };
}
afterEach(cleanup);
beforeEach(() => { load.mockReset(); session.user = { id: "creator-a" }; session.loading = false; });

describe("creator earnings read isolation", () => {
  it("keeps balances hidden until the read finishes", () => {
    load.mockReturnValue(new Promise(() => {}));
    mount();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });
  it("hides previous balances when refresh fails and recovers on retry", async () => {
    load.mockResolvedValueOnce(balances).mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ ...balances, pendingCents: 2500 });
    mount();
    await screen.findByText("$12.34");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("$12.34")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("$25.00");
    expect(load).toHaveBeenCalledTimes(3);
  });
  it("presents only unchanged service balances", async () => {
    load.mockResolvedValue(balances);
    const { client } = mount();
    await waitFor(() => expect(client.getQueryData(["creator-earnings-overview", "creator-a"])).toEqual(balances));
    expect(load).toHaveBeenCalledWith("creator-a");
    expect(screen.getByText("$12.34")).toBeInTheDocument();
    expect(screen.getByText("$56.78")).toBeInTheDocument();
    expect(screen.getByText("$90.12")).toBeInTheDocument();
  });
  it("does not expose cached previous-account balances during a new read", async () => {
    let finishOld: (data: CreatorEarningsData) => void = () => {};
    load.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    load.mockResolvedValueOnce({ ...balances, pendingCents: 700, availableCents: 800, paidCents: 900 });
    const view = mount();
    await waitFor(() => expect(load).toHaveBeenCalledWith("creator-a"));
    session.user = { id: "creator-b" };
    view.change("creator-b");
    await screen.findByText("$7.00");
    await act(async () => finishOld(balances));
    expect(screen.queryByText("$12.34")).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledWith("creator-b");
  });
  it("hides an already loaded balance immediately on account mismatch", async () => {
    load.mockResolvedValue(balances);
    const view = mount();
    await screen.findByText("$12.34");
    session.user = { id: "creator-b" };
    view.change("creator-a");
    expect(screen.queryByText("$12.34")).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("does not read during unresolved sign-in", () => {
    session.loading = true;
    mount();
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });
  it("does not turn a failed read into zero earnings", async () => {
    load.mockRejectedValue(new Error("Read unavailable"));
    mount();
    await screen.findByRole("alert");
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });
  it("shows genuine zero balances only after a successful empty read", async () => {
    load.mockResolvedValue({ ...balances, pendingCents: 0, availableCents: 0, paidCents: 0 });
    mount();
    await waitFor(() => expect(screen.getAllByText("$0.00")).toHaveLength(3));
  });
  it("shares one read between summary and history consumers", async () => {
    load.mockResolvedValue(balances);
    function HistoryRead() { const { data } = useCreatorEarnings("creator-a"); return <span>{data?.earnings.length}</span>; }
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><CreatorEarningsOverview userId="creator-a" /><HistoryRead /></QueryClientProvider>);
    await screen.findByText("$12.34");
    expect(load).toHaveBeenCalledTimes(1);
  });
});