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
# A project an earlier version set up for the agents: what it put there goes as the window opens.
mkdir -p "$TMP/ws/.claude" "$TMP/ws/.vibecanvas"
SECTION='<!-- vibecanvas:start -->
## Architecture canvas

This project uses VibeCanvas: the user reviews the system as a block diagram drawn from
`.vibecanvas/graph.json`. Read `.vibecanvas/AGENT_GUIDE.md` before your first change, then:

- Keep `.vibecanvas/graph.json` in step with the code, in the same turn as each change.
- When `.vibecanvas/feedback.md` exists, apply it, update the map, then delete the file.
<!-- vibecanvas:end -->'
printf '%s\n' "$SECTION" > "$TMP/ws/CLAUDE.md"
printf '# How we work\n\nTabs, not spaces.\n\n%s\n' "$SECTION" > "$TMP/ws/AGENTS.md"
printf '%s\n' '{' '  "hooks": {' '    "Stop": [' '      {' '        "hooks": [' '          {' '            "type": "command",' '            "command": "sh \"$CLAUDE_PROJECT_DIR/.vibecanvas/check-map.sh\""' '          }' '        ]' '      }' '    ]' '  }' '}' > "$TMP/ws/.claude/settings.json"
printf '#!/bin/sh\n# Installed by VibeCanvas.\nexit 2\n' > "$TMP/ws/.vibecanvas/check-map.sh"
"$CODE" --user-data-dir="$TMP/user" --extensions-dir="$TMP/ext" \
  --extensionDevelopmentPath="$ROOT" --extensionTestsPath="$ROOT/test/host.test.cjs" \
  --disable-workspace-trust --skip-welcome --skip-release-notes --disable-updates "$TMP/ws"
