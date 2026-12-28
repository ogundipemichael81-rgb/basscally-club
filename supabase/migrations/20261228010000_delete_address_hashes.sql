-- Sign-up and waitlist limits store a keyed hash of the visitor's network address.
-- The privacy page says these are deleted after 24 hours; this does it, every 15 minutes.
-- cron.schedule replaces a job of the same name, so this is safe to run again.
SELECT cron.schedule(
  'basscally-delete-address-hashes',
  '*/15 * * * *',
  $$DELETE FROM public.audit_events WHERE entity_type = 'address' AND action IN ('sign_up_attempt', 'waitlist_attempt') AND created_at < now() - interval '24 hours'$$
);
