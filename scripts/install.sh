#!/usr/bin/env bash
# Sets up Moodbook on this machine (safe to run again):
#  - the `moodbook` command in ~/.local/bin
#  - a user service that starts the web app at login (http://127.0.0.1:4610)
#  - a "Moodbook" entry in the app launcher
#  - the moodbook skill for Claude Code and Codex
#  - with --hotkey: a Meta+Shift+V desktop screenshot shortcut (KDE Plasma)
set -euo pipefail
repo="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
node_bin="$(command -v node)"
want_hotkey=0
[ "${1:-}" = "--hotkey" ] && want_hotkey=1
shortcut="${MOODBOOK_SHORTCUT:-Meta+Shift+V}"

chmod +x "$repo/bin/moodbook.mjs" "$repo/scripts/capture-desktop.sh"

# 1. moodbook command
mkdir -p "$HOME/.local/bin"
ln -sfn "$repo/bin/moodbook.mjs" "$HOME/.local/bin/moodbook"

# 2. user service (node by absolute path: nvm's node is not on the login PATH)
unit_dir="$HOME/.config/systemd/user"
mkdir -p "$unit_dir"
cat > "$unit_dir/moodbook.service" <<EOF
[Unit]
Description=Moodbook, your library of design references (http://127.0.0.1:4610)
After=network.target

[Service]
ExecStart=$node_bin $repo/bin/moodbook.mjs serve
Environment=PATH=$(dirname "$node_bin"):$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable moodbook.service
systemctl --user restart moodbook.service

# 3. app launcher entry
apps="$HOME/.local/share/applications"
mkdir -p "$apps"
cat > "$apps/moodbook.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Moodbook
Comment=Your library of design references
Exec=xdg-open http://127.0.0.1:4610/
Icon=$repo/extension/icons/icon128.png
Categories=Graphics;Utility;
EOF

# 4. agent skill (Claude Code reads ~/.claude/skills, Codex reads ~/.agents/skills)
mkdir -p "$HOME/.agents/skills" "$HOME/.claude/skills"
ln -sfn "$repo/skill/moodbook" "$HOME/.agents/skills/moodbook"
ln -sfn "../../.agents/skills/moodbook" "$HOME/.claude/skills/moodbook"

# 5. optional desktop screenshot shortcut
if [ "$want_hotkey" = 1 ]; then
  cat > "$apps/moodbook-capture.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Moodbook: screenshot a region
Comment=Select part of the screen and add it to your Moodbook Inbox
Exec=env PATH=$(dirname "$node_bin"):/usr/bin:/bin $repo/scripts/capture-desktop.sh
Icon=$repo/extension/icons/icon128.png
Categories=Graphics;Utility;
X-KDE-Shortcuts=$shortcut
EOF
  command -v kwriteconfig6 >/dev/null && kwriteconfig6 --file kglobalshortcutsrc --group services --group moodbook-capture.desktop --key _launch "$shortcut"
  echo "  Hotkey: $shortcut (if it does not respond, open System Settings > Keyboard > Shortcuts once, or log out and back in)"
fi

echo "Moodbook installed."
echo "  Web app:   http://127.0.0.1:4610"
echo "  Extension: chrome://extensions > Developer mode > Load unpacked > $repo/extension"
echo "  Its key:   ~/.config/moodbook/extension-token"
