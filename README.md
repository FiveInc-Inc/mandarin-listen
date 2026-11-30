# MandarinListen — Taiwanese Traditional Mandarin Listening PWA

> **5 minutes a day to train your ear for real Taiwanese Traditional Mandarin.**
> Target URL: `https://mandarin-listen.fiveinc.studio` (subdomain already reserved in `FiveInc-Inc/fiveinc-v2`)

**MandarinListen** is a sister project to [FiveListen (`five-listen`)](https://github.com/FiveInc-Inc/five-listen), built specifically for international learners, overseas heritage learners, and foreign residents in Taiwan studying **Taiwanese Traditional Mandarin (繁體中文 / 台灣華語)** aligned with the **TBCL 2026 Revised Vocabulary List** (official standard for TOCFL).

## Official Dataset & Open Licenses (Commercial & Donation Friendly)

- **Vocabulary Standard**: National Academy for Educational Research (NAER) **《TBCL華語文詞表2026修訂版（含主詞表與附錄）》**
  - Download page: https://coct.naer.edu.tw/page.jsp?ID=4
  - Direct `.xlsx`: `https://coct.naer.edu.tw/file/files/TBCL華語文詞表2026修訂版(含主詞表與附錄)_1127.xlsx`
  - **License**: **CC BY 4.0** (attribution required; commercial & voluntary donation permitted).
  - **Exact 2026 Main Word Counts (13,290 words + 73 affixes + 146 extended words)**:
    - **Band A (Basic L1–L3)**: **1,269 words** (L1: 183, L1\*: 217, L2: 200, L2\*: 202, L3: 230, L3\*: 237)
    - **Band B (Intermediate L4–L5)**: **4,082 words** (L4: 699, L4\*: 741, L5: 2,642)
    - **Band C (Proficient L6–L7)**: **7,939 words** (L6: 3,854, L7: 4,085)
    - Columns: `序號`, `詞語`, `等級`, `注音`, `漢語拼音`, `參考詞（異形詞）`.
- **English Glosses**: [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (`CC BY-SA 4.0`, `https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz`).
- **Bilingual Example Sentences**: [Tatoeba Project](https://tatoeba.org/) (`CC BY 2.0 FR`, `cmn` + `eng` + `links.tar.bz2`), converted to Taiwan Traditional Chinese via OpenCC (`s2twp`).
- **Taiwanese Mandarin Neural Voices**: **Official Microsoft Azure AI Speech API** (`zh-TW-HsiaoChenNeural` Female & `zh-TW-YunJheNeural` Male, 24kHz 48kbps MP3, zero Mainland retroflex accent, clean commercial licensing).

## Target Infrastructure (Cloudflare Workers Paid \$5/mo — \$0 Extra)

- **Worker**: `mandarin-listen` (`mandarin-listen.fiveinc.studio`, Workers Route `mandarin-listen.fiveinc.studio/* -> None` or exact Worker binding)
- **Independent D1**: `mandarin-listen-d1` (`binding: DB`) — anonymous sync (`sync_profiles`) + global daily trends (`daily_word_stats`, `daily_totals`, batched reporting + 5-min Edge Cache)
- **Independent R2**: `mandarin-listen-audio` (`binding: AUDIO_BUCKET`) — same-origin `/audio/*` with iOS Safari HTTP `206` Range support, `Cache-Control: public, max-age=31536000, immutable`, Edge Cache Range slicing, and persistent device Cache Storage (`mandarinlisten-audio-v1`)
- **Audio Packs Distribution**: Orphan branch `audio-packs` + GitHub Actions one-click R2 uploader (same proven pattern as `FiveInc-Inc/five-listen`).

## Core Product Spec (Mobile-First PWA)

1. **English-first Multi-Language UI**: Full `English` / `日本語（台湾華語）` / `繁體中文` interface switching (auto-detects Japanese browsers for the Japan TOCFL market; defaults to English globally).
2. **Script Aid Toggle**: `Pinyin` / `Zhuyin (ㄅㄆㄇ)` / `Both` / `Hanzi Only`.
3. **Taiwanese Voice Toggle**: `Female (HsiaoChen)` / `Male (YunJhe)`, speed `0.75x / 0.9x / 1.0x / 1.15x`, 3 high-contrast themes (`Paper`, `Dark`, `E-Ink`).
4. **Blind Listening (4-choice)** with **tone-minimal-pair / homophone traps** (e.g., `買 mǎi` vs `賣 mài`, `睡覺` vs `水餃`) and single-viewport locked reveal layout (`ML-BLIND-01/02/03/00`).
5. **Context Sentence Listening** (`ML-CTX-01/02/03/00`).
6. **Commute Ear-Training Loop** (`ML-COMM-01/02`) with 3-word Blob prefetch, persistent Cache Storage, pure-MP3 default pattern, and lockscreen Media Session controls.
7. **Explorer, Mistake Bank, Affixes/Appendix, Anonymous Sync & Global Daily Trends** (`ML-HOME`, `ML-LIB-01..04`).
8. **Screen Code Debug Mode** (`ML-*` / `MLM-*`, `?debug=1` / `?debug=list` / `?debug=0`) + full third-party license modal (`MLM-LICENSE`). See [`docs/SCREEN_CODES.md`](docs/SCREEN_CODES.md).

## Development & Verification

```bash
# Run local static preview (http://localhost:4174)
npm run dev

# Rebuild the 7-level TBCL 2026 dataset from official NAER / CC-CEDICT / Tatoeba archives
python3 scripts/build_dataset.py --download --raw-dir raw --out-dir public/data

# Verify dataset integrity & coverage (13,290 words, 100% EN/Pinyin/Zhuyin, cloze masking, tone traps)
npm run verify-data

# Run all unit tests + syntax checks
npm run check
```

## Cloudflare Deployment & Band A Cold-Start Audio Packs

1. Create independent D1 database `mandarin-listen-d1` and replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.jsonc`.
2. Apply migrations: `npx wrangler d1 migrations apply mandarin-listen-d1 --remote`.
3. Create independent R2 bucket `mandarin-listen-audio` (bound as `AUDIO_BUCKET` in `wrangler.jsonc`).
4. Deploy Worker + Static Assets: `npx wrangler deploy`, bind custom domain `mandarin-listen.fiveinc.studio`.
5. **Official Microsoft Azure AI Speech Audio Packs** (`zh-TW-HsiaoChenNeural` + `zh-TW-YunJheNeural`, 100% commercial-ready):
   - Add GitHub Actions Secrets: `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` (e.g., `eastasia` or `southeastasia`).
   - Exact one-time synthesis volume (both Female + Male voices combined):
     - **Band A (L1–L3)**: 5,022 MP3s / **39,688 chars** (~8% of F0 500k/mo free tier, or **~\$0.60** on S0 in ~3 min)
     - **Band B (L4–L5)**: 15,410 MP3s / **118,058 chars** (~24% of F0 free tier, or **~\$1.77** on S0)
     - **Band C (L6–L7)**: 23,494 MP3s / **143,842 chars** (~29% of F0 free tier, or **~\$2.16** on S0)
     - **All 7 Levels (L1–L7)**: 43,926 MP3s / **301,588 chars** (fits in 1 month of F0 free tier, or **~\$4.52** total on S0 in ~20 min)
   - **Option A (GitHub Actions one-click)**: Run **Generate Taiwanese Mandarin Audio Packs (Azure AI Speech -> audio-packs)** (`.github/workflows/generate-audio-packs.yml`) with `band=bandA` (or `all`), `voices=both`, `azure_tier=s0` (or `f0` with `band=custom` & 1 level at a time). Set `clean_audio_packs=true` on the first run to start a clean `audio-packs` branch.
   - **Option B (Local CLI)**:
     ```bash
     AZURE_SPEECH_KEY=... AZURE_SPEECH_REGION=eastasia \
     python3 scripts/generate_audio.py --provider azure --tier s0 --levels 1 2 3 --voices tw-f tw-m --out-dir ./audio_dist --strict
     ./scripts/pack_audio_branch.sh ./audio_dist ./audio_packs_out "tw-f tw-m" "1 2 3"
     ```
   - Then trigger **Upload Pre-Recorded Taiwanese Mandarin MP3s to Cloudflare R2** (`.github/workflows/upload-audio-r2.yml`) with `levels=1,2,3` (or `1,2,3,4,5,6,7`).


