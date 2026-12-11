#!/usr/bin/env bash
# Desktop hotkey: select a region of the screen and add it to the Moodbook Inbox.
# Bound to Meta+Shift+V by scripts/install.sh --hotkey (optional). Works on KDE Plasma (Wayland and X11) with Spectacle.
set -u
here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
tmpdir="${XDG_RUNTIME_DIR:-/tmp}/moodbook"
mkdir -p "$tmpdir"
file="$tmpdir/capture-$(date +%Y%m%d-%H%M%S)-$$.png"

# -b background (no editor) · -r region · -k save as soon as the mouse is released · -n no Spectacle notification
spectacle -b -r -k -n -o "$file"

# Cancelled (Esc) = no file: nothing to do.
[ -s "$file" ] || { rm -f "$file"; exit 0; }

if out="$(node "$here/../bin/moodbook.mjs" add "$file" --source desktop 2>&1)"; then
  notify-send -a "Moodbook" -i image-x-generic "Saved to Moodbook" "In your Inbox. Open http://127.0.0.1:4610/#inbox" 2>/dev/null || true
  rm -f "$file"
else
  # Keep the screenshot so nothing is lost.
  keep="$HOME/Pictures/moodbook-unsaved"
  mkdir -p "$keep" && mv "$file" "$keep/"
  notify-send -a "Moodbook" -u critical "Moodbook could not save the screenshot" "$out — kept in $keep" 2>/dev/null || true
  exit 1
fi
