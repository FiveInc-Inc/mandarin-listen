-- MandarinListen — Independent D1 Anonymous Cross-Device Sync Table
-- Privacy by design: no email, no real name, no IP, no plaintext sync code stored.
-- Only SHA-256(syncCode) as primary key and JSON progress snapshot.

CREATE TABLE IF NOT EXISTS sync_profiles (
  sync_hash TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_profiles_updated_at
  ON sync_profiles (updated_at);
