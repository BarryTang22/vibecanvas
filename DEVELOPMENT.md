# Working on VibeCanvas

Needs Node.js 24 or later.

```sh
npm install
npm run build       # bundle the extension and the canvas into dist/
npm run watch       # rebuild on change; press F5 in VS Code to try it
npm test            # type-check, and unit-test the logic of the map, the chats and the agents
npm run test:ui     # drive the canvas in headless Chrome (needs Google Chrome)
npm run test:host   # run inside a separate VS Code window with a throwaway profile
npm run package     # build, write the third-party notices, run the release check, make the .vsix
node test/preview.mjs <graph.json> <out.png> [level-id] [light|dark] [block-to-click]   # render any map to a picture
```

`npm run test:host` is written for macOS and looks for VS Code in `/Applications`. Set `VSCODE_BIN`
to the program's path when it is somewhere else.

## Where things are

- `src/shared/` holds the logic used by both sides. `model.ts`: levels, layers, which block each
  file belongs to, the request list and the feedback text. `layout.ts`: where blocks go (the main
  row, and what hangs off it) and how lines are routed around them; plain geometry, no library.
  `proof.ts`: looking up, in the code, the places the map points to. `trace.ts`: a real example
  followed through the system (the canvas says "a real example"; the code says trace, because
  `example` already names the sample map): reading what the agent wrote down, and walking it
  across a level of the map. `prose.ts`: reading the Markdown of an agent's answer into a small
  tree, and deciding where a link in it may lead. It never makes HTML: `src/webview/Reply.tsx`
  draws the tree with React, so a tag in an answer comes out as text. `chat.ts`: the chats with
  the agent as they are kept (each request and its answer, and for each chat the agent's own
  conversation for each model), starting a new one, going back to an earlier one, reading them
  back from their file, and the few lines a model is told of the requests it took no part in.
- `src/extension/` watches the files, checks them against the code, runs the agents and talks to VS
  Code. `agents.ts` runs a task in the background or in a terminal, whichever agent does it, and
  works out its model and effort. What is particular to an agent is in a file of its own,
  `claude.ts` or `codex.ts`: the command line for each kind of task, what the lines it prints mean,
  and its errors in words that help. Both follow `program.ts`. Codex reads and searches with
  commands, where Claude Code has tools for it, so `shell.ts` says in words what such a command
  does. `agents.ts` also asks Codex which models it has (`codex debug models`; `readCodexModels` in
  `model.ts` reads the answer) and keeps the chats: in `chat.json` in VS Code's storage for the
  workspace (`context.storageUri`), never in the project folder. They reach the canvas as a message
  of their own, apart from the state, because the state is what a shared copy is made from.
  `runs.ts` runs the commands of the run buttons, the `run` list of `graph.json`, as VS Code tasks
  of the kind `vibecanvas` that `package.json` declares, one terminal for each button, and follows
  how each run ends. The user's own changes to a command are kept in `workspaceState`, with the
  command they were a change to, and dropped when the map's command changes.
  `snapshots.ts` makes the restore point behind Undo, in a git store of its own: each window has one
  in VS Code's storage for the workspace (`undo/<computer>-<process>`). Up to 0.2.5 that store only
  ever grew, so what it may cost comes first: one restore point at a time, limits on what it holds
  (`LIMITS`), no copying while it looks at what has changed, and nothing left once the window is
  closed. `tidy` clears what a crashed window or an older version left behind, in every project. What
  is not copied has to be noted as left out, because Undo removes whatever is new.
- `src/webview/` is the canvas, built with React and React Flow. `Pick.tsx` holds the three
  lists under the box a request is typed in: the chat, the model and the effort. `Run.tsx` holds
  the run buttons along the top of the map, the list behind More for the ones that are not marked
  main, and the card that shows a command.
- `test/` holds the test suites, with made-up projects to run them on. `snapshots.test.ts` uses the
  real git, in folders it makes for the purpose.
- `scripts/` holds the two steps `npm run package` adds to a build, described below.
- `media/icon.svg` is the activity-bar icon. `media/icon.png` is the store icon: `media/icon-store.svg`
  rendered at 256 pixels.
- `docs/guide.md` is the user guide: every button and what happens behind it. `docs/pictures/` holds
  the pictures the README and the guide show; `demo.gif`, at the top of the README, was recorded
  from the built canvas in headless Chrome, the same way the canvas tests drive it.
- `.github/` holds what GitHub runs and shows: `workflows/ci.yml` (on every push and pull request:
  the type check and unit tests on Node.js 24 and 26, the canvas tests in Chrome, and a `.vsix` kept
  for two weeks), the forms for issues and pull requests, and `social-preview.png`, the picture
  shown where the repository's link is shared (set under the repository's Settings, Social preview).

## Before a release

`npm run package` does these in order, and stops at the first that fails:

1. Builds the extension.
2. `npm run notices` writes `THIRD-PARTY-NOTICES.md`: the licence of every library whose code is in
   the build, read from the build itself.
3. `npm run check:release` lists the files git holds and the files the package would hold, and
   refuses when something private is among them: an agent's settings or instructions for this
   folder, logs, keys, a home folder's path, an email address. Words of your own that must never be
   published go one per line in `.git/info/private-words`, which stays on your computer.
4. Makes the `.vsix`.

To have the same check stand in front of every `git push`, save this as `.git/hooks/pre-push` and
make it executable:

```sh
#!/bin/sh
exec node scripts/release-check.mjs --quiet
```

Once the Marketplace has a new version, it gets a GitHub release with a tag `v<version>` on the
commit it was built from, its changelog entry, and the very `.vsix` the Marketplace serves.

## Trying it with the real agent

The test suites use a stand-in for Claude Code and for Codex. `test/trial/` holds small tools for
trying the canvas's tasks against the real Claude Code, outside VS Code, on any project folder. They
start it exactly as the extension does, so they use your Claude usage. `inside` with a block id is
**Draw what is inside**, `plan` is **Plan it**, read from the sketch saved in the project, and
`trace` is **A real example**, with the case to follow as its words. Like the extension, the tool
starts that task with `VIBECANVAS_LEAVE_MAP=1`, which keeps the map reminder (`check-map.sh`) from
sending the agent back to a map it was told to leave alone. `TRIAL_DRY=1` prints the task's words
without running it, `TRIAL_NO_MCP=1` keeps your own connected services away from a project you
downloaded, `TRIAL_FRESH=1` starts a conversation of its own instead of carrying on an earlier one,
`TRIAL_EFFORT=high` passes the effort level a user would pick on the canvas, and `TRIAL_BUDGET=1.50`
stops a run once it has used that much, counted in dollars at list prices.

```
node test/trial/trial.mjs <project> map|inside|sync|plain|check|trace|propose|revise|plan|build|buildProposal|feedback ["words"] [blockId]
node test/trial/check.mjs <project>        # is the map it wrote sound: files, levels, layers, wording, places in the code; and a real example, if one was made
node test/trial/checkplan.mjs <project>    # does a plan keep to the sketch it was made from
node test/trial/feedback.mjs <project> '<items json>'   # writes the requests file as the canvas would
```

Codex can be tried for free, in everything but what its models make of a task. `node
test/trial/codex.mjs` (after `npm run build`) opens a separate VS Code window and gives the real
Codex tasks from the canvas: in the background, carried on, stopped, with its conversation gone or
still open elsewhere, and in a terminal. In place of OpenAI's service Codex talks to a stand-in on
your computer that tells it what to read, write and run, and it keeps its settings in a throwaway
folder, so your plan, your sign-in and your own settings are not touched. Those throwaway settings
allow Codex everything, and the trial looks whether a task in the background got out of the project
folder all the same. It prints what each task came to. Run it when a new Codex is out: the names of
its options, the lines it prints and the shape of its model list are Codex's to change.
