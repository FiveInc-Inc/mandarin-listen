import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBlindChoices,
  buildContextChoices,
  formatPhoneticAid,
  formatToneHint,
  hasMeaningOverlap,
  isExactHomophone,
  maskExampleSentence,
} from "../public/js/quiz-engine.js";

function seededRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const SAMPLE_POOL = [
  { id: "L1-0069", w: "買", h: "買", l: 1, lv: "1", py: "mǎi", zy: "ㄇㄞˇ", pyKey: "mai", tones: [3], en: "to buy; to purchase", tp: ["L2-0101"], tt: "tone", ex: { zh: "我想買一杯珍珠奶茶。", en: "I want to buy a cup of bubble tea.", match: "買" } },
  { id: "L2-0101", w: "賣", h: "賣", l: 2, lv: "2", py: "mài", zy: "ㄇㄞˋ", pyKey: "mai", tones: [4], en: "to sell; to betray", tp: ["L1-0069"], tt: "tone" },
  { id: "L1-0118", w: "睡覺", h: "睡覺", l: 1, lv: "1", py: "shuìjiào", zy: "ㄕㄨㄟˋ ㄐㄧㄠˋ", pyKey: "shuijiao", tones: [4, 4], en: "to go to bed; to sleep", tp: ["L2-0283"], tt: "tone", ex: { zh: "我每天十一點睡覺。", en: "I go to bed at 11 every day.", match: "睡覺" } },
  { id: "L2-0283", w: "水餃", h: "水餃", l: 2, lv: "2*", py: "shuǐjiǎo", zy: "ㄕㄨㄟˇ ㄐㄧㄠˇ", pyKey: "shuijiao", tones: [3, 3], en: "boiled dumpling", tp: ["L1-0118"], tt: "tone" },
  { id: "L1-0001", w: "愛", h: "愛", l: 1, lv: "1", py: "ài", zy: "ㄞˋ", pyKey: "ai", tones: [4], en: "to love; affection" },
  { id: "L1-0008", w: "吃", h: "吃", l: 1, lv: "1", py: "chī", zy: "ㄔ", pyKey: "chi", tones: [1], en: "to eat; to consume" },
  { id: "L1-0050", w: "老師", h: "老師", l: 1, lv: "1", py: "lǎoshī", zy: "ㄌㄠˇ ㄕ", pyKey: "laoshi", tones: [3, 1], en: "teacher" },
  { id: "L1-0051", w: "朋友", h: "朋友", l: 1, lv: "1", py: "péngyǒu", zy: "ㄆㄥˊ ㄧㄡˇ", pyKey: "pengyou", tones: [2, 3], en: "friend" },
  { id: "L1-0099", w: "購物", h: "購物", l: 1, lv: "1", py: "gòuwù", zy: "ㄍㄡˋ ㄨˋ", pyKey: "gouwu", tones: [4, 4], en: "to purchase goods; shopping" },
  { id: "L4-0025", w: "必需", h: "必需", l: 4, lv: "4", py: "bìxū", zy: "ㄅㄧˋ ㄒㄩ", pyKey: "bixu", tones: [4, 1], en: "to need; to require; essential", tp: ["L3-0009"], tt: "homo", ex: { zh: "空氣是人類的必需品。", en: "Air is a necessity for humans.", match: "必需" } },
  { id: "L3-0009", w: "必須／須", h: "必須", l: 3, lv: "3", py: "bìxū / xū", zy: "ㄅㄧˋ ㄒㄩ", pyKey: "bixu", tones: [4, 1], en: "must; to have to", tp: ["L4-0025"], tt: "homo" },
];

test("formatPhoneticAid supports all 4 Script Aid modes", () => {
  const w = SAMPLE_POOL[0];
  assert.equal(formatPhoneticAid(w, "pinyin"), "mǎi");
  assert.equal(formatPhoneticAid(w, "zhuyin"), "ㄇㄞˇ");
  assert.equal(formatPhoneticAid(w, "both"), "mǎi · ㄇㄞˇ");
  assert.equal(formatPhoneticAid(w, "hanzi"), "");
});

test("formatToneHint describes single and multi-syllable tone patterns", () => {
  assert.match(formatToneHint([3]), /1 syllable.*3rd/);
  assert.equal(formatToneHint([4, 4]), "2 syllables · Tones 4 + 4");
  assert.equal(formatToneHint([4, 5]), "2 syllables · Tones 4 + neutral");
});

test("hasMeaningOverlap catches overlapping English glosses and ignores stopwords", () => {
  assert.equal(hasMeaningOverlap("to buy; to purchase", "to purchase goods; shopping"), true);
  assert.equal(hasMeaningOverlap("to buy; to purchase", "to sell; to betray"), false);
});

test("isExactHomophone distinguishes exact homophones (必需/必須) from tone minimal pairs (睡覺/水餃)", () => {
  const bixu1 = SAMPLE_POOL.find((w) => w.id === "L4-0025");
  const bixu2 = SAMPLE_POOL.find((w) => w.id === "L3-0009");
  const shuijiao1 = SAMPLE_POOL.find((w) => w.id === "L1-0118");
  const shuijiao2 = SAMPLE_POOL.find((w) => w.id === "L2-0283");
  assert.equal(isExactHomophone(bixu1, bixu2), true);
  assert.equal(isExactHomophone(shuijiao1, shuijiao2), false);
});

test("buildBlindChoices injects tone-minimal-pair traps, avoids synonymous glosses, and excludes exact homophones", () => {
  const byId = new Map(SAMPLE_POOL.map((w) => [w.id, w]));
  const target = SAMPLE_POOL[0]; // 買 (trap: 賣)
  const choices = buildBlindChoices(target, SAMPLE_POOL, 4, seededRng(7), byId);

  assert.equal(choices.length, 4);
  assert.equal(choices.filter((c) => c.isCorrect).length, 1);
  assert.ok(choices.some((c) => c.id === "L2-0101" && c.isTrap), "Should inject tone minimal pair 賣 as trap");
  assert.ok(!choices.some((c) => c.id === "L1-0099"), "Should exclude overlapping meaning 'to purchase goods'");

  // Exact homophone 必須 (bìxū) must NEVER appear as a Blind Listening distractor for 必需 (bìxū)
  const bixuTarget = SAMPLE_POOL.find((w) => w.id === "L4-0025");
  const bixuChoices = buildBlindChoices(bixuTarget, SAMPLE_POOL, 4, seededRng(13), byId);
  assert.equal(bixuChoices.length, 4);
  assert.ok(
    !bixuChoices.some((c) => c.id === "L3-0009"),
    "Blind listening must exclude exact homophone 必須 when target is 必需"
  );
});

test("maskExampleSentence cleanly masks Mandarin target substring", () => {
  const res = maskExampleSentence(SAMPLE_POOL[2].ex);
  assert.ok(res);
  assert.equal(res.before, "我每天十一點");
  assert.equal(res.surface, "睡覺");
  assert.equal(res.after, "。");
  assert.equal(res.maskedZh, "我每天十一點______。");
  assert.equal(maskExampleSentence({ zh: "今天天氣很好。", match: "水餃" }), null);
});

test("buildContextChoices prioritizes tone-minimal-pair partner 水餃 for 睡覺 and allows homophone 必須 in context", () => {
  const byId = new Map(SAMPLE_POOL.map((w) => [w.id, w]));
  const target = SAMPLE_POOL[2]; // 睡覺 (trap: 水餃)
  const choices = buildContextChoices(target, SAMPLE_POOL, 4, seededRng(11), byId);

  assert.equal(choices.length, 4);
  assert.equal(choices.filter((c) => c.isCorrect).length, 1);
  assert.ok(choices.some((c) => c.id === "L2-0283" && c.isTrap), "Should include 水餃 as tone trap distractor");

  const bixuTarget = SAMPLE_POOL.find((w) => w.id === "L4-0025");
  const ctxChoices = buildContextChoices(bixuTarget, SAMPLE_POOL, 4, seededRng(13), byId);
  assert.ok(
    ctxChoices.some((c) => c.id === "L3-0009" && c.isTrap),
    "Context cloze with full sentence should keep homophone 必須 as a valid context trap"
  );
});
