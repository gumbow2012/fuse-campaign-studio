import { useAuth } from "@/contexts/AuthContext";
import { Navigate, useLocation } from "react-router-dom";
import { AuthRetry, AuthSpinner } from "@/components/AuthGuardStates";

const CustomerRoute = ({ children }: { children: React.ReactNode }) => {
  const { authStatus, refreshAccess } = useAuth();
  const location = useLocation();

  if (authStatus === "initializing_session" || authStatus === "loading_access") {
    return <AuthSpinner />;
  }

  if (authStatus === "access_load_failed") {
    return <AuthRetry onRetry={() => void refreshAccess()} />;
  }

  if (authStatus === "unauthorized") {
    /**
     * Carry the destination. This used to be a bare `<Navigate to="/auth">`, which threw the
     * whole intended URL away: a signed-out visitor landed on /auth, signed in, and was
     * dropped on the default page with no memory of where they were going.
     *
     * Found 2026-12-07 via the new Retro hero prompt box — a logged-out visitor typed a scene,
     * hit Generate, and the text was gone by the time they finished signing in. The box is the
     * loudest symptom, but every CustomerRoute had it.
     *
     * `search` is included deliberately: that is where `?prompt=` lives. AuthPage already
     * reads `returnTo` through sanitizeReturnTo, which rejects anything not starting with a
     * single "/" — so this cannot become an open redirect.
     */
    const returnTo = `${location.pathname}${location.search}`;
    return <Navigate to={`/auth?returnTo=${encodeURIComponent(returnTo)}`} replace />;
  }

  return <>{children}</>;
};

export default CustomerRoute;
