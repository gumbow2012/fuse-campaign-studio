CREATE TABLE public.roadmap_votes (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  item_key text NOT NULL CHECK (char_length(item_key) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_key)
);
GRANT SELECT, INSERT, DELETE ON public.roadmap_votes TO authenticated;
GRANT ALL ON public.roadmap_votes TO service_role;
ALTER TABLE public.roadmap_votes ENABLE ROW LEVEL SECURITY;
CREATE INDEX roadmap_votes_item_key_idx ON public.roadmap_votes (item_key);
CREATE POLICY "Users read own roadmap votes" ON public.roadmap_votes FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
CREATE POLICY "Users add own roadmap votes" ON public.roadmap_votes FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "Users remove own roadmap votes" ON public.roadmap_votes FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);

CREATE OR REPLACE FUNCTION public.roadmap_vote_counts()
RETURNS TABLE(item_key text, votes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT item_key, count(*)::bigint FROM public.roadmap_votes GROUP BY item_key $$;
REVOKE EXECUTE ON FUNCTION public.roadmap_vote_counts() FROM public;
GRANT EXECUTE ON FUNCTION public.roadmap_vote_counts() TO anon, authenticated, service_role;