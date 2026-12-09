-- Only overwrite the order price when the seller actually enters a positive value.
-- An empty price field must keep the existing listing/order price instead of zeroing it.
CREATE OR REPLACE FUNCTION public.demo_submit_proof(
  p_order_id UUID,
  p_package_size TEXT,
  p_photos JSONB,
  p_video TEXT,
  p_worker TEXT,
  p_order_price NUMERIC DEFAULT NULL
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o public.orders%ROWTYPE;
  d public.demo_checkout_orders%ROWTYPE;
  keep_approval BOOLEAN;
  new_price NUMERIC;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;

  IF o.id IS NULL OR o.status IS NULL OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR o.visual_status IS NULL
     OR o.visual_status NOT IN ('awaiting_capture', 'reshoot_requested', 'pending_buyer_approval', 'buyer_approved')
     OR p_package_size IS NULL OR p_package_size NOT IN ('small', 'medium', 'large')
     OR p_photos IS NULL OR jsonb_typeof(p_photos) IS DISTINCT FROM 'array'
     OR p_video IS NULL OR p_worker IS NULL THEN
    RAISE EXCEPTION 'لا يمكن حفظ معاينة هذا الطلب.';
  END IF;

  IF jsonb_array_length(p_photos) > 4
     OR (jsonb_array_length(p_photos) < 2 AND p_video = '') THEN
    RAISE EXCEPTION 'أضف صورتين على الأقل أو فيديو.';
  END IF;

  IF d.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'لا يمكن تعديل المعاينة أو حجم الطرد بعد الدفع.';
  END IF;

  new_price := COALESCE(o.listing_price, 0);
  IF p_order_price IS NOT NULL AND p_order_price > 0 THEN
    new_price := p_order_price;
  END IF;

  keep_approval := o.visual_status = 'buyer_approved'
    AND o.inspection_photos = p_photos AND o.inspection_video_url = p_video
    AND o.listing_price IS NOT DISTINCT FROM new_price;

  INSERT INTO public.demo_checkout_orders (order_id, package_size)
    VALUES (p_order_id, p_package_size)
    ON CONFLICT (order_id) DO UPDATE SET package_size = EXCLUDED.package_size;

  UPDATE public.orders SET
    visual_status = CASE WHEN keep_approval THEN 'buyer_approved' ELSE 'pending_buyer_approval' END,
    inspection_photos = p_photos,
    inspection_video_url = p_video,
    worker_name = p_worker,
    listing_price = new_price,
    visual_updated_at = now(),
    updated_at = now()
  WHERE id = p_order_id;
END $$;

REVOKE ALL ON FUNCTION public.demo_submit_proof(UUID,TEXT,JSONB,TEXT,TEXT,NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_submit_proof(UUID,TEXT,JSONB,TEXT,TEXT,NUMERIC) TO service_role;
