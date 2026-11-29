/**
 * MandarinListen — Global Anonymous Trends Batch Reporter & Reader Client
 *
 * Buffers practice events in memory + localStorage, flushes every 15 items,
 * on session finish, commute pause, or pagehide (via sendBeacon).
 */

const QUEUE_STORAGE_KEY = "mandarinlisten_stats_queue_v1";
const AUTO_FLUSH_THRESHOLD = 15;
const WORD_ID_RE = /^L[1-7]-\d{4}$/;

function createEmptyQueue() {
  return {
    words: {},
    quizCount: 0,
    commuteCount: 0,
  };
}

export class StatsCollector {
  constructor({ endpoint = "/api/stats", storage = typeof localStorage !== "undefined" ? localStorage : null } = {}) {
    this.endpoint = endpoint;
    this.storage = storage;
    this.flushing = false;
    this.queue = this._loadQueue();
  }

  _loadQueue() {
    if (!this.storage) return createEmptyQueue();
    try {
      const raw = this.storage.getItem(QUEUE_STORAGE_KEY);
      if (!raw) return createEmptyQueue();
      const parsed = JSON.parse(raw);
      return {
        words: parsed.words && typeof parsed.words === "object" ? parsed.words : {},
        quizCount: Number(parsed.quizCount || 0),
        commuteCount: Number(parsed.commuteCount || 0),
      };
    } catch {
      return createEmptyQueue();
    }
  }

  _saveQueue() {
    if (!this.storage) return;
    try {
      if (this.pendingCount() === 0) {
        this.storage.removeItem(QUEUE_STORAGE_KEY);
      } else {
        this.storage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(this.queue));
      }
    } catch {
      // ignore quota / private mode
    }
  }

  pendingCount() {
    return this.queue.quizCount + this.queue.commuteCount;
  }

  record(wordId, { isMistake = false, mode = "quiz" } = {}) {
    if (!WORD_ID_RE.test(String(wordId || ""))) return;
    const prev = this.queue.words[wordId] || { count: 0, mistakeCount: 0 };
    prev.count += 1;
    if (isMistake) prev.mistakeCount += 1;
    this.queue.words[wordId] = prev;

    if (mode === "commute") {
      this.queue.commuteCount += 1;
    } else {
      this.queue.quizCount += 1;
    }

    this._saveQueue();

    if (this.pendingCount() >= AUTO_FLUSH_THRESHOLD) {
      this.flush();
    }
  }

  _takeSnapshotPayload() {
    const words = Object.entries(this.queue.words).map(([id, v]) => ({
      id,
      count: v.count,
      mistakeCount: v.mistakeCount,
    }));
    const payload = {
      words,
      quizCount: this.queue.quizCount,
      commuteCount: this.queue.commuteCount,
    };
    this.queue = createEmptyQueue();
    this._saveQueue();
    return payload;
  }

  _mergeBack(snapshot) {
    for (const w of snapshot.words || []) {
      const prev = this.queue.words[w.id] || { count: 0, mistakeCount: 0 };
      prev.count += w.count;
      prev.mistakeCount += w.mistakeCount;
      this.queue.words[w.id] = prev;
    }
    this.queue.quizCount += snapshot.quizCount || 0;
    this.queue.commuteCount += snapshot.commuteCount || 0;
    this._saveQueue();
  }

  async flush({ useBeacon = false } = {}) {
    if (this.flushing || this.pendingCount() === 0) return false;

    const snapshot = this._takeSnapshotPayload();
    const bodyText = JSON.stringify(snapshot);
    const url = `${this.endpoint}/batch`;

    if (useBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      try {
        const blob = new Blob([bodyText], { type: "application/json" });
        const sent = navigator.sendBeacon(url, blob);
        if (sent) return true;
      } catch {
        // fallback to fetch below
      }
    }

    if (typeof fetch !== "function") {
      this._mergeBack(snapshot);
      return false;
    }

    this.flushing = true;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyText,
        keepalive: Boolean(useBeacon),
      });
      if (!res.ok) {
        this._mergeBack(snapshot);
        return false;
      }
      return true;
    } catch {
      this._mergeBack(snapshot);
      return false;
    } finally {
      this.flushing = false;
    }
  }

  async fetchTodayTrends() {
    if (typeof fetch !== "function") return null;
    try {
      const res = await fetch(`${this.endpoint}/today`);
      if (!res.ok) return null;
      const data = await res.json();
      return data && data.ok ? data : null;
    } catch {
      return null;
    }
  }
}
