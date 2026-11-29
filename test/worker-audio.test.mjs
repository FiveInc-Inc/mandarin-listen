import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/worker.js";

function createMockR2(files) {
  return {
    async head(key) {
      const buf = files[key];
      if (!buf) return null;
      return { size: buf.byteLength, httpEtag: `"etag-${key}"` };
    },
    async get(key, opts) {
      const buf = files[key];
      if (!buf) return null;
      let slice = buf;
      if (opts && opts.range) {
        slice = buf.subarray(opts.range.offset, opts.range.offset + opts.range.length);
      }
      return {
        size: buf.byteLength,
        httpEtag: `"etag-${key}"`,
        body: slice,
        async text() {
          return new TextDecoder().decode(slice);
        },
      };
    },
  };
}

test("Worker serves Taiwanese MP3s from R2 AUDIO_BUCKET with full 200 and iOS Safari HTTP 206 Range support", async () => {
  const mp3Bytes = new Uint8Array(200);
  for (let i = 0; i < 200; i++) mp3Bytes[i] = i;

  const manifestBytes = new TextEncoder().encode(
    JSON.stringify({
      baseUrl: "https://old-domain.example",
      available: { "tw-f": [1, 2, 3, 4, 5, 6, 7], "tw-m": [1, 2, 3, 4, 5, 6, 7] },
    })
  );

  const env = {
    AUDIO_BUCKET: createMockR2({
      "manifest.json": manifestBytes,
      "tw-f/L1-0001.mp3": mp3Bytes,
      "tw-m/L7-4085_ex.mp3": mp3Bytes,
    }),
  };

  // 1. manifest.json forces same-origin baseUrl=""
  const mRes = await worker.fetch(new Request("https://mandarin-listen.fiveinc.studio/audio/manifest.json"), env, {});
  assert.equal(mRes.status, 200);
  assert.equal(mRes.headers.get("Cache-Control"), "public, max-age=3600");
  const mJson = await mRes.json();
  assert.equal(mJson.baseUrl, "");
  assert.deepEqual(mJson.available["tw-f"], [1, 2, 3, 4, 5, 6, 7]);

  // 2. Full MP3 response with 1-year immutable Cache-Control
  const fullRes = await worker.fetch(new Request("https://mandarin-listen.fiveinc.studio/audio/tw-f/L1-0001.mp3"), env, {});
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.headers.get("Content-Type"), "audio/mpeg");
  assert.equal(fullRes.headers.get("Accept-Ranges"), "bytes");
  assert.equal(fullRes.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal((await fullRes.arrayBuffer()).byteLength, 200);

  // 3. Level 7 example clip with iOS Safari HTTP 206 Range request
  const partRes = await worker.fetch(
    new Request("https://mandarin-listen.fiveinc.studio/audio/tw-m/L7-4085_ex.mp3", {
      headers: { Range: "bytes=0-9" },
    }),
    env,
    {}
  );
  assert.equal(partRes.status, 206);
  assert.equal(partRes.headers.get("Content-Range"), "bytes 0-9/200");
  assert.equal(partRes.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal((await partRes.arrayBuffer()).byteLength, 10);

  // 4. Reject invalid prefixes & path traversal
  const badVoice = await worker.fetch(new Request("https://mandarin-listen.fiveinc.studio/audio/us/L1-0001.mp3"), env, {});
  assert.equal(badVoice.status, 404);
  const badPath = await worker.fetch(new Request("https://mandarin-listen.fiveinc.studio/audio/../secret.txt"), env, {});
  assert.equal(badPath.status, 404);
});

test("Worker slices HTTP 206 Range directly from Edge Cache without hitting R2", async () => {
  const mp3Bytes = new Uint8Array(64);
  for (let i = 0; i < 64; i++) mp3Bytes[i] = i + 1;

  let r2Calls = 0;
  const env = {
    AUDIO_BUCKET: {
      async head() {
        r2Calls += 1;
        return null;
      },
      async get() {
        r2Calls += 1;
        return null;
      },
    },
  };

  const cachedMap = new Map();
  cachedMap.set(
    "https://mandarin-listen.fiveinc.studio/audio/tw-f/L1-0001.mp3",
    new Response(mp3Bytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "public, max-age=31536000, immutable",
        ETag: '"etag-cached"',
      },
    })
  );

  const origCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = cachedMap.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put() {},
    },
  };

  try {
    const res = await worker.fetch(
      new Request("https://mandarin-listen.fiveinc.studio/audio/tw-f/L1-0001.mp3", {
        headers: { Range: "bytes=10-19" },
      }),
      env,
      {}
    );
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("Content-Range"), "bytes 10-19/64");
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.equal(bytes.byteLength, 10);
    assert.equal(bytes[0], 11);
    assert.equal(r2Calls, 0, "Edge Cache hit should slice 206 without hitting R2");
  } finally {
    globalThis.caches = origCaches;
  }
});
