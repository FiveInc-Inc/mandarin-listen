/**
 * MandarinListen — Local State Persistence, Streak Tracking & JSON Backup
 */

const STORAGE_KEY = "mandarinlisten_state_v1";

export const DEFAULT_SETTINGS = {
  voice: "tw-f",            // 'tw-f' (HsiaoChen Female) | 'tw-m' (YunJhe Male)
  scriptAid: "pinyin",      // 'pinyin' | 'zhuyin' | 'both' | 'hanzi'
  uiLang: "",               // '' (auto: ja for Japanese browsers, else en) | 'en' | 'ja' | 'zh-TW'
  rate: 0.9,                // 0.75 | 0.9 | 1.0 | 1.15
  theme: "paper",           // 'paper' | 'dark' | 'eink'
  sessionSize: 15,          // Questions per session
  dailyGoal: 20,            // Daily review goal
  selectedScope: "bandA",   // 'bandA' | 'bandB' | 'bandC' | '1'..'7' | 'traps' | 'mistakes' | 'all'
  autoPlay: true,
  commutePattern: "immersive", // 'immersive' | 'intensive' | 'sentence' | 'bilingual'
  excludeSingleSyllable: true, // Skip ambiguous 1-syllable isolated words in quizzes & commute loop
};

export function todayDateKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function createEmptyState() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    progress: {}, // { [wordId]: CardState }
    daily: {},    // { 'YYYY-MM-DD': { reviewed: number, correct: number, listened: number } }
    updatedAt: Date.now(),
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw);
    return {
      version: 1,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      progress: parsed.progress && typeof parsed.progress === "object" ? parsed.progress : {},
      daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
      updatedAt: parsed.updatedAt || Date.now(),
    };
  } catch {
    return createEmptyState();
  }
}

export function saveState(state) {
  state.updatedAt = Date.now();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore private-mode or quota errors without interrupting study
  }
}

export function recordDailyActivity(state, { reviewed = 0, correct = 0, listened = 0 }) {
  const key = todayDateKey();
  const cur = state.daily[key] || { reviewed: 0, correct: 0, listened: 0 };
  cur.reviewed += reviewed;
  cur.correct += correct;
  cur.listened += listened;
  state.daily[key] = cur;
}

export function computeStreak(dailyMap, now = new Date()) {
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = todayDateKey(cursor);
  const todayAct = dailyMap[todayKey];
  const hasToday = todayAct && (todayAct.reviewed > 0 || todayAct.listened >= 5);

  if (!hasToday) {
    cursor.setDate(cursor.getDate() - 1);
  }

  for (let i = 0; i < 3650; i++) {
    const k = todayDateKey(cursor);
    const act = dailyMap[k];
    if (act && (act.reviewed > 0 || act.listened >= 5)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export function exportBackupJson(state) {
  return JSON.stringify(
    {
      app: "MandarinListen",
      exportedAt: new Date().toISOString(),
      ...state,
    },
    null,
    2
  );
}

export function parseBackupJson(rawText) {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== "object" || typeof parsed.progress !== "object") {
    throw new Error("Invalid backup file format. Please select a MandarinListen JSON backup.");
  }
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
    progress: parsed.progress,
    daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
    updatedAt: Date.now(),
  };
}
