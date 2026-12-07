-- Read-only regression checks using the installed policy expressions.
WITH session AS MATERIALIZED (
  SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true)
), preview AS (
  SELECT query_to_xml(format(
    'SELECT label, coalesce((%s), false) = expected AS passed FROM (VALUES
      (''shared preview'', NULL::uuid, true),
      (''own preview'', ''11111111-1111-4111-8111-111111111111''::uuid, true),
      (''other person preview'', ''22222222-2222-4222-8222-222222222222''::uuid, false)
    ) AS fixtures(label, user_id, expected)', qual), false, false, '') AS results
  FROM pg_policies CROSS JOIN session
  WHERE schemaname = 'public' AND tablename = 'cinema_preview_assets'
    AND policyname = 'Signed-in users can view cinema preview assets'
), uploads AS (
  SELECT query_to_xml(format(
    'SELECT label, coalesce((%s), false) = expected AS passed FROM (VALUES
      (''own folder'', ''project-assets'', ''11111111-1111-4111-8111-111111111111/photo.png'', true),
      (''other person folder'', ''project-assets'', ''22222222-2222-4222-8222-222222222222/photo.png'', false),
      (''unscoped upload'', ''project-assets'', ''photo.png'', false),
      (''other bucket'', ''avatars'', ''11111111-1111-4111-8111-111111111111/photo.png'', false)
    ) AS fixtures(label, bucket_id, name, expected)', with_check), false, false, '') AS results
  FROM pg_policies CROSS JOIN session
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND policyname = 'Service can upload assets'
)
SELECT 'Cinema preview ownership' AS test,
  cardinality(xpath('//passed', results)) = 3
    AND cardinality(xpath('//passed[text()="false"]', results)) = 0 AS passed
FROM preview
UNION ALL
SELECT 'Project upload ownership',
  cardinality(xpath('//passed', results)) = 4
    AND cardinality(xpath('//passed[text()="false"]', results)) = 0
FROM uploads
UNION ALL
SELECT 'Anonymous uploads blocked', roles = ARRAY['authenticated']::name[]
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
  AND policyname = 'Service can upload assets';
