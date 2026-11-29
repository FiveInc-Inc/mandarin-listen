# Third-Party Data Sources & Open Licenses

**MandarinListen** (`https://mandarin-listen.fiveinc.studio`) uses the following openly licensed datasets and software libraries. Full attribution and license notices are preserved below and accessible inside the app (`MLM-LICENSE`).

---

## 1. NAER TBCL 2026 Revised Vocabulary List — CC BY 4.0

- **Title**: 《TBCL華語文詞表2026修訂版（含主詞表與附錄）》 (Taiwan Benchmarks for the Chinese Language, 2026 Revised Edition)
- **Author / Publisher**: National Academy for Educational Research (國家教育研究院, NAER)
- **Source**: https://coct.naer.edu.tw/page.jsp?ID=4
- **License**: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- **Usage**: Official 7-level vocabulary index (13,290 main words across Bands A/B/C, plus 73 affixes and 146 extended words), official Taiwan Zhuyin (ㄅㄆㄇㄈ), Hanyu Pinyin, and variant forms. Commercial use and voluntary donations are permitted with attribution.

---

## 2. CC-CEDICT — CC BY-SA 4.0

- **Title**: CC-CEDICT Chinese-English Dictionary
- **Maintainer**: MDBG / CC-CEDICT Community
- **Source**: https://www.mdbg.net/chinese/dictionary?page=cc-cedict
- **License**: [Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/)
- **Usage**: English glosses and pronunciation matching for TBCL entries. Derived vocabulary gloss JSON files (`public/data/level-*.json`) are made available under CC BY-SA 4.0 to honor the ShareAlike condition.

---

## 3. Tatoeba Project — CC BY 2.0 FR

- **Project**: Tatoeba Project (Community-contributed bilingual sentences)
- **Source**: https://tatoeba.org/
- **License**: [Creative Commons Attribution 2.0 France (CC BY 2.0 FR)](https://creativecommons.org/licenses/by/2.0/fr/)
- **Usage**: Natural Mandarin–English bilingual example sentences (`cmn` + `eng` + `links`), converted to Taiwan Traditional Chinese vocabulary and script via OpenCC (`s2twp`).

---

## 4. OpenCC (Open Chinese Convert) — Apache License 2.0

- **Project**: https://github.com/BYVoid/OpenCC
- **Author**: Carbo Kuo (`BYVoid`) & Contributors
- **License**: [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)
- **Usage**: Used during dataset build (`s2twp` profile) to normalize Simplified/Mainland terms in example sentences into authentic Taiwan Traditional Chinese.

---

## 5. MandarinListen Source Code — MIT License

- **Repository**: https://github.com/FiveInc-Inc/mandarin-listen
- **Copyright**: Copyright (c) 2026 FiveInc-Inc
- **License**: MIT License (see `LICENSE`)
