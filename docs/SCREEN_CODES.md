# MandarinListen — Screen Code Catalog (`ML-*` / `MLM-*`)

> Single Source of Truth (runtime): [`public/js/screen-code.js`](../public/js/screen-code.js) (`window.MandarinListenScreen`).
> Share any screen code (e.g. `ML-BLIND-02`, `ML-CTX-01`, `MLM-LICENSE`) to pinpoint the exact screen or modal state.
> Uses `ML-*` (views/states) and `MLM-*` (modals/overlays) — zero collision with FiveListen (`FL-*`/`FLM-*`) or FiveInk (`F-*`/`P-*`).

## Debug Mode Query Parameters

| Parameter | Behavior |
|---|---|
| `?debug=1` / `?screen=1` / `?sc=1` / `?screen_code=1` / `?debug` | Enables the floating screen code inspector badge with live view/modal code, voice/engine tag, script aid, and sync status. Persists across reloads via `sessionStorage`. |
| `?debug=list` / `?screen=list` / `?debug=all` | Enables the badge and opens the full searchable Screen Code Catalog modal (supports single-row copy, Copy All Markdown, and Print). |
| `?debug=print` / `?screen=print` | Opens the Screen Code Catalog and triggers browser print. |
| `?debug=0` / `?screen=0` (or click `✕`) | Disables Debug Mode, clears `sessionStorage`, and strips query params. |

Examples:
- `https://mandarin-listen.fiveinc.studio/?debug=1`
- `https://mandarin-listen.fiveinc.studio/?debug=list`
- `https://mandarin-listen.fiveinc.studio/?debug=0`

---

## Complete Catalog (22 Entries)

### Primary Views & Sub-States (`ML-*`)

| Code | Screen Name | Target / State |
|---|---|---|
| `ML-HOME` | Home \| Daily 5-Minute Overview | `#view-home` |
| `ML-BLIND-01` | Blind Listening \| Listening & Answering | `#view-blind` (before answering; hides Hanzi/phonetics) |
| `ML-BLIND-02` | Blind Listening \| Reveal & Tone Breakdown | `#view-blind` (`#blind-reveal` locked single-viewport) |
| `ML-BLIND-03` | Blind Listening \| Session Summary & Mistakes | `#view-blind` (`#blind-summary`) |
| `ML-BLIND-00` | Blind Listening \| Empty Scope Prompt | `#view-blind` (no matching cards in scope) |
| `ML-CTX-01` | Context Listening \| Sentence Cloze Question | `#view-context` (before answering; target word blanked) |
| `ML-CTX-02` | Context Listening \| Reveal & Sentence Breakdown | `#view-context` (`#context-reveal` locked single-viewport) |
| `ML-CTX-03` | Context Listening \| Session Summary & Mistakes | `#view-context` (`#context-summary`) |
| `ML-CTX-00` | Context Listening \| Empty Scope Prompt | `#view-context` (no example sentences in scope) |
| `ML-COMM-01` | Commute Loop \| Standby & Playlist Setup | `#view-commute` (stopped / paused) |
| `ML-COMM-02` | Commute Loop \| Auto-Loop Playing | `#view-commute` (playing) |
| `ML-LIB-01` | Explorer \| All & Level Vocabulary List | `#view-library` (`all` or `L1–L7`) |
| `ML-LIB-02` | Explorer \| Mistake Bank | `#view-library` (`mistakes`) |
| `ML-LIB-03` | Explorer \| Tone Traps & Minimal Pairs | `#view-library` (`traps`) |
| `ML-LIB-04` | Explorer \| Mastered Vocabulary | `#view-library` (`mastered`) |

### Modals & Overlays (`MLM-*`)

Displayed alongside the underlying view code, e.g. `ML-LIB-01 / MLM-WORD`:

| Code | Modal Name | Trigger / Target |
|---|---|---|
| `MLM-WORD` | Word Detail & Tone Traps Modal | `openWordDetail()` |
| `MLM-LICENSE` | Open Licenses & Attribution Modal | `#btn-open-licenses` (CC BY 4.0 / CC BY-SA 4.0 / CC BY 2.0 FR) |
| `MLM-LINE-SHARE` | External Browser Share Link Modal | `#btn-share-line` fallback modal |
| `MLM-CONFIRM-SYNC` | Unlink Cloud Sync Confirmation | `#btn-sync-unlink` confirm modal |
| `MLM-CONFIRM-RESET` | Reset Local Progress Confirmation | `#btn-reset-progress` confirm modal |
| `MLM-DIALOG` | Generic In-Page Dialog | `openModal()` / `openConfirmModal()` |
| `MLM-INAPP` | In-App Browser Redirect Banner | `#inapp-banner` (visible) |
