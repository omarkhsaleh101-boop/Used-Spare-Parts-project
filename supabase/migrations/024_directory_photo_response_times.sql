-- Reuse the profile badge policy in one service-role-only directory lookup.
CREATE OR REPLACE FUNCTION public.seller_photo_response_minutes_batch(p_seller_ids UUID[])
RETURNS TABLE (seller_id UUID, minutes INTEGER)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.id, public.seller_photo_response_minutes(s.id)
  FROM public.seller_profiles s
  WHERE s.id = ANY(p_seller_ids)
    AND s.is_verified = true
    AND s.is_suspended IS NOT TRUE;
$$;

REVOKE ALL ON FUNCTION public.seller_photo_response_minutes_batch(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_photo_response_minutes_batch(UUID[]) TO service_role;
