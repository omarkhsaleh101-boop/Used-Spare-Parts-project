-- =============================================================================
-- 022_order_visual_proof.sql
-- Adds Option 2 pre-dispatch visual inspection fields to public.orders:
-- - visual_status: 'awaiting_capture' | 'pending_buyer_approval' | 'buyer_approved' | 'reshoot_requested'
-- - inspection_photos: JSONB array (max 4 unit photos captured for this order)
-- - inspection_video_url: optional inspection video URL
-- - worker_name: optional warehouse worker first name
-- - visual_updated_at / buyer_decision_at: audit timestamps
-- =============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS visual_status TEXT NOT NULL DEFAULT 'awaiting_capture'
    CHECK (visual_status IN ('awaiting_capture', 'pending_buyer_approval', 'buyer_approved', 'reshoot_requested')),
  ADD COLUMN IF NOT EXISTS inspection_photos JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(inspection_photos) = 'array' AND jsonb_array_length(inspection_photos) <= 4),
  ADD COLUMN IF NOT EXISTS inspection_video_url TEXT NOT NULL DEFAULT ''
    CHECK (char_length(inspection_video_url) <= 2048),
  ADD COLUMN IF NOT EXISTS worker_name TEXT NOT NULL DEFAULT ''
    CHECK (char_length(worker_name) <= 60),
  ADD COLUMN IF NOT EXISTS visual_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS buyer_decision_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_visual_status
  ON public.orders (visual_status, created_at DESC);

-- Storage bucket for order-scoped inspection photos & short videos (max 25 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'order-inspection-media',
  'order-inspection-media',
  true,
  26214400,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'video/quicktime'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "order_inspection_media_public_read" ON storage.objects;
CREATE POLICY "order_inspection_media_public_read"
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'order-inspection-media');
