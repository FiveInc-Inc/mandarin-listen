/**
 * MandarinListen — Global Anonymous Daily Listening Trends API (D1 + 5-min Edge Cache)
 *
 * Privacy & Abuse Prevention:
 * - Zero accounts, zero PII: never stores IP, device ID, or user identifier.
 * - POST /api/stats/batch: accepts batched practice summaries, validates TBCL word IDs
 *   (L1-0001..L7-9999), clamps per-batch counts, and writes atomically via env.DB.batch().
 * - GET /api/stats/today: serves global hot words & most-missed words with 5-minute
 *   Cloudflare Edge Cache (`caches.default`) so read traffic costs near-zero D1 queries.
 */

const WORD_ID_RE = /^L[1-7]-\d{4}$/;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_WORDS_PER_BATCH = 60;
const MAX_PER_WORD_COUNT = 20;
const MAX_QUIZ_COUNT = 100;
const MAX_COMMUTE_COUNT = 150;
const CACHE_TTL_SECONDS = 300;

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS daily_word_stats (
    date TEXT NOT NULL,
    word_id TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    mistake_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (date, word_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_word_stats_date_count
    ON daily_word_stats (date, count DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_daily_word_stats_date_mistake
    ON daily_word_stats (date, mistake_count DESC)`,
  `CREATE TABLE IF NOT EXISTS daily_totals (
    date TEXT PRIMARY KEY,
    quiz_count INTEGER NOT NULL DEFAULT 0,
    commute_count INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
];

let schemaBootstrapped = false;

/** Compute Taiwan Standard Time (UTC+8) date key YYYY-MM-DD */
export function taiwanDateKey(nowMs = Date.now()) {
  const tw = new Date(nowMs + 8 * 60 * 60 * 1000);
  const y = tw.getUTCFullYear();
  const m = String(tw.getUTCMonth() + 1).padStart(2, "0");
  const d = String(tw.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function clampInt(val, min, max) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function jsonResponse(payload, status = 200, cacheControl = "no-store") {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}

function isMissingTableError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("no such table");
}

async function ensureStatsSchema(db) {
  if (schemaBootstrapped) return;
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  schemaBootstrapped = true;
}

async function runWithSchemaAutoInit(db, fn) {
  try {
    return await fn();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    schemaBootstrapped = false;
    await ensureStatsSchema(db);
    return await fn();
  }
}

/** Validate and normalize incoming batched stats payload */
export function normalizeBatchPayload(body) {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Invalid payload format." };
  }

  const rawWords = Array.isArray(body.words) ? body.words : [];
  const merged = new Map();

  for (const entry of rawWords) {
    if (!entry || typeof entry !== "object") continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!WORD_ID_RE.test(id)) continue;

    const addCount = clampInt(entry.count ?? 1, 0, MAX_PER_WORD_COUNT);
    if (addCount <= 0) continue;
    const addMistake = clampInt(entry.mistakeCount ?? 0, 0, addCount);

    const prev = merged.get(id);
    if (prev) {
      prev.count = Math.min(MAX_PER_WORD_COUNT, prev.count + addCount);
      prev.mistakeCount = Math.min(prev.count, prev.mistakeCount + addMistake);
    } else if (merged.size < MAX_WORDS_PER_BATCH) {
      merged.set(id, { id, count: addCount, mistakeCount: addMistake });
    }
  }

  const words = Array.from(merged.values());
  const inferredTotal = words.reduce((acc, w) => acc + w.count, 0);
  const quizCount = clampInt(body.quizCount ?? 0, 0, MAX_QUIZ_COUNT);
  const commuteCount = clampInt(body.commuteCount ?? 0, 0, MAX_COMMUTE_COUNT);

  if (words.length === 0 && quizCount === 0 && commuteCount === 0) {
    return { valid: false, error: "Empty batch payload." };
  }

  return {
    valid: true,
    words,
    quizCount: quizCount || (commuteCount === 0 ? Math.min(MAX_QUIZ_COUNT, inferredTotal) : 0),
    commuteCount,
  };
}

/** POST /api/stats/batch — Atomic D1 batch upsert for daily listening stats */
export async function handleStatsBatchPost({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ ok: true, configured: false, acceptedWords: 0 }, 200);
  }

  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: "Batch payload too large." }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const parsed = normalizeBatchPayload(body);
  if (!parsed.valid) {
    return jsonResponse({ ok: false, error: parsed.error }, 400);
  }

  const date = taiwanDateKey();
  const now = Date.now();

  try {
    await runWithSchemaAutoInit(env.DB, async () => {
      const statements = [
        env.DB.prepare(
          `INSERT INTO daily_totals (date, quiz_count, commute_count, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET
             quiz_count = quiz_count + excluded.quiz_count,
             commute_count = commute_count + excluded.commute_count,
             updated_at = excluded.updated_at`
        ).bind(date, parsed.quizCount, parsed.commuteCount, now),
        ...parsed.words.map((w) =>
          env.DB.prepare(
            `INSERT INTO daily_word_stats (date, word_id, count, mistake_count)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(date, word_id) DO UPDATE SET
               count = count + excluded.count,
               mistake_count = mistake_count + excluded.mistake_count`
          ).bind(date, w.id, w.count, w.mistakeCount)
        ),
      ];
      await env.DB.batch(statements);
    });

    return jsonResponse({
      ok: true,
      configured: true,
      date,
      acceptedWords: parsed.words.length,
      quizCount: parsed.quizCount,
      commuteCount: parsed.commuteCount,
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: `Failed to write stats: ${err?.message || "unknown_error"}` },
      500
    );
  }
}

/** GET /api/stats/today — Global daily totals + hot/hard words with 5-minute Edge Cache */
export async function handleStatsTodayGet({ request, env, ctx }) {
  if (!env?.DB) {
    return jsonResponse(
      {
        ok: true,
        configured: false,
        date: taiwanDateKey(),
        quizCount: 0,
        commuteCount: 0,
        totalCount: 0,
        hotWords: [],
        hardWords: [],
      },
      200,
      "no-store"
    );
  }

  const date = taiwanDateKey();
  const url = new URL(request.url);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache
    ? new Request(`${url.origin}/api/stats/today?d=${date}`, { method: "GET" })
    : null;

  if (cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  try {
    const result = await runWithSchemaAutoInit(env.DB, async () => {
      const [totalsRes, hotRes, hardRes] = await env.DB.batch([
        env.DB.prepare(
          `SELECT quiz_count, commute_count, updated_at FROM daily_totals WHERE date = ?`
        ).bind(date),
        env.DB.prepare(
          `SELECT word_id, count, mistake_count
           FROM daily_word_stats
           WHERE date = ?
           ORDER BY count DESC, word_id ASC
           LIMIT 10`
        ).bind(date),
        env.DB.prepare(
          `SELECT word_id, count, mistake_count
           FROM daily_word_stats
           WHERE date = ? AND mistake_count > 0
           ORDER BY mistake_count DESC, count DESC, word_id ASC
           LIMIT 8`
        ).bind(date),
      ]);

      const totalRow = totalsRes?.results?.[0] || null;
      const quizCount = Number(totalRow?.quiz_count || 0);
      const commuteCount = Number(totalRow?.commute_count || 0);

      const hotWords = (hotRes?.results || []).map((r) => ({
        id: r.word_id,
        count: Number(r.count || 0),
        mistakeCount: Number(r.mistake_count || 0),
      }));

      const hardWords = (hardRes?.results || []).map((r) => ({
        id: r.word_id,
        count: Number(r.count || 0),
        mistakeCount: Number(r.mistake_count || 0),
      }));

      return {
        ok: true,
        configured: true,
        date,
        quizCount,
        commuteCount,
        totalCount: quizCount + commuteCount,
        updatedAt: Number(totalRow?.updated_at || Date.now()),
        cacheSeconds: CACHE_TTL_SECONDS,
        hotWords,
        hardWords,
      };
    });

    const response = jsonResponse(
      result,
      200,
      `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`
    );

    if (cacheKey && ctx?.waitUntil) {
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    }
    return response;
  } catch (err) {
    return jsonResponse(
      { ok: false, error: `Failed to read stats: ${err?.message || "unknown_error"}` },
      500,
      "no-store"
    );
  }
}

export function __resetStatsSchemaCacheForTests() {
  schemaBootstrapped = false;
}
