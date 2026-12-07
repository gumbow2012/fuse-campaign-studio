ALTER POLICY "Signed-in users can view cinema preview assets"
ON public.cinema_preview_assets
TO authenticated
USING (user_id IS NULL OR user_id = (select auth.uid()));

ALTER POLICY "Service can upload assets"
ON storage.objects
TO authenticated
WITH CHECK (
  bucket_id = 'project-assets'
  AND (storage.foldername(name))[1] = (select auth.uid()::text)
);
