import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

/** UI preflight only. Server authorization and accounting remain authoritative. */
export function commitCreditAction(balance: number, amount: number, generate: () => void, topUp: () => void) {
  if (balance < amount) {
    topUp();
    return;
  }
  generate();
}

export function useCreditAction() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const balance = Number(profile?.credits_balance ?? 0);
  return {
    topUp: () => navigate("/credits"),
    insufficient: (amount: number) => balance < amount,
    commit: (amount: number, generate: () => void) =>
      commitCreditAction(balance, amount, generate, () => navigate("/credits")),
  };
}