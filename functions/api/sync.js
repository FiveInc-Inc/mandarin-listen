/**
 * MandarinListen — Anonymous Cross-Device Sync API (/api/sync, D1 Binding `DB`)
 *
 * - GET /api/sync -> Read cloud progress with header `X-Sync-Code: ML-XXXX-XXXX-XXXX`
 * - PUT /api/sync -> Write merged progress JSON with header `X-Sync-Code`
 *
 * Privacy & Security:
 * - Stores only SHA-256(syncCode) as primary key; never stores plaintext sync code, email, or IP.
 * - Caps payload size at 2.0 MB (supports up to 13,290 TBCL cards comfortably).
 */

const SYNC_CODE_RE = /^ML-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
const MAX_PAYLOAD_BYTES = 2_000_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function hashSyncCode(code) {
  const data = new TextEncoder().encode(`mandarinlisten:v1:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function readSyncCode(request) {
  const raw = (request.headers.get("X-Sync-Code") || "").trim().toUpperCase();
  return SYNC_CODE_RE.test(raw) ? raw : null;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.DB) {
    return json({ ok: false, configured: false, error: "Cloudflare D1 database (DB) is not bound yet." }, 503);
  }

  const code = readSyncCode(request);
  if (!code) {
    return json({ ok: false, configured: true, error: "Invalid sync code format (expected ML-XXXX-XXXX-XXXX)." }, 400);
  }

  try {
    const syncHash = await hashSyncCode(code);
    const row = await env.DB.prepare(
      "SELECT payload_json, updated_at FROM sync_profiles WHERE sync_hash = ? LIMIT 1"
    )
      .bind(syncHash)
      .first();

    if (!row) {
      return json({ ok: true, configured: true, exists: false, state: null });
    }

    return json({
      ok: true,
      configured: true,
      exists: true,
      updatedAt: row.updated_at,
      state: JSON.parse(row.payload_json),
    });
  } catch (err) {
    const msg = String(err?.message || err);
    if (/no such table/i.test(msg)) {
      return json(
        { ok: false, configured: false, error: "D1 migration 0001_sync_profiles.sql has not been applied." },
        503
      );
    }
    return json({ ok: false, configured: true, error: `Failed to read cloud progress: ${msg}` }, 500);
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;
  if (!env.DB) {
    return json({ ok: false, configured: false, error: "Cloudflare D1 database (DB) is not bound yet." }, 503);
  }

  const code = readSyncCode(request);
  if (!code) {
    return json({ ok: false, configured: true, error: "Invalid sync code format (expected ML-XXXX-XXXX-XXXX)." }, 400);
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.includes("application/json")) {
    return json({ ok: false, error: "Content-Type must be application/json." }, 415);
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_PAYLOAD_BYTES) {
    return json({ ok: false, error: "Progress payload exceeds size limit (2.0 MB)." }, 413);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  if (!parsed || typeof parsed !== "object" || typeof parsed.progress !== "object") {
    return json({ ok: false, error: "Missing valid progress structure." }, 400);
  }

  const cleanPayload = JSON.stringify({
    version: 1,
    settings: parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {},
    progress: parsed.progress,
    daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
    updatedAt: Number(parsed.updatedAt) || Date.now(),
  });

  try {
    const syncHash = await hashSyncCode(code);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO sync_profiles (sync_hash, payload_json, updated_at, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(sync_hash) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`
    )
      .bind(syncHash, cleanPayload, now, now)
      .run();

    return json({ ok: true, configured: true, updatedAt: now });
  } catch (err) {
    const msg = String(err?.message || err);
    if (/no such table/i.test(msg)) {
      return json(
        { ok: false, configured: false, error: "D1 migration 0001_sync_profiles.sql has not been applied." },
        503
      );
    }
    return json({ ok: false, configured: true, error: `Failed to save cloud progress: ${msg}` }, 500);
  }
}
