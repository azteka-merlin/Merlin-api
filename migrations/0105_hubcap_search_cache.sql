-- Shared query cache and leases prevent identical searches across Worker isolates.
CREATE TABLE IF NOT EXISTS hubcap_search_cache (
  cache_key TEXT PRIMARY KEY,
  result_json TEXT,
  expires_at INTEGER NOT NULL DEFAULT 0,
  lease_id TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS hubcap_search_cache_expiry ON hubcap_search_cache(expires_at);
