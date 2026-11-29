import assert from "node:assert/strict";
import test from "node:test";
import { detectDefaultLocale, MESSAGES, normalizeLocale, SUPPORTED_LOCALES, t } from "../public/js/i18n.js";

test("i18n has 100% key parity across en, ja, and zh-TW", () => {
  const enKeys = Object.keys(MESSAGES.en).sort();
  assert.ok(enKeys.length >= 100, "Expected comprehensive UI translation catalog");

  for (const loc of SUPPORTED_LOCALES) {
    const keys = Object.keys(MESSAGES[loc.key]).sort();
    assert.deepEqual(keys, enKeys, `Locale ${loc.key} keys must match en 1:1`);
    for (const k of keys) {
      assert.ok(String(MESSAGES[loc.key][k]).trim().length > 0, `Empty translation ${loc.key}.${k}`);
    }
  }
});

test("detectDefaultLocale selects ja for Japanese browsers and defaults to en otherwise", () => {
  assert.equal(detectDefaultLocale("ja-JP"), "ja");
  assert.equal(detectDefaultLocale("ja"), "ja");
  assert.equal(detectDefaultLocale("en-US"), "en");
  assert.equal(detectDefaultLocale("zh-TW"), "en");
  assert.equal(detectDefaultLocale("vi-VN"), "en");
});

test("normalizeLocale and t() interpolation work cleanly across locales", () => {
  assert.equal(normalizeLocale("ja-JP"), "ja");
  assert.equal(normalizeLocale("zh-Hant-TW"), "zh-TW");
  assert.equal(normalizeLocale("fr-FR"), "en");

  assert.equal(t("en", "homeHeadlineDue", { due: 12 }), "12 words waiting for your ears today");
  assert.equal(t("ja", "homeHeadlineDue", { due: 12 }), "今日復習する単語が 12 語あります");
  assert.equal(t("zh-TW", "homeHeadlineDue", { due: 12 }), "今天有 12 個詞彙等你用耳朵複習");
});
