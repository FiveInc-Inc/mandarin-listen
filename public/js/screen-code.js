/**
 * MandarinListen — Screen Code Debug Mode Inspector (`ML-*` / `MLM-*`)
 *
 * Query params:
 * - ?debug=1 / ?screen=1 / ?sc=1 / ?screen_code=1 / ?debug : enable floating badge
 * - ?debug=list / ?screen=list / ?debug=all                : enable badge + open catalog
 * - ?debug=print / ?screen=print                           : open catalog + print
 * - ?debug=0 / ?screen=0 (or click ✕)                      : disable and strip params
 *
 * Zero DOM footprint when disabled; exposes `window.MandarinListenScreen`.
 */

const SS_ENABLED = "ml_screen_code";
const SS_POS = "ml_screen_pos";
const PARAM_KEYS = ["debug", "screen", "screen_code", "sc"];
const POS_ORDER = ["bl", "tl", "tr", "br"];

export const SCREEN_CATALOG = [
  { group: "Home", code: "ML-HOME", name: "Home | Daily 5-Minute Overview", target: "#view-home" },

  { group: "Blind Listening", code: "ML-BLIND-01", name: "Blind Listening | Listening & Answering", target: "#view-blind (question)" },
  { group: "Blind Listening", code: "ML-BLIND-02", name: "Blind Listening | Reveal & Tone Breakdown", target: "#view-blind (#blind-reveal)" },
  { group: "Blind Listening", code: "ML-BLIND-03", name: "Blind Listening | Session Summary & Mistakes", target: "#view-blind (#blind-summary)" },
  { group: "Blind Listening", code: "ML-BLIND-00", name: "Blind Listening | Empty Scope Prompt", target: "#view-blind (empty)" },

  { group: "Context Listening", code: "ML-CTX-01", name: "Context Listening | Sentence Cloze Question", target: "#view-context (question)" },
  { group: "Context Listening", code: "ML-CTX-02", name: "Context Listening | Reveal & Sentence Breakdown", target: "#view-context (#context-reveal)" },
  { group: "Context Listening", code: "ML-CTX-03", name: "Context Listening | Session Summary & Mistakes", target: "#view-context (#context-summary)" },
  { group: "Context Listening", code: "ML-CTX-00", name: "Context Listening | Empty Scope Prompt", target: "#view-context (empty)" },

  { group: "Commute Loop", code: "ML-COMM-01", name: "Commute Loop | Standby & Playlist Setup", target: "#view-commute (paused)" },
  { group: "Commute Loop", code: "ML-COMM-02", name: "Commute Loop | Auto-Loop Playing", target: "#view-commute (playing)" },

  { group: "Explorer", code: "ML-LIB-01", name: "Explorer | All & Level Vocabulary List", target: "#view-library (all / L1-L7)" },
  { group: "Explorer", code: "ML-LIB-02", name: "Explorer | Mistake Bank", target: "#view-library (mistakes)" },
  { group: "Explorer", code: "ML-LIB-03", name: "Explorer | Tone Traps & Minimal Pairs", target: "#view-library (traps)" },
  { group: "Explorer", code: "ML-LIB-04", name: "Explorer | Mastered Vocabulary", target: "#view-library (mastered)" },

  { group: "Modals & Overlays", code: "MLM-WORD", name: "Word Detail & Tone Traps Modal", target: "openWordDetail()" },
  { group: "Modals & Overlays", code: "MLM-LICENSE", name: "Open Licenses & Attribution Modal", target: "#btn-open-licenses modal" },
  { group: "Modals & Overlays", code: "MLM-LINE-SHARE", name: "External Browser Share Link Modal", target: "#btn-share-line modal" },
  { group: "Modals & Overlays", code: "MLM-CONFIRM-SYNC", name: "Unlink Cloud Sync Confirmation", target: "#btn-sync-unlink confirm" },
  { group: "Modals & Overlays", code: "MLM-CONFIRM-RESET", name: "Reset Local Progress Confirmation", target: "#btn-reset-progress confirm" },
  { group: "Modals & Overlays", code: "MLM-DIALOG", name: "Generic In-Page Dialog", target: "openModal / openConfirmModal" },
  { group: "Modals & Overlays", code: "MLM-INAPP", name: "In-App Browser Redirect Banner", target: "#inapp-banner (visible)" },
];

export const SCREEN_BY_CODE = Object.fromEntries(SCREEN_CATALOG.map((item) => [item.code, item]));

export function parseDebugQuery(search = "") {
  const params = new URLSearchParams(search);
  for (const key of PARAM_KEYS) {
    if (!params.has(key)) continue;
    const val = (params.get(key) || "").trim().toLowerCase();
    if (val === "0" || val === "off" || val === "false") {
      return { action: "off", key };
    }
    if (val === "list" || val === "all") {
      return { action: "list", key };
    }
    if (val === "print") {
      return { action: "print", key };
    }
    return { action: "on", key };
  }
  return { action: "none", key: null };
}

export function resolveScreenInfo(ctx = {}) {
  const {
    tab = "home",
    quizState = "idle",
    commutePlaying = false,
    libraryFilter = "all",
    modalCode = null,
    inAppBanner = false,
    audioTag = "",
    scriptTag = "",
    syncTag = "",
  } = ctx;

  let baseCode = "ML-HOME";
  if (tab === "blind") {
    if (quizState === "reveal") baseCode = "ML-BLIND-02";
    else if (quizState === "summary") baseCode = "ML-BLIND-03";
    else if (quizState === "empty") baseCode = "ML-BLIND-00";
    else baseCode = "ML-BLIND-01";
  } else if (tab === "context") {
    if (quizState === "reveal") baseCode = "ML-CTX-02";
    else if (quizState === "summary") baseCode = "ML-CTX-03";
    else if (quizState === "empty") baseCode = "ML-CTX-00";
    else baseCode = "ML-CTX-01";
  } else if (tab === "commute") {
    baseCode = commutePlaying ? "ML-COMM-02" : "ML-COMM-01";
  } else if (tab === "library") {
    if (libraryFilter === "mistakes") baseCode = "ML-LIB-02";
    else if (libraryFilter === "traps") baseCode = "ML-LIB-03";
    else if (libraryFilter === "mastered") baseCode = "ML-LIB-04";
    else baseCode = "ML-LIB-01";
  }

  const overlays = [];
  if (inAppBanner) overlays.push("MLM-INAPP");
  if (modalCode && SCREEN_BY_CODE[modalCode]) overlays.push(modalCode);

  const baseEntry = SCREEN_BY_CODE[baseCode] || { code: baseCode, name: baseCode };
  const codes = [baseCode, ...overlays];
  const names = [baseEntry.name, ...overlays.map((c) => SCREEN_BY_CODE[c]?.name || c)];
  const metaTags = [audioTag, scriptTag, syncTag].filter(Boolean).join(" · ");

  const codeText = codes.join(" / ");
  const nameText = names.join(" → ");
  const copyText = `[${codeText}] ${nameText}${metaTags ? ` (${metaTags})` : ""}`;

  return {
    baseCode,
    overlays,
    codeText,
    nameText,
    metaTags,
    copyText,
  };
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildMarkdownTable() {
  const lines = ["| Group | Code | Screen Name | Target |", "|---|---|---|---|"];
  for (const item of SCREEN_CATALOG) {
    lines.push(`| ${item.group} | \`${item.code}\` | ${item.name} | ${item.target} |`);
  }
  return lines.join("\n");
}

export function initScreenCodeDebugger({ getContext, onToast } = {}) {
  let enabled = false;
  let pos = "bl";
  let badgeEl = null;
  let catalogEl = null;
  let lastCopyText = "";

  const query = parseDebugQuery(typeof location !== "undefined" ? location.search : "");
  if (query.action === "off") {
    try {
      sessionStorage.removeItem(SS_ENABLED);
    } catch {
      // ignore
    }
    stripDebugParams();
  } else if (query.action !== "none") {
    enabled = true;
    try {
      sessionStorage.setItem(SS_ENABLED, "1");
    } catch {
      // ignore
    }
  } else {
    try {
      enabled = sessionStorage.getItem(SS_ENABLED) === "1";
    } catch {
      enabled = false;
    }
  }

  try {
    const savedPos = sessionStorage.getItem(SS_POS);
    if (savedPos && POS_ORDER.includes(savedPos)) pos = savedPos;
  } catch {
    // ignore
  }

  function stripDebugParams() {
    if (typeof history === "undefined" || typeof location === "undefined") return;
    try {
      const url = new URL(location.href);
      let changed = false;
      for (const k of PARAM_KEYS) {
        if (url.searchParams.has(k)) {
          url.searchParams.delete(k);
          changed = true;
        }
      }
      if (changed) {
        history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore
    }
  }

  async function copyText(txt, okMsg) {
    try {
      await navigator.clipboard.writeText(txt);
      onToast?.(okMsg || `Copied: ${txt}`);
    } catch {
      onToast?.(txt);
    }
  }

  function ensureBadge() {
    if (badgeEl || typeof document === "undefined") return;
    badgeEl = document.createElement("aside");
    badgeEl.id = "ml-debug-badge";
    badgeEl.className = `ml-debug-badge pos-${pos}`;
    badgeEl.setAttribute("aria-label", "Screen Code Inspector");
    badgeEl.innerHTML = `
      <button type="button" class="ml-debug-main" id="ml-debug-copy" title="Click to copy screen code">
        <span class="ml-debug-code" id="ml-debug-code">ML-HOME</span>
        <span class="ml-debug-name" id="ml-debug-name">Home | Daily 5-Minute Overview</span>
        <span class="ml-debug-meta" id="ml-debug-meta"></span>
      </button>
      <div class="ml-debug-tools">
        <button type="button" class="ml-debug-ico" id="ml-debug-list" title="Open Screen Code Catalog" aria-label="Screen Code Catalog">📋</button>
        <button type="button" class="ml-debug-ico" id="ml-debug-pos" title="Move corner" aria-label="Move corner">↗</button>
        <button type="button" class="ml-debug-ico" id="ml-debug-close" title="Close Debug Mode" aria-label="Close">✕</button>
      </div>
    `;
    document.body.appendChild(badgeEl);

    badgeEl.querySelector("#ml-debug-copy").onclick = () => {
      const info = resolveScreenInfo(getContext ? getContext() : {});
      copyText(info.copyText, `Copied: ${info.codeText}`);
    };
    badgeEl.querySelector("#ml-debug-list").onclick = () => openCatalog(false);
    badgeEl.querySelector("#ml-debug-pos").onclick = () => {
      pos = POS_ORDER[(POS_ORDER.indexOf(pos) + 1) % POS_ORDER.length];
      badgeEl.className = `ml-debug-badge pos-${pos}`;
      try {
        sessionStorage.setItem(SS_POS, pos);
      } catch {
        // ignore
      }
    };
    badgeEl.querySelector("#ml-debug-close").onclick = () => disable();
  }

  function openCatalog(autoPrint = false) {
    if (typeof document === "undefined") return;
    if (!catalogEl) {
      catalogEl = document.createElement("div");
      catalogEl.id = "ml-debug-catalog";
      catalogEl.className = "modal-backdrop open";
      catalogEl.setAttribute("role", "dialog");
      catalogEl.setAttribute("aria-modal", "true");
      catalogEl.innerHTML = `
        <div class="modal-sheet ml-catalog-sheet">
          <div class="modal-head">
            <h3 class="modal-title">MandarinListen Screen Codes (${SCREEN_CATALOG.length})</h3>
            <button type="button" class="btn btn-sm" id="ml-cat-close">Close</button>
          </div>
          <div class="search-bar" style="margin-bottom:10px;">
            <input type="search" id="ml-cat-search" placeholder="Search code or name (e.g. ML-BLIND, Tone, Modal)" />
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px;">
            <button type="button" class="btn btn-sm" id="ml-cat-copy-all">📋 Copy Markdown Table</button>
            <button type="button" class="btn btn-sm" id="ml-cat-print">🖨 Print</button>
          </div>
          <div id="ml-cat-rows" class="ml-cat-rows"></div>
        </div>
      `;
      document.body.appendChild(catalogEl);

      catalogEl.querySelector("#ml-cat-close").onclick = () => {
        catalogEl.classList.remove("open");
      };
      catalogEl.onclick = (e) => {
        if (e.target === catalogEl) catalogEl.classList.remove("open");
      };
      catalogEl.querySelector("#ml-cat-copy-all").onclick = () => {
        copyText(buildMarkdownTable(), "Copied full Screen Code table");
      };
      catalogEl.querySelector("#ml-cat-print").onclick = () => window.print();
      catalogEl.querySelector("#ml-cat-search").oninput = (e) => renderCatalogRows(e.target.value);
    }

    catalogEl.classList.add("open");
    renderCatalogRows(catalogEl.querySelector("#ml-cat-search")?.value || "");
    if (autoPrint) {
      setTimeout(() => window.print(), 200);
    }
  }

  function renderCatalogRows(queryStr = "") {
    if (!catalogEl) return;
    const q = queryStr.trim().toLowerCase();
    const current = resolveScreenInfo(getContext ? getContext() : {});
    const activeSet = new Set([current.baseCode, ...current.overlays]);
    const rowsEl = catalogEl.querySelector("#ml-cat-rows");

    const filtered = SCREEN_CATALOG.filter(
      (item) =>
        !q ||
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.target.toLowerCase().includes(q)
    );

    rowsEl.innerHTML = filtered
      .map(
        (item) => `
        <button type="button" class="ml-cat-row ${activeSet.has(item.code) ? "current" : ""}" data-copy-code="${escapeHtml(item.code)}">
          <span class="ml-cat-code">${escapeHtml(item.code)}</span>
          <span class="ml-cat-body">
            <span class="ml-cat-name">${escapeHtml(item.name)}</span>
            <span class="ml-cat-target">${escapeHtml(item.group)} · ${escapeHtml(item.target)}</span>
          </span>
          ${activeSet.has(item.code) ? `<span class="ml-cat-now">NOW</span>` : ""}
        </button>
      `
      )
      .join("");

    rowsEl.querySelectorAll("[data-copy-code]").forEach((btn) => {
      btn.onclick = () => {
        const c = btn.dataset.copyCode;
        const entry = SCREEN_BY_CODE[c];
        copyText(`[${c}] ${entry ? entry.name : c}`, `Copied [${c}]`);
      };
    });
  }

  function update() {
    const info = resolveScreenInfo(getContext ? getContext() : {});
    if (typeof document !== "undefined") {
      document.documentElement.dataset.screenCode = info.codeText;
    }
    if (!enabled) return info;

    ensureBadge();
    if (badgeEl) {
      badgeEl.querySelector("#ml-debug-code").textContent = info.codeText;
      badgeEl.querySelector("#ml-debug-name").textContent = info.nameText;
      const metaEl = badgeEl.querySelector("#ml-debug-meta");
      metaEl.textContent = info.metaTags;
      metaEl.style.display = info.metaTags ? "block" : "none";
    }
    if (info.copyText !== lastCopyText) {
      lastCopyText = info.copyText;
      console.info("[SCREEN]", info.copyText);
    }
    return info;
  }

  function enable() {
    enabled = true;
    try {
      sessionStorage.setItem(SS_ENABLED, "1");
    } catch {
      // ignore
    }
    update();
  }

  function disable() {
    enabled = false;
    try {
      sessionStorage.removeItem(SS_ENABLED);
    } catch {
      // ignore
    }
    stripDebugParams();
    if (badgeEl) {
      badgeEl.remove();
      badgeEl = null;
    }
    if (catalogEl) {
      catalogEl.classList.remove("open");
    }
  }

  const api = {
    CATALOG: SCREEN_CATALOG,
    isEnabled: () => enabled,
    getCurrent: () => resolveScreenInfo(getContext ? getContext() : {}),
    update,
    enable,
    disable,
    openCatalog,
  };

  if (typeof window !== "undefined") {
    window.MandarinListenScreen = api;
  }

  if (enabled) {
    update();
    if (query.action === "list") openCatalog(false);
    else if (query.action === "print") openCatalog(true);
  }

  return api;
}
