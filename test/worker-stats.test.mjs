import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/worker.js";
import {
  __resetStatsSchemaCacheForTests,
  normalizeBatchPayload,
  taiwanDateKey,
} from "../functions/api/stats.js";
import { StatsCollector } from "../public/js/stats-client.js";

function createMockStatsD1({ startWithoutTables = false } = {}) {
  let tablesExist = !startWithoutTables;
  const totals = new Map();
  const words = new Map();
  let batchCalls = 0;

  return {
    getBatchCalls: () => batchCalls,
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
      };
    },
    async batch(stmts) {
      batchCalls += 1;
      const results = [];
      for (const st of stmts) {
        const sql = st.sql.trim();
        if (/^CREATE\s+(TABLE|INDEX)/i.test(sql)) {
          tablesExist = true;
          results.push({ success: true, results: [] });
          continue;
        }
        if (!tablesExist) {
          throw new Error("D1_ERROR: no such table: daily_word_stats");
        }
        if (sql.includes("INSERT INTO daily_totals")) {
          const [date, q, c, ts] = st.args;
          const prev = totals.get(date) || { quiz_count: 0, commute_count: 0, updated_at: 0 };
          totals.set(date, {
            quiz_count: prev.quiz_count + q,
            commute_count: prev.commute_count + c,
            updated_at: ts,
          });
          results.push({ success: true, results: [] });
        } else if (sql.includes("INSERT INTO daily_word_stats")) {
          const [date, wordId, cnt, mis] = st.args;
          const key = `${date}|${wordId}`;
          const prev = words.get(key) || { date, word_id: wordId, count: 0, mistake_count: 0 };
          words.set(key, {
            date,
            word_id: wordId,
            count: prev.count + cnt,
            mistake_count: prev.mistake_count + mis,
          });
          results.push({ success: true, results: [] });
        } else if (sql.includes("FROM daily_totals")) {
          const [date] = st.args;
          const row = totals.get(date);
          results.push({ success: true, results: row ? [row] : [] });
        } else if (sql.includes("mistake_count > 0")) {
          const [date] = st.args;
          const rows = Array.from(words.values())
            .filter((r) => r.date === date && r.mistake_count > 0)
            .sort((a, b) => b.mistake_count - a.mistake_count || b.count - a.count)
            .slice(0, 8);
          results.push({ success: true, results: rows });
        } else if (sql.includes("FROM daily_word_stats")) {
          const [date] = st.args;
          const rows = Array.from(words.values())
            .filter((r) => r.date === date)
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);
          results.push({ success: true, results: rows });
        }
      }
      return results;
    },
  };
}

test("taiwanDateKey converts UTC timestamps to Taiwan UTC+8 date", () => {
  assert.equal(taiwanDateKey(Date.UTC(2026, 4, 1, 15, 59, 59)), "2026-05-01");
  assert.equal(taiwanDateKey(Date.UTC(2026, 4, 1, 16, 0, 0)), "2026-05-02");
});

test("normalizeBatchPayload validates L1-L7 word IDs and clamps abuse counts", () => {
  const res = normalizeBatchPayload({
    words: [
      { id: "L1-0069", count: 5, mistakeCount: 2 },
      { id: "L1-0069", count: 999, mistakeCount: 999 },
      { id: "L8-0001", count: 10 },
      { id: "DROP TABLE", count: 10 },
      { id: "L7-4085", count: 3, mistakeCount: 10 },
    ],
    quizCount: 9999,
    commuteCount: -5,
  });
  assert.equal(res.valid, true);
  assert.equal(res.words.length, 2);
  assert.deepEqual(res.words[0], { id: "L1-0069", count: 20, mistakeCount: 20 });
  assert.deepEqual(res.words[1], { id: "L7-4085", count: 3, mistakeCount: 3 });
  assert.equal(res.quizCount, 100);
  assert.equal(res.commuteCount, 0);
});

test("Worker /api/stats/batch auto-bootstraps missing tables and /api/stats/today caches 5 minutes at Edge", async () => {
  __resetStatsSchemaCacheForTests();
  const db = createMockStatsD1({ startWithoutTables: true });
  const env = { DB: db };

  const edgeCache = new Map();
  const pendingWaitUntil = [];
  const ctx = {
    waitUntil(p) {
      pendingWaitUntil.push(p);
    },
  };

  const origCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = edgeCache.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        edgeCache.set(req.url, res.clone());
      },
    },
  };

  try {
    const postRes = await worker.fetch(
      new Request("https://mandarin-listen.fiveinc.studio/api/stats/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          words: [
            { id: "L1-0069", count: 3, mistakeCount: 1 },
            { id: "L7-4085", count: 5, mistakeCount: 4 },
          ],
          quizCount: 6,
          commuteCount: 2,
        }),
      }),
      env,
      ctx
    );
    assert.equal(postRes.status, 200);
    const postJson = await postRes.json();
    assert.equal(postJson.ok, true);
    assert.equal(postJson.acceptedWords, 2);

    const getRes1 = await worker.fetch(
      new Request("https://mandarin-listen.fiveinc.studio/api/stats/today"),
      env,
      ctx
    );
    await Promise.all(pendingWaitUntil);
    assert.equal(getRes1.status, 200);
    assert.equal(getRes1.headers.get("Cache-Control"), "public, max-age=300, s-maxage=300");
    const data1 = await getRes1.json();
    assert.equal(data1.totalCount, 8);
    assert.equal(data1.hotWords[0].id, "L7-4085");
    assert.equal(data1.hardWords[0].mistakeCount, 4);

    const callsBefore = db.getBatchCalls();
    const getRes2 = await worker.fetch(
      new Request("https://mandarin-listen.fiveinc.studio/api/stats/today"),
      env,
      ctx
    );
    assert.equal(getRes2.status, 200);
    assert.equal(db.getBatchCalls(), callsBefore, "5-min Edge Cache hit must not query D1 again");
  } finally {
    globalThis.caches = origCaches;
  }
});

test("StatsCollector batches locally, restores queue on offline error, and flushes cleanly when online", async () => {
  const storageMap = new Map();
  const fakeStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, v),
    removeItem: (k) => storageMap.delete(k),
  };

  const sentBodies = [];
  let shouldFail = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    if (shouldFail) throw new Error("offline");
    sentBodies.push(JSON.parse(opts.body));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    const collector = new StatsCollector({ storage: fakeStorage });
    collector.record("L1-0069", { isMistake: false, mode: "quiz" });
    collector.record("L1-0069", { isMistake: true, mode: "quiz" });
    collector.record("L7-4085", { isMistake: false, mode: "commute" });
    assert.equal(sentBodies.length, 0);
    assert.equal(collector.pendingCount(), 3);

    shouldFail = true;
    assert.equal(await collector.flush(), false);
    assert.equal(collector.pendingCount(), 3);

    shouldFail = false;
    assert.equal(await collector.flush(), true);
    assert.equal(collector.pendingCount(), 0);
    assert.equal(sentBodies[0].quizCount, 2);
    assert.equal(sentBodies[0].commuteCount, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
