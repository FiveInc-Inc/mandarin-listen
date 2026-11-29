-- MandarinListen — Global Anonymous Daily Listening Trends (Account-free, Zero PII)
-- Privacy by design: stores only UTC+8 date (YYYY-MM-DD), word_id (L1-0001..L7-9999),
-- and aggregate counts. Never stores IPs, device IDs, or user identifiers.

CREATE TABLE IF NOT EXISTS daily_word_stats (
  date TEXT NOT NULL,
  word_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  mistake_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, word_id)
);

CREATE INDEX IF NOT EXISTS idx_daily_word_stats_date_count
  ON daily_word_stats (date, count DESC);

CREATE INDEX IF NOT EXISTS idx_daily_word_stats_date_mistake
  ON daily_word_stats (date, mistake_count DESC);

CREATE TABLE IF NOT EXISTS daily_totals (
  date TEXT PRIMARY KEY,
  quiz_count INTEGER NOT NULL DEFAULT 0,
  commute_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
