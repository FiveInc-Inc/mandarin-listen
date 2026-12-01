/**
 * MandarinListen — Main Frontend Application Controller
 * English-first mobile-first PWA for Taiwanese Traditional Mandarin (TBCL 2026).
 */

import { AudioEngine, waitMs } from "./audio-engine.js";
import { buildAndroidIntentUrl, buildLineShareUrl, detectInAppBrowser } from "./browser-guard.js";
import { DataStore } from "./data-store.js";
import {
  buildBlindChoices,
  buildContextChoices,
  formatPhoneticAid,
  formatToneHint,
  maskExampleSentence,
  shuffle,
} from "./quiz-engine.js";
import { buildSessionQueue, computeStats, getMasteryState, isSingleSyllableWord, reviewCard } from "./srs.js";
import {
  computeStreak,
  createEmptyState,
  exportBackupJson,
  loadState,
  parseBackupJson,
  recordDailyActivity,
  saveState,
  todayDateKey,
} from "./storage.js";
import { getSavedSyncCode, setSavedSyncCode, syncWithCloud } from "./sync-client.js";
import { generateSyncCode, normalizeSyncCode } from "./sync-logic.js";
import { initScreenCodeDebugger } from "./screen-code.js";
import { StatsCollector } from "./stats-client.js";
import {
  applyDomTranslations,
  detectDefaultLocale,
  normalizeLocale,
  SUPPORTED_LOCALES,
  t,
} from "./i18n.js";

const $ = (id) => document.getElementById(id);

const THEMES = [
  { key: "paper", i18nKey: "themePaper" },
  { key: "dark", i18nKey: "themeDark" },
  { key: "eink", i18nKey: "themeEink" },
];

const SCRIPT_MODES = [
  { key: "pinyin", label: "Pinyin", i18nKey: "scriptPinyinDesc" },
  { key: "zhuyin", label: "ㄅㄆㄇ", i18nKey: "scriptZhuyinDesc" },
  { key: "both", label: "Both", i18nKey: "scriptBothDesc" },
  { key: "hanzi", label: "漢字", i18nKey: "scriptHanziDesc" },
];

const RATES = [0.75, 0.9, 1.0, 1.15];

function getLang() {
  if (state?.settings?.uiLang) {
    return normalizeLocale(state.settings.uiLang);
  }
  return detectDefaultLocale();
}

function tr(key, params) {
  return t(getLang(), key, params);
}

function getScopeLabel(scope) {
  if (scope === "bandA") return tr("scopeBandA");
  if (scope === "bandB") return tr("scopeBandB");
  if (scope === "bandC") return tr("scopeBandC");
  if (scope === "traps") return tr("scopeTraps");
  if (scope === "mistakes") return tr("scopeMistakes");
  if (scope === "all") return tr("scopeAll");
  if (/^[1-7]$/.test(String(scope))) return tr("scopeLevel", { lvl: scope });
  return String(scope);
}

const store = new DataStore();
const audio = new AudioEngine();
const statsClient = new StatsCollector();
let state = loadState();
let activeTab = "home";
let activeModalCode = null;
let screenDebug = null;
const trendsState = {
  tab: "hot", // 'hot' | 'hard'
  data: null,
  lastFetchedAt: 0,
};

const quiz = {
  mode: null, // 'blind' | 'context'
  viewState: "idle", // 'idle' | 'question' | 'reveal' | 'summary' | 'empty'
  queue: [],
  pool: [],
  idx: 0,
  answered: false,
  replays: 0,
  usedClue: false,
  correctCount: 0,
  missedWords: [],
  choices: [],
  lastChosenIdx: -1,
};

const commute = {
  playing: false,
  list: [],
  idx: 0,
  abortCtrl: null,
  stopAt: 0,
};

const library = {
  loaded: false,
  allWords: [],
  filter: "all",
  query: "",
  limit: 60,
};

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function phoneticText(wordItem) {
  return formatPhoneticAid(wordItem, state.settings.scriptAid || "pinyin");
}

function applyHeaderSettings() {
  const { voice, scriptAid, rate, theme } = state.settings;
  const lang = getLang();
  document.documentElement.setAttribute("data-theme", theme);
  applyDomTranslations(lang);
  audio.setConfig({ voice, rate });

  const scriptObj = SCRIPT_MODES.find((s) => s.key === scriptAid) || SCRIPT_MODES[0];
  $("btn-script").textContent = scriptObj.label;
  $("btn-voice").textContent = voice === "tw-m" ? "TW ♂" : "TW ♀";
  $("btn-rate").textContent = `${rate}x`;
  const themeObj = THEMES.find((t) => t.key === theme) || THEMES[0];
  $("btn-theme").textContent = tr(themeObj.i18nKey);

  const langObj = SUPPORTED_LOCALES.find((l) => l.key === lang) || SUPPORTED_LOCALES[0];
  const langBtn = $("btn-lang");
  if (langBtn) langBtn.textContent = langObj.short;
  const langSel = $("setting-ui-lang");
  if (langSel) langSel.value = lang;

  const badge = $("audio-engine-badge");
  if (badge) badge.textContent = audio.getEngineLabel(1);
  screenDebug?.update();
}

function refreshAllLocaleViews() {
  applyHeaderSettings();
  renderSyncUi();
  if (activeTab === "home") {
    refreshHome();
  } else if (activeTab === "commute") {
    renderCommuteDisplay(commute.playing ? $("commute-phase").textContent : tr("commuteReady"));
  } else if (activeTab === "library" && library.loaded) {
    renderLibraryList();
    renderAppendix();
  } else if ((activeTab === "blind" || activeTab === "context") && quiz.viewState === "reveal") {
    renderQuizRevealCard(quiz.lastChosenIdx);
  }
}

function refreshVisiblePhonetics() {
  if (activeTab === "home") {
    renderGlobalTrends();
  } else if (activeTab === "commute") {
    renderCommuteDisplay($("commute-phase").textContent);
  } else if (activeTab === "library" && library.loaded) {
    renderLibraryList();
    renderAppendix();
  } else if (activeTab === "context" && quiz.viewState === "question") {
    renderContextChoiceButtons();
  } else if ((activeTab === "blind" || activeTab === "context") && quiz.viewState === "reveal") {
    renderQuizRevealCard(quiz.lastChosenIdx);
  }
}

/* ==================== In-Page Modals (No native alert/confirm) ==================== */
function openModal(title, bodyHtml, modalCode = "MLM-DIALOG") {
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = bodyHtml;
  const el = $("modal-backdrop");
  el.dataset.screenModal = modalCode;
  el.classList.add("open");
  activeModalCode = modalCode;
  screenDebug?.update();
}

function closeModal() {
  const el = $("modal-backdrop");
  el.classList.remove("open");
  delete el.dataset.screenModal;
  activeModalCode = null;
  screenDebug?.update();
}

function openConfirmModal({ title, message, confirmLabel = "Confirm", danger = false, modalCode = "MLM-DIALOG", onConfirm }) {
  openModal(
    title,
    `
      <p style="margin: 0 0 16px; color: var(--ink-secondary);">${escapeHtml(message)}</p>
      <div style="display:flex; gap:10px; justify-content:flex-end;">
        <button id="modal-cancel-btn" class="btn btn-sm" type="button">Cancel</button>
        <button id="modal-ok-btn" class="btn btn-sm ${danger ? "btn-danger" : "btn-primary"}" type="button">${escapeHtml(confirmLabel)}</button>
      </div>
    `,
    modalCode
  );
  $("modal-cancel-btn").onclick = closeModal;
  $("modal-ok-btn").onclick = () => {
    closeModal();
    onConfirm();
  };
}

function buildToneTrapsMarkup(wordItem) {
  if (!Array.isArray(wordItem.tp) || !wordItem.tp.length) return "";
  const partners = wordItem.tp
    .map((tid) => store.getById(tid))
    .filter(Boolean);
  if (!partners.length) return "";

  const label =
    wordItem.tt === "homo"
      ? tr("trapTitleHomo")
      : tr("trapTitleTone");

  return `
    <div class="tone-trap-box">
      <p class="tone-trap-title">${label}</p>
      <div class="trap-pills">
        ${partners
          .map((p) => {
            const ph = phoneticText(p) || p.py;
            const shortEn = (p.en || "").split(";")[0].trim();
            return `
              <button class="trap-pill-btn" type="button" data-trap-play="${p.id}" title="Play ${escapeHtml(p.w)} (${escapeHtml(p.py)})">
                <span>🔊</span>
                <span class="trap-pill-hanzi">${escapeHtml(p.w)}</span>
                ${ph ? `<span>${escapeHtml(ph)}</span>` : ""}
                <span class="section-meta">— ${escapeHtml(shortEn)}</span>
              </button>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

function bindTrapPlayButtons(container) {
  container.querySelectorAll("[data-trap-play]").forEach((btn) => {
    btn.onclick = () => {
      const w = store.getById(btn.dataset.trapPlay);
      if (w) audio.speakWord(w);
    };
  });
}

function openWordDetail(wordItem) {
  const card = state.progress[wordItem.id];
  const mastery = getMasteryState(card);
  const variants = wordItem.f && wordItem.f.length > 1 ? wordItem.f.join(" · ") : "";
  const isMistake = Boolean(card && card.mistake);
  const ph = phoneticText(wordItem);
  const trapHtml = buildToneTrapsMarkup(wordItem);

  openModal(
    `${wordItem.w} · TBCL L${wordItem.lv} (Band ${wordItem.b})`,
    `
      <div class="reveal-word-row">
        <span class="reveal-hanzi">${escapeHtml(wordItem.w)}</span>
        ${ph ? `<span class="reveal-phonetic">${escapeHtml(ph)}</span>` : ""}
        <span class="reveal-level-pill">L${escapeHtml(wordItem.lv)} · Band ${escapeHtml(wordItem.b)}</span>
      </div>
      <p class="section-meta" style="margin:6px 0 0;">
        Pinyin: <strong>${escapeHtml(wordItem.py)}</strong> · Zhuyin: <strong>${escapeHtml(wordItem.zy)}</strong>
      </p>
      ${variants ? `<p class="section-meta" style="margin:4px 0 0;">Variants: ${escapeHtml(variants)}</p>` : ""}
      <p class="reveal-en">${escapeHtml(wordItem.en)}</p>
      ${wordItem.enFull && wordItem.enFull !== wordItem.en ? `<p class="reveal-en-full">${escapeHtml(wordItem.enFull)}</p>` : ""}
      ${trapHtml}
      ${
        wordItem.ex
          ? `<div class="example-box">
               <p class="example-zh">${escapeHtml(wordItem.ex.zh)}</p>
               <p class="example-en">${escapeHtml(wordItem.ex.en)}</p>
             </div>`
          : ""
      }
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:14px;">
        <button id="md-play-word" class="btn btn-sm btn-primary" type="button">🔊 Play Word</button>
        <button id="md-play-slow" class="btn btn-sm" type="button">🐢 Slow</button>
        ${wordItem.ex ? `<button id="md-play-ex" class="btn btn-sm" type="button">💬 Sentence</button>` : ""}
        <button id="md-toggle-mistake" class="btn btn-sm ${isMistake ? "btn-warm" : ""}" type="button">
          ${isMistake ? "Remove Mistake" : "Add to Mistakes"}
        </button>
      </div>
      <p class="section-meta" style="margin-top:12px;">
        Status: ${masteryLabel(mastery)}${card && card.reps ? ` · ${card.reps} reviews · next in ${card.intervalDays}d` : ""}
      </p>
    `,
    "MLM-WORD"
  );

  const modalBody = $("modal-body");
  bindTrapPlayButtons(modalBody);
  $("md-play-word").onclick = () => audio.speakWord(wordItem);
  $("md-play-slow").onclick = () => audio.speakWord(wordItem, { rate: 0.72 });
  const exBtn = $("md-play-ex");
  if (exBtn) exBtn.onclick = () => audio.speakExample(wordItem);
  $("md-toggle-mistake").onclick = () => {
    const prev = state.progress[wordItem.id];
    if (prev && prev.mistake) {
      state.progress[wordItem.id] = { ...prev, mistake: false };
      showToast(`Removed ${wordItem.h} from Mistake Bank`);
    } else {
      state.progress[wordItem.id] = reviewCard(prev, 1);
      showToast(`Added ${wordItem.h} to Mistake Bank`);
    }
    saveState(state);
    refreshHome();
    if (activeTab === "library") renderLibraryList();
    openWordDetail(wordItem);
  };
}

function masteryLabel(st) {
  if (st === "mastered") return tr("masteryMastered");
  if (st === "mistake") return tr("masteryMistake");
  if (st === "learning") return tr("masteryLearning");
  return tr("masteryNew");
}

function syncViewportLock() {
  if (typeof document === "undefined") return;
  const shouldLock =
    (activeTab === "blind" || activeTab === "context") &&
    (quiz.viewState === "question" || quiz.viewState === "reveal");
  document.body.classList.toggle("quiz-viewport-lock", shouldLock);
  if (shouldLock && typeof window !== "undefined") {
    window.scrollTo(0, 0);
  }
}

/* ==================== Navigation ==================== */
function switchTab(tabName) {
  if (activeTab === "commute" && tabName !== "commute" && commute.playing) {
    stopCommute();
  }
  if (tabName !== "blind" && tabName !== "context") {
    audio.stop();
  }
  activeTab = tabName;

  document.querySelectorAll(".view-panel").forEach((p) => p.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.remove("active"));

  const panel = $(`view-${tabName}`);
  if (panel) panel.classList.add("active");
  const navBtn = document.querySelector(`.nav-item[data-tab="${tabName}"]`);
  if (navBtn) navBtn.classList.add("active");

  if (tabName === "home") {
    refreshHome();
  } else if (tabName === "blind" && quiz.mode !== "blind") {
    startQuiz("blind");
  } else if (tabName === "context" && quiz.mode !== "context") {
    startQuiz("context");
  } else if (tabName === "commute") {
    prepareCommutePreview();
  } else if (tabName === "library") {
    ensureLibraryLoaded();
  }
  syncViewportLock();
  screenDebug?.update();
}

/* ==================== 1. HOME: DAILY 5 MINUTES ==================== */
async function refreshHome() {
  const meta = await store.loadMeta();
  const scope = state.settings.selectedScope || "bandA";

  document.querySelectorAll("#home-scope-strip .chip").forEach((c) => {
    c.classList.toggle("active", c.dataset.scope === scope);
  });

  const allWords = await store.loadAll();
  const scopedWords = filterWordsByScope(allWords, scope);
  const stats = computeStats(scopedWords, state.progress);
  const totalStats = computeStats(allWords, state.progress);

  const streak = computeStreak(state.daily);
  const todayAct = state.daily[todayDateKey()] || { reviewed: 0, correct: 0, listened: 0 };
  const goal = state.settings.dailyGoal || 20;
  const pct = Math.min(100, Math.round((todayAct.reviewed / goal) * 100));
  const todayAcc = todayAct.reviewed > 0 ? Math.round((todayAct.correct / todayAct.reviewed) * 100) : null;
  const accStr = todayAcc !== null ? tr("accSuffix", { acc: todayAcc }) : "";

  $("home-streak").textContent = String(streak);
  $("kpi-due").textContent = String(stats.due);
  $("kpi-mistakes").textContent = String(totalStats.mistakes);
  $("kpi-mastered").textContent = String(totalStats.mastered);
  if (todayAct.reviewed >= goal) {
    $("home-goal-text").textContent = tr("goalMet", { reviewed: todayAct.reviewed, goal, acc: accStr });
  } else {
    $("home-goal-text").textContent = tr("goalProgress", { reviewed: todayAct.reviewed, goal, acc: accStr });
  }
  $("home-goal-fill").style.width = `${pct}%`;

  if (stats.due > 0) {
    $("home-headline").textContent = tr("homeHeadlineDue", { due: stats.due });
  } else if (todayAct.reviewed >= goal) {
    $("home-headline").textContent = tr("homeHeadlineGoalMet");
  } else {
    $("home-headline").textContent = tr("homeHeadlineScope", { scope: getScopeLabel(scope) });
  }
  $("home-subtitle").textContent = tr("homeSubtitle", {
    total: meta.totalEntries.toLocaleString(),
    studied: totalStats.studied.toLocaleString(),
  });

  const listEl = $("home-level-list");
  listEl.innerHTML = meta.levels
    .map((lv) => {
      const lvWords = store.levels.get(lv.level) || [];
      const st = computeStats(lvWords, state.progress);
      const lvPct = lvWords.length ? Math.round((st.studied / lvWords.length) * 100) : 0;
      const bandClass = lv.band === "B" ? "band-b" : lv.band === "C" ? "band-c" : "";
      const bandLabel = lv.band === "A" ? tr("bandBasic") : lv.band === "B" ? tr("bandIntermediate") : tr("bandProficient");
      const misPart = st.mistakes ? tr("levelRowMistakes", { mistakes: st.mistakes }) : "";
      return `
        <button class="level-row" type="button" data-pick-level="${lv.level}">
          <div style="text-align:left;">
            <div class="level-tag">Level ${lv.level}</div>
            <span class="level-badge-band ${bandClass}">Band ${lv.band} · ${bandLabel}</span>
          </div>
          <div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${lvPct}%"></div>
            </div>
            <div class="section-meta" style="text-align:left; margin-top:4px;">
              ${tr("levelRowStats", { studied: st.studied, mastered: st.mastered, mistakes: misPart })}
            </div>
          </div>
          <div class="level-nums">${lv.count.toLocaleString()}</div>
        </button>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-pick-level]").forEach((btn) => {
    btn.onclick = () => {
      state.settings.selectedScope = btn.dataset.pickLevel;
      saveState(state);
      refreshHome();
      showToast(tr("toastScopeSwitched", { lvl: btn.dataset.pickLevel }));
    };
  });

  loadGlobalTrends();
}

async function loadGlobalTrends({ force = false } = {}) {
  const card = $("home-trends-card");
  if (!card) return;
  if (!force && trendsState.data && Date.now() - trendsState.lastFetchedAt < 60_000) {
    renderGlobalTrends();
    return;
  }
  const data = await statsClient.fetchTodayTrends();
  if (!data) {
    const listEl = $("trends-word-list");
    if (listEl && !trendsState.data) {
      listEl.innerHTML = `<p class="section-meta" style="margin:6px 0 0;">${escapeHtml(tr("trendsOffline"))}</p>`;
    }
    return;
  }
  trendsState.data = data;
  trendsState.lastFetchedAt = Date.now();
  renderGlobalTrends();
}

function renderGlobalTrends() {
  const card = $("home-trends-card");
  const data = trendsState.data;
  if (!card || !data) return;

  if (data.configured === false) {
    card.style.display = "none";
    return;
  }
  card.style.display = "block";

  const totalEl = $("trends-total-count");
  const subEl = $("trends-total-sub");
  const metaEl = $("trends-meta");
  const listEl = $("trends-word-list");

  const total = Number(data.totalCount || 0);
  totalEl.textContent = `${total.toLocaleString()}`;
  subEl.textContent =
    total > 0
      ? tr("trendsTotalSubLive", {
          quiz: Number(data.quizCount || 0).toLocaleString(),
          commute: Number(data.commuteCount || 0).toLocaleString(),
        })
      : tr("trendsTotalSubFresh");
  if (metaEl && data.date) {
    metaEl.textContent = tr("trendsMetaLive", { date: data.date });
  }

  const isHard = trendsState.tab === "hard";
  const rows = (isHard ? data.hardWords : data.hotWords) || [];
  if (!rows.length) {
    listEl.innerHTML = `<p class="section-meta" style="margin:6px 0 0;">${escapeHtml(
      isHard ? tr("trendsEmptyHard") : tr("trendsEmptyHot")
    )}</p>`;
    return;
  }

  listEl.innerHTML = rows
    .slice(0, 8)
    .map((entry, idx) => {
      const w = store.getById(entry.id);
      if (!w) return "";
      const ph = phoneticText(w);
      const countText = isHard ? tr("trendsMisses", { n: entry.mistakeCount }) : `${entry.count}×`;
      return `
        <div class="trend-row">
          <span class="trend-rank ${idx < 3 ? "top" : ""}">${idx + 1}</span>
          <button class="word-play-mini" type="button" data-trend-play="${w.id}" aria-label="Play ${escapeHtml(w.h)}">🔊</button>
          <div class="word-body" data-trend-open="${w.id}">
            <div class="word-line-1">
              <span class="word-hanzi">${escapeHtml(w.w)}</span>
              ${ph ? `<span class="word-phonetic-inline">${escapeHtml(ph)}</span>` : ""}
              <span class="word-meta-tag">L${escapeHtml(w.lv)}</span>
            </div>
            <div class="word-en-preview">${escapeHtml(w.en)}</div>
          </div>
          <span class="trend-count ${isHard ? "hard" : ""}">${countText}</span>
        </div>
      `;
    })
    .filter(Boolean)
    .join("");

  listEl.querySelectorAll("[data-trend-play]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const w = store.getById(btn.dataset.trendPlay);
      if (w) audio.speakWord(w);
    };
  });
  listEl.querySelectorAll("[data-trend-open]").forEach((el) => {
    el.onclick = () => {
      const w = store.getById(el.dataset.trendOpen);
      if (w) openWordDetail(w);
    };
  });
}

function filterWordsByScope(allWords, scope) {
  if (scope === "bandA") return allWords.filter((w) => w.l <= 3);
  if (scope === "bandB") return allWords.filter((w) => w.l === 4 || w.l === 5);
  if (scope === "bandC") return allWords.filter((w) => w.l >= 6);
  if (scope === "traps") return allWords.filter((w) => Array.isArray(w.tp) && w.tp.length > 0);
  if (scope === "mistakes") return allWords.filter((w) => state.progress[w.id]?.mistake);
  if (scope === "all") return allWords;
  const n = Number(scope);
  if (n >= 1 && n <= 7) return allWords.filter((w) => w.l === n);
  return allWords.filter((w) => w.l <= 3);
}

/* ==================== 2 & 3. BLIND LISTENING & CONTEXT CLOZE ==================== */
function startQuiz(mode, overrideScope = null) {
  const cached = store.getAllCached();
  if (cached) {
    _beginQuizWithWords(mode, overrideScope, cached);
    return;
  }
  store.loadAll().then((allWords) => {
    _beginQuizWithWords(mode, overrideScope, allWords);
  });
}

function _beginQuizWithWords(mode, overrideScope, allWords) {
  const scope = overrideScope || state.settings.selectedScope || "bandA";
  const scoped = filterWordsByScope(allWords, scope);
  const requireExample = mode === "context";
  const excludeSingleSyllable = state.settings.excludeSingleSyllable !== false;

  const queue = buildSessionQueue(scoped, state.progress, {
    sessionSize: state.settings.sessionSize || 15,
    dailyNewLimit: Math.max(8, Math.round((state.settings.sessionSize || 15) * 0.65)),
    onlyMistakes: scope === "mistakes",
    onlyToneTraps: scope === "traps",
    excludeHomophoneOnlyTraps: mode === "blind",
    requireExample,
    excludeSingleSyllable,
  });

  const basePool = scoped.length >= 20 ? scoped : allWords;
  const filteredPool = excludeSingleSyllable ? basePool.filter((w) => !isSingleSyllableWord(w)) : basePool;

  quiz.mode = mode;
  quiz.queue = queue;
  quiz.pool = filteredPool.length >= 20 ? filteredPool : allWords.filter((w) => !excludeSingleSyllable || !isSingleSyllableWord(w));
  quiz.idx = 0;
  quiz.answered = false;
  quiz.replays = 0;
  quiz.usedClue = false;
  quiz.correctCount = 0;
  quiz.missedWords = [];
  quiz.lastChosenIdx = -1;

  const prefix = mode === "blind" ? "blind" : "context";
  $(`${prefix}-scope-label`).textContent = getScopeLabel(scope);
  $(`${prefix}-summary`).style.display = "none";
  $(`${prefix}-stage-wrap`).style.display = "block";

  if (queue.length === 0) {
    quiz.viewState = "empty";
    $(`${prefix}-stage-wrap`).classList.remove("is-revealed");
    $(`${prefix}-stage-wrap`).style.display = "none";
    $(`${prefix}-summary`).style.display = "block";
    $(`${prefix}-summary`).innerHTML = `
      <div class="empty-state">
        <p style="font-size:1.05rem; font-weight:800; margin:0 0 8px;">${escapeHtml(tr("emptyScopeTitle"))}</p>
        <p style="margin:0 0 16px;">${escapeHtml(
          scope === "mistakes" ? tr("emptyScopeMistakes") : tr("emptyScopeOther")
        )}</p>
        <button class="btn btn-primary" type="button" id="${prefix}-empty-home">${escapeHtml(tr("btnBackToHome"))}</button>
      </div>
    `;
    $(`${prefix}-empty-home`).onclick = () => switchTab("home");
    syncViewportLock();
    screenDebug?.update();
    return;
  }

  renderQuizQuestion();
}

function renderContextChoiceButtons() {
  $("context-choices").innerHTML = quiz.choices
    .map((ch, i) => {
      const ph = formatPhoneticAid(ch, state.settings.scriptAid || "pinyin");
      return `
        <button class="choice-btn" type="button" data-choice="${i}">
          <span class="choice-key">${i + 1}</span>
          <span class="choice-zh-wrap">
            <span class="choice-hanzi">${escapeHtml(ch.word)}</span>
            ${ph ? `<span class="choice-phonetic">${escapeHtml(ph)}</span>` : ""}
          </span>
        </button>
      `;
    })
    .join("");

  $("context-choices").querySelectorAll(".choice-btn").forEach((btn) => {
    btn.onclick = () => handleQuizAnswer(Number(btn.dataset.choice));
  });
}

function renderQuizQuestion() {
  const mode = quiz.mode;
  const prefix = mode === "blind" ? "blind" : "context";
  const word = quiz.queue[quiz.idx];
  const total = quiz.queue.length;

  quiz.viewState = "question";
  quiz.answered = false;
  quiz.replays = 0;
  quiz.usedClue = false;
  quiz.lastChosenIdx = -1;
  $(`${prefix}-stage-wrap`).classList.remove("is-revealed");
  syncViewportLock();
  screenDebug?.update();

  $(`${prefix}-progress`).textContent = `${quiz.idx + 1} / ${total}`;
  $(`${prefix}-bar`).style.width = `${Math.round((quiz.idx / total) * 100)}%`;
  $(`${prefix}-reveal`).style.display = "none";
  $(`${prefix}-reveal`).innerHTML = "";

  if (mode === "blind") {
    quiz.choices = buildBlindChoices(word, quiz.pool, 4, Math.random, store.byId);
    const hasActiveTrap = quiz.choices.some((c) => c.isTrap);
    const tagEl = $("blind-tag");
    if (hasActiveTrap) {
      tagEl.textContent = tr("blindTagTrap", { lv: word.lv });
      tagEl.className = "stage-pill warn";
    } else {
      tagEl.textContent = tr("blindTagNormal", { lv: word.lv });
      tagEl.className = "stage-pill";
    }
    $("blind-hint-line").textContent = tr("blindHintDefault");

    $("blind-choices").innerHTML = quiz.choices
      .map(
        (ch, i) => `
          <button class="choice-btn" type="button" data-choice="${i}">
            <span class="choice-key">${i + 1}</span>
            <span class="choice-text">${escapeHtml(ch.en)}</span>
          </button>
        `
      )
      .join("");

    $("blind-choices").querySelectorAll(".choice-btn").forEach((btn) => {
      btn.onclick = () => handleQuizAnswer(Number(btn.dataset.choice));
    });

    if (state.settings.autoPlay) {
      playCurrentQuizAudio(state.settings.rate);
    }
  } else {
    const masked = maskExampleSentence(word.ex);
    quiz.choices = buildContextChoices(word, quiz.pool, 4, Math.random, store.byId);
    const hasActiveTrap = quiz.choices.some((c) => c.isTrap);
    const tagEl = $("context-tag");
    tagEl.textContent = hasActiveTrap
      ? tr("contextTagTrap", { lv: word.lv })
      : tr("contextTagNormal", { lv: word.lv });
    tagEl.className = hasActiveTrap ? "stage-pill warn" : "stage-pill";

    if (masked) {
      $("context-sentence-box").innerHTML = `${escapeHtml(masked.before)}<span class="cloze-blank">______</span>${escapeHtml(masked.after)}`;
    } else {
      $("context-sentence-box").textContent = word.ex?.zh || "";
    }

    renderContextChoiceButtons();

    if (state.settings.autoPlay) {
      playCurrentQuizAudio(state.settings.rate);
    }
  }

  audio.prefetchWord(word);
  if (quiz.queue[quiz.idx + 1]) {
    audio.prefetchWord(quiz.queue[quiz.idx + 1]);
  }
}

function playCurrentQuizAudio(rate = state.settings.rate) {
  const word = quiz.queue[quiz.idx];
  if (!word) return;
  const orb = $(quiz.mode === "blind" ? "blind-play-btn" : "context-play-btn");
  audio.onStateChange = (playing) => {
    orb?.classList.toggle("playing", playing);
  };
  if (quiz.mode === "blind") {
    audio.speakWord(word, { rate });
  } else {
    audio.speakExample(word, { rate });
  }
}

function renderQuizRevealCard(choiceIdx) {
  const mode = quiz.mode;
  const prefix = mode === "blind" ? "blind" : "context";
  const word = quiz.queue[quiz.idx];
  const chosen = quiz.choices[choiceIdx];
  const isCorrect = Boolean(chosen && chosen.isCorrect);
  const nextCard = state.progress[word.id];
  const srsHint = isCorrect
    ? tr("revealSrsOk", { days: nextCard?.intervalDays || 1 })
    : tr("revealSrsMiss");

  const ph = phoneticText(word);
  const toneHint = formatToneHint(word.tones, word.lv);

  let exampleHtml = "";
  if (word.ex) {
    const masked = maskExampleSentence(word.ex);
    const zhMarkup = masked
      ? `${escapeHtml(masked.before)}<span class="cloze-reveal">${escapeHtml(masked.surface)}</span>${escapeHtml(masked.after)}`
      : escapeHtml(word.ex.zh);
    exampleHtml = `
      <div class="example-box">
        <p class="example-zh">${zhMarkup}</p>
        <p class="example-en">${escapeHtml(word.ex.en)}</p>
      </div>
    `;
  }

  let wrongCompareHtml = "";
  if (!isCorrect && chosen) {
    const chosenPh = formatPhoneticAid(chosen, state.settings.scriptAid || "pinyin") || chosen.py || "";
    const trapLabel = chosen.isTrap ? tr("revealTrapSuffix") : "";
    wrongCompareHtml = `
      <div class="wrong-compare-box">
        <strong>${escapeHtml(tr("revealWrongPicked", { trap: trapLabel }))}</strong> ${escapeHtml(chosen.word || "")}${chosenPh ? ` (${escapeHtml(chosenPh)})` : ""} — ${escapeHtml(chosen.en || "")}
      </div>
    `;
  }

  const trapHtml = buildToneTrapsMarkup(word);

  const revealEl = $(`${prefix}-reveal`);
  revealEl.style.display = "flex";
  revealEl.innerHTML = `
    <div class="reveal-scroll-body">
      <div class="reveal-status-bar">
        <strong style="color:${isCorrect ? "var(--ok)" : "var(--danger)"};">${escapeHtml(isCorrect ? tr("revealCorrect") : tr("revealWrong"))}</strong>
        <span class="section-meta">TBCL L${escapeHtml(word.lv)} · ${escapeHtml(srsHint)}</span>
      </div>
      <div class="reveal-word-row">
        <span class="reveal-hanzi">${escapeHtml(word.w)}</span>
        ${ph ? `<span class="reveal-phonetic">${escapeHtml(ph)}</span>` : ""}
        <span class="reveal-level-pill">Band ${escapeHtml(word.b)}</span>
      </div>
      <p class="section-meta" style="margin:4px 0 0;">${escapeHtml(toneHint)}</p>
      <p class="reveal-en">${escapeHtml(word.en)}</p>
      ${wrongCompareHtml}
      ${trapHtml}
      ${exampleHtml}
    </div>
    <div class="reveal-footer">
      <button id="${prefix}-relisten-word" class="btn btn-sm" type="button">${escapeHtml(tr("btnWord"))}</button>
      <button id="${prefix}-relisten-slow" class="btn btn-sm" type="button">${escapeHtml(tr("btnSlowShort"))}</button>
      ${word.ex ? `<button id="${prefix}-relisten-ex" class="btn btn-sm" type="button">${escapeHtml(tr("btnSentence"))}</button>` : ""}
      <button id="${prefix}-next-btn" class="btn btn-primary reveal-next-btn" type="button">
        ${escapeHtml(quiz.idx + 1 >= quiz.queue.length ? tr("btnSeeResults") : tr("btnNext"))}
      </button>
    </div>
  `;

  bindTrapPlayButtons(revealEl);
  $(`${prefix}-relisten-word`).onclick = () => audio.speakWord(word);
  $(`${prefix}-relisten-slow`).onclick = () => audio.speakWord(word, { rate: 0.72 });
  const exBtn = $(`${prefix}-relisten-ex`);
  if (exBtn) exBtn.onclick = () => audio.speakExample(word);
  $(`${prefix}-next-btn`).onclick = advanceQuiz;
}

function handleQuizAnswer(choiceIdx) {
  if (quiz.answered) return;
  quiz.answered = true;
  quiz.lastChosenIdx = choiceIdx;

  const mode = quiz.mode;
  const prefix = mode === "blind" ? "blind" : "context";
  const word = quiz.queue[quiz.idx];
  const chosen = quiz.choices[choiceIdx];
  const isCorrect = Boolean(chosen && chosen.isCorrect);

  const buttons = $(`${prefix}-choices`).querySelectorAll(".choice-btn");
  buttons.forEach((btn, idx) => {
    btn.disabled = true;
    const ch = quiz.choices[idx];
    if (ch.isCorrect) btn.classList.add("correct");
    else if (idx === choiceIdx) btn.classList.add("wrong");
  });

  let quality = 1;
  if (isCorrect) {
    quiz.correctCount += 1;
    if (quiz.usedClue || quiz.replays >= 3) quality = 3;
    else if (quiz.replays === 0) quality = 5;
    else quality = 4;
  } else {
    quiz.missedWords.push(word);
  }

  state.progress[word.id] = reviewCard(state.progress[word.id], quality);
  recordDailyActivity(state, { reviewed: 1, correct: isCorrect ? 1 : 0 });
  saveState(state);
  scheduleAutoSync();
  statsClient.record(word.id, { isMistake: !isCorrect, mode: "quiz" });

  if (mode === "context") {
    const masked = maskExampleSentence(word.ex);
    if (masked) {
      $("context-sentence-box").innerHTML = `${escapeHtml(masked.before)}<span class="cloze-reveal">${escapeHtml(masked.surface)}</span>${escapeHtml(masked.after)}`;
    }
  }

  $(`${prefix}-stage-wrap`).classList.add("is-revealed");
  renderQuizRevealCard(choiceIdx);

  quiz.viewState = "reveal";
  syncViewportLock();
  screenDebug?.update();
}

function advanceQuiz() {
  quiz.idx += 1;
  if (quiz.idx >= quiz.queue.length) {
    renderQuizSummary();
  } else {
    renderQuizQuestion();
  }
}

function renderQuizSummary() {
  statsClient.flush();

  const mode = quiz.mode;
  const prefix = mode === "blind" ? "blind" : "context";
  const total = quiz.queue.length;
  const acc = total ? Math.round((quiz.correctCount / total) * 100) : 0;

  quiz.viewState = "summary";
  $(`${prefix}-stage-wrap`).classList.remove("is-revealed");
  syncViewportLock();
  screenDebug?.update();

  $(`${prefix}-bar`).style.width = "100%";
  $(`${prefix}-stage-wrap`).style.display = "none";

  const missedHtml = quiz.missedWords.length
    ? `
      <div style="margin-top:16px; text-align:left;">
        <p style="font-weight:700; margin:0 0 8px;">${escapeHtml(tr("summaryMissedHead", { n: quiz.missedWords.length }))}</p>
        <div class="word-list">
          ${quiz.missedWords
            .map((w) => {
              const ph = phoneticText(w);
              return `
                <div class="word-row">
                  <button class="word-play-mini" type="button" data-sum-play="${w.id}" aria-label="Play ${escapeHtml(w.h)}">🔊</button>
                  <div class="word-body">
                    <div class="word-line-1">
                      <span class="word-hanzi">${escapeHtml(w.w)}</span>
                      ${ph ? `<span class="word-phonetic-inline">${escapeHtml(ph)}</span>` : ""}
                      <span class="word-meta-tag">L${escapeHtml(w.lv)}</span>
                    </div>
                    <div class="word-en-preview">${escapeHtml(w.en)}</div>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `
    : `<p style="color:var(--ok); font-weight:800; margin-top:12px;">${escapeHtml(tr("summaryPerfect"))}</p>`;

  const box = $(`${prefix}-summary`);
  box.style.display = "block";
  box.innerHTML = `
    <div style="text-align:center;">
      <p class="hero-greeting" style="margin-bottom:4px;">${escapeHtml(tr("summaryBadge"))}</p>
      <h3 style="font-size:1.55rem; margin:0 0 6px;">${escapeHtml(tr("summaryScore", { correct: quiz.correctCount, total, acc }))}</h3>
      <p class="section-meta" style="margin:0;">${escapeHtml(tr("summarySub"))}</p>
      ${missedHtml}
      <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap; margin-top:18px;">
        ${quiz.missedWords.length ? `<button id="${prefix}-retry-missed" class="btn btn-warm" type="button">${escapeHtml(tr("btnDrillMissed"))}</button>` : ""}
        <button id="${prefix}-next-round" class="btn btn-primary" type="button">${escapeHtml(tr("btnAnotherRound", { size: state.settings.sessionSize }))}</button>
        <button id="${prefix}-go-home" class="btn" type="button">${escapeHtml(tr("btnHome"))}</button>
      </div>
    </div>
  `;

  box.querySelectorAll("[data-sum-play]").forEach((btn) => {
    btn.onclick = () => {
      const w = store.getById(btn.dataset.sumPlay);
      if (w) audio.speakWord(w);
    };
  });

  const retryBtn = $(`${prefix}-retry-missed`);
  if (retryBtn) {
    retryBtn.onclick = () => {
      quiz.queue = quiz.missedWords.slice();
      quiz.idx = 0;
      quiz.correctCount = 0;
      quiz.missedWords = [];
      box.style.display = "none";
      $(`${prefix}-stage-wrap`).style.display = "block";
      renderQuizQuestion();
    };
  }
  $(`${prefix}-next-round`).onclick = () => startQuiz(mode);
  $(`${prefix}-go-home`).onclick = () => switchTab("home");
}

/* ==================== 4. COMMUTE EAR-TRAINING LOOP ==================== */
async function buildCommuteList() {
  const scope = $("commute-scope").value;
  const order = $("commute-shuffle").value;
  const allWords = await store.loadAll();
  const excludeSingleSyllable = state.settings.excludeSingleSyllable !== false;

  let picked = [];
  if (scope === "due") {
    picked = buildSessionQueue(allWords, state.progress, { sessionSize: 80, onlyDue: true, excludeSingleSyllable });
    if (picked.length < 15) {
      picked = buildSessionQueue(allWords.filter((w) => w.l <= 3), state.progress, {
        sessionSize: 80,
        dailyNewLimit: 40,
        excludeSingleSyllable,
      });
    }
  } else if (scope === "mistakes") {
    picked = allWords.filter((w) => state.progress[w.id]?.mistake && (!excludeSingleSyllable || !isSingleSyllableWord(w)));
  } else {
    picked = filterWordsByScope(allWords, scope);
    if (excludeSingleSyllable) {
      picked = picked.filter((w) => !isSingleSyllableWord(w));
    }
  }

  if (order === "random") {
    picked = shuffle(picked);
  }
  return picked.slice(0, 120);
}

function prefetchCommuteWindow(startIdx = commute.idx) {
  const len = commute.list.length;
  if (!len) return;
  const count = Math.min(3, len);
  for (let offset = 0; offset < count; offset += 1) {
    audio.prefetchWord(commute.list[(startIdx + offset) % len]);
  }
}

function syncCommutePatternSelect() {
  const sel = $("commute-pattern");
  if (!sel) return;
  const saved = state.settings.commutePatternSet ? state.settings.commutePattern : "immersive";
  const hasOpt = Array.from(sel.options).some((o) => o.value === saved);
  sel.value = hasOpt ? saved : "immersive";
}

async function prepareCommutePreview() {
  syncCommutePatternSelect();
  if (commute.playing) return;
  commute.list = await buildCommuteList();
  commute.idx = 0;
  prefetchCommuteWindow(0);
  renderCommuteDisplay(tr("commuteReady"));
}

function renderCommuteDisplay(phaseText) {
  const item = commute.list[commute.idx];
  $("commute-phase").textContent = phaseText;
  $("commute-toggle-btn").textContent = commute.playing ? "⏸" : "▶";

  const remainStr =
    commute.stopAt > Date.now()
      ? tr("commuteTimerLeft", { min: Math.max(1, Math.ceil((commute.stopAt - Date.now()) / 60000)) })
      : tr("commuteTimerOff");
  $("commute-counter").textContent = tr("commuteCounter", {
    cur: commute.list.length ? commute.idx + 1 : 0,
    total: commute.list.length,
    timer: remainStr,
  });

  if (!item) {
    $("commute-word").textContent = tr("commuteEmptyTitle");
    $("commute-phonetic").textContent = tr("commuteEmptySub");
    $("commute-en").textContent = "";
    $("commute-ex").textContent = "";
    $("commute-ex-en").textContent = "";
    return;
  }

  const ph = phoneticText(item);
  $("commute-word").textContent = item.w;
  $("commute-phonetic").textContent = ph ? `${ph} · L${item.lv}` : `TBCL Level ${item.lv}`;
  $("commute-en").textContent = item.en;
  $("commute-ex").textContent = item.ex ? item.ex.zh : "";
  $("commute-ex-en").textContent = item.ex ? item.ex.en : "";

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${item.w} (${item.py}) — ${item.en}`,
        artist: `MandarinListen · TBCL L${item.lv}`,
        album: "Taiwanese Traditional Mandarin",
      });
    } catch {
      // ignore
    }
  }
}

function startCommute() {
  audio.unlock();
  if (!commute.list.length) {
    buildCommuteList().then((list) => {
      commute.list = list;
      commute.idx = 0;
      if (!commute.list.length) {
        showToast("Playlist is empty — choose another scope");
        return;
      }
      prefetchCommuteWindow(0);
      _launchCommuteLoop();
    });
    return;
  }
  _launchCommuteLoop();
}

function _launchCommuteLoop() {
  if (commute.playing) {
    stopCommute(false);
  }
  commute.playing = true;
  commute.abortCtrl = new AbortController();
  const { signal } = commute.abortCtrl;

  const minutes = Number($("commute-timer").value) || 0;
  commute.stopAt = minutes > 0 ? Date.now() + minutes * 60 * 1000 : 0;

  screenDebug?.update();
  runCommuteLoop(signal);
}

function stopCommute(updateUi = true) {
  commute.playing = false;
  commute.abortCtrl?.abort();
  commute.abortCtrl = null;
  audio.stop();
  statsClient.flush();
  if (updateUi) renderCommuteDisplay("Paused");
  screenDebug?.update();
}

async function runCommuteLoop(signal) {
  const pattern = $("commute-pattern").value || "immersive";

  while (commute.playing && !signal.aborted) {
    if (commute.stopAt > 0 && Date.now() >= commute.stopAt) {
      stopCommute();
      showToast("Sleep timer finished — commute loop stopped");
      return;
    }

    const item = commute.list[commute.idx];
    if (!item) {
      stopCommute();
      return;
    }

    prefetchCommuteWindow(commute.idx);

    if (pattern === "immersive") {
      renderCommuteDisplay("① Listen to Mandarin word (recall meaning)");
      await audio.speakWord(item);
      if (signal.aborted) break;
      renderCommuteDisplay("② Pause 1.2s for recall…");
      await waitMs(1200, signal);
      if (signal.aborted) break;

      if (item.ex) {
        renderCommuteDisplay("③ Listen to Taiwanese example sentence");
        await audio.speakExample(item);
        if (signal.aborted) break;
        await waitMs(550, signal);
        if (signal.aborted) break;
      }

      renderCommuteDisplay("④ Final word anchor");
      await audio.speakWord(item);
      if (signal.aborted) break;
    } else if (pattern === "intensive") {
      renderCommuteDisplay("① Word (normal speed)");
      await audio.speakWord(item);
      if (signal.aborted) break;
      await waitMs(500, signal);
      if (signal.aborted) break;
      renderCommuteDisplay("② Word (slow 0.78x for tones)");
      await audio.speakWord(item, { rate: 0.78 });
      if (signal.aborted) break;
      if (item.ex) {
        await waitMs(550, signal);
        if (signal.aborted) break;
        renderCommuteDisplay("③ Sentence (slow 0.85x)");
        await audio.speakExample(item, { rate: 0.85 });
        if (signal.aborted) break;
        await waitMs(500, signal);
        if (signal.aborted) break;
        renderCommuteDisplay("④ Sentence (normal speed)");
        await audio.speakExample(item);
        if (signal.aborted) break;
      }
    } else if (pattern === "sentence") {
      if (item.ex) {
        renderCommuteDisplay("① Blind sentence first");
        await audio.speakExample(item);
        if (signal.aborted) break;
        renderCommuteDisplay("② Pause 1.5s to process meaning…");
        await waitMs(1500, signal);
        if (signal.aborted) break;
      }
      renderCommuteDisplay("③ Target word anchor");
      await audio.speakWord(item);
      if (signal.aborted) break;
      if (item.ex) {
        await waitMs(550, signal);
        if (signal.aborted) break;
        renderCommuteDisplay("④ Sentence replay");
        await audio.speakExample(item);
        if (signal.aborted) break;
      }
    } else {
      renderCommuteDisplay("① Listen to Mandarin word");
      await audio.speakWord(item);
      if (signal.aborted) break;
      renderCommuteDisplay("② Pause 1.2s for recall…");
      await waitMs(1200, signal);
      if (signal.aborted) break;

      if (item.ex) {
        renderCommuteDisplay("③ Taiwanese example sentence");
        await audio.speakExample(item);
        if (signal.aborted) break;
        await waitMs(550, signal);
        if (signal.aborted) break;
      }

      renderCommuteDisplay("④ English meaning cue");
      await audio.speakEn(item.en);
      if (signal.aborted) break;
      await waitMs(400, signal);
      if (signal.aborted) break;

      renderCommuteDisplay("⑤ Final Mandarin anchor");
      await audio.speakWord(item);
      if (signal.aborted) break;
    }

    recordDailyActivity(state, { listened: 1 });
    saveState(state);
    scheduleAutoSync();
    statsClient.record(item.id, { isMistake: false, mode: "commute" });

    await waitMs(750, signal);
    if (signal.aborted) break;
    commute.idx = (commute.idx + 1) % commute.list.length;
  }
}

/* ==================== 5. EXPLORER, APPENDIX, SYNC & BACKUP ==================== */
async function ensureLibraryLoaded() {
  if (!library.loaded) {
    library.allWords = await store.loadAll();
    library.loaded = true;
    renderAppendix();
  }
  $("setting-session-size").value = String(state.settings.sessionSize || 15);
  $("setting-daily-goal").value = String(state.settings.dailyGoal || 20);
  const singleSel = $("setting-single-syllable");
  if (singleSel) {
    singleSel.value = state.settings.excludeSingleSyllable === false ? "on" : "off";
  }
  renderLibraryList();
}

function getFilteredLibraryWords() {
  const q = library.query.trim().toLowerCase();
  const qCompact = q.replace(/\s+/g, "");
  const f = library.filter;
  return library.allWords.filter((w) => {
    if (f === "mistakes" && !state.progress[w.id]?.mistake) return false;
    if (f === "traps" && !(Array.isArray(w.tp) && w.tp.length > 0)) return false;
    if (f === "mastered" && getMasteryState(state.progress[w.id]) !== "mastered") return false;
    if (/^[1-7]$/.test(f) && w.l !== Number(f)) return false;
    if (q) {
      return (
        w.w.includes(q) ||
        w.h.includes(q) ||
        (w.f && w.f.some((fm) => fm.includes(q))) ||
        (w.py && w.py.toLowerCase().includes(q)) ||
        (w.pyKey && w.pyKey.includes(qCompact)) ||
        (w.zy && w.zy.includes(q)) ||
        (w.en && w.en.toLowerCase().includes(q)) ||
        (w.enFull && w.enFull.toLowerCase().includes(q))
      );
    }
    return true;
  });
}

function renderLibraryList() {
  const matched = getFilteredLibraryWords();
  $("lib-count-label").textContent = tr("libCount", { n: matched.length.toLocaleString() });

  const slice = matched.slice(0, library.limit);
  const listEl = $("lib-word-list");
  if (!slice.length) {
    listEl.innerHTML = `<div class="empty-state">${escapeHtml(tr("libEmpty"))}</div>`;
    $("lib-load-more").style.display = "none";
    return;
  }

  listEl.innerHTML = slice
    .map((w) => {
      const st = getMasteryState(state.progress[w.id]);
      const ph = phoneticText(w);
      const trapBadge = Array.isArray(w.tp) && w.tp.length ? " · ⚡Trap" : "";
      return `
        <div class="word-row">
          <button class="word-play-mini" type="button" data-lib-play="${w.id}" aria-label="Play ${escapeHtml(w.h)}">🔊</button>
          <div class="word-body" data-lib-open="${w.id}">
            <div class="word-line-1">
              <span class="word-hanzi">${escapeHtml(w.w)}</span>
              ${ph ? `<span class="word-phonetic-inline">${escapeHtml(ph)}</span>` : ""}
              <span class="word-meta-tag">L${escapeHtml(w.lv)}${trapBadge}</span>
            </div>
            <div class="word-en-preview">${escapeHtml(w.en)}</div>
          </div>
          <span class="state-dot ${st}">${masteryLabel(st)}</span>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-lib-play]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const w = store.getById(btn.dataset.libPlay);
      if (w) audio.speakWord(w);
    };
  });
  listEl.querySelectorAll("[data-lib-open]").forEach((el) => {
    el.onclick = () => {
      const w = store.getById(el.dataset.libOpen);
      if (w) openWordDetail(w);
    };
  });

  $("lib-load-more").style.display = matched.length > library.limit ? "inline-flex" : "none";
}

async function renderAppendix() {
  const meta = await store.loadMeta();
  const wrap = $("lib-appendix-list");
  const app = meta.appendix;
  if (!app) {
    wrap.innerHTML = `<p class="section-meta">No appendix data loaded.</p>`;
    return;
  }

  const affixHtml = `
    <details class="appendix-group">
      <summary>
        <span>Appendix I · Affixes 類詞綴參考表</span>
        <span class="section-meta">${app.affixCount} affixes</span>
      </summary>
      <div style="margin-top:8px;">
        ${(app.affixes || [])
          .map(
            (af) => `
            <div class="affix-item">
              <div class="word-line-1">
                <strong style="font-family:var(--font-zh); font-size:0.96rem;">${escapeHtml(af.form)}</strong>
                <span class="word-meta-tag">L${escapeHtml(af.lv)} · ${escapeHtml(af.desc)}</span>
              </div>
              <div class="appendix-pills" style="margin-top:6px;">
                ${(af.examples || [])
                  .slice(0, 8)
                  .map(
                    (ex) =>
                      `<button class="appendix-pill" type="button" data-speak-zh="${escapeHtml(ex)}">${escapeHtml(ex)}</button>`
                  )
                  .join("")}
              </div>
            </div>
          `
          )
          .join("")}
      </div>
    </details>
  `;

  const extHtml = (app.extended || [])
    .map(
      (cat) => `
      <details class="appendix-group">
        <summary>
          <span>Appendix II · ${escapeHtml(cat.category)}</span>
          <span class="section-meta">${cat.items.length} words</span>
        </summary>
        <div class="appendix-pills">
          ${cat.items
            .map((it) => {
              const ph = formatPhoneticAid(it, state.settings.scriptAid || "pinyin");
              return `<button class="appendix-pill" type="button" data-speak-zh="${escapeHtml(it.h)}" title="${escapeHtml(it.en)}">${escapeHtml(it.w)}${ph ? ` · ${escapeHtml(ph)}` : ""}</button>`;
            })
            .join("")}
        </div>
      </details>
    `
    )
    .join("");

  wrap.innerHTML = affixHtml + extHtml;
  wrap.querySelectorAll("[data-speak-zh]").forEach((btn) => {
    btn.onclick = () => audio.speakText(btn.dataset.speakZh, { lang: "zh-TW" });
  });
}

/* ==================== Event Bindings & Bootstrap ==================== */
function bindEvents() {
  $("btn-script").onclick = () => {
    const idx = SCRIPT_MODES.findIndex((s) => s.key === state.settings.scriptAid);
    const next = SCRIPT_MODES[(idx + 1) % SCRIPT_MODES.length];
    state.settings.scriptAid = next.key;
    saveState(state);
    applyHeaderSettings();
    refreshVisiblePhonetics();
    showToast(tr("toastScriptChanged", { desc: tr(next.i18nKey) }));
  };

  $("btn-voice").onclick = () => {
    state.settings.voice = state.settings.voice === "tw-f" ? "tw-m" : "tw-f";
    saveState(state);
    applyHeaderSettings();
    if (activeTab === "commute") prefetchCommuteWindow(commute.idx);
    showToast(state.settings.voice === "tw-m" ? tr("toastVoiceMale") : tr("toastVoiceFemale"));
  };

  $("btn-rate").onclick = () => {
    const idx = RATES.indexOf(state.settings.rate);
    state.settings.rate = RATES[(idx + 1) % RATES.length];
    saveState(state);
    applyHeaderSettings();
    showToast(tr("toastRateChanged", { rate: state.settings.rate }));
  };

  $("btn-theme").onclick = () => {
    const idx = THEMES.findIndex((t) => t.key === state.settings.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    state.settings.theme = next.key;
    saveState(state);
    applyHeaderSettings();
    showToast(tr("toastThemeChanged", { label: tr(next.i18nKey) }));
  };

  const langBtn = $("btn-lang");
  if (langBtn) {
    langBtn.onclick = () => {
      const cur = getLang();
      const idx = SUPPORTED_LOCALES.findIndex((l) => l.key === cur);
      const next = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length];
      state.settings.uiLang = next.key;
      saveState(state);
      refreshAllLocaleViews();
      showToast(tr("toastLangChanged", { lang: next.label }));
    };
  }

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.querySelectorAll("#home-scope-strip .chip").forEach((chip) => {
    chip.onclick = () => {
      state.settings.selectedScope = chip.dataset.scope;
      saveState(state);
      refreshHome();
    };
  });

  $("start-blind-btn").onclick = () => {
    quiz.mode = null;
    switchTab("blind");
  };
  $("start-context-btn").onclick = () => {
    quiz.mode = null;
    switchTab("context");
  };
  $("start-commute-btn").onclick = () => switchTab("commute");
  $("open-mistakes-btn").onclick = () => {
    library.filter = "mistakes";
    document.querySelectorAll("#lib-filter-strip .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.filter === "mistakes");
    });
    switchTab("library");
  };

  // Blind Listening controls
  $("blind-back-btn").onclick = () => switchTab("home");
  $("blind-play-btn").onclick = () => {
    quiz.replays += 1;
    playCurrentQuizAudio(state.settings.rate);
  };
  $("blind-slow-btn").onclick = () => {
    quiz.replays += 1;
    playCurrentQuizAudio(0.72);
  };
  $("blind-clue-btn").onclick = () => {
    const word = quiz.queue[quiz.idx];
    if (!word) return;
    quiz.usedClue = true;
    $("blind-hint-line").textContent = tr("cluePrefix", { hint: formatToneHint(word.tones, word.lv) });
  };

  // Context Cloze controls
  $("context-back-btn").onclick = () => switchTab("home");
  $("context-play-btn").onclick = () => {
    quiz.replays += 1;
    playCurrentQuizAudio(state.settings.rate);
  };
  $("context-slow-btn").onclick = () => {
    quiz.replays += 1;
    playCurrentQuizAudio(0.75);
  };
  $("context-word-only-btn").onclick = () => {
    const word = quiz.queue[quiz.idx];
    if (word) {
      quiz.replays += 1;
      audio.speakWord(word, { rate: 0.85 });
    }
  };

  // Commute Loop controls
  $("commute-toggle-btn").onclick = () => {
    if (commute.playing) stopCommute();
    else startCommute();
  };
  $("commute-prev-btn").onclick = () => {
    if (!commute.list.length) return;
    commute.idx = (commute.idx - 1 + commute.list.length) % commute.list.length;
    prefetchCommuteWindow(commute.idx);
    if (commute.playing) startCommute();
    else renderCommuteDisplay(tr("commutePaused"));
  };
  $("commute-next-btn").onclick = () => {
    if (!commute.list.length) return;
    commute.idx = (commute.idx + 1) % commute.list.length;
    prefetchCommuteWindow(commute.idx);
    if (commute.playing) startCommute();
    else renderCommuteDisplay(tr("commutePaused"));
  };
  ["commute-scope", "commute-shuffle"].forEach((id) => {
    $(id).onchange = async () => {
      const wasPlaying = commute.playing;
      stopCommute(false);
      commute.list = await buildCommuteList();
      commute.idx = 0;
      prefetchCommuteWindow(0);
      if (wasPlaying) startCommute();
      else renderCommuteDisplay(tr("commuteReady"));
    };
  });
  $("commute-pattern").onchange = () => {
    state.settings.commutePattern = $("commute-pattern").value;
    state.settings.commutePatternSet = true;
    saveState(state);
    if (commute.playing) startCommute();
  };

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => startCommute());
      navigator.mediaSession.setActionHandler("pause", () => stopCommute());
      navigator.mediaSession.setActionHandler("nexttrack", () => $("commute-next-btn").click());
      navigator.mediaSession.setActionHandler("previoustrack", () => $("commute-prev-btn").click());
    } catch {
      // ignore
    }
  }

  // Explorer search & filter
  $("lib-search").oninput = (e) => {
    library.query = e.target.value;
    library.limit = 60;
    renderLibraryList();
  };
  document.querySelectorAll("#lib-filter-strip .chip").forEach((chip) => {
    chip.onclick = () => {
      library.filter = chip.dataset.filter;
      library.limit = 60;
      document.querySelectorAll("#lib-filter-strip .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      renderLibraryList();
      screenDebug?.update();
    };
  });
  $("lib-load-more").onclick = () => {
    library.limit += 80;
    renderLibraryList();
  };

  // Preferences & JSON backup
  const uiLangSel = $("setting-ui-lang");
  if (uiLangSel) {
    uiLangSel.onchange = (e) => {
      const nextKey = normalizeLocale(e.target.value);
      const nextObj = SUPPORTED_LOCALES.find((l) => l.key === nextKey) || SUPPORTED_LOCALES[0];
      state.settings.uiLang = nextKey;
      saveState(state);
      refreshAllLocaleViews();
      showToast(tr("toastLangChanged", { lang: nextObj.label }));
    };
  }
  $("setting-session-size").onchange = (e) => {
    state.settings.sessionSize = Number(e.target.value);
    saveState(state);
    showToast(`Session size: ${state.settings.sessionSize}`);
  };
  $("setting-daily-goal").onchange = (e) => {
    state.settings.dailyGoal = Number(e.target.value);
    saveState(state);
    showToast(`Daily goal: ${state.settings.dailyGoal}`);
  };
  const singleSel = $("setting-single-syllable");
  if (singleSel) {
    singleSel.onchange = (e) => {
      const exclude = e.target.value !== "on";
      state.settings.excludeSingleSyllable = exclude;
      saveState(state);
      commute.list = [];
      showToast(tr(exclude ? "toastSingleOff" : "toastSingleOn"));
    };
  }

  $("btn-export-backup").onclick = () => {
    const blob = new Blob([exportBackupJson(state)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mandarinlisten-backup-${todayDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Downloaded local progress JSON backup");
  };

  $("btn-import-backup").onclick = () => $("input-import-file").click();
  $("input-import-file").onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      state = parseBackupJson(text);
      saveState(state);
      applyHeaderSettings();
      refreshHome();
      renderLibraryList();
      showToast("Progress backup restored successfully");
    } catch (err) {
      showToast(err.message || "Import failed — invalid backup format");
    } finally {
      e.target.value = "";
    }
  };

  $("btn-reset-progress").onclick = () => {
    openConfirmModal({
      title: "Reset Local Progress",
      message: "Clear all review history and your Mistake Bank on this device? Consider exporting a JSON backup first.",
      confirmLabel: "Reset Progress",
      danger: true,
      modalCode: "MLM-CONFIRM-RESET",
      onConfirm: () => {
        const keepSettings = { ...state.settings };
        state = createEmptyState();
        state.settings = keepSettings;
        saveState(state);
        refreshHome();
        renderLibraryList();
        showToast("Local learning progress cleared");
      },
    });
  };

  // Full Open Licenses Modal (CC BY 4.0 / CC BY-SA 4.0 / CC BY 2.0 FR / Apache 2.0 / MIT)
  const openLicensesBtn = $("btn-open-licenses");
  if (openLicensesBtn) {
    openLicensesBtn.onclick = () => {
      openModal(
        "Open Licenses & Attribution",
        `
          <div class="license-section">
            <h4>1. NAER TBCL 2026 Revised Vocabulary List — CC BY 4.0</h4>
            <p>
              <strong>《TBCL華語文詞表2026修訂版（含主詞表與附錄）》</strong> by the National Academy for Educational Research (國家教育研究院).
              Source: <a href="https://coct.naer.edu.tw/page.jsp?ID=4" target="_blank" rel="noopener noreferrer">coct.naer.edu.tw</a>.
            </p>
            <p>
              Licensed under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">Creative Commons Attribution 4.0 International (CC BY 4.0)</a>.
              Provides the official 7-level word index (13,290 words), Taiwan Zhuyin (ㄅㄆㄇㄈ), Hanyu Pinyin, 73 affixes, and 146 extended words.
            </p>
          </div>
          <div class="license-section">
            <h4>2. CC-CEDICT (English Glosses) — CC BY-SA 4.0</h4>
            <p>
              Maintained by MDBG &amp; the CC-CEDICT community:
              <a href="https://www.mdbg.net/chinese/dictionary?page=cc-cedict" target="_blank" rel="noopener noreferrer">mdbg.net/chinese/dictionary?page=cc-cedict</a>.
            </p>
            <p>
              Licensed under <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)</a>.
              Derived vocabulary gloss JSON files (<code>public/data/level-*.json</code>) are redistributed under CC BY-SA 4.0.
            </p>
          </div>
          <div class="license-section">
            <h4>3. Tatoeba Project (Bilingual Example Sentences) — CC BY 2.0 FR</h4>
            <p>
              Community-contributed Mandarin–English sentence pairs from
              <a href="https://tatoeba.org/" target="_blank" rel="noopener noreferrer">tatoeba.org</a>,
              licensed under <a href="https://creativecommons.org/licenses/by/2.0/fr/" target="_blank" rel="noopener noreferrer">Creative Commons Attribution 2.0 France (CC BY 2.0 FR)</a>.
            </p>
          </div>
          <div class="license-section">
            <h4>4. OpenCC (Taiwan Traditional Localization) — Apache License 2.0</h4>
            <p>
              <a href="https://github.com/BYVoid/OpenCC" target="_blank" rel="noopener noreferrer">github.com/BYVoid/OpenCC</a>
              (<code>s2twp</code> profile used at build time to localize example sentences into authentic Taiwanese Traditional Chinese).
            </p>
          </div>
          <div class="license-section" style="margin-bottom: 0;">
            <h4>5. MandarinListen Source Code — MIT License</h4>
            <p>
              Open-source repository: <a href="https://github.com/FiveInc-Inc/mandarin-listen" target="_blank" rel="noopener noreferrer">github.com/FiveInc-Inc/mandarin-listen</a>
              (Copyright &copy; 2026 FiveInc-Inc).
            </p>
          </div>
        `,
        "MLM-LICENSE"
      );
    };
  }

  const shareLineBtn = $("btn-share-line");
  if (shareLineBtn) {
    shareLineBtn.onclick = async () => {
      const shareUrl = buildLineShareUrl(`${location.origin}${location.pathname}`);
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Copied link (opens automatically in Chrome/Safari from LINE)");
      } catch {
        openModal(
          "External Browser Share Link",
          `<p style="margin:0 0 10px; color:var(--ink-secondary);">Share this link in LINE or social apps so it opens directly in Chrome/Safari with full audio:</p>
           <input type="text" readonly value="${escapeHtml(shareUrl)}" style="width:100%; padding:10px; border:1px solid var(--border); border-radius:8px; font-family:var(--font-mono); font-size:0.82rem;" onclick="this.select()" />`,
          "MLM-LINE-SHARE"
        );
      }
    };
  }

  $("modal-close").onclick = closeModal;
  $("modal-backdrop").onclick = (e) => {
    if (e.target === $("modal-backdrop")) closeModal();
  };

  document.querySelectorAll("[data-trend-tab]").forEach((chip) => {
    chip.onclick = () => {
      trendsState.tab = chip.dataset.trendTab === "hard" ? "hard" : "hot";
      document.querySelectorAll("[data-trend-tab]").forEach((c) => {
        c.classList.toggle("active", c.dataset.trendTab === trendsState.tab);
      });
      renderGlobalTrends();
    };
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      statsClient.flush({ useBeacon: true });
    }
  });
  window.addEventListener("pagehide", () => {
    statsClient.flush({ useBeacon: true });
  });

  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select")) return;
    if ($("modal-backdrop").classList.contains("open")) {
      if (e.key === "Escape") closeModal();
      return;
    }
    if (activeTab === "blind" || activeTab === "context") {
      if (e.code === "Space") {
        e.preventDefault();
        quiz.replays += 1;
        playCurrentQuizAudio(state.settings.rate);
      } else if (!quiz.answered && ["1", "2", "3", "4"].includes(e.key)) {
        handleQuizAnswer(Number(e.key) - 1);
      } else if (quiz.answered && e.key === "Enter") {
        advanceQuiz();
      }
    }
  });
}

function setupInAppBrowserGuard() {
  const info = detectInAppBrowser(navigator.userAgent);
  if (!info.isInApp) return;

  if (info.app === "line") {
    try {
      const curUrl = new URL(location.href);
      if (curUrl.searchParams.get("openExternalBrowser") !== "1" && sessionStorage.getItem("ml_line_redir") !== "1") {
        sessionStorage.setItem("ml_line_redir", "1");
        location.replace(buildLineShareUrl(location.href));
        return;
      }
    } catch {
      // ignore
    }
  }

  const appNames = { line: "LINE", facebook: "Facebook", instagram: "Instagram", wechat: "WeChat" };
  const appLabel = appNames[info.app] || "In-App";
  const banner = $("inapp-banner");
  if (!banner) return;

  const cleanUrl = `${location.origin}${location.pathname}`;
  const stepGuide = info.isAndroid
    ? "In-app WebViews often mute speech synthesis. Tap below to open in Chrome (or menu ⋮ → Open in browser)."
    : "iOS in-app browsers block audio playback. Tap the browser menu → Open in Safari for full Taiwanese Mandarin audio.";

  banner.style.display = "block";
  banner.innerHTML = `
    <div class="inapp-banner-inner">
      <p class="inapp-banner-title">⚠ Opened inside ${escapeHtml(appLabel)} in-app browser — audio may be muted</p>
      <p class="inapp-banner-desc">${escapeHtml(stepGuide)}</p>
      <div class="inapp-banner-actions">
        ${
          info.isAndroid
            ? `<a class="btn btn-sm btn-primary" href="${escapeHtml(buildAndroidIntentUrl(location.href))}" style="text-decoration:none;">🚀 Open in Chrome</a>`
            : ""
        }
        <button id="inapp-copy-btn" class="btn btn-sm" type="button">📋 Copy URL</button>
      </div>
    </div>
  `;

  $("inapp-copy-btn").onclick = async () => {
    try {
      await navigator.clipboard.writeText(cleanUrl);
      showToast("URL copied — paste into Chrome or Safari");
    } catch {
      showToast(`Copy manually: ${cleanUrl}`);
    }
  };
}

let autoSyncTimer = null;
let lastSyncAt = 0;

function renderSyncUi() {
  const code = getSavedSyncCode();
  const unbound = $("sync-unbound-box");
  const bound = $("sync-bound-box");
  const badge = $("sync-status-badge");
  if (!unbound || !bound || !badge) return;

  if (code) {
    unbound.style.display = "none";
    bound.style.display = "block";
    $("sync-code-display").textContent = code;
    badge.textContent = lastSyncAt
      ? `Synced · ${new Date(lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : "Sync Enabled";
  } else {
    unbound.style.display = "block";
    bound.style.display = "none";
    badge.textContent = "Local Only";
  }
  screenDebug?.update();
}

async function runCloudSync({ silent = false, overrideCode = null } = {}) {
  const code = overrideCode || getSavedSyncCode();
  if (!code) return false;
  const badge = $("sync-status-badge");
  if (badge) badge.textContent = "Syncing…";
  try {
    const res = await syncWithCloud(code, state);
    state = res.state;
    saveState(state);
    lastSyncAt = res.updatedAt;
    applyHeaderSettings();
    renderSyncUi();
    refreshHome();
    if (activeTab === "library") renderLibraryList();
    if (!silent) {
      showToast(res.existedOnCloud ? "Merged progress across devices" : "Uploaded local progress to cloud");
    }
    return true;
  } catch (err) {
    renderSyncUi();
    if (!silent) {
      showToast(err.message || "Cloud sync failed");
    }
    return false;
  }
}

function scheduleAutoSync() {
  if (!getSavedSyncCode()) return;
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    runCloudSync({ silent: true });
  }, 3000);
}

function bindSyncEvents() {
  const createBtn = $("btn-sync-create");
  if (createBtn) {
    createBtn.onclick = async () => {
      const code = generateSyncCode();
      const ok = await runCloudSync({ silent: false, overrideCode: code });
      if (ok) {
        setSavedSyncCode(code);
        renderSyncUi();
      }
    };
  }

  const bindBtn = $("btn-sync-bind");
  if (bindBtn) {
    bindBtn.onclick = async () => {
      const raw = $("input-sync-code").value;
      const code = normalizeSyncCode(raw);
      if (!code) {
        showToast("Enter a valid sync code (e.g. ML-7K9M-2P4X-8Q3R)");
        return;
      }
      const ok = await runCloudSync({ silent: false, overrideCode: code });
      if (ok) {
        setSavedSyncCode(code);
        $("input-sync-code").value = "";
        renderSyncUi();
      }
    };
  }

  const copyBtn = $("btn-sync-copy");
  if (copyBtn) {
    copyBtn.onclick = async () => {
      const code = getSavedSyncCode();
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        showToast("Sync code copied");
      } catch {
        showToast(`Copy manually: ${code}`);
      }
    };
  }

  const nowBtn = $("btn-sync-now");
  if (nowBtn) {
    nowBtn.onclick = () => runCloudSync({ silent: false });
  }

  const unlinkBtn = $("btn-sync-unlink");
  if (unlinkBtn) {
    unlinkBtn.onclick = () => {
      openConfirmModal({
        title: "Unlink Cloud Sync",
        message: "Your local learning progress will stay on this device, but it will stop syncing automatically. Continue?",
        confirmLabel: "Unlink",
        modalCode: "MLM-CONFIRM-SYNC",
        onConfirm: () => {
          setSavedSyncCode("");
          lastSyncAt = 0;
          renderSyncUi();
          showToast("Cloud sync unlinked (local progress kept)");
        },
      });
    };
  }
}

async function init() {
  setupInAppBrowserGuard();
  applyHeaderSettings();
  bindEvents();
  bindSyncEvents();
  renderSyncUi();

  screenDebug = initScreenCodeDebugger({
    getContext: () => ({
      tab: activeTab,
      quizState: quiz.viewState,
      commutePlaying: commute.playing,
      libraryFilter: library.filter,
      modalCode: activeModalCode,
      inAppBanner: Boolean($("inapp-banner") && $("inapp-banner").style.display !== "none"),
      audioTag: `${audio.hasPrebuiltAudio(1) ? "MP3" : "TTS"}/${state.settings.voice.toUpperCase()}`,
      scriptTag: state.settings.scriptAid,
      syncTag: getSavedSyncCode() ? "D1" : "Local",
    }),
    onToast: showToast,
  });

  syncCommutePatternSelect();

  audio.onManifestLoaded = () => {
    applyHeaderSettings();
    if (activeTab === "commute") prefetchCommuteWindow(commute.idx);
  };
  audio.onSilentHint = (msg) => showToast(msg);

  const unlockOnce = () => {
    audio.unlock();
    document.removeEventListener("touchstart", unlockOnce);
    document.removeEventListener("click", unlockOnce);
  };
  document.addEventListener("touchstart", unlockOnce, { passive: true });
  document.addEventListener("click", unlockOnce);

  if (!audio.isSupported()) {
    showToast("Speech synthesis is unavailable in this browser. Try Chrome, Safari, or Edge.");
  }

  try {
    await refreshHome();
  } catch (err) {
    showToast(`Failed to load TBCL dataset: ${err.message}`);
  }

  if (getSavedSyncCode()) {
    runCloudSync({ silent: true });
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

init();
