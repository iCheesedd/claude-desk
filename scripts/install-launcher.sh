#!/bin/sh
# Adds Claude Desk to your app menu, for your user only. Run again if you move this folder.
# Undo: rm ~/.local/share/applications/claude-desk.desktop ~/.local/share/icons/hicolor/scalable/apps/claude-desk*.svg
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
mkdir -p "$data/applications" "$data/icons/hicolor/scalable/apps"
# The app switches between these two icons to match its light or dark style.
cp "$root/assets/claude-desk.svg" "$root/assets/claude-desk-light.svg" "$data/icons/hicolor/scalable/apps/"
cat > "$data/applications/claude-desk.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Claude Desk
Comment=Work with Claude Code, and resume your conversations
Exec="$root/node_modules/electron/dist/electron" "$root"
Icon=claude-desk
Terminal=false
Categories=Development;
StartupWMClass=claude-desk
StartupNotify=true
EOF
update-desktop-database "$data/applications" 2>/dev/null || true
echo "Installed. Look for Claude Desk in your app menu."
