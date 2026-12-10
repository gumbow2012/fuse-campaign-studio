-- Junior Media: scraped brand content (images + menu/services/offers), vision
-- analysis of brand images (logo/palette), and the hero shooting script.
alter table public.junior_brands add column if not exists content jsonb;
alter table public.junior_brands add column if not exists asset_analysis jsonb;
alter table public.junior_brands add column if not exists hero jsonb;
