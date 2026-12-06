import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { commitCreditAction, useCreditAction } from "./useCreditAction";

const account = vi.hoisted(() => ({ balance: 249, navigate: vi.fn() }));
vi.mock("react-router-dom", () => ({ useNavigate: () => account.navigate }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { credits_balance: account.balance } }) }));

describe("generation button credit preflight", () => {
  it("routes a balance below 250 to top-up without submitting generation", () => {
    const generate = vi.fn();
    const topUp = vi.fn();
    commitCreditAction(249, 250, generate, topUp);
    expect(generate).not.toHaveBeenCalled();
    expect(topUp).toHaveBeenCalledOnce();
  });
  it("allows the exact displayed cost of 250 with a balance of 250", () => {
    const generate = vi.fn();
    const topUp = vi.fn();
    commitCreditAction(250, 250, generate, topUp);
    expect(generate).toHaveBeenCalledOnce();
    expect(topUp).not.toHaveBeenCalled();
  });
  it("preserves effective zero-cost generation with an empty balance", () => {
    const generate = vi.fn();
    const topUp = vi.fn();
    commitCreditAction(0, 0, generate, topUp);
    expect(generate).toHaveBeenCalledOnce();
    expect(topUp).not.toHaveBeenCalled();
  });
  it("reads the profile balance again when it changes, rather than retaining an old balance", () => {
    account.balance = 249;
    const { result, rerender } = renderHook(() => useCreditAction());
    expect(result.current.insufficient(250)).toBe(true);
    account.balance = 250;
    rerender();
    expect(result.current.insufficient(250)).toBe(false);
  });
  it("guards a changed option cost on the same screen before invoking the endpoint", () => {
    account.balance = 250;
    account.navigate.mockClear();
    const generate = vi.fn();
    const { result } = renderHook(() => useCreditAction());
    result.current.commit(251, generate);
    expect(generate).not.toHaveBeenCalled();
    expect(account.navigate).toHaveBeenCalledWith("/credits");
  });
});