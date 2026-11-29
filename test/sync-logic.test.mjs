import assert from "node:assert/strict";
import test from "node:test";
import { generateSyncCode, isValidSyncCode, mergeStates, normalizeSyncCode } from "../public/js/sync-logic.js";

test("generateSyncCode produces valid ML-XXXX-XXXX-XXXX codes and normalizeSyncCode cleans input", () => {
  const code = generateSyncCode();
  assert.equal(isValidSyncCode(code), true);
  assert.match(code, /^ML-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);

  const raw = code.toLowerCase().replace(/-/g, " ");
  assert.equal(normalizeSyncCode(raw), code);
  assert.equal(isValidSyncCode("FL-7K9M-2P4X-8Q3R"), false, "Should reject FiveListen FL- prefix");
  assert.equal(isValidSyncCode("ML-0000-1111-OOOO"), false, "Should reject ambiguous 0/1/O chars");
});

test("mergeStates losslessly combines progress by newest lastReviewedAt and max daily counts", () => {
  const local = {
    version: 1,
    settings: { voice: "tw-f", scriptAid: "pinyin" },
    progress: {
      "L1-0001": { reps: 1, lastReviewedAt: 1000 },
      "L1-0002": { reps: 3, lastReviewedAt: 5000 },
    },
    daily: { "2026-11-29": { reviewed: 10, correct: 8, listened: 3 } },
    updatedAt: 5000,
  };
  const remote = {
    version: 1,
    settings: { voice: "tw-m", scriptAid: "both" },
    progress: {
      "L1-0001": { reps: 2, lastReviewedAt: 4000 },
      "L2-0101": { reps: 1, lastReviewedAt: 3000 },
    },
    daily: { "2026-11-29": { reviewed: 6, correct: 9, listened: 12 } },
    updatedAt: 6000,
  };

  const merged = mergeStates(local, remote);
  assert.equal(merged.progress["L1-0001"].reps, 2);
  assert.equal(merged.progress["L1-0002"].reps, 3);
  assert.equal(merged.progress["L2-0101"].reps, 1);
  assert.deepEqual(merged.daily["2026-11-29"], { reviewed: 10, correct: 9, listened: 12 });
  assert.equal(merged.settings.voice, "tw-m");
  assert.equal(merged.settings.scriptAid, "both");
});
