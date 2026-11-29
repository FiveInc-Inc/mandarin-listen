#!/usr/bin/env bash
# MandarinListen — One-command R2 uploader for pre-recorded Taiwanese Mandarin MP3s
#
# Usage:
#   ./scripts/upload_audio_r2.sh ./audio_dist r2:mandarin-listen-audio

set -euo pipefail

SRC_DIR="${1:-./audio_dist}"
R2_DEST="${2:-r2:mandarin-listen-audio}"

if [ ! -d "$SRC_DIR" ] || [ ! -f "$SRC_DIR/manifest.json" ]; then
  echo "Error: $SRC_DIR/manifest.json not found. Extract audio-packs tarballs or run generate_audio.py first." >&2
  exit 1
fi

if ! command -v rclone >/dev/null 2>&1; then
  echo "Error: rclone is required (macOS: brew install rclone; Linux: sudo apt install rclone)" >&2
  exit 1
fi

echo "1/2 Uploading MP3 files to $R2_DEST (Cache-Control: 1-year immutable)..."
rclone copy "$SRC_DIR" "$R2_DEST" \
  --exclude "manifest.json" \
  --header-upload "Cache-Control: public, max-age=31536000, immutable" \
  --transfers 32 \
  --checkers 32 \
  --fast-list \
  --progress

echo "2/2 Uploading manifest.json (5-minute cache for quick detection)..."
rclone copyto "$SRC_DIR/manifest.json" "$R2_DEST/manifest.json" \
  --header-upload "Cache-Control: public, max-age=300" \
  --header-upload "Content-Type: application/json; charset=utf-8"

echo "Done! https://mandarin-listen.fiveinc.studio/audio/manifest.json will automatically activate neural Taiwanese MP3s."
