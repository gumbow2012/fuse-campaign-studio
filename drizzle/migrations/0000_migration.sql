ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.users FROM anon, authenticated;
GRANT ALL ON public.users TO service_role;
DROP POLICY IF EXISTS worker_insert_projects ON public.projects;
DROP POLICY IF EXISTS worker_select_projects ON public.projects;
DROP POLICY IF EXISTS worker_update_projects ON public.projects;
DROP POLICY IF EXISTS "Authenticated can read platform config" ON public.platform_config;