#!/usr/bin/env python3
"""
MandarinListen — Official Microsoft Azure AI Speech Neural TTS Batch Audio Generator

Generates 48kbps 24kHz natural Taiwanese Mandarin MP3 files from public/data/level-1..7.json
using the official Microsoft Azure AI Speech REST API (commercial-ready licensing):
  - tw-f (Female): zh-TW-HsiaoChenNeural
  - tw-m (Male):   zh-TW-YunJheNeural

Supports:
  - Official Azure AI Speech REST API (--provider azure, default)
    * Standard S0 (--tier s0): high concurrency (~2-3 min for Band A, ~$0.60 total)
    * Free F0     (--tier f0): 500,000 chars/month free, auto-paced at 18 req/min
  - Resumable runs (skips existing files > 256 bytes unless --overwrite is passed)
  - Polite HTTP 429 Retry-After backoff & fail-fast HTTP 401/403 auth diagnostics
  - Dry-run cost/character estimator (--dry-run)
  - Writes manifest.json automatically with same-origin baseUrl="" for Worker R2 serving

Example (Azure S0 Standard):
  AZURE_SPEECH_KEY=... AZURE_SPEECH_REGION=eastasia \
  python3 scripts/generate_audio.py \
    --provider azure --tier s0 \
    --levels 1 2 3 --voices tw-f tw-m \
    --out-dir ./audio_dist --strict

Example (Azure F0 Free Tier, 1 level at a time):
  AZURE_SPEECH_KEY=... AZURE_SPEECH_REGION=eastasia \
  python3 scripts/generate_audio.py \
    --provider azure --tier f0 \
    --levels 1 --voices tw-f \
    --out-dir ./audio_dist --strict
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import time
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

VOICES = {
    "tw-f": "zh-TW-HsiaoChenNeural",
    "tw-m": "zh-TW-YunJheNeural",
}

AZURE_OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3"
AZURE_REGION_RE = re.compile(r"^[a-z0-9-]+$")
AZURE_S0_USD_PER_MILLION_CHARS = 15.0
AZURE_F0_MONTHLY_FREE_CHARS = 500_000


class AzureAuthError(RuntimeError):
    """Raised immediately on HTTP 401/403 so invalid credentials fail fast."""


class AzureBadRequestError(RuntimeError):
    """Raised on HTTP 400 (malformed SSML or invalid voice/format)."""


class AsyncRateLimiter:
    """Smooth inter-request pacer with shared 429 Retry-After pause support."""

    def __init__(self, max_rpm: float = 0.0) -> None:
        self.interval = (60.0 / max_rpm) if max_rpm and max_rpm > 0 else 0.0
        self._lock = asyncio.Lock()
        self._next_allowed = 0.0

    async def acquire(self) -> None:
        if self.interval <= 0 and self._next_allowed <= 0:
            return
        async with self._lock:
            now = time.monotonic()
            wait = self._next_allowed - now
            if wait > 0:
                await asyncio.sleep(wait)
                now = time.monotonic()
            self._next_allowed = max(self._next_allowed, now) + self.interval

    async def penalize(self, wait_seconds: float) -> None:
        """Push back the shared schedule when Azure responds with HTTP 429."""
        if wait_seconds <= 0:
            return
        async with self._lock:
            target = time.monotonic() + wait_seconds
            if target > self._next_allowed:
                self._next_allowed = target


def build_azure_tts_url(region: str) -> str:
    clean = (region or "").strip().lower()
    if not clean or not AZURE_REGION_RE.match(clean):
        raise ValueError(
            f"Invalid Azure Speech region {region!r}. Expected a region identifier such as 'eastasia', 'southeastasia', or 'eastus'."
        )
    return f"https://{clean}.tts.speech.microsoft.com/cognitiveservices/v1"


def build_ssml(text: str, voice: str) -> str:
    escaped_text = xml_escape(text.strip())
    escaped_voice = xml_escape(voice.strip(), {"'": "&apos;", '"': "&quot;"})
    return (
        "<speak version='1.0' xml:lang='zh-TW'>"
        f"<voice xml:lang='zh-TW' name='{escaped_voice}'>{escaped_text}</voice>"
        "</speak>"
    )


def collect_jobs_for_level(
    data_dir: Path,
    out_dir: Path,
    voice_key: str,
    lvl: int,
    limit: int = 0,
) -> list[tuple[str, Path]]:
    items = json.loads((data_dir / f"level-{lvl}.json").read_text(encoding="utf-8"))
    if limit > 0:
        items = items[:limit]
    jobs: list[tuple[str, Path]] = []
    for item in items:
        jobs.append((item["h"], out_dir / voice_key / f"{item['id']}.mp3"))
        if item.get("ex") and item["ex"].get("zh"):
            jobs.append((item["ex"]["zh"], out_dir / voice_key / f"{item['id']}_ex.mp3"))
    return jobs


def summarize_plan(
    data_dir: Path,
    out_dir: Path,
    levels: list[int],
    voices: list[str],
    limit: int,
    overwrite: bool,
) -> dict:
    total_clips = 0
    pending_clips = 0
    total_chars = 0
    pending_chars = 0
    per_level: dict[int, dict[str, int]] = {}

    for voice_key in voices:
        for lvl in levels:
            jobs = collect_jobs_for_level(data_dir, out_dir, voice_key, lvl, limit)
            lvl_stats = per_level.setdefault(lvl, {"clips": 0, "pending_clips": 0, "chars": 0, "pending_chars": 0})
            for txt, path in jobs:
                n_chars = len(txt.strip())
                total_clips += 1
                total_chars += n_chars
                lvl_stats["clips"] += 1
                lvl_stats["chars"] += n_chars
                exists_valid = (not overwrite) and path.exists() and path.stat().st_size > 256
                if not exists_valid:
                    pending_clips += 1
                    pending_chars += n_chars
                    lvl_stats["pending_clips"] += 1
                    lvl_stats["pending_chars"] += n_chars

    s0_usd = (pending_chars / 1_000_000.0) * AZURE_S0_USD_PER_MILLION_CHARS
    f0_pct = (pending_chars / AZURE_F0_MONTHLY_FREE_CHARS) * 100.0
    return {
        "levels": levels,
        "voices": voices,
        "total_clips": total_clips,
        "pending_clips": pending_clips,
        "total_chars": total_chars,
        "pending_chars": pending_chars,
        "estimated_s0_usd": round(s0_usd, 4),
        "f0_monthly_quota_pct": round(f0_pct, 2),
        "per_level": per_level,
    }


def _parse_retry_after(header_value: str | None, attempt: int) -> float:
    if header_value:
        try:
            parsed = float(header_value.strip())
            return max(2.0, min(parsed, 60.0))
        except ValueError:
            pass
    return min(60.0, 3.0 * (2**attempt))


async def synthesize_azure_one(
    session,
    tts_url: str,
    azure_key: str,
    text: str,
    voice: str,
    out_path: Path,
    sem: asyncio.Semaphore,
    limiter: AsyncRateLimiter,
    overwrite: bool = False,
    retries: int = 5,
) -> str:
    if (not overwrite) and out_path.exists() and out_path.stat().st_size > 256:
        return "skipped"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(".mp3.part")
    ssml_bytes = build_ssml(text, voice).encode("utf-8")
    headers = {
        "Ocp-Apim-Subscription-Key": azure_key,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": AZURE_OUTPUT_FORMAT,
        "User-Agent": "MandarinListenAudioBuilder/1.0",
    }

    for attempt in range(retries):
        try:
            async with sem:
                await limiter.acquire()
                async with session.post(tts_url, data=ssml_bytes, headers=headers) as resp:
                    if resp.status == 200:
                        audio_bytes = await resp.read()
                        if len(audio_bytes) <= 256:
                            raise RuntimeError(f"Azure returned tiny audio payload ({len(audio_bytes)} bytes)")
                        tmp_path.write_bytes(audio_bytes)
                        tmp_path.replace(out_path)
                        return "created"

                    body_snippet = (await resp.text())[:240].strip()
                    if resp.status in (401, 403):
                        raise AzureAuthError(
                            f"Azure Speech authentication failed (HTTP {resp.status}). "
                            f"Check AZURE_SPEECH_KEY and AZURE_SPEECH_REGION. Response: {body_snippet}"
                        )
                    if resp.status == 400:
                        raise AzureBadRequestError(
                            f"Azure Speech rejected SSML (HTTP 400) for text={text!r}: {body_snippet}"
                        )
                    if resp.status == 429:
                        wait_s = _parse_retry_after(resp.headers.get("Retry-After"), attempt)
                        await limiter.penalize(wait_s)
                        if attempt + 1 >= retries:
                            print(
                                f"  [429] Exhausted retries for {out_path.name} (Retry-After={resp.headers.get('Retry-After')})",
                                file=sys.stderr,
                                flush=True,
                            )
                            return "failed"
                        await asyncio.sleep(wait_s)
                        continue

                    raise RuntimeError(f"Azure Speech HTTP {resp.status}: {body_snippet}")
        except (AzureAuthError, AzureBadRequestError):
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
            raise
        except Exception as exc:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
            if attempt + 1 >= retries:
                print(f"  [error] {out_path.name}: {exc}", file=sys.stderr, flush=True)
                return "failed"
            await asyncio.sleep(min(30.0, 1.5 * (2**attempt)))
    return "failed"


async def synthesize_edge_one(
    edge_tts,
    text: str,
    voice: str,
    out_path: Path,
    sem: asyncio.Semaphore,
    overwrite: bool = False,
    retries: int = 4,
) -> str:
    if (not overwrite) and out_path.exists() and out_path.stat().st_size > 256:
        return "skipped"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(".mp3.part")

    for attempt in range(retries):
        try:
            async with sem:
                communicate = edge_tts.Communicate(text=text, voice=voice)
                await communicate.save(str(tmp_path))
            if tmp_path.exists() and tmp_path.stat().st_size > 256:
                tmp_path.replace(out_path)
                return "created"
            raise RuntimeError("empty audio output")
        except Exception:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
            if attempt + 1 >= retries:
                return "failed"
            await asyncio.sleep(1.2 * (2**attempt))
    return "failed"


async def run_batch(
    data_dir: Path,
    out_dir: Path,
    levels: list[int],
    voices: list[str],
    provider: str,
    azure_key: str,
    azure_region: str,
    tier: str,
    concurrency: int,
    max_rpm: float,
    limit: int,
    base_url: str,
    overwrite: bool,
    strict: bool,
    dry_run: bool,
) -> int:
    plan = summarize_plan(data_dir, out_dir, levels, voices, limit, overwrite)
    if dry_run:
        print(json.dumps(plan, ensure_ascii=False, indent=2))
        return 0

    if provider == "azure":
        if not azure_key.strip():
            raise SystemExit(
                "Missing Azure Speech key. Set AZURE_SPEECH_KEY env var or pass --azure-key."
            )
        tts_url = build_azure_tts_url(azure_region)
        effective_max_rpm = max_rpm
        effective_concurrency = concurrency
        if tier == "f0":
            if effective_max_rpm <= 0:
                effective_max_rpm = 18.0
            effective_concurrency = min(effective_concurrency, 2)
        try:
            import aiohttp
        except ImportError as exc:
            raise SystemExit("Please install aiohttp first: pip install aiohttp") from exc

        print(
            f"[Azure AI Speech] region={azure_region.strip().lower()} tier={tier} "
            f"concurrency={effective_concurrency} max_rpm={effective_max_rpm or 'unlimited'} "
            f"pending={plan['pending_clips']} clips ({plan['pending_chars']:,} chars, "
            f"F0={plan['f0_monthly_quota_pct']}% / S0~=${plan['estimated_s0_usd']:.2f})",
            flush=True,
        )
        edge_tts = None
    else:
        try:
            import edge_tts
        except ImportError as exc:
            raise SystemExit("Please install edge-tts first: pip install edge-tts") from exc
        aiohttp = None
        tts_url = ""
        effective_max_rpm = max_rpm
        effective_concurrency = concurrency

    sem = asyncio.Semaphore(effective_concurrency)
    limiter = AsyncRateLimiter(effective_max_rpm)

    manifest_path = out_dir / "manifest.json"
    manifest = {"baseUrl": base_url, "available": {"tw-f": [], "tw-m": []}}
    if manifest_path.exists():
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["available"].update(old.get("available", {}))
            if not base_url and old.get("baseUrl"):
                manifest["baseUrl"] = old["baseUrl"]
        except Exception:
            pass

    total_failed = 0

    async def process_all(session=None) -> None:
        nonlocal total_failed
        for voice_key in voices:
            voice_name = VOICES[voice_key]
            avail_levels = set(manifest["available"].get(voice_key, []))
            for lvl in levels:
                t0 = time.time()
                jobs = collect_jobs_for_level(data_dir, out_dir, voice_key, lvl, limit)
                print(
                    f"[{provider}:{voice_key} / {voice_name}] Level {lvl}: processing {len(jobs)} clips...",
                    flush=True,
                )

                created = skipped = failed = 0
                chunk_size = 50 if (provider == "azure" and tier == "f0") else 200
                progress_step = 100 if (provider == "azure" and tier == "f0") else 600

                for start in range(0, len(jobs), chunk_size):
                    batch = jobs[start : start + chunk_size]
                    if provider == "azure":
                        results = await asyncio.gather(
                            *(
                                synthesize_azure_one(
                                    session,
                                    tts_url,
                                    azure_key,
                                    txt,
                                    voice_name,
                                    p,
                                    sem,
                                    limiter,
                                    overwrite=overwrite,
                                )
                                for txt, p in batch
                            )
                        )
                    else:
                        results = await asyncio.gather(
                            *(
                                synthesize_edge_one(
                                    edge_tts,
                                    txt,
                                    voice_name,
                                    p,
                                    sem,
                                    overwrite=overwrite,
                                )
                                for txt, p in batch
                            )
                        )
                    for r in results:
                        if r == "created":
                            created += 1
                        elif r == "skipped":
                            skipped += 1
                        else:
                            failed += 1
                    done = min(start + chunk_size, len(jobs))
                    if done % progress_step == 0 or done == len(jobs):
                        print(
                            f"  Level {lvl} ({voice_key}): {done}/{len(jobs)} | "
                            f"created {created} / skipped {skipped} / failed {failed} | {time.time() - t0:.1f}s",
                            flush=True,
                        )

                if failed > 0:
                    retry_jobs = [
                        (txt, p) for txt, p in jobs if not (p.exists() and p.stat().st_size > 256)
                    ]
                    if retry_jobs:
                        retry_conc = min(2 if tier == "f0" else 4, effective_concurrency)
                        print(
                            f"  Level {lvl} ({voice_key}): retrying {len(retry_jobs)} failed clips with concurrency={retry_conc}...",
                            flush=True,
                        )
                        await asyncio.sleep(5)
                        slow_sem = asyncio.Semaphore(retry_conc)
                        retry_failed = 0
                        for start in range(0, len(retry_jobs), 50):
                            batch = retry_jobs[start : start + 50]
                            if provider == "azure":
                                results = await asyncio.gather(
                                    *(
                                        synthesize_azure_one(
                                            session,
                                            tts_url,
                                            azure_key,
                                            txt,
                                            voice_name,
                                            p,
                                            slow_sem,
                                            limiter,
                                            overwrite=True,
                                            retries=6,
                                        )
                                        for txt, p in batch
                                    )
                                )
                            else:
                                results = await asyncio.gather(
                                    *(
                                        synthesize_edge_one(
                                            edge_tts,
                                            txt,
                                            voice_name,
                                            p,
                                            slow_sem,
                                            overwrite=True,
                                            retries=5,
                                        )
                                        for txt, p in batch
                                    )
                                )
                            for r in results:
                                if r == "created":
                                    created += 1
                                elif r != "skipped":
                                    retry_failed += 1
                        failed = retry_failed
                        print(
                            f"  Level {lvl} ({voice_key}) after retry: created {created} / skipped {skipped} / failed {failed} | {time.time() - t0:.1f}s",
                            flush=True,
                        )

                total_failed += failed
                if failed == 0 and limit == 0:
                    avail_levels.add(lvl)

                manifest["available"][voice_key] = sorted(avail_levels)
                out_dir.mkdir(parents=True, exist_ok=True)
                manifest_path.write_text(
                    json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
                )

    if provider == "azure":
        timeout = aiohttp.ClientTimeout(total=45, connect=15)
        connector = aiohttp.TCPConnector(limit=max(4, effective_concurrency * 2))
        async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
            await process_all(session)
    else:
        await process_all(None)

    print(f"\nAll done! Manifest written to: {manifest_path} (total_failed={total_failed})", flush=True)
    if strict and total_failed > 0:
        return 1
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Batch-generate Taiwanese Mandarin Neural TTS MP3s via Official Microsoft Azure AI Speech API"
    )
    parser.add_argument(
        "--provider",
        choices=["azure", "edge"],
        default="azure",
        help="TTS backend: 'azure' (official Microsoft Azure AI Speech REST API, default) or 'edge' (legacy)",
    )
    parser.add_argument(
        "--azure-key",
        type=str,
        default=os.environ.get("AZURE_SPEECH_KEY", ""),
        help="Azure AI Speech subscription key (defaults to AZURE_SPEECH_KEY env var)",
    )
    parser.add_argument(
        "--azure-region",
        type=str,
        default=os.environ.get("AZURE_SPEECH_REGION", ""),
        help="Azure AI Speech region, e.g. eastasia / southeastasia / eastus (defaults to AZURE_SPEECH_REGION env var)",
    )
    parser.add_argument(
        "--tier",
        choices=["s0", "f0"],
        default="s0",
        help="Azure pricing tier preset: 's0' (Standard fast) or 'f0' (Free tier auto-paced at 18 req/min)",
    )
    parser.add_argument(
        "--max-rpm",
        type=float,
        default=0.0,
        help="Optional max requests per minute override (0 = unlimited on s0, auto 18 on f0)",
    )
    parser.add_argument("--data-dir", type=Path, default=Path("public/data"))
    parser.add_argument("--out-dir", type=Path, default=Path("./audio_dist"))
    parser.add_argument("--levels", type=int, nargs="+", default=[1, 2, 3, 4, 5, 6, 7])
    parser.add_argument("--voices", choices=["tw-f", "tw-m"], nargs="+", default=["tw-f", "tw-m"])
    parser.add_argument("--concurrency", type=int, default=12)
    parser.add_argument("--limit", type=int, default=0, help="Test only first N entries (0 = all)")
    parser.add_argument("--base-url", type=str, default="", help="Keep empty for same-origin Worker /audio/*")
    parser.add_argument("--overwrite", action="store_true", help="Regenerate MP3s even if files already exist")
    parser.add_argument("--strict", action="store_true", help="Exit non-zero if any clip fails after retries")
    parser.add_argument("--dry-run", action="store_true", help="Print clip/char/cost plan without calling TTS API")
    args = parser.parse_args()

    exit_code = asyncio.run(
        run_batch(
            data_dir=args.data_dir,
            out_dir=args.out_dir,
            levels=args.levels,
            voices=args.voices,
            provider=args.provider,
            azure_key=args.azure_key,
            azure_region=args.azure_region,
            tier=args.tier,
            concurrency=args.concurrency,
            max_rpm=args.max_rpm,
            limit=args.limit,
            base_url=args.base_url,
            overwrite=args.overwrite,
            strict=args.strict,
            dry_run=args.dry_run,
        )
    )
    raise SystemExit(exit_code)


if __name__ == "__main__":
    main()
