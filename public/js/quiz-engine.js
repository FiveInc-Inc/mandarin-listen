/**
 * MandarinListen — Quiz Generator, Tone-Minimal-Pair Traps & Sentence Cloze Engine
 * Pure functional module shared between browser and Node unit tests.
 */

const EN_STOPWORDS = new Set([
  "to", "a", "an", "the", "of", "in", "on", "at", "for", "with", "by", "from",
  "be", "is", "are", "was", "were", "sth", "sb", "or", "and", "as", "it", "one",
]);

const TONE_NAMES = {
  1: "1st (High)",
  2: "2nd (Rising)",
  3: "3rd (Dipping)",
  4: "4th (Falling)",
  5: "Neutral",
};

/** Check whether two English glosses overlap significantly (avoids ambiguous 4-choice distractors) */
export function hasMeaningOverlap(enA = "", enB = "") {
  const tokens = (s) =>
    String(s || "")
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((t) => t.length >= 3 && !EN_STOPWORDS.has(t));

  const setA = new Set(tokens(enA));
  if (setA.size === 0) return false;
  for (const t of tokens(enB)) {
    if (setA.has(t)) return true;
  }
  return false;
}

/** Format phonetic reading string according to Script Aid setting: pinyin | zhuyin | both | hanzi */
export function formatPhoneticAid(wordItem, scriptAid = "pinyin") {
  if (!wordItem) return "";
  if (scriptAid === "hanzi") return "";
  if (scriptAid === "zhuyin") return wordItem.zy || "";
  if (scriptAid === "both") {
    return [wordItem.py, wordItem.zy].filter(Boolean).join(" · ");
  }
  return wordItem.py || "";
}

/** Build a non-spoiler clue string from syllable count and tone contour */
export function formatToneHint(tones = [], levelLabel = "") {
  const arr = Array.isArray(tones) ? tones : [];
  if (arr.length === 0) return levelLabel ? `TBCL L${levelLabel}` : "Listen closely to the tones";
  const syl = `${arr.length} syllable${arr.length === 1 ? "" : "s"}`;
  if (arr.length === 1) {
    return `${syl} · ${TONE_NAMES[arr[0]] || `Tone ${arr[0]}`}`;
  }
  return `${syl} · Tones ${arr.map((t) => (t === 5 ? "neutral" : t)).join(" + ")}`;
}

/** Fisher-Yates shuffle (supports deterministic rng in unit tests) */
export function shuffle(arr, rng = Math.random) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Check whether two words have identical spoken pronunciation AND identical tones
 * (e.g., 必需 bìxū [4,1] vs 必須 bìxū [4,1], 城市 chéngshì vs 程式 chéngshì).
 * Exact homophones cannot be distinguished by isolated audio in Blind Listening
 * (no sentence context), so they must never be used as Blind Listening distractors.
 */
export function isExactHomophone(a, b) {
  if (!a || !b) return false;
  const keyA = String(a.pyKey || "").trim().toLowerCase();
  const keyB = String(b.pyKey || "").trim().toLowerCase();
  const tonesA = Array.isArray(a.tones) ? a.tones : [];
  const tonesB = Array.isArray(b.tones) ? b.tones : [];
  if (keyA && keyB && tonesA.length > 0 && tonesB.length > 0) {
    if (keyA !== keyB || tonesA.length !== tonesB.length) return false;
    for (let i = 0; i < tonesA.length; i += 1) {
      if (tonesA[i] !== tonesB[i]) return false;
    }
    return true;
  }
  const pyA = String(a.py || "").split("/")[0].trim().toLowerCase();
  const pyB = String(b.py || "").split("/")[0].trim().toLowerCase();
  if (pyA && pyB && pyA === pyB) return true;
  const zyA = String(a.zy || "").split("/")[0].trim();
  const zyB = String(b.zy || "").split("/")[0].trim();
  return Boolean(zyA && zyB && zyA === zyB);
}

/**
 * Build Blind Listening 4-choice options (English meanings).
 * Deliberately injects 1-2 tone-minimal-pair trap partners (`target.tp`) whose
 * tones ACTUALLY DIFFER (e.g., 買 mǎi vs 賣 mài, 睡覺 shuìjiào vs 水餃 shuǐjiǎo),
 * while strictly excluding exact homophones (same syllables AND same tones, e.g.
 * 必需 bìxū vs 必須 bìxū) which are indistinguishable without sentence context.
 */
export function buildBlindChoices(target, pool, count = 4, rng = Math.random, byId = null) {
  const lookup =
    byId ||
    new Map(pool.map((w) => [w.id, w]));

  const trapCandidates = [];
  if (Array.isArray(target.tp)) {
    for (const tid of target.tp) {
      const tw = typeof lookup.get === "function" ? lookup.get(tid) : lookup[tid];
      if (!tw || tw.id === target.id || tw.h === target.h) continue;
      if (isExactHomophone(target, tw)) continue;
      if (!tw.en || !tw.en.trim()) continue;
      if (hasMeaningOverlap(target.en, tw.en)) continue;
      trapCandidates.push(tw);
    }
  }

  const sameLenSameLevel = [];
  const sameLenOther = [];
  const fallback = [];
  const targetLen = (target.h || "").length;

  for (const w of pool) {
    if (w.id === target.id || w.h === target.h) continue;
    if (isExactHomophone(target, w)) continue;
    if (!w.en || !w.en.trim()) continue;
    if (hasMeaningOverlap(target.en, w.en)) continue;
    if (trapCandidates.some((t) => t.id === w.id)) continue;

    const sameLen = (w.h || "").length === targetLen;
    if (sameLen && Math.abs(w.l - target.l) <= 1) sameLenSameLevel.push(w);
    else if (sameLen) sameLenOther.push(w);
    else fallback.push(w);
  }

  const distractors = [];
  const usedEn = new Set([target.en]);
  const usedHeads = new Set([target.h]);

  // Inject up to 2 tone/homophone traps first
  const pickedTraps = shuffle(trapCandidates, rng).slice(0, Math.min(2, count - 1));
  for (const cand of pickedTraps) {
    if (usedEn.has(cand.en) || usedHeads.has(cand.h)) continue;
    if (distractors.some((d) => hasMeaningOverlap(d.en, cand.en))) continue;
    usedEn.add(cand.en);
    usedHeads.add(cand.h);
    distractors.push({ ...cand, _isTrap: true });
  }

  for (const bucket of [sameLenSameLevel, sameLenOther, fallback]) {
    for (const cand of shuffle(bucket, rng)) {
      if (distractors.length >= count - 1) break;
      if (usedEn.has(cand.en) || usedHeads.has(cand.h)) continue;
      if (distractors.some((d) => hasMeaningOverlap(d.en, cand.en))) continue;
      usedEn.add(cand.en);
      usedHeads.add(cand.h);
      distractors.push({ ...cand, _isTrap: false });
    }
    if (distractors.length >= count - 1) break;
  }

  const choices = [
    {
      id: target.id,
      word: target.w,
      head: target.h,
      py: target.py,
      zy: target.zy,
      en: target.en,
      level: target.lv || String(target.l),
      isTrap: false,
      isCorrect: true,
    },
    ...distractors.map((d) => ({
      id: d.id,
      word: d.w,
      head: d.h,
      py: d.py,
      zy: d.zy,
      en: d.en,
      level: d.lv || String(d.l),
      isTrap: Boolean(d._isTrap),
      isCorrect: false,
    })),
  ];

  return shuffle(choices, rng);
}

/**
 * Mask target Mandarin word inside a Taiwan Traditional Chinese example sentence.
 * Returns { before, surface, after, maskedZh } or null if not found.
 */
export function maskExampleSentence(example) {
  if (!example || !example.zh || !example.match) {
    return null;
  }
  const idx = example.zh.indexOf(example.match);
  if (idx === -1) {
    return null;
  }
  const surface = example.match;
  const before = example.zh.slice(0, idx);
  const after = example.zh.slice(idx + surface.length);

  return {
    before,
    surface,
    after,
    maskedZh: `${before}______${after}`,
  };
}

/**
 * Build Context Sentence Listening 4-choice options (Mandarin words).
 * Prioritizes tone-minimal-pair / homophone trap partners (`target.tp`) and
 * same-character-length words so learners distinguish words by ear in context.
 */
export function buildContextChoices(target, pool, count = 4, rng = Math.random, byId = null) {
  const lookup =
    byId ||
    new Map(pool.map((w) => [w.id, w]));

  const trapCandidates = [];
  if (Array.isArray(target.tp)) {
    for (const tid of target.tp) {
      const tw = typeof lookup.get === "function" ? lookup.get(tid) : lookup[tid];
      if (!tw || tw.id === target.id || tw.h === target.h) continue;
      trapCandidates.push(tw);
    }
  }

  const targetLen = (target.h || "").length;
  const sameInitial = [];
  const sameLen = [];
  const fallback = [];
  const targetFirstPy = (target.pyKey || "")[0] || "";

  for (const w of pool) {
    if (w.id === target.id || w.h === target.h) continue;
    if (trapCandidates.some((t) => t.id === w.id)) continue;
    const lenMatch = (w.h || "").length === targetLen;
    const pyMatch = targetFirstPy && (w.pyKey || "")[0] === targetFirstPy;
    if (lenMatch && pyMatch) sameInitial.push(w);
    else if (lenMatch) sameLen.push(w);
    else fallback.push(w);
  }

  const distractors = [];
  const usedHeads = new Set([target.h]);

  const orderedBuckets = [
    shuffle(trapCandidates, rng).slice(0, 2).map((w) => ({ ...w, _isTrap: true })),
    shuffle(sameInitial, rng).map((w) => ({ ...w, _isTrap: false })),
    shuffle(sameLen, rng).map((w) => ({ ...w, _isTrap: false })),
    shuffle(fallback, rng).map((w) => ({ ...w, _isTrap: false })),
  ];

  for (const bucket of orderedBuckets) {
    for (const cand of bucket) {
      if (distractors.length >= count - 1) break;
      if (usedHeads.has(cand.h)) continue;
      usedHeads.add(cand.h);
      distractors.push(cand);
    }
    if (distractors.length >= count - 1) break;
  }

  const surface = (target.ex && target.ex.match) || target.h;
  const choices = [
    {
      id: target.id,
      word: target.w,
      head: target.h,
      surface,
      py: target.py,
      zy: target.zy,
      en: target.en,
      isTrap: false,
      isCorrect: true,
    },
    ...distractors.map((d) => ({
      id: d.id,
      word: d.w,
      head: d.h,
      surface: d.h,
      py: d.py,
      zy: d.zy,
      en: d.en,
      isTrap: Boolean(d._isTrap),
      isCorrect: false,
    })),
  ];

  return shuffle(choices, rng);
}
