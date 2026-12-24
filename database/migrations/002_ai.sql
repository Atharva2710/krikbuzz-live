CREATE INDEX IF NOT EXISTS balls_pending_commentary ON balls(seq, match_id) WHERE commentary IS NULL;

CREATE INDEX IF NOT EXISTS balls_by_innings
  ON balls(match_id, ((data->>'cycle')::int), ((data->>'innings')::int), seq);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id text NOT NULL,
  cycle int NOT NULL,
  inning int NOT NULL CHECK (inning IN (1, 2)),
  end_seq bigint NOT NULL,
  highlights jsonb NOT NULL CHECK (jsonb_array_length(highlights) = 3),
  source text NOT NULL,
  PRIMARY KEY (match_id, cycle, inning),
  FOREIGN KEY (match_id, end_seq) REFERENCES balls(match_id, seq) ON DELETE CASCADE
);
