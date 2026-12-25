-- Failed plays reported by the drop player, shown on the admin dashboard.
-- Written and read only by the server (service role); RLS is on with no policies.
CREATE TABLE IF NOT EXISTS public.playback_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL REFERENCES public.content (id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('link', 'start', 'playing')),
  code text NOT NULL,
  recovered boolean NOT NULL DEFAULT false,
  position_seconds integer NOT NULL DEFAULT 0,
  browser text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS playback_errors_created_at_idx ON public.playback_errors (created_at DESC);
CREATE INDEX IF NOT EXISTS playback_errors_user_created_idx ON public.playback_errors (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS playback_errors_content_id_idx ON public.playback_errors (content_id);

ALTER TABLE public.playback_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.playback_errors FROM anon, authenticated;
