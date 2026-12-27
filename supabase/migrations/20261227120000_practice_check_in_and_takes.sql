-- How a member said a session felt, and whether they recorded themselves.
-- Recordings stay on the member's device: only the number of takes is stored.
ALTER TABLE public.practice_sessions
  ADD COLUMN IF NOT EXISTS feel smallint CHECK (feel BETWEEN 1 AND 3),
  ADD COLUMN IF NOT EXISTS note text CHECK (char_length(note) <= 280),
  ADD COLUMN IF NOT EXISTS recorded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS takes integer NOT NULL DEFAULT 0 CHECK (takes >= 0);
