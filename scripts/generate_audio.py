#!/usr/bin/env python3
"""
MandarinListen — Taiwanese Mandarin Neural TTS (Edge TTS) Batch Audio Generator

Generates 48kbps 24kHz natural Taiwanese Mandarin MP3 files from public/data/level-1..7.json:
  - tw-f (Female): zh-TW-HsiaoChenNeural
  - tw-m (Male):   zh-TW-YunJheNeural

Supports resumable runs (skips existing files > 256 bytes) and exponential backoff retries.
Writes manifest.json automatically with same-origin baseUrl="" for Worker R2 serving.

Example:
  python3 scripts/generate_audio.py \
    --levels 1 2 3 \
    --voices tw-f tw-m \
    --out-dir ./audio_dist \
    --concurrency 16
"""

from __future__ import annotations

import argparse
import asyncio
import json
import time
from pathlib import Path

VOICES = {
    "tw-f": "zh-TW-HsiaoChenNeural",
    "tw-m": "zh-TW-YunJheNeural",
}


async def synthesize_one(
    edge_tts,
    text: str,
    voice: str,
    out_path: Path,
    sem: asyncio.Semaphore,
    retries: int = 4,
) -> str:
    if out_path.exists() and out_path.stat().st_size > 256:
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
    concurrency: int,
    limit: int,
    base_url: str,
) -> None:
    try:
        import edge_tts
    except ImportError as exc:
        raise SystemExit("Please install edge-tts first: pip install edge-tts") from exc

    sem = asyncio.Semaphore(concurrency)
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

    for voice_key in voices:
        voice_name = VOICES[voice_key]
        avail_levels = set(manifest["available"].get(voice_key, []))
        for lvl in levels:
            t0 = time.time()
            items = json.loads((data_dir / f"level-{lvl}.json").read_text(encoding="utf-8"))
            if limit > 0:
                items = items[:limit]

            jobs = []
            for item in items:
                jobs.append((item["h"], out_dir / voice_key / f"{item['id']}.mp3"))
                if item.get("ex") and item["ex"].get("zh"):
                    jobs.append((item["ex"]["zh"], out_dir / voice_key / f"{item['id']}_ex.mp3"))

            print(f"[{voice_key} / {voice_name}] Level {lvl}: processing {len(jobs)} clips...", flush=True)

            created = skipped = failed = 0
            chunk_size = 200
            for start in range(0, len(jobs), chunk_size):
                batch = jobs[start : start + chunk_size]
                results = await asyncio.gather(
                    *(synthesize_one(edge_tts, txt, voice_name, p, sem) for txt, p in batch)
                )
                for r in results:
                    if r == "created":
                        created += 1
                    elif r == "skipped":
                        skipped += 1
                    else:
                        failed += 1
                done = min(start + chunk_size, len(jobs))
                if done % 600 == 0 or done == len(jobs):
                    print(
                        f"  Level {lvl} ({voice_key}): {done}/{len(jobs)} | created {created} / skipped {skipped} / failed {failed} | {time.time() - t0:.1f}s",
                        flush=True,
                    )

            if failed > 0:
                retry_jobs = [(txt, p) for txt, p in jobs if not (p.exists() and p.stat().st_size > 256)]
                if retry_jobs:
                    print(f"  Level {lvl} ({voice_key}): retrying {len(retry_jobs)} failed clips with concurrency=4...", flush=True)
                    await asyncio.sleep(5)
                    slow_sem = asyncio.Semaphore(min(4, concurrency))
                    retry_failed = 0
                    for start in range(0, len(retry_jobs), 100):
                        batch = retry_jobs[start : start + 100]
                        results = await asyncio.gather(
                            *(synthesize_one(edge_tts, txt, voice_name, p, slow_sem, retries=5) for txt, p in batch)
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

            if failed == 0 and limit == 0:
                avail_levels.add(lvl)

            manifest["available"][voice_key] = sorted(avail_levels)
            out_dir.mkdir(parents=True, exist_ok=True)
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"\nAll done! Manifest written to: {manifest_path}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Batch-generate Taiwanese Mandarin Edge Neural TTS MP3s")
    parser.add_argument("--data-dir", type=Path, default=Path("public/data"))
    parser.add_argument("--out-dir", type=Path, default=Path("./audio_dist"))
    parser.add_argument("--levels", type=int, nargs="+", default=[1, 2, 3, 4, 5, 6, 7])
    parser.add_argument("--voices", choices=["tw-f", "tw-m"], nargs="+", default=["tw-f", "tw-m"])
    parser.add_argument("--concurrency", type=int, default=16)
    parser.add_argument("--limit", type=int, default=0, help="Test only first N entries (0 = all)")
    parser.add_argument("--base-url", type=str, default="", help="Keep empty for same-origin Worker /audio/*")
    args = parser.parse_args()
    asyncio.run(
        run_batch(args.data_dir, args.out_dir, args.levels, args.voices, args.concurrency, args.limit, args.base_url)
    )


if __name__ == "__main__":
    main()
