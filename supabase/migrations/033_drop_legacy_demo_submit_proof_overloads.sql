-- Drop legacy 5-parameter and 6-parameter overloads of public.demo_submit_proof
-- left behind when migration 031 added p_keep_buyer_approved BOOLEAN DEFAULT FALSE.
-- Leaving overloaded signatures with default trailing arguments causes PostgREST/PostgreSQL
-- PGRST203/42725 ambiguity ("Could not choose the best candidate function").

DROP FUNCTION IF EXISTS public.demo_submit_proof(UUID, TEXT, JSONB, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.demo_submit_proof(UUID, TEXT, JSONB, TEXT, TEXT, NUMERIC);
