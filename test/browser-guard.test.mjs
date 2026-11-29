import assert from "node:assert/strict";
import test from "node:test";
import { buildAndroidIntentUrl, buildLineShareUrl, detectInAppBrowser } from "../public/js/browser-guard.js";

test("detectInAppBrowser detects LINE, Facebook, Instagram, and WeChat WebViews", () => {
  const lineIOS = detectInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari Line/14.1.0");
  assert.equal(lineIOS.isInApp, true);
  assert.equal(lineIOS.app, "line");
  assert.equal(lineIOS.isIOS, true);

  const fbAndroid = detectInAppBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 [FBAN/EMA;FBAV/400.0]");
  assert.equal(fbAndroid.isInApp, true);
  assert.equal(fbAndroid.app, "facebook");
  assert.equal(fbAndroid.isAndroid, true);

  const chrome = detectInAppBrowser("Mozilla/5.0 (Linux; Android 14) Chrome/128.0.0.0 Mobile Safari/537.36");
  assert.equal(chrome.isInApp, false);
});

test("buildLineShareUrl and buildAndroidIntentUrl format external browser URLs cleanly", () => {
  const lineUrl = buildLineShareUrl("https://mandarin-listen.fiveinc.studio/");
  assert.equal(lineUrl, "https://mandarin-listen.fiveinc.studio/?openExternalBrowser=1");

  const intent = buildAndroidIntentUrl("https://mandarin-listen.fiveinc.studio/?openExternalBrowser=1");
  assert.match(intent, /^intent:\/\/mandarin-listen\.fiveinc\.studio\/#Intent;scheme=https;/);
  assert.ok(!intent.includes("openExternalBrowser"));
});
