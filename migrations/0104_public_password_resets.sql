CREATE TABLE public_password_resets (
  id TEXT PRIMARY KEY,
  license_id INTEGER NOT NULL REFERENCES licenses(id),
  email TEXT NOT NULL,
  prior_password_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  consume_id TEXT
);
CREATE INDEX idx_public_password_resets_license_created
  ON public_password_resets(license_id, created_at);
CREATE INDEX idx_public_password_resets_expires ON public_password_resets(expires_at);
