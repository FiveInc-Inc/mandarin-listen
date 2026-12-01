import assert from "node:assert/strict";
import test from "node:test";
import {
  computeStreak,
  createEmptyState,
  DEFAULT_SETTINGS,
  exportBackupJson,
  parseBackupJson,
  todayDateKey,
} from "../public/js/storage.js";

test("DEFAULT_SETTINGS provides Taiwanese Female voice, Pinyin script aid, and pure-MP3 commute pattern", () => {
  assert.equal(DEFAULT_SETTINGS.voice, "tw-f");
  assert.equal(DEFAULT_SETTINGS.scriptAid, "pinyin");
  assert.equal(DEFAULT_SETTINGS.rate, 0.9);
  assert.equal(DEFAULT_SETTINGS.theme, "paper");
  assert.equal(DEFAULT_SETTINGS.commutePattern, "immersive");
  assert.equal(DEFAULT_SETTINGS.excludeSingleSyllable, true);
});

test("computeStreak counts consecutive active days including yesterday grace window", () => {
  const now = new Date(2026, 10, 29);
  const daily = {
    "2026-11-28": { reviewed: 12, correct: 10, listened: 0 },
    "2026-11-27": { reviewed: 0, correct: 0, listened: 8 },
    "2026-11-26": { reviewed: 5, correct: 5, listened: 0 },
  };
  assert.equal(computeStreak(daily, now), 3);

  daily["2026-11-29"] = { reviewed: 1, correct: 1, listened: 0 };
  assert.equal(computeStreak(daily, now), 4);
});

test("exportBackupJson and parseBackupJson round-trip cleanly", () => {
  const st = createEmptyState();
  st.settings.scriptAid = "zhuyin";
  st.settings.voice = "tw-m";
  st.progress["L1-0001"] = { reps: 2, intervalDays: 4, ease: 2.5, dueAt: 100, lastReviewedAt: 50, lapses: 0, streakCorrect: 2, mistake: false };
  st.daily[todayDateKey()] = { reviewed: 5, correct: 4, listened: 2 };

  const json = exportBackupJson(st);
  assert.match(json, /"app": "MandarinListen"/);

  const restored = parseBackupJson(json);
  assert.equal(restored.settings.scriptAid, "zhuyin");
  assert.equal(restored.settings.voice, "tw-m");
  assert.equal(restored.progress["L1-0001"].reps, 2);

  assert.throws(() => parseBackupJson("{}"), /Invalid backup file format/);
});
