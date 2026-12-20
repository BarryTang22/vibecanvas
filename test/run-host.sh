#!/bin/zsh
# Runs test/host.test.cjs in a separate VS Code instance with its own profile and an empty workspace.
set -e
ROOT="${0:A:h:h}"
CODE="${VSCODE_BIN:-/Applications/Visual Studio Code.app/Contents/MacOS/Code}"
TMP="$(mktemp -d)"
mkdir -p "$TMP/ws"
# What an earlier version left on the disk for another project, long ago: it has to go by itself.
# (VS Code clears folders with a shorter name on its own, and keeps the ones of real projects.)
ID="$(node -p "const p = require('$ROOT/package.json'); p.publisher + '.' + p.name")"
OLD="$TMP/user/User/workspaceStorage/0123456789abcdef0123456789abcdef/$ID/snapshots"
mkdir -p "$OLD/objects/ab"
echo x > "$OLD/objects/ab/cdef"
touch -t 202601010000 "$OLD"
"$CODE" --user-data-dir="$TMP/user" --extensions-dir="$TMP/ext" \
  --extensionDevelopmentPath="$ROOT" --extensionTestsPath="$ROOT/test/host.test.cjs" \
  --disable-workspace-trust --skip-welcome --skip-release-notes --disable-updates "$TMP/ws"
