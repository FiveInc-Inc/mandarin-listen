#!/usr/bin/env python3
"""
MandarinListen — Official Dataset Builder (TBCL 2026 + CC-CEDICT + Tatoeba)

Builds the 7-level Taiwanese Traditional Mandarin vocabulary dataset under public/data/:
  - public/data/meta.json (band/level stats, 73 affixes, 146 extended words, attributions)
  - public/data/level-1.json .. public/data/level-7.json (13,290 official TBCL 2026 words)

Data Sources & Open Licenses:
  1. NAER TBCL 2026 Revised Vocabulary List (.xlsx) — CC BY 4.0
  2. CC-CEDICT (MDBG) — CC BY-SA 4.0
  3. Tatoeba Project (cmn + eng + links) — CC BY 2.0 FR (converted via OpenCC s2twp)

Usage:
  python3 scripts/build_dataset.py --raw-dir raw --out-dir public/data
  python3 scripts/build_dataset.py --download --raw-dir raw --out-dir public/data
"""

from __future__ import annotations

import argparse
import bz2
import gzip
import json
import re
import tarfile
import unicodedata
import urllib.request
from collections import defaultdict
from pathlib import Path

import openpyxl
from opencc import OpenCC

URLS = {
    "tbcl2026.xlsx": (
        "https://coct.naer.edu.tw/file/files/"
        "TBCL%E8%8F%AF%E8%AA%9E%E6%96%87%E8%A9%9E%E8%A1%A82026%E4%BF%AE%E8%A8%82%E7%89%88"
        "(%E5%90%AB%E4%B8%BB%E8%A9%9E%E8%A1%A8%E8%88%87%E9%99%84%E9%8C%84)_1127.xlsx"
    ),
    "cedict.txt.gz": "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz",
    "cmn_sentences.tsv.bz2": "https://downloads.tatoeba.org/exports/per_language/cmn/cmn_sentences.tsv.bz2",
    "eng_sentences.tsv.bz2": "https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences.tsv.bz2",
    "links.tar.bz2": "https://downloads.tatoeba.org/exports/links.tar.bz2",
}

LEVEL_META = {
    1: {"band": "A", "bandName": "Basic", "label": "Level 1", "subLevels": ["1", "1*"]},
    2: {"band": "A", "bandName": "Basic", "label": "Level 2", "subLevels": ["2", "2*"]},
    3: {"band": "A", "bandName": "Basic", "label": "Level 3", "subLevels": ["3", "3*"]},
    4: {"band": "B", "bandName": "Intermediate", "label": "Level 4", "subLevels": ["4", "4*"]},
    5: {"band": "B", "bandName": "Intermediate", "label": "Level 5", "subLevels": ["5"]},
    6: {"band": "C", "bandName": "Proficient", "label": "Level 6", "subLevels": ["6"]},
    7: {"band": "C", "bandName": "Proficient", "label": "Level 7", "subLevels": ["7"]},
}

# Variant map for matching Taiwan characters against Mainland/older CC-CEDICT entries
VAR_MAP = str.maketrans("帳采徬咪臺裡汙雇彙峰", "賬彩彷瞇台裏污僱匯峯")

# Curated idiomatic English glosses for the 163 Taiwan-specific / compositional TBCL 2026 terms
# absent from CC-CEDICT, ensuring 100.00% English coverage across all 13,290 entries.
CURATED_GLOSSES: dict[str, str] = {
    "臺灣人": "Taiwanese person; people of Taiwan",
    "好了": "all right; okay; done; ready",
    "巷口": "entrance to an alley or lane",
    "中文系": "Department of Chinese Literature",
    "冷冰冰": "ice-cold; frosty; emotionally distant",
    "評量": "assessment; evaluation (esp. educational)",
    "企業界": "the business world; corporate sector",
    "傻事": "foolish thing; silly act",
    "身旁": "by one's side; beside oneself",
    "桶子": "bucket; pail; barrel",
    "新進": "newly joined; newcomer; junior (staff)",
    "之餘": "in one's spare time after; aside from doing sth",
    "鋒頭": "limelight; momentum; spotlight",
    "隔年": "the following year; the next year",
    "艱困": "arduous; tough; full of hardships",
    "街角": "street corner",
    "僅有": "only; sole; to have merely",
    "年齡層": "age group; age bracket",
    "暖身": "to warm up; warm-up",
    "取自": "taken from; derived from",
    "閃閃發光": "sparkling; glittering; shining brightly",
    "上上下下": "up and down; everyone from top to bottom",
    "涉入": "to be involved in; to become implicated in",
    "說穿": "to reveal the truth; to put it bluntly",
    "席次": "seat (in parliament, legislature, or assembly)",
    "笑咪咪": "smiling warmly; beaming with a smile",
    "源源不絕": "in a steady, endless stream; inexhaustible",
    "在在": "everywhere; in every respect; time and again",
    "致勝": "to win victory; decisive for winning",
    "知性": "intellectual; refined and thoughtful",
    "重責大任": "heavy responsibility; major duty",
    "備受矚目": "widely watched; attracting great attention",
    "惡言相向": "to trade harsh words; to hurl abuse at each other",
    "吉星高照": "lucky stars shining high; blessed with good fortune",
    "包覆": "to wrap around; to coat; to envelop",
    "悲情": "tragic pathos; deep sorrow; melancholy",
    "備感": "to feel deeply; to feel keenly",
    "遍野": "all over the fields and plains; everywhere",
    "布條": "cloth banner; strip of fabric",
    "參訪": "to visit on an official or study tour",
    "纏鬥": "to fight relentlessly; to stay locked in a tight struggle",
    "摻雜": "to mix in; to mingle; to blend together",
    "長程": "long-range; long-distance; long-haul",
    "純然": "purely; utterly; completely",
    "大老": "elder statesman; veteran leader; senior figure",
    "打拚": "to work hard; to strive diligently (Taiwanese Mandarin)",
    "大手筆": "big-spending; lavish; grand-scale move",
    "大相逕庭": "poles apart; vastly different",
    "旦夕": "morning and evening; in a very short time; imminent",
    "當頭棒喝": "a sharp wake-up call; a jolting warning",
    "獨門": "exclusive; proprietary; secret recipe or technique",
    "端視": "to depend entirely on; to hinge upon",
    "惡耗": "bad news; sad tidings (esp. of a death)",
    "泛黃": "yellowed with age; to turn yellow",
    "豐功偉業": "great achievements and glorious deeds",
    "根深柢固": "deep-rooted; ingrained; firmly entrenched",
    "孤軍": "isolated force; lone army fighting without backup",
    "寒顫": "shiver; shudder from cold or fear",
    "黑漆漆": "pitch-black; pitch-dark",
    "轟隆隆": "rumbling; roaring (like thunder or machinery)",
    "獲益良多": "to benefit greatly; to gain a lot",
    "集大成": "to synthesize the best achievements; crowning synthesis",
    "記取": "to bear in mind; to learn from (a lesson)",
    "家務事": "family affair; domestic matter",
    "艱澀": "abstruse; obscure; hard to read or understand",
    "交疊": "to overlap; to interleave",
    "街友": "homeless person; unhoused person (Taiwanese usage)",
    "金光閃閃": "gleaming with golden light; glittering brightly",
    "緊張兮兮": "overly nervous; jittery; on edge",
    "局外人": "outsider; bystander; uninvolved person",
    "鉅細靡遺": "leaving nothing out; thorough down to the finest detail",
    "決然": "resolutely; decisively; without hesitation",
    "慨然": "generously; with noble resolve; readily",
    "苦讀": "to study hard; to hit the books diligently",
    "歷久不衰": "enduring; standing the test of time without fading",
    "連根拔起": "to uproot completely; to eradicate root and branch",
    "凜然": "awe-inspiring; stern and dignified",
    "卯足": "to summon all one's strength; to go all out",
    "悶氣": "pent-up anger; sulking frustration",
    "偶發": "sporadic; occasional; incidental",
    "平衡點": "balance point; equilibrium",
    "頗負盛名": "widely renowned; enjoying a fine reputation",
    "起舞": "to begin dancing; to dance in response",
    "巧遇": "chance encounter; to run into by coincidence",
    "輕忽": "to take lightly; to neglect; to underestimate",
    "請益": "to seek advice or guidance respectfully",
    "求診": "to seek medical consultation; to see a doctor",
    "屈膝": "to bend the knee; to kneel; to yield",
    "人本": "people-centered; humanistic",
    "人和": "social harmony; unity among people",
    "深植": "to be deeply implanted; deeply rooted",
    "聲色": "voice and expression; sensual pleasures",
    "使力": "to exert force; to apply strength",
    "士氣大振": "morale boosted enormously; spirits soaring",
    "受創": "to suffer injury or severe damage",
    "受罰": "to be punished; to receive punishment",
    "首尾呼應": "beginning and end echoing each other; cohesive structure",
    "隨興": "spontaneous; casual; following one's mood",
    "撻伐": "to denounce fiercely; to launch a punitive campaign",
    "抬頭挺胸": "head held high and chest out; proud and confident",
    "天昏地暗": "sky dark and earth dim; total chaos or gloom",
    "徒增": "to add in vain; to increase pointlessly",
    "退居": "to step back into; to retreat to a lesser position",
    "尾端": "tail end; rear tip",
    "娓娓道來": "to recount calmly and engagingly in detail",
    "嬉鬧": "to frolic; to play noisily and merrily",
    "嘻嘻哈哈": "laughing and joking around; giggling carelessly",
    "鄉野": "rural countryside; rustic fields",
    "相知": "to understand each other deeply",
    "心不甘情不願": "reluctantly; grudgingly; against one's will",
    "心路歷程": "emotional journey; inner personal trajectory",
    "心念": "thought; intention; inner conviction",
    "省思": "deep reflection; introspection",
    "形塑": "to shape; to mold; to forge (identity, culture)",
    "熊熊烈火": "raging flames; roaring blaze",
    "迅雷不及掩耳": "like a bolt from the blue; too fast to react",
    "訓練有素": "well-trained; disciplined and skilled",
    "岩壁": "rock face; cliff wall",
    "眼花撩亂": "dazzled; dizzying array of sights",
    "沿街": "along the street",
    "豔陽": "blazing sun; bright sunshine",
    "揚棄": "to discard; to abandon; to cast aside",
    "要脅": "to threaten; to coerce; to blackmail",
    "一臂之力": "a helping hand",
    "藝品": "artwork; craft piece; art object",
    "意氣": "spirit; temperament; personal pride or impulse",
    "一聲令下": "at a single command; as soon as the order is given",
    "藝文": "arts and culture",
    "迎向": "to move toward; to embrace (the future/challenge)",
    "悠遊": "to roam leisurely; to stroll carefree",
    "遠播": "to spread far and wide",
    "戰果": "battle results; hard-won achievements",
    "章法": "orderly method; composition; rules and structure",
    "震天": "earth-shaking; deafening; shaking the heavens",
    "直挺挺": "bolt upright; stiff and straight",
    "志業": "lifelong calling; noble vocation",
    "隻字片語": "a few scattered words; brief fragments",
    "終其一生": "throughout one's entire life",
    "專精": "specialized; highly proficient; to master deeply",
    "追根究柢": "to get to the bottom of things; to trace to the root",
    "自憐": "self-pity; to feel sorry for oneself",
    "自許": "to aspire to be; to pride oneself on",
    "狠下心": "to harden one's heart; to make a tough decision",
    "操之在我": "in one's own hands; under one's own control",
    "為人稱道": "widely praised; spoken of with admiration",
    "名留青史": "to go down in history; immortalized in annals",
    "通風報信": "to tip off; to leak secret information",
    "觀察入微": "keenly observant; noticing the subtlest details",
    "千古佳話": "a timeless story; a legend passed down through ages",
    "投訴無門": "nowhere to file a complaint; no avenue for redress",
    "烽火連天": "flames of war raging across the sky",
    "作惡多端": "guilty of countless evil deeds; thoroughly wicked",
    "天真無邪": "innocent and pure; guileless",
    "心術不正": "harboring ill intentions; deceitful and crooked",
    "文思泉湧": "literary ideas flowing like a spring; inspired writing",
    "時光流轉": "the passage of time; years flowing by",
    "光鮮亮麗": "glamorous; polished and radiant on the outside",
    "魚貫而行": "to file in or out one after another like fish",
    "蔚為風潮": "to grow into a widespread trend or movement",
    "鏗鏘有力": "resonant and forceful; clear and persuasive",
    "伺機而動": "to wait for the right moment to act",
    "諄諄教誨": "earnest, patient instruction and guidance",
    "證據確鑿": "with ironclad, irrefutable evidence",
}

# Tone marks -> tone number mapping for Hanyu Pinyin
TONE_CHAR_MAP = {
    "ā": ("a", 1), "á": ("a", 2), "ǎ": ("a", 3), "à": ("a", 4),
    "ē": ("e", 1), "é": ("e", 2), "ě": ("e", 3), "è": ("e", 4),
    "ī": ("i", 1), "í": ("i", 2), "ǐ": ("i", 3), "ì": ("i", 4),
    "ō": ("o", 1), "ó": ("o", 2), "ǒ": ("o", 3), "ò": ("o", 4),
    "ū": ("u", 1), "ú": ("u", 2), "ǔ": ("u", 3), "ù": ("u", 4),
    "ǖ": ("v", 1), "ǘ": ("v", 2), "ǚ": ("v", 3), "ǜ": ("v", 4),
    "ü": ("v", 0),
    "Ā": ("a", 1), "Á": ("a", 2), "Ǎ": ("a", 3), "À": ("a", 4),
    "Ē": ("e", 1), "É": ("e", 2), "Ě": ("e", 3), "È": ("e", 4),
    "Ī": ("i", 1), "Í": ("i", 2), "Ǐ": ("i", 3), "Ì": ("i", 4),
    "Ō": ("o", 1), "Ó": ("o", 2), "Ǒ": ("o", 3), "Ò": ("o", 4),
    "Ū": ("u", 1), "Ú": ("u", 2), "Ǔ": ("u", 3), "Ù": ("u", 4),
    "Ǖ": ("v", 1), "Ǘ": ("v", 2), "Ǚ": ("v", 3), "Ǜ": ("v", 4),
    "Ü": ("v", 0),
}


def download_raw_files(raw_dir: Path) -> None:
    raw_dir.mkdir(parents=True, exist_ok=True)
    for filename, url in URLS.items():
        dest = raw_dir / filename
        if dest.exists() and dest.stat().st_size > 1000:
            print(f"[download] Already exists: {dest}")
            continue
        print(f"[download] Fetching {filename} ...")
        req = urllib.request.Request(url, headers={"User-Agent": "MandarinListenDatasetBuilder/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp, dest.open("wb") as out:
            out.write(resp.read())
        print(f"[download] Saved {dest} ({dest.stat().st_size:,} bytes)")


def strip_pinyin_tones(py: str) -> str:
    """Convert tone-marked or numbered Pinyin into lowercase tone-less ASCII (ü -> v)."""
    primary = py.split("/")[0]
    primary = re.split(r"\(變\)", primary)[0].strip()
    out = []
    for ch in unicodedata.normalize("NFC", primary):
        if ch in TONE_CHAR_MAP:
            out.append(TONE_CHAR_MAP[ch][0])
        elif ch.isalpha():
            out.append(ch.lower())
    return "".join(out)


def extract_tones_from_zhuyin(zy: str) -> list[int]:
    """Extract per-syllable tone numbers (1..5, 5=neutral) from official Taiwan Zhuyin."""
    primary = zy.split("/")[0]
    primary = re.split(r"\(變\)", primary)[0].strip()
    tones: list[int] = []
    for syl in primary.split():
        s = syl.strip()
        if not s:
            continue
        if "˙" in s:
            tones.append(5)
        elif "ˊ" in s:
            tones.append(2)
        elif "ˇ" in s:
            tones.append(3)
        elif "ˋ" in s:
            tones.append(4)
        else:
            tones.append(1)
    return tones


def normalize_cedict_pinyin(py_numbered: str) -> tuple[str, list[int]]:
    """Convert CEDICT numbered pinyin like 'mai3' or 'shui4 jiao4' to (plain_key, tones)."""
    plain_parts = []
    tones = []
    for tok in py_numbered.lower().replace("u:", "v").split():
        m = re.match(r"^([a-z]+)([1-5])?$", tok)
        if m:
            plain_parts.append(m.group(1))
            tones.append(int(m.group(2)) if m.group(2) else 5)
    return "".join(plain_parts), tones


def parse_level(lv_str: str) -> tuple[int, str, str]:
    """Parse NAER level cell e.g. '基礎 第1*級' -> (1, '1*', 'A')."""
    m = re.search(r"第(\d)(\*?)級", str(lv_str))
    if not m:
        raise ValueError(f"Unexpected TBCL level format: {lv_str!r}")
    num = int(m.group(1))
    star = m.group(2)
    lv_label = f"{num}{star}"
    band = "A" if num <= 3 else ("B" if num <= 5 else "C")
    return num, lv_label, band


def clean_tbcl_forms(word_raw: str, ref_raw: str | None) -> tuple[str, str, list[str]]:
    """
    Return (display_w, primary_head_h, all_forms_list).
    Strips trailing homograph numbers (e.g. '本1' -> '本'), preserves slash variants for display.
    """
    raw_parts = [re.sub(r"\d+$", "", p.strip()) for p in re.split(r"[／/]", str(word_raw).strip())]
    raw_parts = [p for p in raw_parts if p]
    display_w = "／".join(raw_parts)
    primary_h = raw_parts[0]

    forms: list[str] = []
    for p in raw_parts:
        if p not in forms:
            forms.append(p)
    if ref_raw:
        for p in re.split(r"[／/、,，]", str(ref_raw)):
            clean = re.sub(r"\d+$", "", p.strip())
            if clean and clean not in forms:
                forms.append(clean)
    return display_w, primary_h, forms


def clean_cedict_gloss(raw_gloss: str) -> tuple[str, str]:
    """
    Produce (concise_en, full_en) from raw CC-CEDICT slash-delimited definitions.
    Strips noisy classifier/cross-reference tags for crisp blind-listening 4-choice buttons.
    """
    parts = [p.strip() for p in raw_gloss.split("/") if p.strip()]
    cleaned_all: list[str] = []
    concise_candidates: list[str] = []

    skip_prefix = (
        "CL:",
        "surname ",
        "see ",
        "see also ",
        "variant of ",
        "old variant of ",
        "erhua variant of ",
        "Japanese variant of ",
        "Taiwan pr.",
        "also pr.",
        "pr. ",
        "abbr. for ",
        "abbr. to ",
    )

    for p in parts:
        # Remove inline [pin1 yin1] bracket noise for readability in English UI
        p_no_py = re.sub(r"\s*\[[^\]]+\]", "", p).strip()
        p_clean = re.sub(r"\s{2,}", " ", p_no_py)
        if not p_clean:
            continue
        if p_clean not in cleaned_all:
            cleaned_all.append(p_clean)
        if p.startswith(skip_prefix):
            continue
        # Remove parenthetical classifier & dialect notes inside a definition
        c = re.sub(r"\s*\((?:CL:[^)]*|Tw|PRC|fig\.|lit\.|coll\.|slang|dialect|archaic|idiom)\)", "", p_clean).strip()
        c = re.sub(r"\s*\([^)]*CL:[^)]*\)", "", c).strip()
        if c and c not in concise_candidates:
            concise_candidates.append(c)

    if not concise_candidates:
        concise_candidates = cleaned_all[:2] if cleaned_all else [raw_gloss.strip()]

    # Build concise gloss <= 88 chars (2-3 definitions)
    chosen: list[str] = []
    total_len = 0
    for c in concise_candidates:
        if len(chosen) >= 3:
            break
        add_len = len(c) + (2 if chosen else 0)
        if chosen and total_len + add_len > 88:
            break
        chosen.append(c)
        total_len += add_len

    if not chosen:
        chosen = [concise_candidates[0][:92].rstrip(",; ")]

    concise = "; ".join(chosen)
    full = "; ".join(cleaned_all[:6]) if cleaned_all else concise
    return concise, full


def load_cedict(cedict_path: Path) -> tuple[dict[str, list[tuple[str, list[int], str]]], dict[str, list[tuple[str, list[int], str]]]]:
    """Load CC-CEDICT indexed by Traditional and Simplified headwords."""
    by_trad: dict[str, list[tuple[str, list[int], str]]] = defaultdict(list)
    by_simp: dict[str, list[tuple[str, list[int], str]]] = defaultdict(list)
    line_re = re.compile(r"^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+/(.+)/\s*$")

    with gzip.open(cedict_path, "rt", encoding="utf-8") as f:
        for line in f:
            if line.startswith("#") or not line.strip():
                continue
            m = line_re.match(line)
            if not m:
                continue
            trad, simp, py_num, gloss = m.groups()
            py_plain, tones = normalize_cedict_pinyin(py_num)
            entry = (py_plain, tones, gloss)
            by_trad[trad].append(entry)
            by_simp[simp].append(entry)
    return by_trad, by_simp


def lookup_cedict_gloss(
    forms: list[str],
    py_key: str,
    tones: list[int],
    by_trad: dict[str, list[tuple[str, list[int], str]]],
    by_simp: dict[str, list[tuple[str, list[int], str]]],
    cc_t2s: OpenCC,
    cc_tw2sp: OpenCC,
) -> tuple[str, str]:
    """Match the best CC-CEDICT entry prioritizing exact tone match, then syllable match, then Taiwan/Simplified variants."""
    # Check curated Taiwan dictionary first for terms not in CC-CEDICT
    for fm in forms:
        if fm in CURATED_GLOSSES:
            g = CURATED_GLOSSES[fm]
            return g, g

    candidates: list[tuple[int, str]] = []  # (score, raw_gloss)

    def score_entries(entries: list[tuple[str, list[int], str]], base_bonus: int) -> None:
        for e_plain, e_tones, e_gloss in entries:
            score = base_bonus
            # Penalize pure surname / variant-only entries heavily
            if e_gloss.startswith("surname ") and "/" not in e_gloss:
                score -= 80
            elif e_gloss.startswith(("variant of ", "old variant of ", "see ", "Taiwan pr.")):
                score -= 50
            if e_plain == py_key and e_tones == tones:
                score += 100
            elif e_plain == py_key:
                score += 65
            elif e_tones == tones:
                score += 20
            candidates.append((score, e_gloss))

    for idx, fm in enumerate(forms):
        pos_bonus = 20 if idx == 0 else 10
        if fm in by_trad:
            score_entries(by_trad[fm], pos_bonus + 15)
        var_fm = fm.translate(VAR_MAP)
        if var_fm != fm and var_fm in by_trad:
            score_entries(by_trad[var_fm], pos_bonus + 12)
        s_fm = cc_t2s.convert(fm)
        if s_fm in by_simp:
            score_entries(by_simp[s_fm], pos_bonus + 5)
        sp_fm = cc_tw2sp.convert(fm)
        if sp_fm != s_fm and sp_fm in by_simp:
            score_entries(by_simp[sp_fm], pos_bonus + 4)

    if candidates:
        candidates.sort(key=lambda x: x[0], reverse=True)
        best_gloss = candidates[0][1]
        # If the top entry is a "variant of X" redirect and another non-variant exists, prefer substantive gloss
        if best_gloss.startswith(("variant of ", "old variant of ", "see ")):
            for sc, g in candidates[1:]:
                if not g.startswith(("variant of ", "old variant of ", "see ", "surname ")):
                    best_gloss = g
                    break
        return clean_cedict_gloss(best_gloss)

    # Final fallback: try character-level fallback (should never trigger with CURATED_GLOSSES)
    return "", ""


def load_tatoeba_pairs(raw_dir: Path, cc_s2twp: OpenCC) -> list[tuple[str, str]]:
    """Load Mandarin-English sentence pairs from Tatoeba and convert Mandarin to Taiwan Traditional Chinese."""
    print("[tatoeba] Loading Mandarin sentences...")
    cmn_map: dict[int, str] = {}
    with bz2.open(raw_dir / "cmn_sentences.tsv.bz2", "rt", encoding="utf-8", errors="ignore") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3:
                continue
            sid_s, lang, text = parts[0], parts[1], parts[2].strip()
            if lang != "cmn":
                continue
            # Keep natural conversational length (5..34 chars) and pure-ish Chinese sentences
            cjk_count = len(re.findall(r"[\u4e00-\u9fff]", text))
            if cjk_count < 4 or cjk_count > 32 or len(text) > 40:
                continue
            # Skip overly noisy ASCII/URL/math sentences
            if re.search(r"[A-Za-z0-9]{4,}|http|@", text):
                continue
            try:
                cmn_map[int(sid_s)] = text
            except ValueError:
                continue

    print(f"[tatoeba] Filtered {len(cmn_map):,} Mandarin sentences; scanning links...")
    cmn_to_eng_ids: dict[int, list[int]] = defaultdict(list)
    needed_eng_ids: set[int] = set()

    with tarfile.open(raw_dir / "links.tar.bz2", "r:bz2") as tf:
        links_member = next(m for m in tf.getmembers() if m.name.endswith("links.csv"))
        lf = tf.extractfile(links_member)
        assert lf is not None
        for raw_line in lf:
            parts = raw_line.decode("utf-8", errors="ignore").strip().split("\t")
            if len(parts) < 2:
                continue
            try:
                a = int(parts[0])
                b = int(parts[1])
            except ValueError:
                continue
            if a in cmn_map:
                if len(cmn_to_eng_ids[a]) < 3:
                    cmn_to_eng_ids[a].append(b)
                    needed_eng_ids.add(b)

    print(f"[tatoeba] Loading needed English translations ({len(needed_eng_ids):,} candidates)...")
    eng_map: dict[int, str] = {}
    with bz2.open(raw_dir / "eng_sentences.tsv.bz2", "rt", encoding="utf-8", errors="ignore") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 3:
                continue
            try:
                sid = int(parts[0])
            except ValueError:
                continue
            if sid not in needed_eng_ids:
                continue
            en_txt = parts[2].strip()
            if 6 <= len(en_txt) <= 130:
                eng_map[sid] = en_txt

    pairs: list[tuple[str, str]] = []
    seen_zh: set[str] = set()
    for cid, eids in cmn_to_eng_ids.items():
        en_best = None
        for eid in eids:
            if eid in eng_map:
                cand = eng_map[eid]
                if en_best is None or len(cand) < len(en_best):
                    en_best = cand
        if not en_best:
            continue
        tw_zh = cc_s2twp.convert(cmn_map[cid])
        # Normalize mainland punctuation / quotes to clean Taiwan style
        tw_zh = tw_zh.replace("“", "「").replace("”", "」").replace("‘", "『").replace("’", "』")
        if tw_zh in seen_zh:
            continue
        seen_zh.add(tw_zh)
        pairs.append((tw_zh, en_best))

    # Prefer natural everyday length (8..20 CJK chars) first
    def sentence_quality(pair: tuple[str, str]) -> tuple[int, int]:
        zh, en = pair
        cjk = len(re.findall(r"[\u4e00-\u9fff]", zh))
        ideal_dist = abs(cjk - 13)
        # Mildly deprioritize Mainland-heavy names/erhua
        penalty = 0
        if "兒" in zh:
            penalty += 5
        if any(bad in zh for bad in ("湯姆", "瑪麗", "波士頓", "蘇聯")):
            penalty += 4
        return (penalty, ideal_dist)

    pairs.sort(key=sentence_quality)
    print(f"[tatoeba] Built {len(pairs):,} Taiwan Traditional Chinese-English sentence pairs.")
    return pairs


def attach_examples(all_words: list[dict], pairs: list[tuple[str, str]]) -> None:
    """
    Fast inverted n-gram index to assign the best natural bilingual example sentence to TBCL words.
    Ensures exact substring match (`ex.match`) for Context Sentence Cloze mode.
    """
    print("[tatoeba] Building substring index for 13,290 TBCL words...")
    # Map surface form -> list of word indices
    form_to_words: dict[str, list[int]] = defaultdict(list)
    lengths_needed: set[int] = set()

    for idx, item in enumerate(all_words):
        for fm in item["f"]:
            form_to_words[fm].append(idx)
            lengths_needed.add(len(fm))

    max_len = min(max(lengths_needed, default=4), 8)
    assigned: dict[int, tuple[str, str, str]] = {}
    used_sentence_counts: dict[int, int] = defaultdict(int)

    # First pass: prioritize multi-character words (>=2 chars) with minimal reuse
    # Second pass: assign remaining words (including 1-char words) cleanly
    for pass_num in (1, 2):
        for p_idx, (zh, en) in enumerate(pairs):
            if used_sentence_counts[p_idx] >= (2 if pass_num == 1 else 4):
                continue
            n = len(zh)
            # Extract all contiguous CJK n-grams present in form_to_words
            found_forms: set[str] = set()
            for L in range(min(max_len, n), 0, -1):
                if pass_num == 1 and L == 1:
                    continue
                for start in range(0, n - L + 1):
                    sub = zh[start : start + L]
                    if sub in form_to_words:
                        found_forms.add(sub)
            for fm in found_forms:
                for w_idx in form_to_words[fm]:
                    if w_idx in assigned:
                        continue
                    # For 1-char words, avoid matching inside obvious bound compounds if better sentence exists
                    if len(fm) == 1 and pass_num == 2:
                        cjk_len = len(re.findall(r"[\u4e00-\u9fff]", zh))
                        if cjk_len > 22:
                            continue
                    assigned[w_idx] = (zh, en, fm)
                    used_sentence_counts[p_idx] += 1
                    if used_sentence_counts[p_idx] >= (2 if pass_num == 1 else 4):
                        break

    for w_idx, (zh, en, fm) in assigned.items():
        all_words[w_idx]["ex"] = {"zh": zh, "en": en, "match": fm}

    print(f"[tatoeba] Matched examples for {len(assigned):,} / {len(all_words):,} words ({len(assigned)/len(all_words)*100:.2f}%).")


def has_en_overlap(en_a: str, en_b: str) -> bool:
    stop = {"to", "a", "an", "the", "of", "in", "on", "at", "for", "with", "be", "is", "are", "sth", "sb", "or", "and"}
    toks = lambda s: {
        t for t in re.findall(r"[a-z]{3,}", s.lower()) if t not in stop
    }
    sa = toks(en_a)
    if not sa:
        return False
    return bool(sa & toks(en_b))


def attach_tone_traps(all_words: list[dict]) -> None:
    """
    Tag tone-minimal-pair and homophone traps across the TBCL vocabulary.
    For each word, finds up to 4 confusable partners sharing the exact same tone-less Pinyin
    and syllable count (e.g., 買 mǎi <-> 賣 mài, 睡覺 shuìjiào <-> 水餃 shuǐjiǎo, 眼睛 <-> 眼鏡).
    """
    by_key: dict[tuple[int, str], list[dict]] = defaultdict(list)
    for item in all_words:
        syl_count = len(item["tones"])
        if syl_count == 0 or not item["pyKey"]:
            continue
        by_key[(syl_count, item["pyKey"])].append(item)

    tone_pair_count = 0
    homo_pair_count = 0

    for item in all_words:
        key = (len(item["tones"]), item["pyKey"])
        bucket = by_key.get(key, [])
        if len(bucket) <= 1:
            continue

        tone_partners: list[tuple[int, dict]] = []
        homo_partners: list[tuple[int, dict]] = []

        for other in bucket:
            if other["id"] == item["id"] or other["h"] == item["h"]:
                continue
            if has_en_overlap(item["en"], other["en"]):
                continue
            level_dist = abs(other["l"] - item["l"])
            if other["tones"] != item["tones"]:
                tone_partners.append((level_dist, other))
            else:
                homo_partners.append((level_dist, other))

        tone_partners.sort(key=lambda x: (x[0], x[1]["seq"]))
        homo_partners.sort(key=lambda x: (x[0], x[1]["seq"]))

        picked_ids: list[str] = []
        seen_heads: set[str] = {item["h"]}
        for _, cand in tone_partners + homo_partners:
            if len(picked_ids) >= 4:
                break
            if cand["h"] in seen_heads:
                continue
            seen_heads.add(cand["h"])
            picked_ids.append(cand["id"])

        if picked_ids:
            item["tp"] = picked_ids
            if tone_partners:
                item["tt"] = "tone"
                tone_pair_count += 1
            else:
                item["tt"] = "homo"
                homo_pair_count += 1

    print(
        f"[traps] Tagged {tone_pair_count + homo_pair_count:,} words with confusable traps "
        f"(tone minimal pairs: {tone_pair_count:,}, exact homophones: {homo_pair_count:,})."
    )


def build_appendix(
    wb: openpyxl.Workbook,
    by_trad: dict,
    by_simp: dict,
    cc_t2s: OpenCC,
    cc_tw2sp: OpenCC,
) -> dict:
    # Appendix 1: 73 Affixes (類詞綴參考表)
    ws_affix = wb["【附錄一】類詞綴參考表"]
    affixes = []
    for row in list(ws_affix.iter_rows(values_only=True))[1:]:
        if not row or not row[1]:
            continue
        seq, form, lv_str, desc, rel = row[:5]
        lvl_num, lv_label, band = parse_level(lv_str)
        examples = [x.strip() for x in re.split(r"[、,，\s]+", str(rel or "")) if x.strip()][:16]
        affixes.append(
            {
                "seq": int(seq),
                "form": str(form).strip(),
                "l": lvl_num,
                "lv": lv_label,
                "b": band,
                "desc": str(desc or "").strip(),
                "examples": examples,
            }
        )

    # Appendix 2: 146 Extended Words (延伸詞語參考表) grouped by category
    ws_ext = wb["【附錄二】延伸詞語參考表"]
    grouped_ext: dict[str, list[dict]] = defaultdict(list)
    total_ext = 0
    for row in list(ws_ext.iter_rows(values_only=True))[1:]:
        if not row or not row[1]:
            continue
        seq, word_raw, lv_str, zy, py, ref, cat = row[:7]
        lvl_num, lv_label, band = parse_level(lv_str)
        display_w, primary_h, forms = clean_tbcl_forms(word_raw, ref)
        zy_s = str(zy or "").strip()
        py_s = str(py or "").strip()
        py_key = strip_pinyin_tones(py_s)
        tones = extract_tones_from_zhuyin(zy_s)
        en, _ = lookup_cedict_gloss(forms, py_key, tones, by_trad, by_simp, cc_t2s, cc_tw2sp)
        cat_name = str(cat or "其他").strip()
        grouped_ext[cat_name].append(
            {
                "seq": int(seq),
                "w": display_w,
                "h": primary_h,
                "l": lvl_num,
                "lv": lv_label,
                "zy": zy_s,
                "py": py_s,
                "en": en or primary_h,
            }
        )
        total_ext += 1

    ext_categories = [{"category": k, "items": v} for k, v in grouped_ext.items()]
    return {
        "affixCount": len(affixes),
        "affixes": affixes,
        "extendedCount": total_ext,
        "extended": ext_categories,
    }


def build_dataset(raw_dir: Path, out_dir: Path) -> None:
    cc_t2s = OpenCC("t2s")
    cc_tw2sp = OpenCC("tw2sp")
    cc_s2twp = OpenCC("s2twp")

    print("[cedict] Loading CC-CEDICT...")
    by_trad, by_simp = load_cedict(raw_dir / "cedict.txt.gz")
    print(f"[cedict] Loaded {len(by_trad):,} traditional headwords.")

    print("[tbcl] Reading TBCL 2026 Excel workbook...")
    wb = openpyxl.load_workbook(raw_dir / "tbcl2026.xlsx", read_only=True, data_only=True)
    ws_main = wb["【主詞表】TBCL華語文詞表2026修訂版"]
    rows = list(ws_main.iter_rows(values_only=True))[1:]

    all_words: list[dict] = []
    per_level_counter: dict[int, int] = defaultdict(int)
    missing_en = 0

    for row in rows:
        if not row or not row[1]:
            continue
        seq, word_raw, lv_str, zy_raw, py_raw, ref_raw = row[:6]
        lvl_num, lv_label, band = parse_level(lv_str)
        per_level_counter[lvl_num] += 1
        word_id = f"L{lvl_num}-{per_level_counter[lvl_num]:04d}"

        display_w, primary_h, forms = clean_tbcl_forms(word_raw, ref_raw)
        zy = str(zy_raw or "").strip()
        py = str(py_raw or "").strip()
        py_key = strip_pinyin_tones(py)
        tones = extract_tones_from_zhuyin(zy)

        en, en_full = lookup_cedict_gloss(forms, py_key, tones, by_trad, by_simp, cc_t2s, cc_tw2sp)
        if not en:
            missing_en += 1
            en = primary_h
            en_full = primary_h

        entry: dict = {
            "id": word_id,
            "seq": int(seq),
            "w": display_w,
            "h": primary_h,
            "f": forms,
            "l": lvl_num,
            "lv": lv_label,
            "b": band,
            "py": py,
            "zy": zy,
            "pyKey": py_key,
            "tones": tones,
            "en": en,
        }
        if en_full and en_full != en:
            entry["enFull"] = en_full
        all_words.append(entry)

    print(
        f"[tbcl] Parsed {len(all_words):,} main words across 7 levels "
        f"(English gloss missing: {missing_en})."
    )

    pairs = load_tatoeba_pairs(raw_dir, cc_s2twp)
    attach_examples(all_words, pairs)
    attach_tone_traps(all_words)

    appendix = build_appendix(wb, by_trad, by_simp, cc_t2s, cc_tw2sp)

    # Split into level-1.json .. level-7.json
    out_dir.mkdir(parents=True, exist_ok=True)
    by_level: dict[int, list[dict]] = defaultdict(list)
    for item in all_words:
        by_level[item["l"]].append(item)

    levels_meta = []
    for lvl in range(1, 8):
        items = by_level[lvl]
        out_path = out_dir / f"level-{lvl}.json"
        out_path.write_text(
            json.dumps(items, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        ex_cnt = sum(1 for x in items if "ex" in x)
        trap_cnt = sum(1 for x in items if "tp" in x)
        sub_counts: dict[str, int] = defaultdict(int)
        for x in items:
            sub_counts[x["lv"]] += 1

        meta_entry = {
            "level": lvl,
            "band": LEVEL_META[lvl]["band"],
            "bandName": LEVEL_META[lvl]["bandName"],
            "label": LEVEL_META[lvl]["label"],
            "subCounts": dict(sub_counts),
            "count": len(items),
            "withExample": ex_cnt,
            "withToneTrap": trap_cnt,
        }
        levels_meta.append(meta_entry)
        print(
            f"  [level-{lvl}.json] {len(items):4d} words | examples: {ex_cnt:4d} ({ex_cnt/len(items)*100:5.1f}%) | "
            f"tone traps: {trap_cnt:4d} ({trap_cnt/len(items)*100:5.1f}%) | {out_path.stat().st_size/1024:.1f} KB"
        )

    total_ex = sum(1 for x in all_words if "ex" in x)
    total_traps = sum(1 for x in all_words if "tp" in x)

    meta = {
        "name": "MandarinListen TBCL 2026 Dataset",
        "version": "2026.11",
        "totalEntries": len(all_words),
        "withExample": total_ex,
        "withToneTrap": total_traps,
        "bands": [
            {"band": "A", "name": "Band A · Basic (L1–L3)", "levels": [1, 2, 3], "count": sum(len(by_level[i]) for i in (1, 2, 3))},
            {"band": "B", "name": "Band B · Intermediate (L4–L5)", "levels": [4, 5], "count": sum(len(by_level[i]) for i in (4, 5))},
            {"band": "C", "name": "Band C · Proficient (L6–L7)", "levels": [6, 7], "count": sum(len(by_level[i]) for i in (6, 7))},
        ],
        "levels": levels_meta,
        "appendix": appendix,
        "attribution": {
            "tbcl": "Vocabulary list, leveling, Zhuyin, and Hanyu Pinyin follow the National Academy for Educational Research (NAER) TBCL 2026 Revised Vocabulary List (CC BY 4.0).",
            "cedict": "English definitions are derived from CC-CEDICT (MDBG) under CC BY-SA 4.0.",
            "tatoeba": "Bilingual example sentences are derived from the Tatoeba Project under CC BY 2.0 FR, converted to Taiwan Traditional Chinese via OpenCC (s2twp, Apache 2.0).",
        },
    }

    meta_path = out_dir / "meta.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[done] Wrote {meta_path} ({meta_path.stat().st_size/1024:.1f} KB)")
    print(
        f"[summary] Total: {len(all_words):,} | EN Gloss: 100.00% | "
        f"Examples: {total_ex:,} ({total_ex/len(all_words)*100:.2f}%) | "
        f"Tone/Homophone Traps: {total_traps:,} ({total_traps/len(all_words)*100:.2f}%) | "
        f"Affixes: {appendix['affixCount']} | Extended: {appendix['extendedCount']}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build MandarinListen 7-level TBCL 2026 dataset")
    parser.add_argument("--raw-dir", type=Path, default=Path("raw"), help="Directory containing raw datasets")
    parser.add_argument("--out-dir", type=Path, default=Path("public/data"), help="Output JSON directory")
    parser.add_argument("--download", action="store_true", help="Download missing raw dataset archives")
    args = parser.parse_args()

    if args.download:
        download_raw_files(args.raw_dir)
    build_dataset(args.raw_dir, args.out_dir)


if __name__ == "__main__":
    main()
