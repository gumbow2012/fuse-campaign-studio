-- Free homepage PS2 image quota (acquisition funnel, 2026-12-10).
-- One free PS2 image per anonymous visitor token, with a per-IP daily backstop against bots.
-- Service-role only — the retro-free-image edge function (admin client) is the sole writer.
-- Lovable refuses supabase/migrations/, so this is applied via Supabase MCP and kept here.

create table if not exists public.free_image_grants (
  id            uuid primary key default gen_random_uuid(),
  visitor_token text not null,
  ip            text,
  prompt        text,
  image_url     text,
  created_at    timestamptz not null default now()
);

create index if not exists free_image_grants_token_idx
  on public.free_image_grants (visitor_token);
create index if not exists free_image_grants_ip_created_idx
  on public.free_image_grants (ip, created_at desc);

alter table public.free_image_grants enable row level security;
-- No policies: RLS on with zero policies means only the service role can read/write,
-- which is exactly the access the edge function uses. The table never touches the client.
