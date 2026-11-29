import assert from "node:assert/strict";
import test from "node:test";
import { AUDIO_CACHE_NAME, AudioEngine } from "../public/js/audio-engine.js";

test("AudioEngine switches Taiwanese Female/Male voices and persists fetched MP3 in mandarinlisten-audio-v1 Cache Storage", async () => {
  const diskStore = new Map();
  let networkFetches = 0;

  const origCaches = globalThis.caches;
  const origFetch = globalThis.fetch;
  const origCreateObjUrl = URL.createObjectURL;
  const origRevokeObjUrl = URL.revokeObjectURL;

  globalThis.caches = {
    async open(name) {
      assert.equal(name, AUDIO_CACHE_NAME);
      return {
        async match(url) {
          const hit = diskStore.get(url);
          return hit ? hit.clone() : undefined;
        },
        async put(url, res) {
          diskStore.set(url, res.clone());
        },
        async keys() {
          return Array.from(diskStore.keys());
        },
        async delete(k) {
          diskStore.delete(k);
        },
      };
    },
  };

  globalThis.fetch = async (url) => {
    if (String(url).endsWith("manifest.json")) {
      return new Response(JSON.stringify({ baseUrl: "", available: { "tw-f": [1, 2], "tw-m": [1] } }), { status: 200 });
    }
    networkFetches += 1;
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { "Content-Type": "audio/mpeg" },
    });
  };

  let blobSeq = 0;
  URL.createObjectURL = () => `blob:mock-${++blobSeq}`;
  URL.revokeObjectURL = () => {};

  try {
    const engine = new AudioEngine();
    await engine._loadManifest();

    assert.equal(engine.hasPrebuiltAudio(1, "tw-f"), true);
    assert.equal(engine.hasPrebuiltAudio(2, "tw-m"), false);
    assert.match(engine.getEngineLabel(1), /Neural TW MP3 \(HsiaoChen/);

    engine.setConfig({ voice: "tw-m", rate: 1.0 });
    assert.match(engine.getEngineLabel(1), /Neural TW MP3 \(YunJhe/);
    assert.match(engine.getEngineLabel(2), /System zh-TW \(YunJhe/);

    // First prefetch hits network and writes into persistent Cache Storage
    const blob1 = await engine.prefetchUrl("audio/tw-m/L1-0001.mp3");
    assert.equal(blob1, "blob:mock-1");
    assert.equal(networkFetches, 1);
    assert.equal(diskStore.has("audio/tw-m/L1-0001.mp3"), true);

    // Clear in-memory LRU and prefetch again -> should read from persistent Cache Storage without network hit
    engine._blobCache.clear();
    const blob2 = await engine.prefetchUrl("audio/tw-m/L1-0001.mp3");
    assert.equal(blob2, "blob:mock-2");
    assert.equal(networkFetches, 1, "Persistent Cache Storage should eliminate repeat network fetches");
  } finally {
    globalThis.caches = origCaches;
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjUrl;
    URL.revokeObjectURL = origRevokeObjUrl;
  }
});
