#!/usr/bin/env node
/**
 * MandarinListen — Verify TBCL 2026 7-level vocabulary dataset integrity & coverage
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { maskExampleSentence } from "../public/js/quiz-engine.js";

const dataDir = path.resolve("public/data");
const meta = JSON.parse(fs.readFileSync(path.join(dataDir, "meta.json"), "utf8"));

assert.equal(meta.totalEntries, 13290, `Expected 13,290 TBCL 2026 main words, got ${meta.totalEntries}`);
assert.equal(meta.levels.length, 7, "Expected 7 levels (L1-L7)");
assert.equal(meta.bands.length, 3, "Expected 3 bands (Band A/B/C)");
assert.equal(meta.appendix.affixCount, 73, `Expected 73 affixes, got ${meta.appendix.affixCount}`);
assert.equal(meta.appendix.extendedCount, 146, `Expected 146 extended words, got ${meta.appendix.extendedCount}`);

const expectedLevelCounts = {
  1: 400,  // L1: 183 + L1*: 217
  2: 402,  // L2: 200 + L2*: 202
  3: 467,  // L3: 230 + L3*: 237
  4: 1440, // L4: 699 + L4*: 741
  5: 2642, // L5: 2642
  6: 3854, // L6: 3854
  7: 4085, // L7: 4085
};

const seenIds = new Set();
const allItems = [];
let totalCount = 0;
let enCount = 0;
let pyCount = 0;
let zyCount = 0;
let exCount = 0;
let bandAExCount = 0;
let bandATotal = 0;
let trapCount = 0;
let badMaskCount = 0;

for (let lvl = 1; lvl <= 7; lvl++) {
  const items = JSON.parse(fs.readFileSync(path.join(dataDir, `level-${lvl}.json`), "utf8"));
  assert.equal(
    items.length,
    expectedLevelCounts[lvl],
    `Level ${lvl} expected ${expectedLevelCounts[lvl]} words, got ${items.length}`
  );

  for (const item of items) {
    assert.ok(/^L[1-7]-\d{4}$/.test(item.id), `Invalid word ID: ${item.id}`);
    assert.ok(!seenIds.has(item.id), `Duplicate ID: ${item.id}`);
    seenIds.add(item.id);
    assert.equal(item.l, lvl, `Level mismatch: ${item.id}`);
    assert.ok(item.w && item.h && Array.isArray(item.f) && item.f.length >= 1, `Missing headword fields: ${item.id}`);
    assert.ok(item.py && item.py.trim().length > 0, `Missing Pinyin: ${item.id}`);
    assert.ok(item.zy && item.zy.trim().length > 0, `Missing Zhuyin: ${item.id}`);
    assert.ok(item.en && item.en.trim().length > 0, `Missing English gloss: ${item.id} (${item.w})`);
    assert.ok(Array.isArray(item.tones) && item.tones.length >= 1, `Missing tone array: ${item.id}`);

    totalCount += 1;
    enCount += 1;
    pyCount += 1;
    zyCount += 1;
    if (lvl <= 3) bandATotal += 1;

    if (Array.isArray(item.tp) && item.tp.length > 0) {
      trapCount += 1;
    }

    if (item.ex) {
      exCount += 1;
      if (lvl <= 3) bandAExCount += 1;
      assert.ok(item.ex.zh && item.ex.en && item.ex.match, `Incomplete example fields: ${item.id}`);
      const masked = maskExampleSentence(item.ex);
      if (!masked) badMaskCount += 1;
    }
    allItems.push(item);
  }
}

// Verify all tone-trap references point to valid existing word IDs
let badTrapRefs = 0;
for (const item of allItems) {
  if (!Array.isArray(item.tp)) continue;
  for (const tid of item.tp) {
    if (!seenIds.has(tid) || tid === item.id) {
      badTrapRefs += 1;
    }
  }
}

assert.equal(totalCount, 13290, `Expected 13,290 total words, got ${totalCount}`);
assert.equal(enCount, 13290, "English gloss coverage must be 100%");
assert.equal(pyCount, 13290, "Hanyu Pinyin coverage must be 100%");
assert.equal(zyCount, 13290, "Zhuyin coverage must be 100%");
assert.ok(bandAExCount / bandATotal >= 0.95, `Band A example coverage too low: ${bandAExCount}/${bandATotal}`);
assert.ok(exCount / totalCount >= 0.60, `Overall example coverage too low: ${exCount}/${totalCount}`);
assert.ok(trapCount >= 3000, `Tone/homophone trap count unexpectedly low: ${trapCount}`);
assert.equal(badMaskCount, 0, `Found ${badMaskCount} examples that failed cloze masking`);
assert.equal(badTrapRefs, 0, `Found ${badTrapRefs} dangling tone trap references`);

console.log(
  `[verify-data] PASS: ${totalCount.toLocaleString()} words (L1-L7) | EN 100% | Pinyin/Zhuyin 100% | ` +
    `Band A examples ${((bandAExCount / bandATotal) * 100).toFixed(1)}% | Total examples ${exCount.toLocaleString()} (${((exCount / totalCount) * 100).toFixed(1)}%) | ` +
    `Tone/Homophone traps ${trapCount.toLocaleString()} | Affixes ${meta.appendix.affixCount} | Extended ${meta.appendix.extendedCount} | Cloze errors 0`
);
