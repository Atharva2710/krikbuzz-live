CREATE INDEX balls_ready_for_summary
  ON balls (ai_retry_after, seq, match_id)
  WHERE commentary IS NOT NULL AND ai_retry_after IS NOT NULL AND ai_attempts < 3;
