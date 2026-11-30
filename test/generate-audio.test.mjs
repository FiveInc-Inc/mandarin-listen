import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "generate_audio.py");

test("generate_audio.py compiles cleanly with Python 3", () => {
  execFileSync("python3", ["-m", "py_compile", SCRIPT], { cwd: ROOT, stdio: "pipe" });
});

test("generate_audio.py builds XML-escaped Azure SSML and validates regions", () => {
  const py = `
import json, sys
sys.path.insert(0, "scripts")
import generate_audio as ga

ssml = ga.build_ssml("A & B <test> 'ok'", "zh-TW-HsiaoChenNeural")
assert "A &amp; B &lt;test&gt; 'ok'" in ssml, ssml
assert "name='zh-TW-HsiaoChenNeural'" in ssml, ssml
assert ssml.startswith("<speak version='1.0' xml:lang='zh-TW'>"), ssml

url = ga.build_azure_tts_url(" EastAsia ")
assert url == "https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1", url

for bad in ["", "https://evil.com", "east asia", "east_asia"]:
    try:
        ga.build_azure_tts_url(bad)
        raise AssertionError(f"should fail for {bad!r}")
    except ValueError:
        pass

assert ga._parse_retry_after("12", 0) == 12.0
assert ga._parse_retry_after("999", 0) == 60.0
assert ga._parse_retry_after("0.5", 0) == 2.0
print("OK")
`;
  const out = execFileSync("python3", ["-c", py], { cwd: ROOT, encoding: "utf8" }).trim();
  assert.equal(out, "OK");
});

test("generate_audio.py AsyncRateLimiter enforces inter-request interval", () => {
  const py = `
import asyncio, sys, time
sys.path.insert(0, "scripts")
import generate_audio as ga

async def run():
    limiter = ga.AsyncRateLimiter(max_rpm=600.0) # 0.1s per request
    t0 = time.monotonic()
    await limiter.acquire()
    await limiter.acquire()
    await limiter.acquire()
    elapsed = time.monotonic() - t0
    assert elapsed >= 0.17, f"too fast: {elapsed}"

asyncio.run(run())
print("OK")
`;
  const out = execFileSync("python3", ["-c", py], { cwd: ROOT, encoding: "utf8" }).trim();
  assert.equal(out, "OK");
});

test("generate_audio.py --dry-run accurately reports Band A clips and characters", () => {
  const raw = execFileSync(
    "python3",
    [
      SCRIPT,
      "--provider",
      "azure",
      "--data-dir",
      "public/data",
      "--out-dir",
      "/tmp/nonexistent-ml-audio-dryrun",
      "--levels",
      "1",
      "2",
      "3",
      "--voices",
      "tw-f",
      "tw-m",
      "--overwrite",
      "--dry-run",
    ],
    { cwd: ROOT, encoding: "utf8" }
  );
  const plan = JSON.parse(raw);
  assert.equal(plan.total_clips, 5022);
  assert.equal(plan.pending_clips, 5022);
  assert.equal(plan.total_chars, 39688);
  assert.ok(plan.f0_monthly_quota_pct > 7 && plan.f0_monthly_quota_pct < 9);
  assert.ok(plan.estimated_s0_usd > 0.5 && plan.estimated_s0_usd < 0.7);
});
