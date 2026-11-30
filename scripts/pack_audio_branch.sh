#!/usr/bin/env bash
# MandarinListen — Package generated MP3s into per-voice, per-level tar.gz archives
# compatible with `.github/workflows/upload-audio-r2.yml` and the orphan `audio-packs` branch.
#
# Usage:
#   ./scripts/pack_audio_branch.sh ./audio_dist ./audio_packs_out "tw-f tw-m" "1 2 3"

set -euo pipefail

SRC_DIR_IN="${1:-./audio_dist}"
OUT_DIR_IN="${2:-./audio_packs_out}"
VOICES="${3:-tw-f tw-m}"
LEVELS="${4:-1 2 3}"

mkdir -p "$OUT_DIR_IN"
SRC_DIR="$(cd "$SRC_DIR_IN" && pwd)"
OUT_DIR="$(cd "$OUT_DIR_IN" && pwd)"

for voice in $VOICES; do
  for lvl in $LEVELS; do
    if [ ! -d "$SRC_DIR/$voice" ]; then
      echo "Skipping missing directory: $SRC_DIR/$voice" >&2
      continue
    fi
    files=$(cd "$SRC_DIR" && find "$voice" -maxdepth 1 -name "L${lvl}-*.mp3" | sort)
    if [ -z "$files" ]; then
      echo "Skipping empty voice=$voice level=$lvl" >&2
      continue
    fi
    archive="$OUT_DIR/audio-${voice}-level-${lvl}.tar.gz"
    (cd "$SRC_DIR" && printf '%s\n' "$files" | tar -czf "$archive" -T -)
    count=$(printf '%s\n' "$files" | wc -l | tr -d ' ')
    size=$(du -h "$archive" | awk '{print $1}')
    echo "[pack] $archive ($count MP3s, $size)"
  done
done

if [ -f "$SRC_DIR/manifest.json" ]; then
  cp -f "$SRC_DIR/manifest.json" "$OUT_DIR/manifest.json"
fi

echo "Done! Archives saved in $OUT_DIR"
