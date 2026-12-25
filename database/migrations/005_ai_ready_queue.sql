CREATE INDEX balls_ready_for_ai
  ON balls ((COALESCE(ai_retry_after, created_at)), seq, match_id)
  WHERE commentary IS NULL;
