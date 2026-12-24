CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin'))
);
CREATE TABLE matches (
  id text PRIMARY KEY,
  last_seq bigint NOT NULL DEFAULT 0,
  state jsonb,
  last_ball_at timestamptz
);
INSERT INTO matches(id) VALUES ('demo');
CREATE TABLE balls (
  match_id text NOT NULL REFERENCES matches,
  seq bigint NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  commentary text,
  commentary_source text,
  PRIMARY KEY (match_id,seq)
);
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches,
  event jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE predictions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches,
  user_id uuid NOT NULL REFERENCES users,
  cycle integer NOT NULL,
  innings integer NOT NULL CHECK (innings IN (1,2)),
  over integer NOT NULL CHECK (over > 0),
  bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  created_at timestamptz NOT NULL DEFAULT now(),
  locked_seq bigint,
  settled_seq bigint,
  actual_runs integer,
  points integer CHECK (points IN (0,3,10)),
  UNIQUE(match_id,user_id,cycle,innings,over)
);
CREATE INDEX predictions_open ON predictions(match_id,cycle,innings,over) WHERE settled_seq IS NULL;
CREATE INDEX predictions_board ON predictions(match_id,user_id) INCLUDE (points);
CREATE TABLE chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches,
  user_id uuid NOT NULL REFERENCES users,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_recent ON chat_messages(match_id,id DESC);
CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  match_id text NOT NULL REFERENCES matches,
  subscription jsonb NOT NULL
);
