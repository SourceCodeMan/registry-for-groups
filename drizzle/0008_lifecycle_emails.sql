-- Lifecycle emails (welcome nudge, birthday and Christmas reminders, the
-- after-Christmas thank-you). Idempotent: safe to re-run on every deploy.

-- One row per person who opted out. Account emails (verification, password
-- reset, invites, gift nudges) still send; only lifecycle emails stop.
CREATE TABLE IF NOT EXISTS email_unsubscribes (
  user_id text PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
  unsubscribed_at timestamp NOT NULL DEFAULT now()
);

-- One row per lifecycle email sent. The primary key is the send-once claim:
-- a row is inserted before the send and removed again if the send fails.
CREATE TABLE IF NOT EXISTS email_log (
  user_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  kind text NOT NULL,
  period text NOT NULL,
  sent_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, period)
);
