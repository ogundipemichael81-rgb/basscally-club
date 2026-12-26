-- One row per member practice session on a drop, for the admin practice metrics.
-- Written and read only by the server (service role); RLS is on with no policies.
CREATE TABLE IF NOT EXISTS public.practice_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.content (id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  -- Time with sound playing, not time on the page.
  active_seconds integer NOT NULL CHECK (active_seconds > 0),
  -- Speeds are empty when only the click was played.
  start_speed numeric(4, 3),
  end_speed numeric(4, 3),
  max_speed numeric(4, 3),
  tempo_changes integer NOT NULL DEFAULT 0,
  metronome_seconds integer NOT NULL DEFAULT 0 CHECK (metronome_seconds <= active_seconds),
  modes_used text[] NOT NULL DEFAULT '{}',
  count_in_used boolean NOT NULL DEFAULT false,
  seeks integer NOT NULL DEFAULT 0,
  completed boolean NOT NULL DEFAULT false,
  device_class text NOT NULL CHECK (device_class IN ('phone', 'tablet', 'desktop')),
  browser text NOT NULL,
  CHECK (ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS practice_sessions_started_at_idx ON public.practice_sessions (started_at DESC);
CREATE INDEX IF NOT EXISTS practice_sessions_user_started_idx ON public.practice_sessions (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS practice_sessions_content_id_idx ON public.practice_sessions (content_id);

ALTER TABLE public.practice_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.practice_sessions FROM anon, authenticated;
