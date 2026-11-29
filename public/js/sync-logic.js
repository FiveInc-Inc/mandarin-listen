/**
 * MandarinListen — Anonymous Sync Code & Lossless State Merge Logic
 * Pure functional module shared between browser and Node unit tests.
 *
 * Sync code format: ML-XXXX-XXXX-XXXX (Base32 excluding 0/O/1/I/L, ~60-bit entropy).
 */

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const SYNC_CODE_RE = /^ML-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

export function normalizeSyncCode(raw = "") {
  const cleaned = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const body = cleaned.startsWith("ML") ? cleaned.slice(2) : cleaned;
  if (body.length !== 12) return "";
  return `ML-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

export function isValidSyncCode(code) {
  return SYNC_CODE_RE.test(String(code || ""));
}

export function generateSyncCode() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let chars = "";
  for (let i = 0; i < 12; i++) {
    chars += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `ML-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function mergeStates(localState, remoteState) {
  if (!remoteState || typeof remoteState !== "object") return localState;
  if (!localState || typeof localState !== "object") return remoteState;

  const mergedProgress = { ...(localState.progress || {}) };
  const remoteProgress = remoteState.progress || {};
  for (const [wordId, rCard] of Object.entries(remoteProgress)) {
    if (!rCard || typeof rCard !== "object") continue;
    const lCard = mergedProgress[wordId];
    if (!lCard) {
      mergedProgress[wordId] = rCard;
      continue;
    }
    const lTime = Number(lCard.lastReviewedAt || 0);
    const rTime = Number(rCard.lastReviewedAt || 0);
    if (rTime > lTime) {
      mergedProgress[wordId] = rCard;
    } else if (rTime === lTime && Number(rCard.reps || 0) > Number(lCard.reps || 0)) {
      mergedProgress[wordId] = rCard;
    }
  }

  const mergedDaily = { ...(localState.daily || {}) };
  const remoteDaily = remoteState.daily || {};
  for (const [dateKey, rDay] of Object.entries(remoteDaily)) {
    if (!rDay || typeof rDay !== "object") continue;
    const lDay = mergedDaily[dateKey];
    if (!lDay) {
      mergedDaily[dateKey] = rDay;
    } else {
      mergedDaily[dateKey] = {
        reviewed: Math.max(Number(lDay.reviewed || 0), Number(rDay.reviewed || 0)),
        correct: Math.max(Number(lDay.correct || 0), Number(rDay.correct || 0)),
        listened: Math.max(Number(lDay.listened || 0), Number(rDay.listened || 0)),
      };
    }
  }

  const useRemoteSettings = Number(remoteState.updatedAt || 0) > Number(localState.updatedAt || 0);
  return {
    version: 1,
    settings: useRemoteSettings
      ? { ...(localState.settings || {}), ...(remoteState.settings || {}) }
      : { ...(remoteState.settings || {}), ...(localState.settings || {}) },
    progress: mergedProgress,
    daily: mergedDaily,
    updatedAt: Math.max(Number(localState.updatedAt || 0), Number(remoteState.updatedAt || 0), Date.now()),
  };
}
