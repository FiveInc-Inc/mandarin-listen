import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/worker.js";

function createMockSyncD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async first() {
          if (this.sql.includes("SELECT payload_json")) {
            return rows.get(this.args[0]) || null;
          }
          return null;
        },
        async run() {
          if (this.sql.includes("INSERT INTO sync_profiles")) {
            const [syncHash, payloadJson, updatedAt, createdAt] = this.args;
            rows.set(syncHash, {
              sync_hash: syncHash,
              payload_json: payloadJson,
              updated_at: updatedAt,
              created_at: createdAt,
            });
          }
          return { success: true };
        },
      };
    },
  };
}

test("Worker /api/sync stores only SHA-256 hashed ML-* keys and round-trips progress JSON", async () => {
  const db = createMockSyncD1();
  const env = { DB: db };
  const code = "ML-7K9M-2P4X-8Q3R";

  // 1. Reject FiveListen FL- code
  const badCodeRes = await worker.fetch(
    new Request("https://mandarin-listen.fiveinc.studio/api/sync", {
      headers: { "X-Sync-Code": "FL-7K9M-2P4X-8Q3R" },
    }),
    env,
    {}
  );
  assert.equal(badCodeRes.status, 400);

  // 2. First GET returns exists: false
  const get1 = await worker.fetch(
    new Request("https://mandarin-listen.fiveinc.studio/api/sync", {
      headers: { "X-Sync-Code": code },
    }),
    env,
    {}
  );
  assert.equal(get1.status, 200);
  const j1 = await get1.json();
  assert.equal(j1.exists, false);

  // 3. PUT writes progress under SHA-256 hash (not plaintext code)
  const putRes = await worker.fetch(
    new Request("https://mandarin-listen.fiveinc.studio/api/sync", {
      method: "PUT",
      headers: { "X-Sync-Code": code, "Content-Type": "application/json" },
      body: JSON.stringify({
        settings: { voice: "tw-m", scriptAid: "zhuyin" },
        progress: { "L1-0069": { reps: 2, intervalDays: 4, lastReviewedAt: 1000 } },
        daily: { "2026-11-29": { reviewed: 10, correct: 9, listened: 0 } },
      }),
    }),
    env,
    {}
  );
  assert.equal(putRes.status, 200);
  assert.equal(db.rows.has(code), false, "Plaintext sync code must never be stored in D1");
  assert.equal(db.rows.size, 1);

  // 4. Second GET retrieves saved state
  const get2 = await worker.fetch(
    new Request("https://mandarin-listen.fiveinc.studio/api/sync", {
      headers: { "X-Sync-Code": code },
    }),
    env,
    {}
  );
  assert.equal(get2.status, 200);
  const j2 = await get2.json();
  assert.equal(j2.exists, true);
  assert.equal(j2.state.settings.scriptAid, "zhuyin");
  assert.equal(j2.state.progress["L1-0069"].reps, 2);
});

test("Worker /api/sync returns 503 configured:false gracefully when D1 DB is unbound", async () => {
  const res = await worker.fetch(
    new Request("https://mandarin-listen.fiveinc.studio/api/sync", {
      headers: { "X-Sync-Code": "ML-7K9M-2P4X-8Q3R" },
    }),
    {},
    {}
  );
  assert.equal(res.status, 503);
  const data = await res.json();
  assert.equal(data.configured, false);
});
