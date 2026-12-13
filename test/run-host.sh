#!/bin/zsh
# Runs test/host.test.cjs in a separate VS Code instance with its own profile and an empty workspace.
set -e
ROOT="${0:A:h:h}"
CODE="${VSCODE_BIN:-/Applications/Visual Studio Code.app/Contents/MacOS/Code}"
TMP="$(mktemp -d)"
mkdir -p "$TMP/ws"
"$CODE" --user-data-dir="$TMP/user" --extensions-dir="$TMP/ext" \
  --extensionDevelopmentPath="$ROOT" --extensionTestsPath="$ROOT/test/host.test.cjs" \
  --disable-workspace-trust --skip-welcome --skip-release-notes --disable-updates "$TMP/ws"
