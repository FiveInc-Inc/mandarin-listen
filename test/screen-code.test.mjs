import assert from "node:assert/strict";
import test from "node:test";
import { parseDebugQuery, resolveScreenInfo, SCREEN_CATALOG } from "../public/js/screen-code.js";

test("SCREEN_CATALOG contains 22 unique ML-* / MLM-* screen codes", () => {
  assert.equal(SCREEN_CATALOG.length, 22);
  const codes = new Set(SCREEN_CATALOG.map((x) => x.code));
  assert.equal(codes.size, 22);
  for (const code of codes) {
    assert.match(code, /^MLM?-/);
  }
});

test("parseDebugQuery handles ?debug=1, ?debug=list, ?debug=print, ?debug=0", () => {
  assert.equal(parseDebugQuery("?debug=1").action, "on");
  assert.equal(parseDebugQuery("?debug=list").action, "list");
  assert.equal(parseDebugQuery("?screen=print").action, "print");
  assert.equal(parseDebugQuery("?debug=0").action, "off");
  assert.equal(parseDebugQuery("").action, "none");
});

test("resolveScreenInfo maps all tabs, quiz states, and modals accurately", () => {
  assert.equal(resolveScreenInfo({ tab: "home" }).codeText, "ML-HOME");
  assert.equal(resolveScreenInfo({ tab: "blind", quizState: "question" }).codeText, "ML-BLIND-01");
  assert.equal(resolveScreenInfo({ tab: "blind", quizState: "reveal" }).codeText, "ML-BLIND-02");
  assert.equal(resolveScreenInfo({ tab: "blind", quizState: "summary" }).codeText, "ML-BLIND-03");
  assert.equal(resolveScreenInfo({ tab: "blind", quizState: "empty" }).codeText, "ML-BLIND-00");
  assert.equal(resolveScreenInfo({ tab: "context", quizState: "question" }).codeText, "ML-CTX-01");
  assert.equal(resolveScreenInfo({ tab: "context", quizState: "reveal" }).codeText, "ML-CTX-02");
  assert.equal(resolveScreenInfo({ tab: "commute", commutePlaying: false }).codeText, "ML-COMM-01");
  assert.equal(resolveScreenInfo({ tab: "commute", commutePlaying: true }).codeText, "ML-COMM-02");
  assert.equal(resolveScreenInfo({ tab: "library", libraryFilter: "traps" }).codeText, "ML-LIB-03");

  const withModal = resolveScreenInfo({
    tab: "home",
    modalCode: "MLM-LICENSE",
    inAppBanner: true,
    audioTag: "MP3/TW-F",
    scriptTag: "zhuyin",
    syncTag: "D1",
  });
  assert.equal(withModal.codeText, "ML-HOME / MLM-INAPP / MLM-LICENSE");
  assert.match(withModal.copyText, /MP3\/TW-F · zhuyin · D1/);
});
