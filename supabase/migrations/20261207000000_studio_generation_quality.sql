-- Applied to production 2026-12-07 via the Management API /database/query endpoint, then written
-- here so the file history matches the database. Additive and nullable: every existing row keeps
-- quality NULL and nothing reads it as a gate.
--
-- WHY A COLUMN AND NOT input_payload: input_payload is the request we SENT. This is a judgement
-- about what came BACK, written after the row is already `complete`. Folding it into the request
-- payload would mean a reader could not tell the two apart, and the Studio renders input_payload
-- to the customer as "References used".
alter table public.studio_generations
  add column if not exists quality jsonb;

comment on column public.studio_generations.quality is
  'Best-effort automated grade of the finished output. Written after the row is already complete, never gates completion, never affects billing. Poly 2.5 video only as of 2026-12-07.';
