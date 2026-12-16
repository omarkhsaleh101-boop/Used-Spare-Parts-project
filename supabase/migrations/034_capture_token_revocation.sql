-- =============================================================================
-- 034_capture_token_revocation.sql
-- Capture-link hardening (review finding H4):
-- 1. Per-order capture token version. Worker-capture, seller-quote and
--    buyer-proof capability tokens carry this version (`tv` claim); bumping it
--    revokes every previously issued link for the order. The server already
--    works before this migration is applied (missing column = version 0, and
--    revocation falls back to the visual-proof override), so deploy order is
--    not critical — but apply this migration so revocation is durable in the
--    orders table itself.
-- 2. demo_submit_proof state guards (defense in depth behind the server-side
--    evaluateCaptureSubmissionGuard): no media/price changes after shipping
--    or delivery, no swapping buyer-approved media, no repricing an approved
--    priced order. First media attach on a pre-approved direct-checkout order
--    (no existing media) and identical-media resubmits remain allowed.
-- =============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS capture_token_version INTEGER NOT NULL DEFAULT 0
    CHECK (capture_token_version >= 0);

CREATE OR REPLACE FUNCTION public.demo_submit_proof(
  p_order_id UUID,
  p_package_size TEXT,
  p_photos JSONB,
  p_video TEXT,
  p_worker TEXT,
  p_order_price NUMERIC DEFAULT NULL,
  p_keep_buyer_approved BOOLEAN DEFAULT FALSE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  o public.orders%ROWTYPE;
  d public.demo_checkout_orders%ROWTYPE;
  keep_approval BOOLEAN;
  new_price NUMERIC;
  effective_size TEXT;
  has_existing_media BOOLEAN;
  media_changed BOOLEAN;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;

  effective_size := COALESCE(NULLIF(trim(p_package_size), ''), d.package_size, 'small');

  IF o.id IS NULL OR o.status IS NULL OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR o.visual_status IS NULL
     OR o.visual_status NOT IN ('awaiting_capture', 'reshoot_requested', 'pending_buyer_approval', 'buyer_approved')
     OR effective_size NOT IN ('small', 'medium', 'large')
     OR p_photos IS NULL OR jsonb_typeof(p_photos) IS DISTINCT FROM 'array'
     OR p_video IS NULL OR p_worker IS NULL THEN
    RAISE EXCEPTION 'لا يمكن حفظ معاينة هذا الطلب.';
  END IF;

  IF jsonb_array_length(p_photos) > 4
     OR (jsonb_array_length(p_photos) < 2 AND p_video = '') THEN
    RAISE EXCEPTION 'أضف صورتين على الأقل أو فيديو.';
  END IF;

  -- Nothing about the proof may change once the parcel is on its way.
  IF o.shipping_status IN ('in_transit', 'delivered') OR d.shipment_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'لا يمكن تعديل صور المعاينة أو السعر بعد بدء الشحن.';
  END IF;

  has_existing_media := jsonb_array_length(COALESCE(o.inspection_photos, '[]'::jsonb)) > 0
    OR COALESCE(o.inspection_video_url, '') <> '';
  media_changed := o.inspection_photos IS DISTINCT FROM p_photos
    OR COALESCE(o.inspection_video_url, '') IS DISTINCT FROM p_video;

  -- Buyer-approved (or paid-for) media cannot be swapped via a capture link.
  IF media_changed AND has_existing_media
     AND (o.visual_status = 'buyer_approved' OR d.paid_at IS NOT NULL) THEN
    RAISE EXCEPTION 'وافق المشتري على هذه الصور بالفعل، فلا يمكن استبدالها من رابط التصوير.';
  END IF;

  IF d.paid_at IS NOT NULL AND NOT COALESCE(p_keep_buyer_approved, FALSE) THEN
    RAISE EXCEPTION 'لا يمكن تعديل المعاينة أو حجم الطرد بعد الدفع.';
  END IF;

  new_price := COALESCE(o.listing_price, 0);
  IF d.paid_at IS NULL AND p_order_price IS NOT NULL AND p_order_price > 0 THEN
    -- An approved, already-priced order cannot be repriced through this path;
    -- an unpriced order may receive its first price (buyer then confirms).
    IF o.visual_status = 'buyer_approved' AND COALESCE(o.listing_price, 0) > 0
       AND p_order_price IS DISTINCT FROM o.listing_price THEN
      RAISE EXCEPTION 'لا يمكن تعديل السعر بعد موافقة المشتري.';
    END IF;
    new_price := p_order_price;
  END IF;

  IF COALESCE(p_keep_buyer_approved, FALSE) THEN
    keep_approval := TRUE;
  ELSE
    keep_approval := o.visual_status = 'buyer_approved'
      AND o.inspection_photos = p_photos AND o.inspection_video_url = p_video
      AND o.listing_price IS NOT DISTINCT FROM new_price;
  END IF;

  IF d.paid_at IS NULL THEN
    INSERT INTO public.demo_checkout_orders (order_id, package_size)
      VALUES (p_order_id, effective_size)
      ON CONFLICT (order_id) DO UPDATE SET package_size = EXCLUDED.package_size;
  END IF;

  UPDATE public.orders SET
    visual_status = CASE WHEN keep_approval THEN 'buyer_approved' ELSE 'pending_buyer_approval' END,
    inspection_photos = p_photos,
    inspection_video_url = p_video,
    worker_name = p_worker,
    listing_price = new_price,
    visual_updated_at = now(),
    updated_at = now()
  WHERE id = p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.demo_submit_proof(UUID, TEXT, JSONB, TEXT, TEXT, NUMERIC, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_submit_proof(UUID, TEXT, JSONB, TEXT, TEXT, NUMERIC, BOOLEAN) TO service_role;
