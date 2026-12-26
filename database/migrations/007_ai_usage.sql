ALTER TABLE balls ADD COLUMN ai_attempts smallint NOT NULL DEFAULT 0;

CREATE TABLE ai_usage_budget (
  scope text PRIMARY KEY,
  reserved_microrupees bigint NOT NULL DEFAULT 0
);

CREATE TABLE ai_usage_totals (
  scope text NOT NULL REFERENCES ai_usage_budget(scope),
  operation text NOT NULL,
  requests bigint NOT NULL DEFAULT 0,
  input_units bigint NOT NULL DEFAULT 0,
  output_units bigint NOT NULL DEFAULT 0,
  estimated_microrupees bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, operation)
);

CREATE INDEX balls_pending_ai_by_date
  ON balls (created_at, seq)
  WHERE commentary IS NULL AND ai_attempts < 3;
