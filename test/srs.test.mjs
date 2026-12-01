import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSessionQueue,
  computeStats,
  DAY_MS,
  getMasteryState,
  isSingleSyllableWord,
  reviewCard,
} from "../public/js/srs.js";

test("reviewCard schedules SM-2 intervals and clears mistake flag after 2 consecutive correct answers", () => {
  const t0 = 1_700_000_000_000;
  const wrong = reviewCard(undefined, 1, t0);
  assert.equal(wrong.mistake, true);
  assert.equal(wrong.reps, 0);
  assert.equal(wrong.lapses, 1);

  const ok1 = reviewCard(wrong, 4, t0 + 1000);
  assert.equal(ok1.mistake, true);
  assert.equal(ok1.streakCorrect, 1);
  assert.equal(ok1.intervalDays, 1);

  const ok2 = reviewCard(ok1, 5, t0 + DAY_MS);
  assert.equal(ok2.mistake, false);
  assert.equal(ok2.streakCorrect, 2);
  assert.equal(ok2.intervalDays, 6);

  const ok3 = reviewCard(ok2, 5, t0 + 7 * DAY_MS);
  assert.ok(ok3.intervalDays >= 14);
  assert.equal(getMasteryState(ok3), "mastered");
});

test("buildSessionQueue prioritizes due mistakes, supports onlyToneTraps, requireExample, and excludeSingleSyllable", () => {
  const now = 1_700_000_000_000;
  const words = [
    { id: "L1-0001", w: "買", h: "買", tones: [3], l: 1, tp: ["L2-0101"], ex: { zh: "我要買茶。", en: "I want to buy tea.", match: "買" } },
    { id: "L1-0002", w: "愛", h: "愛", tones: [4], l: 1, ex: { zh: "我愛台灣。", en: "I love Taiwan.", match: "愛" } },
    { id: "L1-0003", w: "八", h: "八", tones: [1], l: 1 },
    { id: "L1-0010", w: "老師", h: "老師", tones: [3, 1], l: 1, ex: { zh: "老師好。", en: "Hello teacher.", match: "老師" } },
  ];
  const progress = {
    "L1-0002": { reps: 0, intervalDays: 0, ease: 2.3, dueAt: now - 5000, lastReviewedAt: now - 10000, lapses: 1, streakCorrect: 0, mistake: true },
  };

  assert.equal(isSingleSyllableWord(words[0]), true);
  assert.equal(isSingleSyllableWord(words[3]), false);

  const qAll = buildSessionQueue(words, progress, { now, sessionSize: 10 });
  assert.equal(qAll[0].id, "L1-0002");

  const qTraps = buildSessionQueue(words, progress, { now, sessionSize: 10, onlyToneTraps: true });
  assert.deepEqual(qTraps.map((w) => w.id), ["L1-0001"]);

  const qEx = buildSessionQueue(words, progress, { now, sessionSize: 10, requireExample: true });
  assert.deepEqual(qEx.map((w) => w.id), ["L1-0002", "L1-0001", "L1-0010"]);

  const qMulti = buildSessionQueue(words, progress, { now, sessionSize: 10, excludeSingleSyllable: true });
  assert.deepEqual(qMulti.map((w) => w.id), ["L1-0010"]);

  const stats = computeStats(words, progress, now);
  assert.equal(stats.mistakes, 1);
  assert.equal(stats.due, 1);
  assert.equal(stats.unseen, 3);
});
