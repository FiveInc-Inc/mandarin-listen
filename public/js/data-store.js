/**
 * MandarinListen — 7-Level TBCL 2026 Dataset Loader & Cache Layer
 */

export class DataStore {
  constructor() {
    this.meta = null;
    this.levels = new Map(); // level(1..7) -> WordItem[]
    this.byId = new Map();
  }

  async loadMeta() {
    if (this.meta) return this.meta;
    const res = await fetch("data/meta.json");
    if (!res.ok) throw new Error(`Failed to load dataset overview (${res.status})`);
    this.meta = await res.json();
    return this.meta;
  }

  async loadLevel(level) {
    const lvl = Number(level);
    if (this.levels.has(lvl)) return this.levels.get(lvl);
    const res = await fetch(`data/level-${lvl}.json`);
    if (!res.ok) throw new Error(`Failed to load Level ${lvl} vocabulary (${res.status})`);
    const items = await res.json();
    this.levels.set(lvl, items);
    for (const item of items) {
      this.byId.set(item.id, item);
    }
    return items;
  }

  async loadLevels(levelList) {
    const chunks = await Promise.all(levelList.map((l) => this.loadLevel(l)));
    return chunks.flat();
  }

  async loadAll() {
    return this.loadLevels([1, 2, 3, 4, 5, 6, 7]);
  }

  /** Synchronously return all words if all 7 levels are cached (preserves Safari user gesture for audio) */
  getAllCached() {
    if (this.levels.size < 7) return null;
    const out = [];
    for (let lvl = 1; lvl <= 7; lvl++) {
      const chunk = this.levels.get(lvl);
      if (!chunk) return null;
      out.push(...chunk);
    }
    return out;
  }

  async loadScope(scope) {
    if (scope === "bandA") return this.loadLevels([1, 2, 3]);
    if (scope === "bandB") return this.loadLevels([4, 5]);
    if (scope === "bandC") return this.loadLevels([6, 7]);
    if (scope === "all" || scope === "mistakes" || scope === "traps") {
      return this.loadAll();
    }
    const lvl = Number(scope);
    if (lvl >= 1 && lvl <= 7) {
      return this.loadLevel(lvl);
    }
    return this.loadLevels([1, 2, 3]);
  }

  getById(id) {
    return this.byId.get(id) || null;
  }
}
