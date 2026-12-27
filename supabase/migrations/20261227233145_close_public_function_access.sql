-- Both functions change member records and run with the owner's rights.
-- Supabase grants EXECUTE to anon and authenticated directly, so revoking from
-- PUBLIC alone (as the original migrations did) left them open to everyone.
REVOKE EXECUTE ON FUNCTION public.complete_checkout_intent(uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.backfill_existing_launch_trials(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_checkout_intent(uuid, uuid, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.backfill_existing_launch_trials(text[]) TO service_role;
