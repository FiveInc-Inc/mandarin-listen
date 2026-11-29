/**
 * MandarinListen — Dual-Engine Taiwanese Mandarin Audio Layer (with Safari / iOS compatibility)
 *
 * Priority:
 *   1. Pre-recorded Taiwanese Mandarin Neural MP3s served from same-origin R2 `/audio/*`
 *      (`tw-f` = zh-TW-HsiaoChenNeural Female, `tw-m` = zh-TW-YunJheNeural Male)
 *      with persistent device Cache Storage (`mandarinlisten-audio-v1`) + in-memory Blob LRU.
 *   2. Seamless fallback to Web Speech API strictly preferring `zh-TW` voices.
 */

function detectSafari() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|FxiOS|OPR|Android/i.test(ua);
}

function detectIOS() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

export const AUDIO_CACHE_NAME = "mandarinlisten-audio-v1";

export class AudioEngine {
  constructor() {
    this.voice = "tw-f"; // 'tw-f' (HsiaoChen) | 'tw-m' (YunJhe)
    this.rate = 0.9;
    this.voices = [];
    this.audioManifest = { available: { "tw-f": [], "tw-m": [] }, baseUrl: "" };
    this.activeAudio = null;
    this._activeUtterance = null;
    this._unlocked = false;
    this._safeDefaultVoiceMode = false;
    this._silentHintShown = false;
    this._blobCache = new Map(); // url -> { blobUrl, promise }
    this._activeStallTimer = null;
    this.isSafari = detectSafari();
    this.isIOS = detectIOS();
    this.speakSeq = 0;
    this.onStateChange = null;
    this.onSilentHint = null;

    this._initVoices();
    this._loadManifest();
  }

  _initVoices() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const refresh = () => {
      try {
        this.voices = window.speechSynthesis.getVoices() || [];
      } catch {
        this.voices = [];
      }
    };
    refresh();
    window.speechSynthesis.addEventListener?.("voiceschanged", refresh);
    if (this.isSafari) {
      setTimeout(refresh, 300);
      setTimeout(refresh, 1200);
    }
  }

  async _loadManifest() {
    try {
      const res = await fetch("audio/manifest.json");
      if (res.ok) {
        const data = await res.json();
        this.audioManifest = { available: { "tw-f": [], "tw-m": [] }, baseUrl: "", ...data };
        if (data.remoteManifestUrl) {
          try {
            const remoteRes = await fetch(data.remoteManifestUrl);
            if (remoteRes.ok) {
              const remoteData = await remoteRes.json();
              this.audioManifest = {
                ...this.audioManifest,
                ...remoteData,
                baseUrl: remoteData.baseUrl || this.audioManifest.baseUrl,
              };
            }
          } catch {
            // Gracefully stay on Web Speech API until R2 packs are uploaded
          }
        }
        this.onManifestLoaded?.(this.audioManifest);
      }
    } catch {
      // Fallback to Web Speech API
    }
  }

  _audioUrl(relPath) {
    const base = (this.audioManifest?.baseUrl || "").replace(/\/+$/, "");
    return base ? `${base}/${relPath}` : `audio/${relPath}`;
  }

  async _fetchAudioBlobWithDiskCache(url) {
    let diskCache = null;

    // 1. Check persistent Cache Storage first (zero Cloudflare traffic on repeats / next-day review)
    if (typeof caches !== "undefined" && typeof caches.open === "function") {
      try {
        diskCache = await caches.open(AUDIO_CACHE_NAME);
        const hit = await diskCache.match(url);
        if (hit && hit.ok) {
          return await hit.blob();
        }
      } catch {
        diskCache = null;
      }
    }

    // 2. Fetch via HTTP cache (max-age=31536000, immutable)
    const res = await fetch(url, { cache: "force-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    // 3. Persist up to 600 clips (~8-12 MB) in device Cache Storage
    if (diskCache && typeof res.clone === "function") {
      try {
        await diskCache.put(url, res.clone());
        if (typeof diskCache.keys === "function") {
          const keys = await diskCache.keys();
          if (keys.length > 600) {
            const excess = keys.slice(0, keys.length - 550);
            await Promise.all(excess.map((k) => diskCache.delete(k)));
          }
        }
      } catch {
        // Ignore quota / private browsing errors
      }
    }
    return await res.blob();
  }

  /** Prefetch MP3 into in-memory Blob LRU + persistent Cache Storage */
  prefetchUrl(url) {
    if (typeof fetch !== "function" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return Promise.resolve(url);
    }
    const hit = this._blobCache.get(url);
    if (hit) {
      this._blobCache.delete(url);
      this._blobCache.set(url, hit);
      return hit.blobUrl ? Promise.resolve(hit.blobUrl) : hit.promise;
    }

    const entry = { blobUrl: null, promise: null };
    entry.promise = this._fetchAudioBlobWithDiskCache(url)
      .then((blob) => {
        const blobUrl = URL.createObjectURL(blob);
        entry.blobUrl = blobUrl;
        while (this._blobCache.size > 36) {
          const oldestKey = this._blobCache.keys().next().value;
          const oldest = this._blobCache.get(oldestKey);
          this._blobCache.delete(oldestKey);
          if (oldest?.blobUrl) {
            try {
              URL.revokeObjectURL(oldest.blobUrl);
            } catch {
              // ignore
            }
          }
        }
        return blobUrl;
      })
      .catch(() => {
        this._blobCache.delete(url);
        return url;
      });

    this._blobCache.set(url, entry);
    return entry.promise;
  }

  /** Background-prefetch word & sentence MP3s */
  prefetchWord(wordItem) {
    if (!wordItem || !this.hasPrebuiltAudio(wordItem.l)) return;
    this.prefetchUrl(this._audioUrl(`${this.voice}/${wordItem.id}.mp3`));
    if (wordItem.ex && wordItem.ex.zh) {
      this.prefetchUrl(this._audioUrl(`${this.voice}/${wordItem.id}_ex.mp3`));
    }
  }

  setConfig({ voice, rate }) {
    if (voice === "tw-f" || voice === "tw-m") this.voice = voice;
    if (typeof rate === "number") this.rate = rate;
  }

  isSupported() {
    return typeof window !== "undefined" && ("speechSynthesis" in window || typeof Audio !== "undefined");
  }

  unlock() {
    if (this._unlocked) return;
    this._unlocked = true;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.resume?.();
    } catch {
      // ignore
    }
  }

  hasPrebuiltAudio(level, voice = this.voice) {
    const list = this.audioManifest?.available?.[voice];
    return Array.isArray(list) && list.includes(level);
  }

  getVoiceName(voice = this.voice) {
    return voice === "tw-m" ? "YunJhe ♂" : "HsiaoChen ♀";
  }

  getEngineLabel(level) {
    const label = this.getVoiceName();
    if (this.hasPrebuiltAudio(level)) {
      return `Neural TW MP3 (${label})`;
    }
    return `System zh-TW (${label})`;
  }

  stop() {
    this.speakSeq += 1;
    clearTimeout(this._activeStallTimer);
    this._activeStallTimer = null;
    if (this.activeAudio) {
      try {
        this.activeAudio.onended = null;
        this.activeAudio.onerror = null;
        this.activeAudio.onloadedmetadata = null;
        this.activeAudio.pause();
      } catch {
        // ignore
      }
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        const synth = window.speechSynthesis;
        if (synth.speaking || synth.pending) {
          synth.cancel();
        }
      } catch {
        // ignore
      }
    }
    this._activeUtterance = null;
    this.onStateChange?.(false);
  }

  _getSharedAudio() {
    if (!this.activeAudio && typeof Audio !== "undefined") {
      const el = new Audio();
      el.preload = "auto";
      el.playsInline = true;
      this.activeAudio = el;
    }
    return this.activeAudio;
  }

  _pickVoice(langCode) {
    if (this._safeDefaultVoiceMode || this.isIOS) return null;
    if (!this.voices.length && typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        this.voices = window.speechSynthesis.getVoices() || [];
      } catch {
        this.voices = [];
      }
    }
    if (!this.voices.length) return null;

    const lower = langCode.toLowerCase();
    const matches = this.voices.filter((v) => {
      const vl = (v.lang || "").replace("_", "-").toLowerCase();
      return vl === lower || vl.startsWith(lower + "-");
    });

    if (lower === "zh-tw") {
      const pool = matches.length
        ? matches
        : this.voices.filter((v) => /taiwan|tw|國語|台灣/i.test(`${v.lang} ${v.name}`));
      if (this.voice === "tw-m") {
        const male = pool.find((v) => /yunjhe|yun-jhe|zhiwei|male|男/i.test(v.name));
        if (male) return male;
      } else {
        const female = pool.find((v) => /hsiaochen|meijia|mei-jia|yating|hanhan|female|女|google/i.test(v.name));
        if (female) return female;
      }
      if (this.isSafari) {
        const local = pool.filter((v) => v.localService !== false);
        return local[0] || pool[0] || null;
      }
      return pool.find((v) => /natural|neural|google|meijia|enhanced/i.test(v.name)) || pool[0] || null;
    }

    // English voice lookup (for optional bilingual commute gloss)
    if (this.isSafari) {
      const localMatches = matches.filter((v) => v.localService !== false);
      const pool = localMatches.length ? localMatches : matches;
      return pool.find((v) => /\b(samantha|alex|daniel|karen)\b/i.test(v.name)) || pool[0] || null;
    }
    return (
      matches.find((v) => /natural|neural|google|samantha|aria/i.test(v.name)) ||
      matches.find((v) => v.default) ||
      matches[0] ||
      null
    );
  }

  _playAudioFile(url, rate, seq) {
    const clampedRate = Math.max(0.5, Math.min(2.0, rate));
    const cached = this._blobCache.get(url);
    const playUrl = cached?.blobUrl || url;
    if (!cached) {
      this.prefetchUrl(url);
    }

    return new Promise((resolve, reject) => {
      const audio = this._getSharedAudio();
      if (!audio) return reject(new Error("audio_unsupported"));

      clearTimeout(this._activeStallTimer);
      this._activeStallTimer = null;

      try {
        audio.onended = null;
        audio.onerror = null;
        audio.onloadedmetadata = null;
        audio.pause();
      } catch {
        // ignore
      }

      audio.defaultPlaybackRate = clampedRate;
      if (playUrl.startsWith("blob:") && audio.src === playUrl && audio.readyState >= 2) {
        try {
          audio.currentTime = 0;
        } catch {
          audio.src = playUrl;
        }
      } else {
        audio.src = playUrl;
      }
      audio.playbackRate = clampedRate;
      audio.onloadedmetadata = () => {
        audio.playbackRate = clampedRate;
      };
      this.onStateChange?.(true);

      let settled = false;
      const cleanup = () => {
        clearTimeout(this._activeStallTimer);
        this._activeStallTimer = null;
        audio.onended = null;
        audio.onerror = null;
        audio.onloadedmetadata = null;
        this.onStateChange?.(false);
      };

      this._activeStallTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          audio.pause();
        } catch {
          // ignore
        }
        cleanup();
        resolve(false);
      }, 20000);

      audio.onended = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(this.speakSeq === seq);
      };
      audio.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("audio_file_unavailable"));
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise
          .then(() => {
            audio.playbackRate = clampedRate;
          })
          .catch((err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
          });
      }
    });
  }

  speakText(text, { lang = "zh-TW", rate = this.rate, _isRetry = false, fastSkipSilent = false } = {}) {
    const seq = ++this.speakSeq;
    const targetLang = lang || "zh-TW";

    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
      } catch {
        // ignore
      }
    }

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return Promise.resolve(false);
    }

    const synth = window.speechSynthesis;

    return new Promise((resolve) => {
      const doSpeak = () => {
        if (this.speakSeq !== seq) return resolve(false);

        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = targetLang;
        utter.rate = Math.max(0.5, Math.min(2.0, rate));
        utter.pitch = 1;
        utter.volume = 1;

        const voice = _isRetry ? null : this._pickVoice(targetLang);
        if (voice) {
          utter.voice = voice;
        }

        this._activeUtterance = utter;
        this.onStateChange?.(true);

        let started = false;
        let settled = false;
        let startWatch = null;
        let guardTimer = null;

        const finish = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(startWatch);
          clearTimeout(guardTimer);
          if (this._activeUtterance === utter) this._activeUtterance = null;
          this.onStateChange?.(false);
          resolve(ok && this.speakSeq === seq);
        };

        utter.onstart = () => {
          started = true;
          clearTimeout(startWatch);
        };
        utter.onend = () => finish(true);
        utter.onerror = (ev) => {
          if (!_isRetry && voice && ev?.error !== "canceled" && ev?.error !== "interrupted") {
            this._safeDefaultVoiceMode = true;
            settled = true;
            clearTimeout(startWatch);
            clearTimeout(guardTimer);
            this.speakText(text, { lang: targetLang, rate, _isRetry: true, fastSkipSilent }).then(resolve);
            return;
          }
          finish(false);
        };

        startWatch = setTimeout(() => {
          if (started || settled || this.speakSeq !== seq) return;
          if (fastSkipSilent) {
            try {
              if (synth.speaking || synth.pending) synth.cancel();
            } catch {
              // ignore
            }
            finish(false);
            return;
          }
          if (!_isRetry && voice) {
            this._safeDefaultVoiceMode = true;
            try {
              if (synth.speaking || synth.pending) synth.cancel();
            } catch {
              // ignore
            }
            settled = true;
            clearTimeout(guardTimer);
            this.speakText(text, { lang: targetLang, rate, _isRetry: true }).then(resolve);
            return;
          }
          if (this.isSafari && !this._silentHintShown) {
            this._silentHintShown = true;
            this.onSilentHint?.("Safari audio muted: tap the sound button, check device mute switch, or enable Chinese (Taiwan) voice in system settings.");
          }
        }, fastSkipSilent ? 800 : 750);

        const guardMs = Math.max(4500, Math.min(18000, text.length * 260));
        guardTimer = setTimeout(() => finish(true), guardMs);

        try {
          synth.resume?.();
          synth.speak(utter);
        } catch {
          finish(false);
        }
      };

      try {
        if (synth.speaking || synth.pending) {
          synth.cancel();
          if (this.isSafari) {
            setTimeout(doSpeak, 40);
            return;
          }
        }
      } catch {
        // ignore
      }

      doSpeak();
    });
  }

  /** Speak Mandarin headword (synchronously preserves Safari user gesture) */
  speakWord(wordItem, { rate = this.rate } = {}) {
    if (!wordItem) return Promise.resolve(false);
    if (this.hasPrebuiltAudio(wordItem.l)) {
      const seq = ++this.speakSeq;
      return this._playAudioFile(this._audioUrl(`${this.voice}/${wordItem.id}.mp3`), rate, seq).catch(() =>
        this.speakText(wordItem.h, { lang: "zh-TW", rate })
      );
    }
    return this.speakText(wordItem.h, { lang: "zh-TW", rate });
  }

  /** Speak natural Taiwanese Traditional Mandarin example sentence */
  speakExample(wordItem, { rate = this.rate } = {}) {
    if (!wordItem || !wordItem.ex || !wordItem.ex.zh) return Promise.resolve(false);
    if (this.hasPrebuiltAudio(wordItem.l)) {
      const seq = ++this.speakSeq;
      return this._playAudioFile(this._audioUrl(`${this.voice}/${wordItem.id}_ex.mp3`), rate, seq).catch(() =>
        this.speakText(wordItem.ex.zh, { lang: "zh-TW", rate })
      );
    }
    return this.speakText(wordItem.ex.zh, { lang: "zh-TW", rate });
  }

  /** Speak optional English gloss during bilingual commute mode (auto-skips after 800ms if muted) */
  speakEn(enText, { rate = 1.0 } = {}) {
    if (!enText) return Promise.resolve(false);
    const concise = String(enText).split(";")[0].trim();
    return this.speakText(concise, { lang: "en-US", rate, fastSkipSilent: true });
  }
}

export function waitMs(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => resolve(true), ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve(false);
      },
      { once: true }
    );
  });
}
