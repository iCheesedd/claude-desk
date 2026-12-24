#!/bin/sh
# Ubuntu stops unknown apps from creating the user namespaces that Chromium's
# sandbox needs. This adds an AppArmor profile that permits it for this copy of
# Electron only, the same way Ubuntu does for Chrome and VS Code. Run once:
#   sudo sh scripts/setup-sandbox.sh
# Undo:
#   sudo apparmor_parser -R /etc/apparmor.d/claude-desk && sudo rm /etc/apparmor.d/claude-desk
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cat > /etc/apparmor.d/claude-desk <<EOF
abi <abi/4.0>,
include <tunables/global>

profile claude-desk "$root/node_modules/electron/dist/electron" flags=(unconfined) {
  userns,
}
EOF
apparmor_parser -r /etc/apparmor.d/claude-desk
echo "Done. Start the app with: npm start"
