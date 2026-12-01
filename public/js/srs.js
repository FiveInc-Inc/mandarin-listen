/**
 * MandarinListen — Spaced Repetition Scheduler (Enhanced SM-2)
 * Pure functional module shared between browser and Node unit tests.
 *
 * Quality grades:
 *   1 = Missed / didn't recognize (resets streak, enters Mistake Bank, due in 10 min)
 *   3 = Correct with clue or >= 3 replays (short interval)
 *   4 = Correct after 1-2 replays (standard SM-2 step)
 *   5 = Instant recall on first listen (accelerated interval)
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export function createInitialCard(now = Date.now()) {
  return {
    reps: 0,
    intervalDays: 0,
    ease: 2.5,
    dueAt: now,
    lastReviewedAt: 0,
    lapses: 0,
    streakCorrect: 0,
    mistake: false,
  };
}

export function reviewCard(prev, quality, now = Date.now()) {
  const card = { ...createInitialCard(now), ...(prev || {}) };
  const q = Math.max(1, Math.min(5, Math.round(quality)));

  let { reps, intervalDays, ease, lapses, streakCorrect, mistake } = card;

  if (q < 3) {
    reps = 0;
    intervalDays = 0;
    lapses += 1;
    streakCorrect = 0;
    mistake = true;
    ease = Math.max(1.3, +(ease - 0.2).toFixed(2));
    return {
      reps,
      intervalDays,
      ease,
      dueAt: now + 10 * 60 * 1000,
      lastReviewedAt: now,
      lapses,
      streakCorrect,
      mistake,
    };
  }

  if (reps === 0) {
    intervalDays = q === 5 ? 3 : 1;
  } else if (reps === 1) {
    intervalDays = q === 5 ? 6 : q === 4 ? 4 : 2;
  } else {
    const mult = q === 3 ? 0.85 : q === 5 ? 1.25 : 1.0;
    intervalDays = Math.max(1, Math.round(intervalDays * ease * mult));
  }

  reps += 1;
  streakCorrect += 1;
  if (mistake && streakCorrect >= 2) {
    mistake = false;
  }

  ease = +(ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2);
  if (ease < 1.3) ease = 1.3;
  if (ease > 3.0) ease = 3.0;

  return {
    reps,
    intervalDays,
    ease,
    dueAt: now + intervalDays * DAY_MS,
    lastReviewedAt: now,
    lapses,
    streakCorrect,
    mistake,
  };
}

export function getMasteryState(card) {
  if (!card || card.lastReviewedAt === 0) return "new";
  if (card.mistake) return "mistake";
  if (card.intervalDays >= 14 && card.reps >= 3) return "mastered";
  return "learning";
}

export function isDue(card, now = Date.now()) {
  if (!card || card.lastReviewedAt === 0) return false;
  return card.dueAt <= now;
}

export function isSingleSyllableWord(w) {
  if (!w) return false;
  if (Array.isArray(w.tones) && w.tones.length > 0) {
    return w.tones.length <= 1;
  }
  return [...String(w.h || w.w || "").trim()].length <= 1;
}

/**
 * Build a study session queue:
 * Priority: 1. Due mistakes -> 2. Due reviews -> 3. New words (up to dailyNewLimit)
 */
export function buildSessionQueue(words, progressMap, options = {}) {
  const {
    now = Date.now(),
    sessionSize = 15,
    dailyNewLimit = 10,
    onlyMistakes = false,
    onlyDue = false,
    onlyToneTraps = false,
    excludeHomophoneOnlyTraps = false,
    requireExample = false,
    excludeSingleSyllable = false,
  } = options;

  let pool = words;
  if (excludeSingleSyllable) {
    pool = pool.filter((w) => !isSingleSyllableWord(w));
  }
  if (requireExample) {
    pool = pool.filter((w) => w.ex && w.ex.zh && w.ex.match);
  }
  if (onlyToneTraps) {
    pool = pool.filter((w) => Array.isArray(w.tp) && w.tp.length > 0 && (!excludeHomophoneOnlyTraps || w.tt !== "homo"));
  }

  const mistakesDue = [];
  const mistakesOther = [];
  const dueCards = [];
  const newWords = [];
  const fallbackWords = [];

  for (const w of pool) {
    const card = progressMap[w.id];
    if (!card || card.lastReviewedAt === 0) {
      newWords.push(w);
    } else if (card.mistake) {
      if (card.dueAt <= now) mistakesDue.push({ w, due: card.dueAt });
      else mistakesOther.push({ w, due: card.dueAt });
    } else if (card.dueAt <= now) {
      dueCards.push({ w, due: card.dueAt });
    } else {
      fallbackWords.push({ w, due: card.dueAt });
    }
  }

  mistakesDue.sort((a, b) => a.due - b.due);
  mistakesOther.sort((a, b) => a.due - b.due);
  dueCards.sort((a, b) => a.due - b.due);
  fallbackWords.sort((a, b) => a.due - b.due);

  if (onlyMistakes) {
    return [...mistakesDue.map((x) => x.w), ...mistakesOther.map((x) => x.w)].slice(0, sessionSize);
  }

  if (onlyDue) {
    return [...mistakesDue.map((x) => x.w), ...dueCards.map((x) => x.w)].slice(0, sessionSize);
  }

  const queue = [];
  for (const x of mistakesDue) {
    if (queue.length >= sessionSize) break;
    queue.push(x.w);
  }
  for (const x of dueCards) {
    if (queue.length >= sessionSize) break;
    queue.push(x.w);
  }
  let addedNew = 0;
  for (const w of newWords) {
    if (queue.length >= sessionSize || addedNew >= dailyNewLimit) break;
    queue.push(w);
    addedNew += 1;
  }
  for (const x of mistakesOther) {
    if (queue.length >= sessionSize) break;
    queue.push(x.w);
  }
  for (const w of newWords.slice(addedNew)) {
    if (queue.length >= sessionSize) break;
    queue.push(w);
  }
  for (const x of fallbackWords) {
    if (queue.length >= sessionSize) break;
    queue.push(x.w);
  }

  return queue;
}

export function computeStats(words, progressMap, now = Date.now()) {
  let mastered = 0;
  let learning = 0;
  let mistakes = 0;
  let due = 0;
  let unseen = 0;

  for (const w of words) {
    const card = progressMap[w.id];
    const st = getMasteryState(card);
    if (st === "new") unseen += 1;
    else if (st === "mastered") mastered += 1;
    else if (st === "mistake") mistakes += 1;
    else learning += 1;

    if (isDue(card, now)) due += 1;
  }

  return {
    total: words.length,
    mastered,
    learning,
    mistakes,
    due,
    unseen,
    studied: words.length - unseen,
  };
}
