-- Provider-free acceptance testing only. State remains isolated from real payments.
ALTER TABLE public.demo_checkout_orders
  DROP CONSTRAINT IF EXISTS demo_checkout_orders_tracking_number_check;
ALTER TABLE public.demo_checkout_orders
  ADD CONSTRAINT demo_checkout_orders_tracking_number_check
  CHECK (tracking_number IS NULL OR tracking_number ~ '^[A-Z0-9][A-Z0-9-]{0,64}$');

CREATE OR REPLACE FUNCTION public.demo_submit_proof(
  p_order_id UUID, p_package_size TEXT, p_photos JSONB, p_video TEXT, p_worker TEXT
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE; d public.demo_checkout_orders%ROWTYPE; keep_approval BOOLEAN;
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
  keep_approval := o.visual_status = 'buyer_approved'
    AND o.inspection_photos = p_photos AND o.inspection_video_url = p_video;
  INSERT INTO public.demo_checkout_orders (order_id, package_size)
    VALUES (p_order_id, p_package_size)
    ON CONFLICT (order_id) DO UPDATE SET package_size = EXCLUDED.package_size;
  UPDATE public.orders SET
    visual_status = CASE WHEN keep_approval THEN 'buyer_approved' ELSE 'pending_buyer_approval' END,
    inspection_photos = p_photos, inspection_video_url = p_video, worker_name = p_worker,
    visual_updated_at = now(), updated_at = now()
    WHERE id = p_order_id;
END $$;

CREATE OR REPLACE FUNCTION public.demo_decide_proof(p_order_id UUID, p_decision TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE; d public.demo_checkout_orders%ROWTYPE; next_status TEXT;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;
  IF o.id IS NULL OR o.status IS NULL OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR p_decision IS NULL OR p_decision NOT IN ('approve', 'reshoot') THEN
    RAISE EXCEPTION 'لا يمكن تسجيل القرار.';
  END IF;
  IF d.order_id IS NULL THEN
    RAISE EXCEPTION 'اختر حجم الطرد واحفظ الصور أولاً.' USING DETAIL = 'CHECKOUT_PACKAGE_REQUIRED';
  END IF;
  IF jsonb_array_length(o.inspection_photos) < 2 AND o.inspection_video_url = '' THEN
    RAISE EXCEPTION 'المعاينة غير مكتملة.' USING DETAIL = 'CHECKOUT_PROOF_REQUIRED';
  END IF;
  next_status := CASE p_decision WHEN 'approve' THEN 'buyer_approved' ELSE 'reshoot_requested' END;
  IF o.visual_status = next_status THEN RETURN; END IF;
  IF o.visual_status IS DISTINCT FROM 'pending_buyer_approval' OR d.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'تغيرت حالة الطلب؛ حدّث الصفحة.';
  END IF;
  UPDATE public.orders SET visual_status = next_status, buyer_decision_at = now(), updated_at = now()
    WHERE id = p_order_id;
END $$;

CREATE OR REPLACE FUNCTION public.demo_link_shipment(
  p_order_id UUID, p_seller_id UUID, p_tracking_number TEXT
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE; d public.demo_checkout_orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;
  IF o.id IS NULL OR p_seller_id IS NULL OR o.seller_id IS DISTINCT FROM p_seller_id
     OR o.status IS NULL OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR o.visual_status IS DISTINCT FROM 'buyer_approved' OR d.paid_at IS NULL
     OR (p_tracking_number IS NOT NULL AND p_tracking_number !~ '^[A-Z0-9][A-Z0-9-]{0,64}$') THEN
    RAISE EXCEPTION 'تأكيد الشحن متاح للتاجر بعد الدفع فقط.';
  END IF;
  IF d.shipment_started_at IS NOT NULL THEN
    IF d.tracking_number IS NOT DISTINCT FROM p_tracking_number THEN RETURN; END IF;
    RAISE EXCEPTION 'تم تسجيل شحن هذا الطلب بالفعل.';
  END IF;
  UPDATE public.demo_checkout_orders SET tracking_number = p_tracking_number, shipment_started_at = now()
    WHERE order_id = p_order_id;
END $$;

REVOKE ALL ON FUNCTION public.demo_submit_proof(UUID,TEXT,JSONB,TEXT,TEXT),
  public.demo_decide_proof(UUID,TEXT), public.demo_link_shipment(UUID,UUID,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_submit_proof(UUID,TEXT,JSONB,TEXT,TEXT),
  public.demo_decide_proof(UUID,TEXT), public.demo_link_shipment(UUID,UUID,TEXT) TO service_role;
