/**
 * MandarinListen — Cloudflare Workers (ES Module) Entrypoint
 *
 * Paired with wrangler.jsonc `"run_worker_first": ["/api/*", "/audio/*"]`:
 * - Static assets (HTML / CSS / JS / 7-level TBCL JSON) are served directly by Static Assets ($0, unlimited).
 * - /api/sync   -> Independent D1 Binding (`env.DB`) for anonymous zero-PII cross-device sync.
 * - /api/stats/* -> Independent D1 Binding (`env.DB`) for batched global daily trends + 5-min Edge Cache.
 * - /audio/*    -> Independent R2 Binding (`env.AUDIO_BUCKET`) for same-origin Taiwanese Mandarin MP3s
 *                  with iOS Safari HTTP 206 Range support, Edge Cache Range slicing, and 1-year immutable cache.
 */

import { onRequestGet as syncGet, onRequestPut as syncPut } from "../functions/api/sync.js";
import { handleStatsBatchPost, handleStatsTodayGet } from "../functions/api/stats.js";

const AUDIO_KEY_RE = /^(?:manifest\.json|(?:tw-f|tw-m)\/L[1-7]-\d{4}(?:_ex)?\.mp3)$/;

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) return null;
  const spec = rangeHeader.slice(6).split(",")[0].trim();
  const [startStr, endStr] = spec.split("-");
  let start = startStr === "" ? NaN : Number(startStr);
  let end = endStr === "" ? totalSize - 1 : Number(endStr);

  if (Number.isNaN(start)) {
    const suffixLen = Number(endStr);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize) {
    return null;
  }
  end = Math.min(end, totalSize - 1);
  if (end < start) return null;
  return { offset: start, length: end - start + 1, start, end };
}

async function handleAudioRequest(request, env, ctx, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const key = pathname.replace(/^\/audio\//, "");
  if (!AUDIO_KEY_RE.test(key)) {
    return new Response("Not Found", { status: 404 });
  }

  // Fallback to static manifest.json when R2 AUDIO_BUCKET is not yet bound
  if (!env.AUDIO_BUCKET) {
    if (env.ASSETS && key === "manifest.json") {
      return env.ASSETS.fetch(request);
    }
    return new Response("Audio bucket not bound", { status: 404 });
  }

  const isManifest = key === "manifest.json";
  const rangeHeader = request.headers.get("Range");

  // Prefer Cloudflare Edge Cache (avoids R2 Class B reads; slices 206 Ranges directly from cache)
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache && request.method === "GET" ? new Request(request.url, { method: "GET" }) : null;
  const cachedFull = cacheKey ? await cache.match(cacheKey) : null;
  if (cachedFull && !rangeHeader) {
    return cachedFull;
  }

  const headers = new Headers();
  headers.set("Accept-Ranges", "bytes");
  headers.set(
    "Content-Type",
    isManifest ? "application/json; charset=utf-8" : "audio/mpeg"
  );
  headers.set(
    "Cache-Control",
    isManifest ? "public, max-age=3600" : "public, max-age=31536000, immutable"
  );

  // iOS Safari MP3 playback probes with Range: bytes=0-1
  if (rangeHeader && !isManifest) {
    if (cachedFull) {
      const buf = await cachedFull.arrayBuffer();
      const parsed = parseByteRange(rangeHeader, buf.byteLength);
      if (!parsed) {
        return new Response("Range Not Satisfiable", {
          status: 416,
          headers: { "Content-Range": `bytes */${buf.byteLength}` },
        });
      }
      headers.set("Content-Range", `bytes ${parsed.start}-${parsed.end}/${buf.byteLength}`);
      headers.set("Content-Length", String(parsed.length));
      const etag = cachedFull.headers.get("ETag");
      if (etag) headers.set("ETag", etag);
      return new Response(request.method === "HEAD" ? null : buf.slice(parsed.start, parsed.end + 1), {
        status: 206,
        headers,
      });
    }

    const headObj = await env.AUDIO_BUCKET.head(key);
    if (!headObj) return new Response("Not Found", { status: 404 });

    const parsed = parseByteRange(rangeHeader, headObj.size);
    if (!parsed) {
      return new Response("Range Not Satisfiable", {
        status: 416,
        headers: { "Content-Range": `bytes */${headObj.size}` },
      });
    }

    const part = await env.AUDIO_BUCKET.get(key, {
      range: { offset: parsed.offset, length: parsed.length },
    });
    if (!part) return new Response("Not Found", { status: 404 });

    headers.set("Content-Range", `bytes ${parsed.start}-${parsed.end}/${headObj.size}`);
    headers.set("Content-Length", String(parsed.length));
    if (part.httpEtag) headers.set("ETag", part.httpEtag);
    return new Response(request.method === "HEAD" ? null : part.body, {
      status: 206,
      headers,
    });
  }

  const obj = await env.AUDIO_BUCKET.get(key);
  if (!obj) {
    if (isManifest && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  }

  headers.set("Content-Length", String(obj.size));
  if (obj.httpEtag) headers.set("ETag", obj.httpEtag);

  // Force same-origin baseUrl="" when serving manifest.json from R2
  if (isManifest) {
    const rawText = await obj.text();
    let patched = rawText;
    try {
      const parsed = JSON.parse(rawText);
      parsed.baseUrl = "";
      delete parsed.remoteManifestUrl;
      patched = JSON.stringify(parsed);
    } catch {
      // keep raw
    }
    headers.set("Content-Length", String(new TextEncoder().encode(patched).byteLength));
    const res = new Response(request.method === "HEAD" ? null : patched, { status: 200, headers });
    if (cacheKey && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  }

  const res = new Response(request.method === "HEAD" ? null : obj.body, { status: 200, headers });
  if (cacheKey && ctx?.waitUntil) {
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
  }
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/sync") {
      if (request.method === "GET") {
        return syncGet({ request, env, ctx });
      }
      if (request.method === "PUT") {
        return syncPut({ request, env, ctx });
      }
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { Allow: "GET, PUT, OPTIONS" },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Allow: "GET, PUT, OPTIONS",
        },
      });
    }

    if (url.pathname === "/api/stats/batch") {
      if (request.method === "POST") {
        return handleStatsBatchPost({ request, env, ctx });
      }
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
      }
      return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Allow: "POST, OPTIONS",
        },
      });
    }

    if (url.pathname === "/api/stats/today") {
      if (request.method === "GET") {
        return handleStatsTodayGet({ request, env, ctx });
      }
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
      }
      return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Allow: "GET, OPTIONS",
        },
      });
    }

    if (url.pathname.startsWith("/audio/")) {
      return handleAudioRequest(request, env, ctx, url.pathname);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
