CREATE INDEX balls_pending_ai_endings
  ON balls ((COALESCE(ai_retry_after, created_at)), seq, match_id)
  WHERE commentary IS NULL AND data @> '{"inningsEnded":true}'::jsonb;
