-- Junior Media swipe file: links to winning content Kade imports, injected into
-- research + scripts prompts as few-shot references. niche null = global (applies
-- to every brand). Service-role only via the junior-media function; RLS deny-all.

create table if not exists public.junior_swipe (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  url         text not null,
  platform    text,                 -- instagram|tiktok|youtube|web|other
  niche       text,                 -- null = global
  note        text,                 -- why Kade likes it (the signal for social links)
  title       text,                 -- fetched/derived
  thumb       text,                 -- og:image when fetchable
  analysis    jsonb                 -- { hook, format, why_it_works, pacing }
);

create index if not exists junior_swipe_niche_idx on public.junior_swipe (niche);
create index if not exists junior_swipe_created_idx on public.junior_swipe (created_at desc);

alter table public.junior_swipe enable row level security;
-- No anon/authenticated policies: edge function (service role) only.
