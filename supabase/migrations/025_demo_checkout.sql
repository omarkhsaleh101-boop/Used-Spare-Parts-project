-- Isolated prototype records: never evidence of a real payment or shipment.
CREATE TABLE IF NOT EXISTS public.demo_shipping_rates (
  governorate TEXT NOT NULL,
  package_size TEXT NOT NULL CHECK (package_size IN ('small', 'medium', 'large')),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters >= 0 AND amount_piasters <= 100000000),
  PRIMARY KEY (governorate, package_size)
);

CREATE TABLE IF NOT EXISTS public.demo_checkout_orders (
  order_id UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  package_size TEXT NOT NULL CHECK (package_size IN ('small', 'medium', 'large')),
  payment_method TEXT CHECK (payment_method IN ('instapay', 'vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'meeza', 'visa', 'mastercard', 'apple_pay', 'fawry', 'valu', 'sympl', 'bank_installments')),
  product_piasters BIGINT,
  shipping_piasters INTEGER,
  paid_at TIMESTAMPTZ,
  shipment_started_at TIMESTAMPTZ,
  CHECK (paid_at IS NULL OR (payment_method IS NOT NULL AND product_piasters > 0 AND shipping_piasters IS NOT NULL)),
  CHECK (shipment_started_at IS NULL OR paid_at IS NOT NULL)
);
ALTER TABLE public.demo_shipping_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demo_checkout_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_shipping_rates, public.demo_checkout_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.demo_shipping_rates TO service_role;
GRANT SELECT ON public.demo_checkout_orders TO service_role;

CREATE OR REPLACE FUNCTION public.demo_submit_proof(p_order_id UUID, p_package_size TEXT, p_photos JSONB, p_video TEXT, p_worker TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR o.visual_status NOT IN ('awaiting_capture', 'reshoot_requested', 'pending_buyer_approval')
     OR p_package_size NOT IN ('small', 'medium', 'large') THEN
    RAISE EXCEPTION 'لا يمكن إرسال معاينة هذا الطلب.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.demo_checkout_orders WHERE order_id = p_order_id AND paid_at IS NOT NULL) THEN
    RAISE EXCEPTION 'لا يمكن تعديل معاينة بعد الدفع التجريبي.';
  END IF;
  INSERT INTO public.demo_checkout_orders (order_id, package_size) VALUES (p_order_id, p_package_size)
  ON CONFLICT (order_id) DO UPDATE SET package_size = EXCLUDED.package_size;
  UPDATE public.orders SET visual_status = 'pending_buyer_approval', inspection_photos = p_photos,
    inspection_video_url = p_video, worker_name = p_worker, visual_updated_at = now(), updated_at = now()
  WHERE id = p_order_id;
END $$;

CREATE OR REPLACE FUNCTION public.demo_decide_proof(p_order_id UUID, p_decision TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
    OR o.visual_status <> 'pending_buyer_approval' OR p_decision NOT IN ('approve', 'reshoot')
    OR (jsonb_array_length(o.inspection_photos) < 2 AND o.inspection_video_url = '')
    OR NOT EXISTS (SELECT 1 FROM public.demo_checkout_orders WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'لا يمكن تسجيل القرار؛ يرجى تحديث الصفحة.';
  END IF;
  UPDATE public.orders SET visual_status = CASE p_decision WHEN 'approve' THEN 'buyer_approved' ELSE 'reshoot_requested' END,
    buyer_decision_at = now(), updated_at = now() WHERE id = p_order_id;
END $$;

CREATE OR REPLACE FUNCTION public.demo_pay_order(p_order_id UUID, p_method TEXT, p_governorate TEXT, p_expected_product BIGINT, p_expected_shipping INTEGER)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE; d public.demo_checkout_orders%ROWTYPE; shipping INTEGER; product BIGINT;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;
  IF o.id IS NULL OR d.order_id IS NULL OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
    OR o.visual_status <> 'buyer_approved'
    OR p_method NOT IN ('instapay', 'vodafone_cash', 'etisalat_cash', 'orange_cash', 'we_pay', 'meeza', 'visa', 'mastercard', 'apple_pay', 'fawry', 'valu', 'sympl', 'bank_installments') THEN
    RAISE EXCEPTION 'الدفع التجريبي غير متاح لهذا الطلب.';
  END IF;
  IF d.paid_at IS NOT NULL THEN RETURN; END IF;
  SELECT amount_piasters INTO shipping FROM public.demo_shipping_rates WHERE governorate = p_governorate AND package_size = d.package_size;
  IF shipping IS NULL OR p_governorate = '' OR o.listing_price IS NULL OR o.listing_price <= 0 OR o.quantity <= 0 THEN
    RAISE EXCEPTION 'السعر أو تكلفة الشحن غير متاحين.';
  END IF;
  product := round(o.listing_price::numeric * o.quantity * 100)::bigint;
  IF product <> p_expected_product OR shipping <> p_expected_shipping THEN
    RAISE EXCEPTION 'تغير السعر؛ يرجى تحديث ملخص الدفع.';
  END IF;
  UPDATE public.demo_checkout_orders SET payment_method = p_method, product_piasters = product,
    shipping_piasters = shipping, paid_at = now() WHERE order_id = p_order_id;
END $$;

CREATE OR REPLACE FUNCTION public.demo_create_shipment(p_order_id UUID, p_seller_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.orders%ROWTYPE; d public.demo_checkout_orders%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO d FROM public.demo_checkout_orders WHERE order_id = p_order_id FOR UPDATE;
  IF o.id IS NULL OR o.seller_id <> p_seller_id OR o.status IN ('cancelled', 'declined', 'delivered', 'completed')
     OR o.visual_status <> 'buyer_approved' OR d.paid_at IS NULL THEN
    RAISE EXCEPTION 'لا يمكن إنشاء الشحنة التجريبية قبل الدفع.';
  END IF;
  UPDATE public.demo_checkout_orders SET shipment_started_at = COALESCE(shipment_started_at, now()) WHERE order_id = p_order_id;
END $$;

REVOKE ALL ON FUNCTION public.demo_submit_proof(UUID,TEXT,JSONB,TEXT,TEXT), public.demo_decide_proof(UUID,TEXT),
  public.demo_pay_order(UUID,TEXT,TEXT,BIGINT,INTEGER), public.demo_create_shipment(UUID,UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_submit_proof(UUID,TEXT,JSONB,TEXT,TEXT), public.demo_decide_proof(UUID,TEXT),
  public.demo_pay_order(UUID,TEXT,TEXT,BIGINT,INTEGER), public.demo_create_shipment(UUID,UUID) TO service_role;
