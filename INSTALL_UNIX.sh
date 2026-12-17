#!/bin/sh
set -eu

SOURCE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
case "$(uname -s)" in
  Darwin) PLATFORM=darwin; DEFAULT_ROOT="$HOME/Applications/Pharmacy Manager" ;;
  Linux) PLATFORM=linux; DEFAULT_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/pharmacy-manager" ;;
  *) echo "Unsupported operating system. Use INSTALL_PHARMACY.cmd on Windows." >&2; exit 1 ;;
esac
ARCH=$(uname -m)
case "$ARCH" in
  x86_64|amd64) ARCH=x64 ;;
  arm64|aarch64) ARCH=arm64 ;;
  *) echo "Unsupported computer architecture: $ARCH. This package supports 64-bit x64 and ARM64." >&2; exit 1 ;;
esac
TARGET="$PLATFORM-$ARCH"
NODE="$SOURCE_ROOT/runtime/$TARGET/bin/node"
if [ -f "$NODE" ]; then
  chmod 700 "$NODE" "$SOURCE_ROOT/runtime/$TARGET/bin/npm" "$SOURCE_ROOT/runtime/$TARGET/bin/npx"
else
  echo "This offline installer does not contain a Node.js runtime for $TARGET." >&2
  exit 1
fi

"$NODE" "$SOURCE_ROOT/scripts/verify-installer.mjs"
INSTALL_ROOT=${PHARMACY_INSTALL_DIR:-$DEFAULT_ROOT}
case "$INSTALL_ROOT" in /*) ;; *) INSTALL_ROOT="$PWD/$INSTALL_ROOT" ;; esac
if [ "$SOURCE_ROOT" = "$INSTALL_ROOT" ]; then
  echo "The installer is running from its target folder. Extract the installer archive elsewhere and run this script again." >&2
  exit 1
fi
if [ -e "$INSTALL_ROOT" ]; then
  echo "Install folder already exists: $INSTALL_ROOT" >&2
  echo "To protect existing pharmacy records, this installer will not overwrite it. Back up or move the existing installation first." >&2
  exit 1
fi

PARENT=$(dirname "$INSTALL_ROOT")
mkdir -p "$PARENT"
STAGING="$INSTALL_ROOT.installing.$$"
if [ -e "$STAGING" ]; then echo "Temporary install folder already exists: $STAGING" >&2; exit 1; fi
cleanup() { if [ -e "$STAGING" ]; then rm -rf "$STAGING"; fi; }
trap cleanup EXIT HUP INT TERM
mkdir -p "$STAGING"
for ITEM in "$SOURCE_ROOT"/* "$SOURCE_ROOT"/.[!.]*; do
  [ -e "$ITEM" ] || continue
  case "$(basename "$ITEM")" in runtime|data|.env|*.log|update-backups) continue ;; esac
  cp -R "$ITEM" "$STAGING/"
done
mkdir -p "$STAGING/runtime/$TARGET"
cp -R "$SOURCE_ROOT/runtime/$TARGET/." "$STAGING/runtime/$TARGET/"
chmod 700 "$STAGING/runtime/$TARGET/bin/node" "$STAGING/runtime/$TARGET/bin/npm" "$STAGING/runtime/$TARGET/bin/npx"
mkdir -p "$STAGING/runtime/node_modules"
cp -R "$SOURCE_ROOT/runtime/node_modules/npm" "$STAGING/runtime/node_modules/npm"
if [ -d "$SOURCE_ROOT/data" ]; then cp -R "$SOURCE_ROOT/data" "$STAGING/data"; fi
chmod 700 "$STAGING"
"$NODE" "$STAGING/scripts/verify-installer.mjs"
if [ -f "$SOURCE_ROOT/../CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip" ]; then
  cp "$SOURCE_ROOT/../CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip" "$STAGING/updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip"
fi
mv "$STAGING" "$INSTALL_ROOT"
trap - EXIT HUP INT TERM

INSTALLED_NODE="$INSTALL_ROOT/runtime/$TARGET/bin/node"
"$INSTALLED_NODE" "$INSTALL_ROOT/scripts/setup-unix-autostart.mjs" "$INSTALL_ROOT"
if [ "$PLATFORM" = darwin ]; then
  DESKTOP="$HOME/Desktop"
  if [ -d "$DESKTOP" ]; then
    shell_quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
    printf '#!/bin/sh\nexec %s %s\n' "$(shell_quote "$INSTALLED_NODE")" "$(shell_quote "$INSTALL_ROOT/scripts/open-pharmacy.mjs")" > "$DESKTOP/Pharmacy Manager.command"
    chmod 700 "$DESKTOP/Pharmacy Manager.command"
  fi
else
  desktop_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
  write_launcher() {
    printf '[Desktop Entry]\nType=Application\nName=Pharmacy Manager\nComment=Open Pharmacy Manager\nExec="%s" "%s"\nPath=%s\nTerminal=false\n' \
      "$(desktop_escape "$INSTALLED_NODE")" "$(desktop_escape "$INSTALL_ROOT/scripts/open-pharmacy.mjs")" "$(desktop_escape "$INSTALL_ROOT")" > "$1"
    chmod 700 "$1"
  }
  APP_MENU="$HOME/.local/share/applications"
  mkdir -p "$APP_MENU"
  write_launcher "$APP_MENU/pharmacy-manager.desktop"
  if [ -d "$HOME/Desktop" ]; then write_launcher "$HOME/Desktop/pharmacy-manager.desktop"; fi
fi

echo
echo "Pharmacy Manager installed in: $INSTALL_ROOT"
echo "Local database location: $INSTALL_ROOT/data"
echo "A server startup service was registered for this user."
echo "Open Pharmacy Manager from the Desktop shortcut, or run:"
echo "  \"$INSTALLED_NODE\" \"$INSTALL_ROOT/scripts/open-pharmacy.mjs\""
echo "No extra runtime or application download was needed."
echo "For LAN access, allow inbound TCP port 4174 from trusted private devices in the operating-system firewall."
echo "Do not expose port 4174 through public Internet port forwarding."
