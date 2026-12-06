import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { loadCreatorEarnings } from "@/services/creatorEarnings";

/** Share one read between dashboard surfaces, never across creator identities. */
export function useCreatorEarnings(userId: string) {
  const { user, loading } = useAuth();
  const authorized = !loading && !!userId && user?.id === userId;
  const query = useQuery({
    queryKey: ["creator-earnings-overview", userId],
    queryFn: () => {
      if (!authorized) throw new Error("Sign in to see your earnings.");
      return loadCreatorEarnings(userId);
    },
    enabled: authorized,
    retry: false,
    staleTime: 30_000,
    gcTime: 0,
  });
  return { ...query, authorized, data: authorized ? query.data : undefined };
}