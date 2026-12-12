-- Direct checkout for new & consumable products:
-- 1. Auto-confirms order (accepted + buyer_approved) and reserves inventory if tracked.
-- 2. Allows seller to attach optional offline-requested photos/video without reverting approval or failing after payment.

CREATE OR REPLACE FUNCTION public.demo_init_direct_checkout(
  p_order_id UUID,
  p_package_size TEXT DEFAULT 'small',
  p_reserve_stock BOOLEAN DEFAULT FALSE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_listing public.listings%ROWTYPE;
  v_remaining_reserved INTEGER;
  v_remaining_available INTEGER;
  v_size TEXT;
BEGIN
  v_size := COALESCE(NULLIF(trim(p_package_size), ''), 'small');
  IF v_size NOT IN ('small', 'medium', 'large') THEN
    v_size := 'small';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود.' USING ERRCODE = 'P0002';
  END IF;

  IF p_reserve_stock THEN
    SELECT * INTO v_listing
    FROM public.listings
    WHERE id = v_order.listing_id
    FOR UPDATE;

    IF FOUND AND coalesce(v_listing.track_inventory, false) AND NOT coalesce(v_order.stock_reserved, false) THEN
      v_remaining_available := GREATEST(0, v_listing.quantity - v_listing.reserved_quantity);
      IF NOT v_listing.is_available OR v_remaining_available < v_order.quantity THEN
        RAISE EXCEPTION 'الكمية المتاحة حاليًا لا تكفي لقبول هذا الطلب.' USING ERRCODE = 'P0001';
      END IF;

      PERFORM set_config('souq.allow_reserved_qty_update', 'true', true);
      v_remaining_reserved := v_listing.reserved_quantity + v_order.quantity;
      v_remaining_available := v_listing.quantity - v_remaining_reserved;

      UPDATE public.listings
      SET reserved_quantity = v_remaining_reserved,
          is_available = (v_remaining_available > 0),
          updated_at = now()
      WHERE id = v_listing.id;

      UPDATE public.orders
      SET stock_reserved = true
      WHERE id = p_order_id;
    END IF;
  END IF;

  UPDATE public.orders
  SET status = 'accepted',
      shipping_status = CASE WHEN shipping_status = 'pending_confirmation' THEN 'ready_for_pickup' ELSE shipping_status END,
      visual_status = 'buyer_approved',
      buyer_decision_at = COALESCE(buyer_decision_at, now()),
      updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.demo_checkout_orders (order_id, package_size)
  VALUES (p_order_id, v_size)
  ON CONFLICT (order_id) DO NOTHING;
END;
$$;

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

  IF d.paid_at IS NOT NULL AND NOT COALESCE(p_keep_buyer_approved, FALSE) THEN
    RAISE EXCEPTION 'لا يمكن تعديل المعاينة أو حجم الطرد بعد الدفع.';
  END IF;

  new_price := COALESCE(o.listing_price, 0);
  IF d.paid_at IS NULL AND p_order_price IS NOT NULL AND p_order_price > 0 THEN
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

REVOKE ALL ON FUNCTION public.demo_init_direct_checkout(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_init_direct_checkout(UUID, TEXT, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.demo_submit_proof(UUID, TEXT, JSONB, TEXT, TEXT, NUMERIC, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_submit_proof(UUID, TEXT, JSONB, TEXT, TEXT, NUMERIC, BOOLEAN) TO service_role;
