-- Junior Media pipeline: brand research -> scripts -> site audit -> rebuilt site.
-- One row per brand Junior brings in. All access goes through the junior-media
-- edge function (service role); the public site route reads only published+unlocked
-- rows through the junior-site function. RLS on with no anon/auth policies = deny direct.

create table if not exists public.junior_brands (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  -- intake
  name            text not null,
  handle          text,
  niche           text,
  location        text,
  website         text,
  package         text,
  hook            text,
  deal            text,
  filmable        text,
  assets          jsonb not null default '[]'::jsonb,   -- [{name,url}]

  -- pipeline outputs
  research        jsonb,     -- niche research report
  scripts         jsonb,     -- { general, client, shots:[...] }
  audit           jsonb,     -- current-site CRO/gap report

  -- rebuilt site
  site_html       text,
  site_slug       text unique,
  site_published  boolean not null default false,
  site_locked     boolean not null default false
);

create index if not exists junior_brands_created_idx on public.junior_brands (created_at desc);
create index if not exists junior_brands_slug_idx on public.junior_brands (site_slug);

alter table public.junior_brands enable row level security;
-- No anon/authenticated policies: direct client access is denied. The edge
-- functions use the service role and enforce their own admin / publish checks.

create or replace function public.touch_junior_brands_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists junior_brands_touch on public.junior_brands;
create trigger junior_brands_touch
  before update on public.junior_brands
  for each row execute function public.touch_junior_brands_updated_at();
