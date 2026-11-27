CREATE TABLE IF NOT EXISTS hubcap_request_cooldown (
  key_hash TEXT PRIMARY KEY,
  next_allowed_at INTEGER NOT NULL
);
