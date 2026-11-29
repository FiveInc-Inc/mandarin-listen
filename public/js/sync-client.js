/**
 * MandarinListen — Cross-Device Cloud Sync Client (/api/sync + D1)
 */

import { isValidSyncCode, mergeStates, normalizeSyncCode } from "./sync-logic.js";

const SYNC_CODE_KEY = "mandarinlisten_sync_code_v1";

export function getSavedSyncCode() {
  try {
    const raw = localStorage.getItem(SYNC_CODE_KEY) || "";
    const norm = normalizeSyncCode(raw);
    return isValidSyncCode(norm) ? norm : "";
  } catch {
    return "";
  }
}

export function setSavedSyncCode(code) {
  try {
    if (!code) localStorage.removeItem(SYNC_CODE_KEY);
    else localStorage.setItem(SYNC_CODE_KEY, code);
  } catch {
    // ignore
  }
}

export async function syncWithCloud(syncCode, localState) {
  const code = normalizeSyncCode(syncCode);
  if (!isValidSyncCode(code)) {
    throw new Error("Invalid sync code format (expected ML-XXXX-XXXX-XXXX).");
  }

  const headers = { "X-Sync-Code": code };
  const getRes = await fetch("/api/sync", { method: "GET", headers, cache: "no-store" });
  const getJson = await getRes.json().catch(() => ({}));

  if (getRes.status === 503 && getJson.configured === false) {
    throw new Error(getJson.error || "Cloud sync is not enabled yet (D1 DB binding required).");
  }
  if (!getRes.ok || !getJson.ok) {
    throw new Error(getJson.error || `Failed to read cloud progress (${getRes.status}).`);
  }

  const merged = getJson.exists && getJson.state ? mergeStates(localState, getJson.state) : localState;

  const putRes = await fetch("/api/sync", {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(merged),
  });
  const putJson = await putRes.json().catch(() => ({}));
  if (!putRes.ok || !putJson.ok) {
    throw new Error(putJson.error || `Failed to save cloud progress (${putRes.status}).`);
  }

  return {
    state: merged,
    existedOnCloud: Boolean(getJson.exists),
    updatedAt: putJson.updatedAt || Date.now(),
  };
}
