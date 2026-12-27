ALTER TABLE ai_usage_budget ADD COLUMN warning_logged_at timestamptz;

CREATE TABLE ai_usage_reservations (
  id uuid PRIMARY KEY,
  scope text NOT NULL,
  operation text NOT NULL,
  reserved_microrupees bigint NOT NULL CHECK (reserved_microrupees >= 0),
  reconciled_at timestamptz,
  FOREIGN KEY (scope, operation) REFERENCES ai_usage_totals(scope, operation)
);

CREATE INDEX ai_usage_reservations_unreconciled
  ON ai_usage_reservations (scope, operation)
  WHERE reconciled_at IS NULL;
