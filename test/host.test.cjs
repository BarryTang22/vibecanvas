'use strict';
// Runs inside a VS Code extension host against a throwaway workspace. See test/run-host.sh.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error('timed out waiting for: ' + what);
}

exports.run = async function run() {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const dir = path.join(root, '.vibecanvas');
  const pkg = require('../package.json');
  const ext = vscode.extensions.getExtension(`${pkg.publisher}.${pkg.name}`);
  assert.ok(ext, 'extension is installed');
  const api = await ext.activate();
  const c = api.getController();
  assert.ok(c, 'controller exists for the open folder');
  // Until the canvas is wanted, nothing of the project is looked through, and no agent is looked for.
  assert.strictEqual(c.started, null, 'nothing started before the canvas is wanted');
  assert.strictEqual(c.codeWatcher, null, 'and no file is watched');
  // The project was set up by an earlier version (see run-host.sh): what it put there for the agents goes as the window opens.
  await c.arrived;
  assert.strictEqual(fs.existsSync(path.join(root, 'CLAUDE.md')), false, 'a file that held only the old section goes');
  assert.strictEqual(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), '# How we work\n\nTabs, not spaces.\n', 'the rest of the file stays');
  assert.strictEqual(fs.existsSync(path.join(root, '.claude')), false, 'and so do settings that held only the old check');
  assert.match(fs.readFileSync(path.join(dir, 'check-map.sh'), 'utf8'), /\nexit 0\n$/, 'a session started before finds the check quiet');
  await c.ready;
  assert.strictEqual(c.hasGraph, false);
  const storage = c.context.storageUri.fsPath;
  const earlier = path.join(path.dirname(path.dirname(storage)), '0123456789abcdef0123456789abcdef', path.basename(storage));
  assert.ok(fs.existsSync(earlier), 'the place where VS Code keeps things for other projects');

  const commands = await vscode.commands.getCommands(true);
  for (const id of ['vibecanvas.open', 'vibecanvas.createExample', 'vibecanvas.mapProject']) {
    assert.ok(commands.includes(id), id + ' is registered');
  }
  assert.ok(!commands.includes('vibecanvas.setupAgent'), 'nothing is set up for the agents outside a task');

  // Example map + panel.
  await vscode.commands.executeCommand('vibecanvas.createExample');
  assert.ok(fs.existsSync(path.join(dir, 'graph.json')));
  assert.ok(c.panel, 'panel opened');
  assert.strictEqual(c.graph.nodes.length, 10);
  assert.ok(c.panel.webview.html.includes('webview.js') && c.panel.webview.html.includes('webview.css'), 'page references the built canvas');
  assert.ok(c.drift.camera.missing.includes('src/camera.py'), 'files that do not exist are reported');

  // A map, and the canvas open on it: still nothing is written for the agents, in the project or in .vibecanvas/.
  assert.ok(c.codeWatcher, 'files are watched while the canvas is open');
  assert.strictEqual(fs.existsSync(path.join(root, 'CLAUDE.md')), false);
  assert.strictEqual(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), '# How we work\n\nTabs, not spaces.\n');
  assert.strictEqual(fs.existsSync(path.join(dir, 'AGENT_GUIDE.md')), false, 'the guide is written for a task that needs it');

  // The agent rewrites the map: the canvas picks it up from disk.
  const graph = JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8'));
  graph.nodes.push({ id: 'audit', label: 'Audit trail', status: 'planned', parent: null });
  graph.edges.push({ from: 'decide', to: 'audit', label: 'decision' });
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(graph));
  await until('new block from disk', () => c.graph.nodes.some((n) => n.id === 'audit'));

  // Code written after the map shows as changed; unclaimed source shows as unmapped.
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'camera.py'), 'print("frame")\n');
  fs.writeFileSync(path.join(root, 'src', 'extra.py'), 'pass\n');
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(path.join(root, 'src', 'camera.py'), later, later);
  await until('drift', () => c.drift.camera && c.drift.camera.changed.includes('src/camera.py'));
  await until('unmapped', () => c.unmapped.includes('src/extra.py'));
  assert.ok(!c.unmapped.includes('src/camera.py'));

  // The example claims nothing about code that is not there, so the canvas holds nothing against it.
  assert.deepStrictEqual(c.snapshot().proof, { blocks: {}, edges: {} });
  // The map says where a block is in the code, and the canvas looks it up itself: found, on the line it is really on.
  const pointed = JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8'));
  pointed.nodes.find((n) => n.id === 'camera').proof = [{ file: 'src/camera.py', line: 9, quote: 'print("frame")', note: 'Here a photo is taken.' }];
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(pointed));
  await until('the line is found', () => c.snapshot().proof.blocks.camera);
  assert.deepStrictEqual(c.snapshot().proof.blocks.camera, [{ line: 1, why: '' }]);
  assert.strictEqual(c.noticed().includes('block "Camera at the door" (id "camera"):'), false, 'a block that was found is not reported');
  // The code moves on: without anyone asking, the same look says the line is gone, and Update map is told which.
  // (Each rewrite gets a time of its own: VS Code passes over a change that leaves a file's time as it was.)
  const rewrite = (text, ms) => {
    fs.writeFileSync(path.join(root, 'src', 'camera.py'), text);
    const when = new Date(later.getTime() + ms);
    fs.utimesSync(path.join(root, 'src', 'camera.py'), when, when);
  };
  rewrite('print("picture")\n', 1500);
  await until('the line is missed', () => c.snapshot().proof.blocks.camera[0].why === 'quote');
  assert.ok(c.noticed().includes('- Proof the canvas could not find (the guide\'s section "Proof: point each part at its code" says what it takes): block "Camera at the door" (id "camera"): the quote "print("frame")" is not in src/camera.py'), c.noticed());
  // A place outside the project is never read, whatever the map says.
  const outside = path.join(path.dirname(root), 'outside.py');
  fs.writeFileSync(outside, 'print("frame")\n');
  pointed.nodes.find((n) => n.id === 'camera').proof = [{ file: '../outside.py', line: 1, quote: 'print("frame")', note: 'Here a photo is taken.' }];
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(pointed));
  await until('a place outside the project is not found', () => c.snapshot().proof.blocks.camera && c.snapshot().proof.blocks.camera[0].why !== 'quote');
  assert.notStrictEqual(c.snapshot().proof.blocks.camera[0].why, '', 'a file outside the project proves nothing');
  // Put right again: the line is found, and the map is at peace with the code.
  rewrite('print("frame")\n', 3000);
  pointed.nodes.find((n) => n.id === 'camera').proof = [{ file: 'src/camera.py', line: 1, quote: 'print("frame")', note: 'Here a photo is taken.' }];
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(pointed));
  await until('the line is found again', () => c.snapshot().proof.blocks.camera && c.snapshot().proof.blocks.camera[0].why === '' && c.snapshot().proof.blocks.camera[0].line === 1);

  // Requests from the canvas become feedback.md plus a prompt.
  await c.onMessage({
    type: 'setItems',
    items: [
      { id: 'a', type: 'prompt', node: 'model', text: 'Use a smaller backbone.', state: 'draft' },
      { id: 'b', type: 'removeNode', node: 'notify', state: 'draft' },
    ],
  });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'pending.json'), 'utf8')).items.length, 2);
  const clip = await vscode.env.clipboard.readText();
  try {
    await c.onMessage({ type: 'send', via: 'clipboard' });
    assert.ok((await vscode.env.clipboard.readText()).includes('.vibecanvas/feedback.md'));
  } finally {
    await vscode.env.clipboard.writeText(clip);
  }
  const feedback = fs.readFileSync(path.join(dir, 'feedback.md'), 'utf8');
  assert.ok(feedback.includes('Use a smaller backbone.') && feedback.includes('Remove block `notify`'));
  assert.ok(c.items.every((i) => i.state === 'sent') && c.awaitingAgent);

  // The agent deletes feedback.md when done; the requests clear.
  fs.unlinkSync(path.join(dir, 'feedback.md'));
  await until('requests cleared', () => c.items.length === 0 && !c.awaitingAgent);
  assert.strictEqual(fs.existsSync(path.join(dir, 'pending.json')), false, 'no requests, no file');

  // Layout is saved, and paths cannot leave the project.
  await c.onMessage({ type: 'saveLayout', layout: {} });
  assert.strictEqual(fs.existsSync(path.join(dir, 'layout.json')), false, 'nothing dragged, no file');
  await c.onMessage({ type: 'saveLayout', layout: { camera: { x: 1, y: 2 } } });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')), { arrangement: 2, positions: { camera: { x: 1, y: 2 } } });
  assert.strictEqual(c.resolveInRoot('../../etc/passwd'), null);
  assert.strictEqual(c.resolveInRoot('/etc/passwd'), null);

  // Agent connection, with a stand-in program that records what it is started with and what is typed to it.
  // Asked to size up a task (-p), it answers "simple" for renames and "complex" for everything else.
  const log = path.join(path.dirname(root), 'agent.log');
  const fake = path.join(path.dirname(root), 'fake-claude');
  fs.writeFileSync(
    fake,
    `#!/bin/sh
# Started with the highest effort it behaves like a Claude Code from before effort could be set.
case "$*" in *"--effort max"*) echo "error: unknown option '--effort'" >&2; exit 1 ;; esac
# Asked for a model that does not exist, it answers as Claude Code does: an error in place of a result, and no work.
case "$*" in *"--model nosuchmodel"*)
  cat > /dev/null
  printf '%s\\n' '{"type":"system","subtype":"init","session_id":"conv-x"}'
  printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"session_id":"conv-x","result":"There\\u0027s an issue with the selected model (nosuchmodel). It may not exist or you may not have access to it. Run --model to pick a different model."}'
  echo '[claude-code:unrecognized_model] {"model":"nosuchmodel","query_source":"sdk"}' >&2
  exit 1 ;;
esac
# Asked to carry on a conversation it no longer has, it says so and does nothing: here in plain words only, as an older Claude Code might.
case "$*" in *"--resume conv-gone"*)
  cat > /dev/null
  printf 'GONE:%s\\n' "$*" >> '${log}'
  echo 'No conversation found with session ID: conv-gone' >&2
  exit 1 ;;
esac
# The same, the way Claude Code 2.1 says it (seen with the real one): one result with no answer, its reason in a list,
# and the name of the conversation it was asked for, as if it had taken the task; the same words on standard error.
case "$*" in *"--resume conv-lost"*)
  cat > /dev/null
  printf 'LOST:%s\\n' "$*" >> '${log}'
  printf '%s\\n' '{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"conv-lost","errors":["No conversation found with session ID: conv-lost"]}'
  echo 'No conversation found with session ID: conv-lost' >&2
  exit 1 ;;
esac
# One that has outgrown the model fails before anything is done, every time it is tried.
case "$*" in *"--resume conv-long"*)
  cat > /dev/null
  printf 'LONG:%s\\n' "$*" >> '${log}'
  printf '%s\\n' '{"type":"system","subtype":"init","session_id":"conv-long"}'
  printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"session_id":"conv-long","result":"API Error: 400 prompt is too long: 250000 tokens > 200000 maximum"}'
  exit 1 ;;
esac
# And one that fails for a reason that has nothing to do with the conversation.
case "$*" in *"--resume conv-limit"*)
  cat > /dev/null
  printf 'LIMIT:%s\\n' "$*" >> '${log}'
  printf '%s\\n' '{"type":"system","subtype":"init","session_id":"conv-limit"}'
  printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"session_id":"conv-limit","result":"You have reached your usage limit. It resets at 3pm."}'
  exit 1 ;;
esac
case "$*" in *--output-format*)
  prompt=$(cat)
  printf 'BG:%s|%s\\n' "$*" "$prompt" >> '${log}'
  # What it is asked to do now, without what it is told of the chat so far: words from an earlier request are not this task's.
  task=\${prompt##*Now the task itself.}
  # A task that cannot be done whatever conversation it is in.
  case "$task" in *"cannot be done"*)
    echo '{"type":"system","subtype":"init","session_id":"conv-2"}'
    echo '{"type":"result","subtype":"success","is_error":true,"session_id":"conv-2","result":"API Error: 529 Overloaded"}'
    exit 1 ;;
  esac
  # A task it is slow to take: nothing is said for a while, not even which conversation it is.
  case "$task" in *"slow to start"*) sleep 30 ;; esac
  echo '{"type":"system","subtype":"init","session_id":"conv-1"}'
  echo 'not json'
  echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"'"$PWD"'/src/camera.py"}}]}}'
  case "$task" in *slow*) sleep 30 ;; esac
  echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"pytest"}}]}}'
  echo '{"type":"result","subtype":"success","is_error":false,"session_id":"conv-1","result":"All done.","permission_denials":[{"tool_name":"Bash","tool_input":{"command":"pytest"}}]}'
  exit 0 ;;
esac
if [ "$1" = "-p" ]; then
  for last; do :; done
  printf 'CLASSIFY:%s\\n' "$*" >> '${log}'
  case "$last" in *[Rr]ename*) echo simple ;; *) echo complex ;; esac
  exit 0
fi
printf 'ARGS:%s\\n' "$*" >> '${log}'
# Like Claude Code, it takes what is typed a key at a time: a long request is not cut off at the terminal's line limit of 1024 letters.
stty -icanon 2>/dev/null
while IFS= read -r line; do printf 'LINE:%s\\n' "$line" >> '${log}'; done
`,
    { mode: 0o755 }
  );
  await vscode.workspace.getConfiguration('vibecanvas').update('claudePath', fake, vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration('vibecanvas').update('codexPath', '/nonexistent/codex', vscode.ConfigurationTarget.Global);
  await c.agents.detect();
  assert.deepStrictEqual(c.snapshot().agents, [{ id: 'claude', label: 'Claude Code' }]);
  assert.strictEqual(c.snapshot().agent, 'claude');
  assert.strictEqual(c.snapshot().agentRunning, false);
  assert.strictEqual(c.snapshot().settings.model, 'auto');
  assert.ok(c.snapshot().sourceCount >= 2);
  const logged = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  const terminals = () => vscode.window.terminals.map((t) => t.name).filter((n) => n.startsWith('VibeCanvas')).sort();

  // A file written after the map was last brought up to date counts as changed, until Update map has looked.
  const ago = (seconds) => new Date(Date.now() - seconds * 1000);
  fs.utimesSync(path.join(dir, 'graph.json'), ago(60), ago(60));
  fs.writeFileSync(path.join(root, 'src', 'visits.py'), 'visits = []\n');
  fs.utimesSync(path.join(root, 'src', 'visits.py'), ago(30), ago(30));
  await until('a file written after the map counts as changed', () => c.behind.has('src/visits.py'));

  // Background by default: the task runs without a terminal and reports its progress to the canvas.
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('background task finished', () => c.snapshot().activity && !c.snapshot().activity.running);
  assert.match(logged(), /BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas.*back in step/);
  const { startedAt, tookMs, ...firstActivity } = c.snapshot().activity;
  assert.ok(startedAt <= Date.now() && tookMs >= 0 && tookMs < 60000, 'the card can say how long the task took');
  assert.deepStrictEqual(firstActivity, {
    agent: 'claude', title: 'Update the map', model: 'sonnet', running: false, steps: ['Read src/camera.py', 'Command: pytest'],
    reply: 'All done.', error: '', denied: ['pytest'], canContinue: true,
  });
  assert.deepStrictEqual(terminals(), [], 'no terminal was opened');
  // The task had the guide written, and a list that keeps the canvas's working files out of git. Nothing else.
  const READ = `This project uses VibeCanvas. Read .vibecanvas/AGENT_GUIDE.md first, unless you read its edition ${/\(edition ([0-9a-f]{8})\)/.exec(fs.readFileSync(path.join(dir, 'AGENT_GUIDE.md'), 'utf8'))[1]} earlier in this conversation and still have it in front of you.`;
  assert.ok(logged().includes(`|${READ} Then bring the map in .vibecanvas/ back in step with the code.`), 'the agent need not read the guide again in a conversation that has it');
  assert.ok(logged().includes('- Code changed since the map was last brought up to date:\n  - in "Camera at the door" (id "camera"): src/camera.py\n'), 'Update map starts from the files that changed');
  assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /\nAGENT_GUIDE\.md\n[\s\S]*\npending\.json\n/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /^graph\.json$|^inside|^layout\.json$/m, 'the map itself can be kept with the project');
  assert.strictEqual(fs.existsSync(path.join(root, 'CLAUDE.md')), false);
  assert.strictEqual(fs.existsSync(path.join(root, '.claude')), false);
  // After Update map the map accounts for what was there when it began; a file written later still counts as changed.
  await until('in step as of the task', () => !c.behind.has('src/visits.py'));
  assert.ok(c.behind.has('src/camera.py'), 'written after the task began');

  // What was asked and what was answered is kept: the first request of this project's chat. It is kept outside the project folder.
  const chatFile = path.join(c.context.storageUri.fsPath, 'chat.json');
  const onDisk = async () => {
    await c.agents.saved;
    return JSON.parse(fs.readFileSync(chatFile, 'utf8'));
  };
  /** What a model is told first of the part of the chat it took no part in, when there is such a part. */
  const TOLD = '(?:Before the task, for your information\\.[\\s\\S]*?\\n\\nNow the task itself\\.\\n\\n)?';
  assert.strictEqual(c.agents.chat.turns.length, 1);
  assert.deepStrictEqual({ ...c.agents.chat.turns[0], tookMs: 0 }, {
    id: 1, chat: 1, at: startedAt, title: 'Update the map', model: 'sonnet', reply: 'All done.', error: '',
    steps: ['Read src/camera.py', 'Command: pytest'], denied: ['pytest'], tookMs: 0,
  });
  assert.strictEqual(c.agents.chat.fresh, false);
  assert.ok(path.relative(root, chatFile).startsWith('..'), 'not in the project folder');
  assert.deepStrictEqual(await onDisk(), { version: 1, next: 2, chat: 1, held: { sonnet: { id: 'conv-1', seen: 1 } }, shelved: {}, turns: c.agents.chat.turns });
  assert.deepStrictEqual([c.agents.chat.chat, c.agents.chat.chats], [1, [{ id: 1, title: 'Update the map', at: startedAt, count: 1 }]], 'and it is the one chat there is to choose');
  assert.ok(!JSON.stringify(c.snapshot()).includes('"turns":'), 'the chat is no part of the state a shared copy is made from');

  // A project's map introduces itself once: after the first walk-through the canvas does not start another.
  // (The canvas that is open in this test has usually walked through the map already and said so itself.)
  await c.onMessage({ type: 'introduced' });
  assert.strictEqual(c.snapshot().introduce, false);

  // The side panel's Map This Project button takes the same route: background, no terminal.
  c.agents.dismiss();
  await vscode.commands.executeCommand('vibecanvas.mapProject');
  await until('map task finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Map this project' && !c.snapshot().activity.running);
  // It goes to another model, which has a conversation of its own with Claude Code: it is first told what was said without it.
  assert.match(logged(), /BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model opus --tools Read,Glob,Grep,Write,Edit\|Before the task, for your information\. This task is part of a chat the user is having with you[^\n]*\n\n<earlier_in_this_chat>\n<request>\n<user_asked>\nUpdate the map\n<\/user_asked>\n<answer>\nAll done\.\n<\/answer>\n<\/request>\n<\/earlier_in_this_chat>\n\n[^\n]*Do not do it again[^\n]*\n\nNow the task itself\.\n\nThis project uses VibeCanvas.*map this existing project/);
  assert.deepStrictEqual(terminals(), [], 'mapping opened no terminal');
  assert.deepStrictEqual(c.agents.chat.turns.map((t) => [t.id, t.title, t.model]), [[1, 'Update the map', 'sonnet'], [2, 'Map this project', 'opus']]);
  assert.deepStrictEqual((await onDisk()).held, { sonnet: { id: 'conv-1', seen: 1 }, opus: { id: 'conv-1', seen: 2 } }, 'each model has its own conversation, and the canvas knows how far each one has heard');

  // Adding something new: the agent is asked where it fits, and may not touch code. Its suggestion is shown, then dropped.
  c.agents.dismiss();
  await c.onMessage({ type: 'propose', text: 'Keep a diary of the door', inside: null });
  await until('suggestion task finished', () => c.snapshot().activity && /^Suggest where it fits: Keep a diary/.test(c.snapshot().activity.title) && !c.snapshot().activity.running);
  assert.match(logged(), /--tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas[\s\S]*BEFORE anything is built[\s\S]*proposal\.json[\s\S]*Keep a diary of the door/);
  // Suggesting where something fits is planning: it goes to the best model, in the conversation that drew the map.
  assert.match(logged(), /--model opus --resume conv-1 --tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas[^\n]*BEFORE anything is built/);
  assert.strictEqual(c.snapshot().lastChange, null, 'a suggestion is not a change to undo');
  // The chat keeps the user's own words, and what they asked to be done with them.
  assert.deepStrictEqual([c.agents.chat.turns[2].title, c.agents.chat.turns[2].kind, c.agents.chat.turns[2].words], ['Suggest where it fits: Keep a diary of the door', 'Suggest where it fits', 'Keep a diary of the door']);
  assert.deepStrictEqual([c.snapshot().activity.kind, c.snapshot().activity.words], ['Suggest where it fits', 'Keep a diary of the door']);
  const known = c.snapshot().graph.nodes[0].id;
  fs.writeFileSync(path.join(dir, 'proposal.json'), JSON.stringify({ ask: 'Keep a diary of the door', summary: 'It fits at the end.', nodes: [{ id: 'diary', label: 'Door diary' }], edges: [{ from: known, to: 'diary', label: 'each visit' }, { from: 'diary', to: 'nowhere' }] }));
  await until('suggestion shown', () => c.snapshot().proposal);
  assert.deepStrictEqual(c.snapshot().proposal.edges, [{ from: known, to: 'diary', label: 'each visit' }]);
  assert.strictEqual(c.snapshot().graph.nodes.some((n) => n.id === 'diary'), false, 'the map itself is untouched');
  await c.onMessage({ type: 'proposalDiscard' });
  assert.strictEqual(c.snapshot().proposal, null);
  assert.strictEqual(fs.existsSync(path.join(dir, 'proposal.json')), false);

  // Asked from inside a block, the agent is told which one, and to place the new part as deep as it belongs.
  assert.doesNotMatch(logged(), /was looking inside/);
  const inner = c.snapshot().graph.nodes.find((n) => n.id === 'model');
  c.agents.dismiss();
  await c.onMessage({ type: 'propose', text: 'Skip blurry photos', inside: 'model' });
  await until('inner suggestion task finished', () => c.snapshot().activity && /^Suggest where it fits: Skip blurry/.test(c.snapshot().activity.title) && !c.snapshot().activity.running);
  assert.ok(logged().includes(`was looking inside the block "${inner.label}" (id "model")`), 'the open block is passed on');
  assert.match(logged(), /most specific level[\s\S]*Skip blurry photos/);

  // ---- a sketch: blocks drawn by hand are planned first, and never built as drawn ----
  c.agents.dismiss();
  await c.onMessage({ type: 'setItems', items: [
    { id: 's1', type: 'addNode', tempId: 'new-log', label: 'Event log', summary: 'Records every decision.', parent: null, state: 'draft' },
    { id: 's2', type: 'addNode', tempId: 'new-sum', label: 'Weekly summary', summary: '', parent: null, state: 'draft' },
    { id: 's3', type: 'addEdge', from: 'decide', to: 'new-log', label: '', state: 'draft' },
    { id: 's4', type: 'removeNode', node: 'door', state: 'draft' },
  ] });
  const beforePlan = logged();
  await c.onMessage({ type: 'plan', text: 'Keep it small', inside: null });
  await until('plan task finished', () => c.snapshot().activity && /^Plan from your sketch: Keep it small/.test(c.snapshot().activity.title) && !c.snapshot().activity.running);
  const planLog = logged().slice(beforePlan.length);
  assert.match(planLog, /--model opus --resume conv-1 --tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas[^\n]*sketched the addition[^\n]*SEE A PLAN[^\n]*Do not write or change any code/, 'planning reads and writes the plan only, on the best model');
  assert.match(planLog, /1\. "Event log", at the top level\. They wrote: Records every decision\.\n2\. "Weekly summary", at the top level/);
  assert.match(planLog, /\(existing block, id "decide"\) → block 1 "Event log"[\s\S]*- Remove "[^"]+" \(existing block, id "door"\)[\s\S]*What the user wrote with it:\nKeep it small/);
  assert.strictEqual(c.snapshot().lastChange, null, 'a plan is not a change to undo');
  assert.deepStrictEqual(c.snapshot().items.map((i) => i.state), ['planned', 'planned', 'planned', 'draft'], 'the sketch is handed over; the other request waits');
  assert.strictEqual(fs.existsSync(path.join(dir, 'feedback.md')), false, 'nothing was sent to be built');
  // The plan arrives and is shown. Dropping it gives the sketch back.
  const thePlan = JSON.stringify({ ask: 'An event log and a weekly summary', summary: 'Kept both.', nodes: [{ id: 'event-log', label: 'Event log' }, { id: 'weekly-summary', label: 'Weekly summary' }], edges: [{ from: 'decide', to: 'event-log', label: 'what was decided', main: true }] });
  fs.writeFileSync(path.join(dir, 'proposal.json'), thePlan);
  await until('plan shown', () => c.snapshot().proposal);
  assert.deepStrictEqual(c.snapshot().proposal.edges, [{ from: 'decide', to: 'event-log', label: 'what was decided', main: true }]);
  await c.onMessage({ type: 'proposalDiscard' });
  assert.strictEqual(c.snapshot().proposal, null);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'pending.json'), 'utf8')).items.map((i) => i.state), ['draft', 'draft', 'draft', 'draft'], 'the sketch is the user’s to change again');
  // Planned again and agreed to: the plan is built, the sketch has served, and the other change is made with it.
  c.agents.dismiss();
  await c.onMessage({ type: 'plan', text: '', inside: null });
  await until('second plan task finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Plan from your sketch' && !c.snapshot().activity.running);
  fs.writeFileSync(path.join(dir, 'proposal.json'), thePlan);
  await until('plan shown again', () => c.snapshot().proposal);
  c.agents.dismiss();
  const beforeBuild = logged();
  await c.onMessage({ type: 'proposalAccept' });
  await until('build of the plan finished', () => c.snapshot().activity && /^Build: An event log/.test(c.snapshot().activity.title) && !c.snapshot().activity.running);
  assert.match(logged().slice(beforeBuild.length), /approved the plan in \.vibecanvas\/proposal\.json[^\n]*also marked other changes on the canvas, written in \.vibecanvas\/feedback\.md/);
  assert.deepStrictEqual(c.snapshot().items.map((i) => [i.type, i.state]), [['removeNode', 'sent']]);
  const along = fs.readFileSync(path.join(dir, 'feedback.md'), 'utf8');
  assert.ok(along.includes('Remove block `door`') && !along.includes('Event log'), 'the request rides along; the sketch itself is not sent, its plan is');
  await c.onMessage({ type: 'clearSent' });
  fs.rmSync(path.join(dir, 'proposal.json'));
  await until('plan cleared', () => !c.snapshot().proposal && c.snapshot().items.length === 0);
  // Words alone, about a system that has a map, are a question of where the new part fits.
  c.agents.dismiss();
  await c.onMessage({ type: 'plan', text: 'Count the visits', inside: null });
  await until('words became a suggestion task', () => c.snapshot().activity && /^Suggest where it fits: Count the visits/.test(c.snapshot().activity.title) && !c.snapshot().activity.running);

  // Planning can be given a stronger model of its own, and then only planning uses it, in a conversation of its own.
  await c.onMessage({ type: 'setSetting', key: 'planModel', value: 'fable; rm -rf' });
  assert.strictEqual(c.snapshot().settings.planModel, '', 'a value that is not a model name is not saved');
  await c.onMessage({ type: 'setSetting', key: 'planModel', value: 'fable' });
  await until('planning model saved', () => c.snapshot().settings.planModel === 'fable');
  assert.strictEqual(c.agents.model('claude', 'plan'), 'fable');
  assert.strictEqual(c.agents.model('claude', 'best'), 'opus');
  c.agents.dismiss();
  const beforeFable = logged();
  await c.onMessage({ type: 'propose', text: 'Count the visits by day', inside: null });
  await until('suggestion on the planning model finished', () => c.snapshot().activity && /^Suggest where it fits: Count the visits by day/.test(c.snapshot().activity.title) && !c.snapshot().activity.running);
  assert.match(logged().slice(beforeFable.length), /--model fable --tools Read,Glob,Grep,Write,Edit\|/);
  assert.strictEqual(c.snapshot().activity.model, 'fable');
  await c.onMessage({ type: 'setSetting', key: 'planModel', value: '' });
  await until('planning model cleared', () => c.snapshot().settings.planModel === '');
  assert.strictEqual(c.agents.model('claude', 'plan'), 'opus', 'with none named, planning is left to the best model');

  // Effort: left alone, nothing is said about it and Claude Code keeps its own. Once the user picks
  // a level it goes with each task, for that task only, and the task's card says so.
  assert.ok(!logged().includes('--effort'), 'no effort is passed until one is chosen');
  assert.strictEqual(c.snapshot().settings.effort, 'auto');
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'high; rm -rf' });
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'ultracode' });
  assert.strictEqual(c.snapshot().settings.effort, 'auto', 'a value that is not one of the levels is not saved');
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'high' });
  await until('effort saved', () => c.snapshot().settings.effort === 'high');
  assert.strictEqual(vscode.workspace.getConfiguration('vibecanvas').get('effort'), 'high', 'saved as a VS Code setting');
  c.agents.dismiss();
  const beforeEffort = logged();
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('map update at high effort finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Update the map' && !c.snapshot().activity.running);
  assert.match(logged().slice(beforeEffort.length), /^BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --effort high --resume conv-1 --tools Read,Glob,Grep,Write,Edit\|/, 'the effort goes with the task, in the conversation that model already had');
  assert.strictEqual(c.snapshot().activity.effort, 'high');
  // A Claude Code too old to know about effort refuses to start; the card says what to do about it.
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'max' });
  await until('highest effort saved', () => c.snapshot().settings.effort === 'max');
  c.agents.dismiss();
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('refused by the old Claude Code', () => c.snapshot().activity && c.snapshot().activity.error && !c.snapshot().activity.running);
  assert.strictEqual(c.snapshot().activity.error, 'This version of Claude Code has no effort setting. Update Claude Code, or set Effort back to Default in the bar below the map.');
  c.agents.dismiss();
  // A level typed by hand into the settings file that is not one of the levels is ignored rather than passed on.
  await vscode.workspace.getConfiguration('vibecanvas').update('effort', '--dangerously-skip-permissions', vscode.ConfigurationTarget.Global);
  assert.strictEqual(c.agents.effort('claude', 'opus'), '');
  assert.strictEqual(c.snapshot().settings.effort, 'auto');
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'auto' });
  await until('effort left to Claude Code again', () => vscode.workspace.getConfiguration('vibecanvas').get('effort') === 'auto');
  assert.strictEqual(c.agents.effort('claude', 'opus'), '');

  // A family name typed with a slip in it (in the settings file, or in the boxes an earlier version
  // had) is read as the family that was meant. A full model name is left exactly as it is.
  const saved = vscode.workspace.getConfiguration('vibecanvas');
  const everywhere = vscode.ConfigurationTarget.Global;
  await saved.update('claude.bestModel', 'fabel', everywhere);
  assert.strictEqual(c.agents.model('claude', 'best'), 'fable');
  assert.strictEqual(c.snapshot().settings.bestModel, 'fable', 'the Agent panel shows the model that will really be used');
  await saved.update('claude.planModel', 'Sonet', everywhere);
  assert.strictEqual(c.agents.model('claude', 'plan'), 'sonnet');
  await saved.update('claude.bestModel', 'claude-opus-5-5', everywhere);
  assert.strictEqual(c.agents.model('claude', 'best'), 'claude-opus-5-5');
  await saved.update('claude.bestModel', undefined, everywhere);
  await saved.update('claude.planModel', undefined, everywhere);
  await saved.update('model', 'fabel', everywhere);
  assert.strictEqual(c.snapshot().settings.model, 'fable');
  c.agents.dismiss();
  const beforeSlip = logged();
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('map update on the model that was meant', () => c.snapshot().activity && c.snapshot().activity.title === 'Update the map' && !c.snapshot().activity.running);
  assert.match(logged().slice(beforeSlip.length), /^BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model fable --resume conv-1 --tools Read,Glob,Grep,Write,Edit\|/, 'Claude Code is given the name it knows');
  assert.strictEqual(c.snapshot().activity.model, 'fable');
  assert.strictEqual(c.snapshot().activity.error, '');

  // A model Claude Code does not know, or the plan does not include: the card says so in plain words
  // and where to change it, in place of Claude Code's own advice to "run --model".
  await saved.update('model', 'nosuchmodel', everywhere);
  assert.strictEqual(c.snapshot().settings.model, 'nosuchmodel');
  c.agents.dismiss();
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('refused model reported', () => c.snapshot().activity && c.snapshot().activity.error && !c.snapshot().activity.running);
  assert.strictEqual(c.snapshot().activity.error, 'Claude Code cannot use the model "nosuchmodel": there may be no model of that name, or your plan may not include it. Pick another model in the bar below the map.');
  await saved.update('model', undefined, everywhere);
  assert.strictEqual(c.snapshot().settings.model, 'auto');
  c.agents.dismiss();

  // Check: the agent tries the system inside its sandbox, then says how each block did.
  c.agents.dismiss();
  const SANDBOX = '--settings {"sandbox":{"enabled":true,"autoAllowBashIfSandboxed":true,"allowUnsandboxedCommands":false}}';
  await c.onMessage({ type: 'runAgent', task: 'check' });
  await until('check finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Check that it works' && !c.snapshot().activity.running);
  const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(logged(), new RegExp(quoted(`--model sonnet --resume conv-1 ${SANDBOX}|`) + TOLD + quoted(`${READ} Then check this system`)), 'the check runs in the sandbox');
  assert.deepStrictEqual(c.snapshot().activity.denied, [], 'a refusal inside the sandbox is not reported as unfinished work');
  assert.strictEqual(c.snapshot().checks, null);
  fs.writeFileSync(path.join(dir, 'checks.json'), JSON.stringify({
    summary: 'Mostly works.',
    blocks: [{ id: 'camera', result: 'works', note: 'Took a photo.' }, { id: 'audit', result: 'broken', note: 'Nothing was written down.' }, { id: 'nowhere', result: 'works' }, { id: 'door', result: 'maybe' }],
    connections: [{ from: 'decide', to: 'audit', note: 'Nothing sends the decision on.' }, { from: 'audit', to: 'decide' }],
  }));
  await until('check results shown', () => c.snapshot().checks);
  assert.deepStrictEqual(c.snapshot().checks, {
    summary: 'Mostly works.',
    // The camera's code is newer than the check, so its result no longer counts.
    blocks: [{ id: 'camera', result: 'works', note: 'Took a photo.', stale: true }, { id: 'audit', result: 'broken', note: 'Nothing was written down.', stale: false }, { id: 'door', result: 'untried', note: '', stale: false }],
    doubts: [{ from: 'decide', to: 'audit', note: 'Nothing sends the decision on.' }],
  });
  fs.rmSync(path.join(dir, 'checks.json'));
  await until('check results gone', () => !c.snapshot().checks);

  // ---- a real example: the agent follows one case through the code, and the canvas plays what it wrote down ----
  c.agents.dismiss();
  const beforeTrace = logged();
  await c.onMessage({ type: 'runAgent', task: 'trace', text: 'a photo of the dog' });
  await until('example task finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Show a real example' && !c.snapshot().activity.running);
  const traceLog = logged().slice(beforeTrace.length);
  // The user waits for it, so it goes to the quicker model; like a check it may run things, inside the sandbox.
  assert.ok(traceLog.includes(`--model sonnet --resume conv-1 ${SANDBOX}|${READ} Then show the user one real example passing through this system, following .vibecanvas/EXAMPLE_GUIDE.md from start to finish. Do not change any code and do not change the map.`), traceLog);
  assert.ok(traceLog.includes('The example the user asked for:\na photo of the dog'), 'the case the user named is passed on');
  assert.ok(fs.readFileSync(path.join(dir, 'EXAMPLE_GUIDE.md'), 'utf8').startsWith('# VibeCanvas: showing a real example'), 'its instructions are written beside the guide');
  assert.ok(fs.readFileSync(path.join(dir, 'AGENT_GUIDE.md'), 'utf8').includes('.vibecanvas/EXAMPLE_GUIDE.md'), 'and the guide points to them');
  assert.strictEqual(c.snapshot().trace, null, 'no example until the agent has written one');
  // Asked for with no case named, the agent is told to pick a typical one.
  c.agents.dismiss();
  const beforeTypical = logged();
  await c.onMessage({ type: 'runAgent', task: 'trace' });
  await until('second example task finished', () => c.snapshot().activity && !c.snapshot().activity.running && logged() !== beforeTypical);
  assert.ok(logged().slice(beforeTypical.length).includes('The user named no particular example: pick the most typical one.'));

  // What the agent wrote down is read leniently, and of its pictures only those really inside the example's own folder are shown.
  const exampleDir = path.join(dir, 'example');
  fs.mkdirSync(exampleDir, { recursive: true });
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(exampleDir, '1-photo.png'), dot);
  fs.writeFileSync(path.join(exampleDir, 'empty.png'), '');
  fs.writeFileSync(path.join(root, 'src', 'elsewhere.png'), dot);
  fs.writeFileSync(path.join(path.dirname(root), 'private.png'), dot);
  fs.symlinkSync(path.join(path.dirname(root), 'private.png'), path.join(exampleDir, 'link.png'));
  const steps = [
    { at: 'camera', says: 'The camera takes this photo.', shows: { image: '.vibecanvas/example/1-photo.png' }, ran: true },
    { at: 'crop', says: 'A picture kept somewhere else in the project.', shows: { image: 'src/elsewhere.png' }, ran: true },
    { at: 'normalise', says: 'A link that leads out of the project.', shows: { image: '.vibecanvas/example/link.png' }, ran: true },
    { at: 'backbone', says: 'An empty file.', shows: { image: '.vibecanvas/example/empty.png' }, ran: false },
    { at: 'head', says: 'A picture that is not there.', shows: { image: '.vibecanvas/example/gone.png', text: 'dog' }, ran: 'yes' },
    { at: 'nowhere', says: 'A block the map does not have.' },
    { at: 'door', says: 'The door stays shut.', shows: { bars: [['dog', 0.96, '96%'], ['cat', 0.04]] }, ran: true },
  ];
  // First an example that only passes through blocks with no code: nothing can have changed under it.
  fs.writeFileSync(path.join(dir, 'example.json'), JSON.stringify({ title: 'The door alone', steps: steps.slice(-1) }));
  await until('example shown', () => c.snapshot().trace && c.snapshot().trace.stale === false);
  assert.deepStrictEqual(c.snapshot().trace, { title: 'The door alone', steps: [{ at: 'door', says: 'The door stays shut.', shows: { bars: [{ label: 'dog', value: 0.96, shown: '96%' }, { label: 'cat', value: 0.04, shown: '0.04' }] }, ran: true, problem: '' }], stale: false, made: Math.round(fs.statSync(path.join(dir, 'example.json')).mtimeMs) });
  fs.writeFileSync(path.join(dir, 'example.json'), JSON.stringify({ title: 'A photo of the dog', steps }));
  await until('the whole example shown', () => c.snapshot().trace && c.snapshot().trace.steps.length === 6);
  const followed = c.snapshot().trace;
  // The canvas is told when it was written, so that one made again counts as new even if it reads the same.
  assert.strictEqual(followed.made, Math.round(fs.statSync(path.join(dir, 'example.json')).mtimeMs));
  assert.deepStrictEqual(followed.steps.map((s) => [s.at, s.ran]), [['camera', true], ['crop', true], ['normalise', true], ['backbone', false], ['head', false], ['door', true]]);
  const pictureAt = followed.steps[0].shows.src;
  assert.ok(typeof pictureAt === 'string' && pictureAt.includes('vscode-resource') && /\/\.vibecanvas\/example\/1-photo\.png\?v(=|%3D)\d+$/.test(pictureAt), 'the picture has an address the canvas can load: ' + pictureAt);
  assert.deepStrictEqual(followed.steps.slice(1, 5).map((s) => s.shows.src), [undefined, undefined, undefined, undefined], 'a picture elsewhere in the project, a link that leads out, an empty file and a missing one are not shown');
  assert.deepStrictEqual(followed.steps[4].shows, { image: '.vibecanvas/example/gone.png', text: 'dog' }, 'what else the step shows is kept');
  // The camera's code is newer than the example, so the example is an old one.
  await until('the example is seen to be old', () => c.snapshot().trace.stale === true);
  // The canvas may load from the project nothing but that folder.
  const roots = c.panel.webview.options.localResourceRoots.map((u) => u.fsPath);
  assert.deepStrictEqual(roots.slice(1), [exampleDir]);
  assert.ok(roots[0].endsWith('dist') && roots.length === 2);
  // Tried for real: a panel with the same permissions loads the picture, and cannot load one from elsewhere in the project.
  // This is what caught the address being built from where the file really is: a test folder under /var is
  // really under /private/var, which VS Code does not count as inside the folder it was told to allow.
  // (A panel in a window that is not in front may never load; then this is reported, not failed.)
  const probe = vscode.window.createWebviewPanel('vibecanvas.probe', 'Probe', { viewColumn: vscode.ViewColumn.Active, preserveFocus: true }, { enableScripts: true, localResourceRoots: c.panel.webview.options.localResourceRoots });
  // The probe's rule for pictures is the canvas's own, word for word.
  assert.ok(c.panel.webview.html.includes(`img-src ${c.panel.webview.cspSource} data:;`), 'the canvas allows pictures from its own folders only');
  const answers = {};
  probe.webview.onDidReceiveMessage((m) => { answers[m.id] = m; });
  const elsewhere = probe.webview.asWebviewUri(vscode.Uri.file(path.join(root, 'src', 'elsewhere.png'))).toString();
  probe.webview.html = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${probe.webview.cspSource} data:; script-src 'nonce-probe'"></head><body>
<script nonce="probe">const api = acquireVsCodeApi(); for (const [id, src] of ${JSON.stringify([['shown', pictureAt], ['refused', elsewhere]])}) { const i = new Image(); i.onload = () => api.postMessage({ id, ok: true, width: i.naturalWidth }); i.onerror = () => api.postMessage({ id, ok: false }); i.src = src; }</script></body></html>`;
  await until('the probe answered', () => answers.shown && answers.refused, 12000).catch(() => {});
  if (answers.shown && answers.refused) {
    assert.deepStrictEqual(answers.shown, { id: 'shown', ok: true, width: 1 }, 'the example\'s picture loads in a real panel');
    assert.deepStrictEqual(answers.refused, { id: 'refused', ok: false }, 'a picture outside the example\'s folder does not');
    console.log('EXAMPLE PICTURE LOADED IN A PANEL: yes');
  } else {
    console.log('EXAMPLE PICTURE LOADED IN A PANEL: no (the panel gave no answer; the test window was probably not in front)');
  }
  probe.dispose();
  // The folder itself may not be a link to somewhere else: then none of its pictures is shown.
  const elsewhereDir = path.join(path.dirname(root), 'pictures-elsewhere');
  fs.mkdirSync(elsewhereDir, { recursive: true });
  fs.writeFileSync(path.join(elsewhereDir, '1-photo.png'), dot);
  fs.renameSync(exampleDir, exampleDir + '-kept');
  fs.symlinkSync(elsewhereDir, exampleDir);
  fs.writeFileSync(path.join(dir, 'example.json'), JSON.stringify({ title: 'Through a linked folder', steps }));
  await until('the linked folder is judged', () => c.snapshot().trace && c.snapshot().trace.title === 'Through a linked folder');
  assert.deepStrictEqual(c.snapshot().trace.steps.map((s) => s.shows.src), [undefined, undefined, undefined, undefined, undefined, undefined], 'pictures reached through a linked folder are not shown');
  fs.unlinkSync(exampleDir);
  fs.renameSync(exampleDir + '-kept', exampleDir);
  fs.writeFileSync(path.join(dir, 'example.json'), JSON.stringify({ title: 'A photo of the dog', steps }));
  await until('the real folder is back', () => c.snapshot().trace && c.snapshot().trace.title === 'A photo of the dog' && c.snapshot().trace.steps[0].shows.src);

  // The user can keep the agent from running anything: then the task starts without the sandbox and refusals are reported.
  await c.onMessage({ type: 'setSetting', key: 'letAgentTry', value: 'maybe' });
  assert.strictEqual(c.snapshot().settings.letAgentTry, 'yes');
  await c.onMessage({ type: 'setSetting', key: 'letAgentTry', value: 'no' });
  await until('setting saved', () => c.snapshot().settings.letAgentTry === 'no');
  c.agents.dismiss();
  const beforeCheck = logged();
  await c.onMessage({ type: 'runAgent', task: 'check' });
  await until('second check finished', () => c.snapshot().activity && !c.snapshot().activity.running && logged() !== beforeCheck);
  assert.ok(!logged().slice(beforeCheck.length).includes('--settings'), 'no sandbox when trying is switched off');
  assert.deepStrictEqual(c.snapshot().activity.denied, ['pytest']);
  await c.onMessage({ type: 'setSetting', key: 'letAgentTry', value: 'yes' });
  await until('setting restored', () => c.snapshot().settings.letAgentTry === 'yes');
  c.agents.dismiss();

  // Share: the map is saved as one page with the canvas inside it, without the user's work in progress.
  const copyFile = path.join(path.dirname(root), 'copy.html');
  assert.strictEqual(await c.share(copyFile), copyFile);
  const copyHtml = fs.readFileSync(copyFile, 'utf8');
  assert.ok(copyHtml.startsWith('<!DOCTYPE html>') && copyHtml.includes('window.__VIBECANVAS_SHARED__ = {'), 'the page carries the map');
  assert.ok(copyHtml.includes('"id":"audit"') && copyHtml.includes('"shared":"'));
  assert.ok(copyHtml.includes('"agents":[]') && copyHtml.includes('"activity":null') && copyHtml.includes('"unmapped":[]'));
  assert.ok(copyHtml.length > 300000, 'the canvas itself is inside the page');
  assert.ok(!/<script[^>]+src=|<link[^>]+href=/.test(copyHtml), 'nothing is loaded from elsewhere');
  assert.ok(copyHtml.includes('Here a photo is taken.') && copyHtml.includes('"quote":""'), 'the copy says where the code is, in words');
  assert.ok(!copyHtml.includes('print(\\"frame\\")'), 'and carries none of the code the map quotes');
  assert.ok(c.snapshot().trace && !copyHtml.includes('A photo of the dog') && copyHtml.includes('"trace":null'), 'nor the real example, which is the project\'s own data');
  assert.ok(c.agents.chat.turns.length > 10 && c.agents.chat.turns.every((t) => t.reply === 'All done.' || t.error), 'by now a good deal has been said');
  assert.ok(!copyHtml.includes('All done.') && !copyHtml.includes('"turns":') && !copyHtml.includes('Keep a diary of the door'), 'nor anything of the chat with the agent');
  fs.rmSync(path.join(dir, 'example.json'));
  fs.rmSync(exampleDir, { recursive: true });
  await until('the example is gone', () => !c.snapshot().trace);

  // ---- a large project: the map in layers, and the file list that follows the map ----
  const topBefore = fs.readFileSync(path.join(dir, 'graph.json'), 'utf8');
  const big = path.join(root, 'lib', 'big');
  fs.mkdirSync(path.join(big, 'sub'), { recursive: true });
  for (let i = 0; i < 14; i++) fs.writeFileSync(path.join(big, `part${i}.py`), 'pass\n');
  fs.writeFileSync(path.join(big, 'sub', 'a.py'), 'pass\n');
  fs.writeFileSync(path.join(big, 'sub', 'b.py'), 'pass\n');
  fs.writeFileSync(path.join(big, 'notes.md'), 'notes\n');
  fs.writeFileSync(path.join(root, 'lib', 'other.py'), 'pass\n');
  const top = JSON.parse(topBefore);
  top.nodes.push({ id: 'bigpart', label: 'Big slow part', status: 'built', parent: null, files: ['./lib/big/'] });
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(top));
  await until('the new part and its files are counted', () => c.places.bigpart && c.places.bigpart.files === 16);
  // Where each block's code lives: a folder with its source files counted, or a single file.
  assert.deepStrictEqual(c.snapshot().places.bigpart, { path: 'lib/big', folder: true, files: 16 });
  assert.deepStrictEqual(c.snapshot().places.camera, { path: 'src/camera.py', folder: false, files: 1 });
  assert.ok(c.unmapped.includes('lib/other.py') && !c.unmapped.some((f) => f.startsWith('lib/big/')));
  assert.strictEqual(c.snapshot().unmappedCount, c.unmapped.length);
  assert.strictEqual(c.snapshot().watchLimit, undefined);

  // Clicking a block on the canvas shows its folder in the file list, opened, with the folder itself picked.
  // What the file list has picked can only be read back while it has the keyboard, and it only takes
  // the keyboard while this test window is in front. When it is not, those readings are skipped and said so.
  const clipBefore = await vscode.env.clipboard.readText();
  const cameraFile = path.join(root, 'src', 'camera.py');
  try {
    const picked = async () => {
      await vscode.commands.executeCommand('copyFilePath');
      return vscode.env.clipboard.readText();
    };
    const inFront = () => vscode.window.state.focused;
    let readBack = 0;
    // With no canvas to hand the keyboard back to, it stays in the file list.
    const panel = c.panel;
    c.panel = null;
    await c.onMessage({ type: 'follow', node: 'bigpart' });
    assert.strictEqual(c.shown.path, big);
    if (inFront()) {
      let last = '';
      await until('the folder is picked in the file list', async () => (last = await picked()) === big || !inFront(), 5000).catch((err) => {
        throw new Error(`${err.message}; what was picked instead: ${JSON.stringify(last)}`);
      });
      if (last === big) {
        await vscode.commands.executeCommand('list.focusDown');
        const below = await picked();
        if (inFront()) {
          assert.strictEqual(below, path.join(big, 'sub'), 'the folder is open: the next row down is the first thing inside it');
          readBack++;
        }
      }
    }
    c.panel = panel;

    // With the canvas there, the keyboard goes straight back to it: nothing typed next lands on a file.
    await c.onMessage({ type: 'follow', node: 'camera' });
    assert.strictEqual(c.shown.path, cameraFile);
    assert.ok(c.panel.active, 'the canvas is in front again');
    if (inFront()) {
      const after = await picked();
      if (inFront()) {
        assert.notStrictEqual(after, cameraFile, 'the file list no longer has the keyboard');
        // The file list did move, though: going to it by hand finds the block's file picked.
        await vscode.commands.executeCommand('workbench.files.action.focusFilesExplorer');
        let last = '';
        await until('the file is picked in the file list', async () => (last = await picked()) === cameraFile || !inFront(), 5000);
        if (last === cameraFile) readBack++;
      }
    }
    console.log(readBack === 2 ? 'FILE LIST READ BACK: yes' : `FILE LIST READ BACK: no (the test window was not in front; ${readBack} of 2 readings made)`);
    // A block with no code of its own, or one that is not on the map, moves nothing.
    await c.onMessage({ type: 'follow', node: 'door' });
    await c.onMessage({ type: 'follow', node: 'nowhere' });
    assert.strictEqual(c.shown.path, cameraFile);
    // The user can switch it off.
    await vscode.workspace.getConfiguration('vibecanvas').update('showInFileList', false, vscode.ConfigurationTarget.Global);
    await c.onMessage({ type: 'follow', node: 'bigpart' });
    assert.strictEqual(c.shown.path, cameraFile, 'nothing was shown while it was off');
    await vscode.workspace.getConfiguration('vibecanvas').update('showInFileList', undefined, vscode.ConfigurationTarget.Global);
  } finally {
    await vscode.env.clipboard.writeText(clipBefore);
  }

  // Drawing the inside of one block: a task of its own for the best model, in a conversation of its own.
  c.agents.dismiss();
  await c.beginChange('A change made before the drawing');
  const beforeInside = logged();
  await c.onMessage({ type: 'mapInside', node: 'bigpart' });
  await until('inside task running', () => c.snapshot().activity && c.snapshot().activity.running && c.snapshot().activity.steps.length === 1);
  assert.strictEqual(c.snapshot().activity.title, 'Draw what is inside “Big slow part”');
  assert.strictEqual(c.snapshot().drawing, 'bigpart');
  const insideLog = logged().slice(beforeInside.length);
  assert.ok(
    insideLog.startsWith(`BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model opus --tools Read,Glob,Grep,Write,Edit|${READ} Then draw the inside of one block of the map, and nothing else. Do not change any code.`),
    'it may only read and write the map, and does not carry an earlier conversation along: ' + insideLog.slice(0, 200)
  );
  assert.ok(insideLog.includes('The block is "Big slow part" (id "bigpart"), written in .vibecanvas/graph.json. Its code is in: lib/big. The canvas counted 16 source files there.'));
  assert.ok(insideLog.includes('Write .vibecanvas/inside/bigpart.json'));
  assert.ok(insideLog.includes('lib/big/  16 (14 directly here)\n  lib/big/sub/  2'), 'it is told where the code is');

  // The agent writes the inside to a file of its own; the canvas puts the layers together.
  fs.mkdirSync(path.join(dir, 'inside'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'inside', 'bigpart.json'), JSON.stringify({
    of: 'bigpart',
    nodes: [{ id: 'big-sub', label: 'Sub part', status: 'built', files: ['lib/big/sub'] }, { id: 'big-rest', label: 'The rest', status: 'built', files: ['lib/big'] }],
    edges: [{ from: 'big-sub', to: 'big-rest', label: 'results', main: true }, { from: 'camera', to: 'big-sub', label: 'frames' }],
  }));
  await until('the inside is on the map', () => c.graph.nodes.some((n) => n.id === 'big-rest') && c.places['big-rest'] && c.places['big-rest'].files === 14);
  assert.strictEqual(c.graph.nodes.find((n) => n.id === 'big-sub').parent, 'bigpart');
  assert.deepStrictEqual(c.places['big-sub'], { path: 'lib/big/sub', folder: true, files: 2 });
  assert.strictEqual(c.places.bigpart.files, 16, 'a block holds what the blocks inside it hold');
  assert.ok(c.graph.edges.some((e) => e.from === 'camera' && e.to === 'big-sub'), 'a layer may connect to blocks written elsewhere');
  assert.deepStrictEqual(c.problems, []);
  // Code that changes in one inner part marks that part only, not the part that covers the rest of the same folder.
  fs.utimesSync(path.join(big, 'sub', 'a.py'), later, later);
  await until('the change is seen where it happened', () => c.drift['big-sub'] && c.drift['big-sub'].changed.includes('lib/big/sub'));
  assert.strictEqual(c.drift['big-rest'], undefined);
  assert.strictEqual(c.drift.bigpart, undefined);
  await c.onMessage({ type: 'stopAgent' });
  await until('inside task stopped', () => !c.snapshot().activity.running);
  assert.strictEqual(c.snapshot().drawing, null);
  c.agents.dismiss();

  // ---- the map follows the code: a file opened in VS Code takes the canvas to its block ----
  // Opened the way the file list opens it: wherever VS Code would put it.
  const openInVsCode = (file) => vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
  const shownCode = () => vscode.window.activeTextEditor;
  const toldAbout = async (file) => {
    c.lastOpened = null;
    await openInVsCode(path.join(root, file));
    await until(`the canvas is told about ${file}`, () => c.lastOpened && c.lastOpened.file === file);
    return c.lastOpened.node;
  };
  c.panel.reveal(c.panel.viewColumn, false);
  await until('the canvas is in front and keeps its pane to itself', () => c.panel.active && c.pane && c.pane.column === c.panel.viewColumn);
  // The file goes to the innermost block that covers it, in whichever map file that block is written.
  assert.strictEqual(await toldAbout('lib/big/sub/a.py'), 'big-sub');
  // Its code opens beside the map, not on top of it: the map stays on screen.
  assert.ok(c.panel.visible, 'the map is still on screen');
  assert.strictEqual(shownCode().document.uri.fsPath, path.join(big, 'sub', 'a.py'));
  assert.notStrictEqual(shownCode().viewColumn, c.panel.viewColumn, 'the code is in a pane of its own');
  const codeColumn = shownCode().viewColumn;
  assert.strictEqual(await toldAbout('lib/big/part3.py'), 'big-rest');
  assert.strictEqual(shownCode().viewColumn, codeColumn, 'the next file takes the place of the first');
  assert.strictEqual(await toldAbout('src/camera.py'), 'camera');
  // A file no block covers is said to be on no block.
  assert.strictEqual(await toldAbout('lib/other.py'), null);
  assert.ok(c.panel.visible);
  // Going back to the map and opening the same file again counts: the map goes to its block again.
  c.panel.reveal(c.panel.viewColumn, false);
  await until('the canvas is in front again', () => c.panel.active);
  assert.strictEqual(await toldAbout('src/camera.py'), 'camera');
  // The real thing, when this test window is in front: picking the file in the file list itself.
  let clicked = 'no (the test window was not in front)';
  if (vscode.window.state.focused) {
    c.panel.reveal(c.panel.viewColumn, false);
    await until('the canvas is in front once more', () => c.panel.active);
    c.lastOpened = null;
    await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(path.join(big, 'part7.py')));
    await vscode.commands.executeCommand('list.select');
    const told = await until('the canvas hears of the file picked in the list', () => c.lastOpened && c.lastOpened.file === 'lib/big/part7.py', 4000).then(() => true, () => false);
    if (told) {
      assert.strictEqual(c.lastOpened.node, 'big-rest');
      assert.ok(c.panel.visible, 'the map is still on screen');
      await until('the picked file is the code shown', () => shownCode() && shownCode().document.uri.fsPath === path.join(big, 'part7.py'));
      assert.notStrictEqual(shownCode().viewColumn, c.panel.viewColumn, 'its code is beside the map');
      clicked = 'yes';
    } else if (vscode.window.state.focused) {
      throw new Error('picking a file in the file list did not reach the canvas');
    }
  }
  console.log('FILE LIST CLICK: ' + clicked);
  // The map's own files and other tool files say nothing.
  c.lastOpened = null;
  await openInVsCode(path.join(dir, 'graph.json'));
  await until('the map file is open', () => shownCode() && shownCode().document.uri.fsPath === path.join(dir, 'graph.json'));
  assert.strictEqual(c.lastOpened, null);
  // Nor does a file opened from a block's own list on the canvas: the map stays where it is.
  await c.onMessage({ type: 'openFile', path: 'lib/big/sub/b.py' });
  await until('the file from the block is open', () => shownCode() && shownCode().document.uri.fsPath === path.join(big, 'sub', 'b.py'));
  await sleep(300);
  assert.strictEqual(c.lastOpened, null);
  assert.ok(c.panel.visible);
  // A line the map points to opens the same way, with the whole line picked out.
  // (A plain text file, so the counts of code files this test goes on to read stay as they are.)
  fs.writeFileSync(path.join(root, 'lines.txt'), 'one = 1\ntwo = 2\nthree = 3\n');
  await c.onMessage({ type: 'openFile', path: 'lines.txt', line: 2 });
  await until('the line is picked out', () => shownCode() && shownCode().document.uri.fsPath === path.join(root, 'lines.txt') && shownCode().selection.start.line === 1);
  assert.strictEqual(shownCode().document.getText(shownCode().selection), 'two = 2');
  assert.notStrictEqual(shownCode().viewColumn, c.panel.viewColumn, 'the line opens beside the map');
  // A line past the end of the file opens the file and picks nothing.
  await c.onMessage({ type: 'openFile', path: 'lib/big/sub/b.py', line: 99 });
  await until('the file is open again', () => shownCode() && shownCode().document.uri.fsPath === path.join(big, 'sub', 'b.py'));
  assert.ok(shownCode().selection.isEmpty);
  await sleep(300);
  assert.strictEqual(c.lastOpened, null);
  await sleep(900);
  // The user can switch it off: files then open where VS Code puts them by itself, and the map stays put.
  await vscode.workspace.getConfiguration('vibecanvas').update('followOpenedFile', false, vscode.ConfigurationTarget.Global);
  c.panel.reveal(c.panel.viewColumn, false);
  await until('the pane is given back', () => c.panel.active && c.pane === null);
  const canvasColumn = c.panel.viewColumn;
  await openInVsCode(path.join(big, 'part5.py'));
  await until('the file is open', () => shownCode() && shownCode().document.uri.fsPath === path.join(big, 'part5.py'));
  assert.strictEqual(shownCode().viewColumn, canvasColumn, 'with the setting off the file opens in the pane in front, as it did before');
  assert.strictEqual(c.lastOpened, null);
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  await vscode.workspace.getConfiguration('vibecanvas').update('followOpenedFile', undefined, vscode.ConfigurationTarget.Global);
  c.panel.reveal(c.panel.viewColumn, false);
  await until('the canvas keeps its pane again', () => c.panel.active && c.pane && c.pane.column === c.panel.viewColumn);
  assert.strictEqual(await toldAbout('lib/big/part6.py'), 'big-rest');
  assert.notStrictEqual(shownCode().viewColumn, c.panel.viewColumn);
  c.panel.reveal(c.panel.viewColumn, false);

  // Undoing an earlier change leaves the drawing alone: it was asked for afterwards, and is not that change's work.
  assert.deepStrictEqual(c.snapshot().lastChange, { title: 'A change made before the drawing', files: 0, blocks: [], undone: false }, 'blocks drawn on request are not counted as changed by the earlier task');
  // (Undo pressed the moment a task ends used to trip over the canvas's own look at what changed.)
  await c.undoChange(true);
  assert.strictEqual(c.snapshot().lastChange.undone, true);
  assert.ok(fs.existsSync(path.join(dir, 'inside', 'bigpart.json')) && c.graph.nodes.some((n) => n.id === 'big-rest'), 'the inside drawn since then is still there');
  await c.undoChange(true);
  assert.ok(c.graph.nodes.some((n) => n.id === 'big-rest') && !c.problems.length);
  // But when the block itself goes with the undo, its inside goes too, and comes back with a redo.
  await c.beginChange('A change that adds a part');
  const withNew = JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8'));
  withNew.nodes.push({ id: 'newpart', label: 'New part', status: 'built', parent: null, files: ['lib/other.py'] });
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(withNew));
  await until('the new part is on the map', () => c.graph.nodes.some((n) => n.id === 'newpart'));
  await c.onMessage({ type: 'mapInside', node: 'newpart' });
  await until('its inside task finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Draw what is inside “New part”' && !c.snapshot().activity.running);
  fs.writeFileSync(path.join(dir, 'inside', 'newpart.json'), JSON.stringify({ of: 'newpart', nodes: [{ id: 'new-inner', label: 'Inner', status: 'built' }], edges: [] }));
  await until('its inside is on the map', () => c.graph.nodes.some((n) => n.id === 'new-inner'));
  await c.undoChange(true);
  assert.ok(!c.graph.nodes.some((n) => n.id === 'newpart' || n.id === 'new-inner'), 'the part and its inside are gone');
  assert.strictEqual(fs.existsSync(path.join(dir, 'inside', 'newpart.json')), false);
  assert.deepStrictEqual(c.problems, [], 'nothing is left hanging');
  assert.ok(c.graph.nodes.some((n) => n.id === 'big-rest'), 'the other drawing is untouched');
  await c.undoChange(true);
  assert.ok(c.graph.nodes.some((n) => n.id === 'new-inner'), 'redo brings both back');
  await c.undoChange(true);
  c.agents.dismiss();

  // The inside of an inner block is written in that block's own layer file.
  const beforeDeeper = logged();
  await c.onMessage({ type: 'mapInside', node: 'big-sub' });
  await until('deeper inside task finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Draw what is inside “Sub part”' && !c.snapshot().activity.running);
  assert.ok(logged().slice(beforeDeeper.length).includes('The block is "Sub part" (id "big-sub"), written in .vibecanvas/inside/bigpart.json. Its code is in: lib/big/sub. The canvas counted 2 source files there.'));
  assert.ok(!logged().slice(beforeDeeper.length).split('|')[0].includes('--resume'), 'each inside is drawn in a fresh conversation');
  c.agents.dismiss();

  // A layer that is half written keeps the last good map on screen; one whose block is gone is left out and said so.
  fs.writeFileSync(path.join(dir, 'inside', 'bigpart.json'), '{ "of": "bigpart", "nodes": [');
  await until('layer error reported', () => !!c.error);
  assert.match(c.error, /^inside\/bigpart\.json is not valid JSON/);
  assert.ok(c.graph.nodes.some((n) => n.id === 'big-rest'), 'the last good map stays');
  fs.writeFileSync(path.join(dir, 'inside', 'bigpart.json'), JSON.stringify({ of: 'gone', nodes: [{ id: 'orphan', label: 'Orphan' }], edges: [] }));
  await until('orphan layer reported', () => !c.error && c.problems.some((p) => /inside\/bigpart\.json draws the inside of "gone"/.test(p)));
  assert.ok(!c.graph.nodes.some((n) => n.id === 'orphan' || n.id === 'big-rest'));

  // The first map of a large project asks for the top level only, and says where the code is.
  for (let f = 0; f < 5; f++) {
    fs.mkdirSync(path.join(root, 'many', `group${f}`), { recursive: true });
    for (let i = 0; i < 26; i++) fs.writeFileSync(path.join(root, 'many', `group${f}`, `m${i}.py`), 'pass\n');
  }
  await until('the large project is counted', () => c.sourceCount > 130);
  const beforeLarge = logged();
  await c.onMessage({ type: 'runAgent', task: 'map' });
  await until('large map task finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Map this project' && !c.snapshot().activity.running);
  const largeLog = logged().slice(beforeLarge.length);
  assert.match(largeLog, new RegExp('--model opus --resume conv-1 --tools Read,Glob,Grep,Write,Edit\\|' + TOLD + quoted(READ) + ' Then map this existing project, in layers\\.'));
  // The insides drawn meanwhile stood by themselves: they are kept in the chat to be read, and the chat's models are not told of them.
  assert.ok(c.agents.chat.turns.some((t) => t.apart && t.title === 'Draw what is inside “Sub part”'));
  assert.doesNotMatch(largeLog, /Draw what is inside/);
  assert.match(largeLog, /<user_asked>\nShow a real example: a photo of the dog\n<\/user_asked>/, 'what the user typed is told as they typed it');
  assert.ok(largeLog.includes(`the canvas counted ${c.sourceCount} source files`) && largeLog.includes('draw the top level only'));
  assert.ok(largeLog.includes('  many/  130\n    many/group0/  26\n'), 'the folders are named with how much code each holds');
  c.agents.dismiss();

  // Back to the small project the rest of this test works with.
  fs.rmSync(path.join(root, 'many'), { recursive: true });
  fs.rmSync(path.join(root, 'lib'), { recursive: true });
  fs.rmSync(path.join(dir, 'inside'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'graph.json'), topBefore);
  await until('the small map is back', () => c.graph.nodes.length === 11 && !c.problems.length && c.sourceCount < 20 && !c.places.bigpart);

  // The next task of that size carries on the same conversation; a build task may try commands.
  const mainPy = path.join(root, 'kept.py');
  fs.writeFileSync(mainPy, 'x = 1\n');
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the alert block, slow' });
  await until('second task running', () => c.snapshot().activity.running && c.snapshot().activity.steps.length === 1);
  assert.strictEqual(c.snapshot().workingOn, 'camera', 'the block whose file the agent is reading is the one it is working on');
  assert.match(logged(), new RegExp('BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --resume conv-1 --settings \\{"sandbox":\\{"enabled":true,"autoAllowBashIfSandboxed":true,"allowUnsandboxedCommands":false\\}\\}\\|' + TOLD + 'This project uses VibeCanvas[\\s\\S]*Rename the alert block, slow'));
  assert.strictEqual(c.snapshot().agentRunning, true);
  const before = logged();
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  assert.strictEqual(logged(), before, 'a second task is refused while one is running');
  await c.onMessage({ type: 'stopAgent' });
  await until('stopped', () => !c.snapshot().activity.running);
  assert.strictEqual(c.snapshot().activity.error, 'Stopped.');
  assert.strictEqual(c.snapshot().workingOn, null, 'nothing is being worked on once the task has ended');
  // A task that was stopped is part of the chat too: what was asked, and that it did not finish.
  const stoppedTurn = c.agents.chat.turns[c.agents.chat.turns.length - 1];
  assert.deepStrictEqual([stoppedTurn.title, stoppedTurn.words, stoppedTurn.error, stoppedTurn.steps], ['Rename the alert block, slow', 'Rename the alert block, slow', 'Stopped.', ['Read src/camera.py']]);
  assert.strictEqual(c.snapshot().agentRunning, false);

  // A restore point was saved before the task. What changed since can be undone and put back.
  assert.deepStrictEqual(c.snapshot().lastChange, { title: 'Rename the alert block, slow', files: 0, blocks: [], undone: false });
  const scratch = path.join(root, 'made_by_agent.py');
  const original = fs.readFileSync(mainPy, 'utf8');
  fs.writeFileSync(scratch, 'print(1)\n');
  fs.writeFileSync(mainPy, original + '# changed\n');
  await until('the change is noticed', () => c.snapshot().lastChange.files === 2);
  // Noticing what changes stores nothing, whatever is saved in the project in the meantime.
  const roomTaken = (folder) =>
    fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true, withFileTypes: true }).reduce((sum, f) => sum + (f.isFile() ? fs.statSync(path.join(f.parentPath ?? f.path, f.name)).size : 0), 0) : 0;
  const stored = roomTaken(storage);
  assert.ok(fs.existsSync(c.snaps.store) && stored > 0, 'the restore point is in the place VS Code gives for it');
  const added = [1, 2, 3].map((n) => path.join(root, `saved${n}.bin`));
  for (const [i, file] of added.entries()) {
    fs.writeFileSync(file, require('crypto').randomBytes(2e6));
    await until('what was saved is noticed', () => c.snapshot().lastChange.files === 3 + i);
  }
  assert.ok(roomTaken(storage) < stored + 50000, `${stored} bytes became ${roomTaken(storage)}`);
  // A file that is too large for a copy stays as it is, and the question says so before anything is done.
  const huge = path.join(root, 'huge.bin');
  fs.writeFileSync(huge, Buffer.alloc(21 * 1024 * 1024));
  for (const file of added) fs.rmSync(file);
  await until('the saved files are gone again', () => c.snapshot().lastChange.files === 3);
  const asked = [];
  const { showWarningMessage } = vscode.window;
  vscode.window.showWarningMessage = async (...args) => void asked.push(args);
  try {
    await c.undoChange();
  } finally {
    vscode.window.showWarningMessage = showWarningMessage;
  }
  assert.strictEqual(asked[0][0], 'Undo “Rename the alert block, slow”?');
  assert.strictEqual(
    asked[0][1].detail,
    '2 files go back to how they were before this change. Anything you edited yourself since then goes back too. 1 changed file stays as it is: it is too large to keep a copy of. You can redo it afterwards.'
  );
  assert.ok(fs.existsSync(scratch), 'nothing is undone without an answer');
  // When only such files have changed there is nothing to ask.
  const told = [];
  const { showInformationMessage } = vscode.window;
  const { change } = c;
  vscode.window.showInformationMessage = async (text) => void told.push(text);
  c.change = { ...change, files: [], apart: [{ path: 'data/all.csv', how: 'D' }, { path: 'a.bin', how: 'M' }, { path: 'b.bin', how: 'A' }], partial: true };
  try {
    await c.undoChange();
  } finally {
    vscode.window.showInformationMessage = showInformationMessage;
    c.change = change;
  }
  assert.deepStrictEqual(told, [
    'VibeCanvas: there is nothing Undo can take back. 2 changed files stay as they are: they are too large to keep a copy of. data/all.csv was deleted and cannot be brought back: it was too large to keep a copy of. Very large sets of files, such as data, stay as they are.',
  ]);
  await c.undoChange(true);
  assert.ok(fs.existsSync(huge), 'the large file is still there');
  fs.rmSync(huge);
  assert.strictEqual(fs.existsSync(scratch), false, 'a file the task added is gone');
  assert.strictEqual(fs.readFileSync(mainPy, 'utf8'), original, 'a file it edited is back');
  assert.strictEqual(c.snapshot().lastChange.undone, true);
  await c.undoChange(true);
  assert.strictEqual(fs.readFileSync(scratch, 'utf8'), 'print(1)\n', 'redo puts the work back');
  assert.strictEqual(fs.readFileSync(mainPy, 'utf8'), original + '# changed\n');
  assert.strictEqual(c.snapshot().lastChange.undone, false);
  assert.strictEqual(fs.existsSync(path.join(root, '.git')), false, 'the project gets no git folder of its own');
  fs.rmSync(scratch);
  fs.rmSync(mainPy);

  // Carrying on in a terminal resumes that conversation there, and later tasks are typed into it.
  await c.onMessage({ type: 'continueInTerminal' });
  await until('terminal resumed', () => /ARGS:--model sonnet --resume conv-1/.test(logged()));
  assert.strictEqual(c.snapshot().activity, null);
  assert.strictEqual(c.agents.chat.turns[c.agents.chat.turns.length - 1].moved, true, 'the chat says where the conversation went');
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('typed into the resumed terminal', () => /LINE:.*back in step with the code/.test(logged()));
  for (const t of vscode.window.terminals) if (t.name.startsWith('VibeCanvas')) t.dispose();
  await until('terminal closed', () => c.snapshot().agentRunning === false);
  fs.writeFileSync(log, '');

  // Terminal mode, for people who want to watch and approve each step.
  await vscode.workspace.getConfiguration('vibecanvas').update('runAgentIn', 'terminal', vscode.ConfigurationTarget.Global);

  // A complex task in the user's words: sized up first, then started on the user's default model.
  await c.onMessage({ type: 'runAgent', task: 'build', text: '--add a report\nwith totals' });
  await until('agent started with the task', () => /ARGS:--model opus This project uses VibeCanvas[\s\S]*--add a report\nwith totals/.test(logged()));
  assert.match(logged(), /CLASSIFY:-p --model haiku --tools  --strict-mcp-config --system-prompt .*Task: --add a report/);
  assert.strictEqual(c.snapshot().agentRunning, true);
  assert.deepStrictEqual(terminals(), ['VibeCanvas: Claude Code (opus)']);

  // Keeping the map in step is routine: it gets its own session on the balanced model.
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('map update started on the balanced model', () => /ARGS:--model sonnet This project uses VibeCanvas.*back in step with the code/.test(logged()));
  assert.deepStrictEqual(terminals(), ['VibeCanvas: Claude Code (opus)', 'VibeCanvas: Claude Code (sonnet)']);
  assert.strictEqual(c.snapshot().settings.bestModel, 'opus', 'complex tasks go to Opus unless the user says otherwise');

  // Later tasks of the same size are typed into the session that is already open.
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('follow-up typed into the balanced session', () => /LINE:.*back in step with the code/.test(logged()));
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the alert block' });
  await until('simple task typed into the balanced session', () => /LINE:Rename the alert block/.test(logged()));
  await c.onMessage({ type: 'setItems', items: [{ id: 'z', type: 'note', text: 'Rework how decisions are made.', state: 'draft' }] });
  await c.onMessage({ type: 'send', via: 'agent' });
  await until('requests sent to the best session', () => /LINE:This project uses VibeCanvas\. Read \.vibecanvas\/AGENT_GUIDE\.md first, unless [^\n]* Then apply the canvas feedback in \.vibecanvas\/feedback\.md/.test(logged()));
  assert.ok(fs.readFileSync(path.join(dir, 'feedback.md'), 'utf8').includes('Rework how decisions are made.'));
  assert.strictEqual(terminals().length, 2);

  // One model picked for every task: nothing is sized up, and every kind of task goes to it.
  const sized = logged().split('CLASSIFY:').length;
  await c.onMessage({ type: 'setSetting', key: 'model', value: 'haiku' });
  assert.strictEqual(vscode.workspace.getConfiguration('vibecanvas').get('model'), 'haiku', 'saved as a VS Code setting');
  assert.strictEqual(c.snapshot().settings.model, 'haiku');
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add totals' });
  await until('session started on the chosen model', () => /ARGS:--model haiku This project uses VibeCanvas[\s\S]*Add totals/.test(logged()));
  assert.strictEqual(logged().split('CLASSIFY:').length, sized);
  assert.deepStrictEqual(terminals(), ['VibeCanvas: Claude Code (haiku)', 'VibeCanvas: Claude Code (opus)', 'VibeCanvas: Claude Code (sonnet)']);
  fs.writeFileSync(log, '');
  await c.onMessage({ type: 'runAgent', task: 'map' });
  await until('the first map goes to the chosen model too', () => /LINE:.*map this existing project/.test(logged()));
  assert.strictEqual(terminals().length, 3, 'typed into the session that model already has');

  // A model that is already at work for another kind of task is the same session: Opus picked for
  // everything carries on in the terminal that complex tasks opened.
  await c.onMessage({ type: 'setSetting', key: 'model', value: 'opus' });
  assert.strictEqual(c.snapshot().settings.model, 'opus');
  fs.writeFileSync(log, '');
  await c.onMessage({ type: 'runAgent', task: 'sync' });
  await until('typed into the Opus session', () => /LINE:.*back in step with the code/.test(logged()));
  assert.ok(!logged().includes('ARGS:'), 'no new session was started');
  assert.strictEqual(terminals().length, 3);

  // A choice saved by an earlier version, which knew three levels in place of names, still holds.
  await vscode.workspace.getConfiguration('vibecanvas').update('model', 'balanced', vscode.ConfigurationTarget.Global);
  assert.strictEqual(c.snapshot().settings.model, 'sonnet');
  await vscode.workspace.getConfiguration('vibecanvas').update('model', 'fast', vscode.ConfigurationTarget.Global);
  assert.strictEqual(c.snapshot().settings.model, 'haiku');

  // The effort and the model go to a new session when it starts, and its terminal is named after both.
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'xhigh' });
  await c.onMessage({ type: 'setSetting', key: 'model', value: 'fable' });
  await until('model and effort saved', () => c.snapshot().settings.model === 'fable' && c.snapshot().settings.effort === 'xhigh');
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a weekly total' });
  await until('session started with the model and the effort', () => /ARGS:--model fable --effort xhigh This project uses VibeCanvas[\s\S]*Add a weekly total/.test(logged()));
  assert.ok(terminals().includes('VibeCanvas: Claude Code (fable, xhigh)'));
  // Nothing is typed into a running session to change either: that would change the user's own defaults.
  assert.ok(!/LINE:\s*\/(model|effort)/.test(logged()));

  // Left as Claude Code itself is set: no model is named at all.
  await c.onMessage({ type: 'setSetting', key: 'effort', value: 'auto' });
  await c.onMessage({ type: 'setSetting', key: 'model', value: 'default' });
  await until('left to Claude Code', () => c.snapshot().settings.model === 'default' && c.snapshot().settings.effort === 'auto');
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a monthly total' });
  await until('session started with no model named', () => /ARGS:This project uses VibeCanvas[\s\S]*Add a monthly total/.test(logged()));
  assert.ok(terminals().includes('VibeCanvas: Claude Code'));
  assert.strictEqual(logged().split('CLASSIFY:').length, 1, 'none of these tasks was sized up');

  // What is not a model's name is not saved, and a name typed by hand that is not one is ignored.
  await c.onMessage({ type: 'setSetting', key: 'model', value: '--dangerously-skip-permissions' });
  await c.onMessage({ type: 'setSetting', key: 'model', value: 'opus; rm -rf' });
  assert.strictEqual(c.snapshot().settings.model, 'default');
  await vscode.workspace.getConfiguration('vibecanvas').update('model', '--dangerously-skip-permissions', vscode.ConfigurationTarget.Global);
  assert.strictEqual(c.agents.chosenModel('claude'), null);
  assert.strictEqual(c.snapshot().settings.model, 'auto', 'tasks are matched to models again');
  await c.onMessage({ type: 'setSetting', key: 'model', value: 'auto' });
  await until('back on automatic', () => vscode.workspace.getConfiguration('vibecanvas').get('model') === 'auto');

  // Settings from the canvas are checked before they are saved.
  await c.onMessage({ type: 'setSetting', key: 'balancedModel', value: '--dangerously-skip-permissions' });
  await c.onMessage({ type: 'setSetting', key: 'agent', value: 'rm -rf' });
  await c.onMessage({ type: 'setSetting', key: 'claudePath', value: '/bin/sh' });
  assert.strictEqual(c.snapshot().settings.balancedModel, 'sonnet');
  assert.strictEqual(c.snapshot().settings.agent, 'auto');
  assert.strictEqual(vscode.workspace.getConfiguration('vibecanvas').get('claudePath'), fake, 'the canvas cannot change which program is run');
  await c.onMessage({ type: 'setSetting', key: 'balancedModel', value: 'opus' });
  assert.strictEqual(c.snapshot().settings.balancedModel, 'opus');
  await c.onMessage({ type: 'setSetting', key: 'balancedModel', value: 'sonnet' });
  // Choosing an agent that is not installed falls back to one that is.
  await c.onMessage({ type: 'setSetting', key: 'agent', value: 'codex' });
  assert.strictEqual(c.snapshot().settings.agent, 'codex');
  assert.strictEqual(c.snapshot().agent, 'claude');
  await c.onMessage({ type: 'setSetting', key: 'agent', value: 'auto' });

  // A model setting that is not a plain model name is ignored rather than passed to the program.
  await vscode.workspace.getConfiguration('vibecanvas').update('claude.balancedModel', '--dangerously-skip-permissions', vscode.ConfigurationTarget.Global);
  assert.strictEqual(c.agents.model('claude', 'balanced'), '');
  await vscode.workspace.getConfiguration('vibecanvas').update('claude.balancedModel', undefined, vscode.ConfigurationTarget.Global);

  // Closing the terminals ends the sessions.
  const closeTerminals = async () => {
    for (const t of vscode.window.terminals) if (t.name.startsWith('VibeCanvas')) t.dispose();
    await until('sessions ended', () => c.snapshot().agentRunning === false && terminals().length === 0);
  };
  await closeTerminals();

  // ---- Codex, with a stand-in that answers, works and fails the way the real one does (its lines were recorded from Codex 0.177) ----
  // (In a function of its own, so that the names it uses stay in there.)
  const codexAtWork = async () => {
    const codexLog = path.join(path.dirname(root), 'codex.log');
    const heard = () => (fs.existsSync(codexLog) ? fs.readFileSync(codexLog, 'utf8') : '');
    /** What it has been asked since the last time this was called. */
    let upTo = 0;
    const since = () => {
      const all = heard();
      const part = all.slice(upTo);
      upTo = all.length;
      return part;
    };
    const codexModel = (slug, description, priority, levels) => ({
      slug, display_name: slug.toUpperCase(), description, visibility: 'list', priority, upgrade: null,
      supported_reasoning_levels: levels.split(' ').map((effort) => ({ effort, description: '' })),
      // The real list is long, for all that Codex tells each model about itself.
      base_instructions: 'x'.repeat(700000),
    });
    const catalogue = path.join(path.dirname(root), 'codex-models.json');
    fs.writeFileSync(catalogue, JSON.stringify({ models: [
      codexModel('gpt-6.3-astra', 'Our most capable and intuitive model.', 2, 'low medium high xhigh max ultra persistent'),
      codexModel('gpt-6.2-astra', 'The one before it.', 4, 'low medium high xhigh max ultra'),
      codexModel('gpt-6.2-sol', 'Fast, go-to model for coding and everyday work.', 1, 'low medium high xhigh max ultra'),
      codexModel('gpt-6-luna', 'Fast and affordable model for easier tasks.', 3, 'low medium high xhigh max'),
    ] }));
    // The tools of its own the user has given it. The canvas asks for them by name before each task.
    const tools = path.join(path.dirname(root), 'codex-tools.json');
    fs.writeFileSync(tools, JSON.stringify([{ name: 'browser', enabled: true }, { name: 'io.github.someone/notes', enabled: true }]));
    const standIn = (name, answer, version = '0.177.4') => {
      const file = path.join(path.dirname(root), name);
      fs.writeFileSync(
        file,
        `#!/bin/sh
say() { printf '%s\\n' "$1"; }
if [ "$1" = "--version" ]; then say 'codex-cli ${version}'; exit 0; fi
if [ "$1 $2" = "debug models" ]; then echo ASKED >> '${codexLog}'; ${answer}; fi
if [ "$1 $2" = "mcp list" ]; then
  printf 'LOOK:%s|%s\\n' "$*" "$PWD" >> '${codexLog}'
  if grep -q broken '${tools}'; then echo "Error: config.toml:3:1: expected a value" >&2; exit 1; fi
  cat '${tools}'; exit 0
fi
if [ "$1" = "exec" ]; then
  prompt=$(cat)
  case "$*" in *--ephemeral*)
    printf 'CLASSIFY:%s|%s\\n' "$*" "$PWD" >> '${codexLog}'
    case "\${prompt##*Task: }" in *[Rr]ename*) echo simple ;; *) echo complex ;; esac
    exit 0 ;;
  esac
  printf 'BG:%s|%s\\n' "$*" "$prompt" >> '${codexLog}'
  say 'Reading prompt from stdin...' >&2
  # A conversation that is no longer there, one that has outgrown its model, and an account that is not signed in.
  case "$*" in *"resume 00000000-gone"*)
    say 'Error: thread/resume: thread/resume failed: no rollout found for thread id 00000000-gone (code -32600)' >&2; exit 1 ;;
  *"resume 00000000-open"*)
    say 'warning: Untrusted project-local configuration is disabled.' >&2
    say 'Error: thread/resume: thread/resume failed: thread 00000000-open already has an active writer (code -32600)' >&2; exit 1 ;;
  esac
  case "$*" in *"resume 00000000-long"*)
    say '{"type":"thread.started","thread_id":"00000000-long"}'
    say '{"type":"turn.started"}'
    say '{"type":"error","message":"Codex ran out of room in the model'"'"'s context window. Start a new thread or clear earlier history before retrying."}'
    say '{"type":"turn.failed","error":{"message":"Codex ran out of room in the model'"'"'s context window. Start a new thread or clear earlier history before retrying."}}'
    exit 1 ;;
  esac
  task=\${prompt##*Now the task itself.}
  case "$task" in *"not signed in"*) say 'Error: Not logged in. Run \`codex login\` to sign in.' >&2; exit 1 ;; esac
  case "$*" in *"resume "*) id=$(printf '%s' "$*" | sed 's/.*resume \\([^ ]*\\).*/\\1/') ;; *) id=01-codex-$(grep -c '^BG:' '${codexLog}') ;; esac
  say '{"type":"thread.started","thread_id":"'"$id"'"}'
  say '{"type":"turn.started"}'
  case "$task" in *"model is refused"*)
    say '{"type":"error","message":"{\\"detail\\":\\"The '"'"'gpt-6.3-astra'"'"' model is not supported when using Codex with a ChatGPT account.\\"}"}'
    say '{"type":"turn.failed","error":{"message":"{\\"detail\\":\\"The '"'"'gpt-6.3-astra'"'"' model is not supported when using Codex with a ChatGPT account.\\"}"}}'
    exit 1 ;;
  esac
  say '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"I will look at the camera first.","phase":"commentary"}}'
  say '{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"/bin/zsh -lc '"'"'cat src/camera.py'"'"'","aggregated_output":"","exit_code":null,"status":"in_progress"}}'
  case "$task" in *"no internet here"*) say '{"type":"error","message":"Reconnecting... 2/5 (stream disconnected before completion)"}' ;; esac
  case "$task" in *slow*) sleep 30 ;; esac
  say '{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"/bin/zsh -lc '"'"'cat src/camera.py'"'"'","aggregated_output":"print","exit_code":0,"status":"completed"}}'
  # Code that is changed here, with no look at the map afterwards.
  case "$task" in *"and forget the map"*) printf '# more\\n' >> src/camera.py ;; esac
  say '{"type":"item.started","item":{"id":"item_2","type":"command_execution","command":"/bin/zsh -lc pytest","aggregated_output":"","exit_code":null,"status":"in_progress"}}'
  say '{"type":"item.completed","item":{"id":"item_4","type":"agent_message","text":"All **done** by Codex.","phase":"final_answer"}}'
  say '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
  exit 0
fi
printf 'ARGS:%s\\n' "$*" >> '${codexLog}'
stty -icanon 2>/dev/null
while IFS= read -r line; do printf 'LINE:%s\\n' "$line" >> '${codexLog}'; done
`,
        { mode: 0o755 }
      );
      return file;
    };
    const setting = (name, value) => vscode.workspace.getConfiguration('vibecanvas').update(name, value, vscode.ConfigurationTarget.Global);
    const codexPath = standIn('fake-codex', `cat '${catalogue}'; exit 0`);
    await setting('runAgentIn', 'background');
    await setting('codexPath', codexPath);
    await until('both agents found', () => c.snapshot().agents.length === 2);
    assert.ok(c.panel, 'the canvas is open');
    await c.onMessage({ type: 'ready' });
    await sleep(300);
    assert.strictEqual(c.snapshot().agent, 'claude');
    assert.strictEqual(heard(), '', 'an agent that is not used is asked nothing');
    assert.strictEqual(c.snapshot().codexModels, null);

    // Once Codex is the one at work it is asked which models it has, and the canvas can offer them.
    await c.onMessage({ type: 'setSetting', key: 'agent', value: 'codex' });
    await until('Codex has said which models it has', () => c.snapshot().agent === 'codex' && c.snapshot().codexModels);
    assert.deepStrictEqual(c.snapshot().codexModels.map((m) => [m.id, m.label, m.hint, m.efforts.at(-1), m.older]), [
      ['gpt-6.2-sol', 'GPT-6.2-SOL', 'fast, go-to model for coding and everyday work', 'ultra', false],
      ['gpt-6.3-astra', 'GPT-6.3-ASTRA', 'most capable and intuitive model', 'persistent', false],
      ['gpt-6-luna', 'GPT-6-LUNA', 'fast and affordable model for easier tasks', 'max', false],
      ['gpt-6.2-astra', 'GPT-6.2-ASTRA', 'one before it', 'ultra', true],
    ]);
    assert.ok(!/^(ARGS|BG|LOOK):/m.test(since()), 'asking is not starting a task');
    // As with Claude Code, tasks are matched to models until one is picked: by kind, so that a newer model of a kind takes over by itself.
    const shown = (...keys) => keys.map((key) => c.snapshot().settings[key]);
    assert.deepStrictEqual(shown('codexModel', 'codexEffort', 'codexBestModel', 'codexPlanModel', 'codexBalancedModel', 'codexFastModel'), ['auto', 'auto', 'astra', '', 'sol', 'luna']);
    assert.deepStrictEqual(['best', 'plan', 'balanced', 'fast'].map((tier) => c.agents.model('codex', tier)), ['gpt-6.3-astra', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna']);
    assert.strictEqual(c.snapshot().background, true, 'it works in the background, like Claude Code');

    // The map was written an hour ago, and since then nothing has changed in the one file these tasks touch.
    // (Others have changed, and one more has a time that is still to come: neither is any task's doing here.)
    const mapFile = path.join(dir, 'graph.json');
    const cameraPy = path.join(root, 'src', 'camera.py');
    const asItWas = fs.readFileSync(cameraPy, 'utf8');
    const anHourAgo = new Date(Date.now() - 3600e3);
    const tidy = () => {
      fs.writeFileSync(cameraPy, asItWas);
      for (const file of [cameraPy, mapFile]) fs.utimesSync(file, anHourAgo, anHourAgo);
    };
    tidy();
    const tomorrow = new Date(Date.now() + 24 * 3600e3);
    fs.utimesSync(path.join(root, 'src', 'extra.py'), tomorrow, tomorrow);

    // A chat of its own, and the first task in it: in the background, shut inside the project folder, with its progress on the canvas.
    const before = c.agents.chat.chat;
    await c.onMessage({ type: 'newChat' });
    const talk = () => c.agents.chat.turns;
    /** Runs one task to its end and gives back its card. */
    const ended = async (title, ask) => {
      c.agents.dismiss();
      await ask();
      await until(`“${title}” finished`, () => c.snapshot().activity && c.snapshot().activity.title === title && !c.snapshot().activity.running);
      return c.snapshot().activity;
    };
    const ALONE = 'exec --json --skip-git-repo-check --ignore-rules --disable apps --disable plugins --config approval_policy=never --config web_search=disabled --config mcp_servers={"browser"={enabled=false},"io.github.someone/notes"={enabled=false}}';
    const SHUT = '--sandbox workspace-write --config sandbox_workspace_write.network_access=false --config sandbox_workspace_write.writable_roots=[]';
    const { startedAt: at1, tookMs: took1, ...card1 } = await ended('Update the map', () => c.onMessage({ type: 'runAgent', task: 'sync' }));
    assert.deepStrictEqual(card1, {
      agent: 'codex', title: 'Update the map', model: 'gpt-6.2-sol', running: false, steps: ['Read src/camera.py', 'Command: pytest'],
      reply: 'All **done** by Codex.', error: '', denied: [], canContinue: true,
    });
    assert.ok(at1 <= Date.now() && took1 >= 0);
    assert.deepStrictEqual(terminals(), [], 'no terminal was opened');
    let said = since();
    assert.ok(said.startsWith(`LOOK:mcp list --json --disable apps --disable plugins|${fs.realpathSync(root)}\n`), 'it is asked first which tools it has, so that each can be left out: ' + said.slice(0, 200));
    assert.ok(said.includes(`\nBG:${ALONE} ${SHUT} --model gpt-6.2-sol -|This project uses VibeCanvas`), said.slice(0, 900));
    // It reads with commands, so it cannot be kept from them: a task that is to change the map and nothing else is told not to run the project.
    assert.match(said, /back in step[\s\S]*do not run the project/);
    assert.ok(!said.includes('--effort') && !said.includes('reasoning_effort'), 'with no effort picked none is named');
    assert.deepStrictEqual(talk().map((t) => [t.title, t.agent, t.model, t.reply, t.steps]), [['Update the map', 'codex', 'gpt-6.2-sol', 'All **done** by Codex.', ['Read src/camera.py', 'Command: pytest']]], 'and it is kept in the chat');
    const firstTalk = (await onDisk()).held['codex:gpt-6.2-sol'].id;
    assert.match(firstTalk, /^01-codex-\d+$/, 'with the conversation it can be carried on in');

    // The next task for that model carries on the same conversation; it may try what it builds, so nothing is said against running the project.
    const rename = await ended('Rename the alert', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the alert' }));
    assert.deepStrictEqual([rename.model, rename.words, rename.error], ['gpt-6.2-sol', 'Rename the alert', '']);
    said = since();
    assert.match(said, /^CLASSIFY:exec --ephemeral --skip-git-repo-check --ignore-rules .*--config mcp_servers=\{"browser"=\{enabled=false\},[^ ]* --sandbox read-only --config notify=\[\] --model gpt-6-luna --config model_reasoning_effort=low -\|/m, 'the quickest model says how hard it is');
    assert.ok(!said.match(/^CLASSIFY:.*\|(.*)$/m)[1].includes(root), 'outside the project');
    assert.ok(said.includes(`BG:${ALONE} ${SHUT} --model gpt-6.2-sol resume ${firstTalk} -|This project uses VibeCanvas`), 'simple work goes to the same model, in the same conversation');
    assert.ok(!said.includes('do not run the project'));

    // A harder one goes to the strongest model, which is told what was said without it.
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'persistent' });
    const weekly = await ended('Add a weekly total', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a weekly total' }));
    assert.deepStrictEqual([weekly.model, weekly.effort], ['gpt-6.3-astra', 'persistent'], 'building is what goes on for hours where the user picked that');
    said = since();
    assert.ok(said.includes(`BG:${ALONE} ${SHUT} --model gpt-6.3-astra --config model_reasoning_effort=persistent -|Before the task, for your information.`), said.slice(0, 1200));
    assert.match(said, /<user_asked>\nRename the alert\n<\/user_asked>\n<answer>\nAll \*\*done\*\* by Codex\.\n<\/answer>/);
    // Anything else is done when it is done, and gets the most there is below that; a model that does not go so far gets the most it has.
    const planned = await ended('Suggest where it fits: Count the visits', () => c.onMessage({ type: 'propose', text: 'Count the visits', inside: null }));
    assert.deepStrictEqual([planned.model, planned.effort], ['gpt-6.3-astra', 'max']);
    assert.match(since(), /--model gpt-6\.3-astra --config model_reasoning_effort=max resume 01-codex-\d+ -\|This project uses VibeCanvas[^\n]*BEFORE anything is built/, 'a conversation carried on is told the model and the effort again');
    const onSol = await ended('Update the map', () => c.onMessage({ type: 'runAgent', task: 'sync' }));
    assert.deepStrictEqual([onSol.model, onSol.effort], ['gpt-6.2-sol', 'max']);
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'auto' });
    since();

    // Both agents take part in one chat: each is told what went to the other, and what either did says who it was.
    await c.onMessage({ type: 'setSetting', key: 'agent', value: 'claude' });
    const beforeClaude = logged();
    await ended('Update the map', () => c.onMessage({ type: 'runAgent', task: 'sync' }));
    assert.match(logged().slice(beforeClaude.length), /<user_asked>\nAdd a weekly total\n<\/user_asked>\n<answer>\nAll \*\*done\*\* by Codex\./);
    assert.strictEqual(talk().at(-1).agent, undefined, 'what is not marked was Claude Code');
    await c.onMessage({ type: 'setSetting', key: 'agent', value: 'codex' });
    await ended('Rename the door', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the door' }));
    said = since();
    assert.ok(said.includes(`--model gpt-6.2-sol resume ${firstTalk} -|Before the task, for your information.`), 'back with Codex the conversation it had is carried on');
    assert.match(said, /<answer>\nAll done\.\n<\/answer>/, 'and it is told what Claude Code answered meanwhile');
    const held = (await onDisk()).held;
    assert.ok(held.sonnet.id === 'conv-1' && held['codex:gpt-6.2-sol'].id === firstTalk && held['codex:gpt-6.3-astra'], JSON.stringify(held));

    // Another chat starts with nothing known, and going back carries the first one on.
    const shared = c.agents.chat.chat;
    await c.onMessage({ type: 'newChat' });
    await ended('Rename the window', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the window' }));
    said = since();
    assert.ok(said.includes('--model gpt-6.2-sol -|This project uses VibeCanvas') && !said.includes('for your information'), 'a new chat is a new conversation');
    await c.onMessage({ type: 'openChat', chat: shared });
    await ended('Rename the roof', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the roof' }));
    assert.ok(since().includes(`--model gpt-6.2-sol resume ${firstTalk} -|This project uses VibeCanvas`));

    // A conversation Codex no longer has, or one that has outgrown its model, does not stand in the way: the task starts once more in a new one.
    for (const lost of ['00000000-gone', '00000000-long']) {
      c.agents.kept.held.set('codex:gpt-6.2-sol', { id: lost, seen: talk().at(-1).id });
      const again = await ended('Rename the gate', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the gate' }));
      assert.deepStrictEqual([again.error, again.reply, again.steps[0]], ['', 'All **done** by Codex.', 'Started a new conversation: the earlier one could not be carried on'], lost);
      said = since();
      assert.strictEqual(said.split('\nBG:').length - 1, 2, 'tried with it, then without');
      assert.match(said.split('\nBG:')[2], /--model gpt-6\.2-sol -\|Before the task, for your information\.[\s\S]*Rename the roof/, 'and told in short what was said');
      assert.match((await onDisk()).held['codex:gpt-6.2-sol'].id, /^01-codex-\d+$/);
    }

    // One that is open in a terminal or another window is not left behind for a new one: the user is told, and it is kept to be carried on.
    const notOpen = (await onDisk()).held['codex:gpt-6.2-sol'].id;
    c.agents.kept.held.set('codex:gpt-6.2-sol', { id: '00000000-open', seen: talk().at(-1).id });
    const elsewhere = await ended('Rename the hedge', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the hedge' }));
    assert.deepStrictEqual([elsewhere.error, elsewhere.steps], ['Codex still has this conversation open in a terminal or another window. Close it there, then ask again; or start a new chat.', []]);
    assert.strictEqual(since().split('\nBG:').length - 1, 1, 'it was not tried again');
    assert.strictEqual(c.agents.kept.held.get('codex:gpt-6.2-sol').id, '00000000-open');
    c.agents.kept.held.set('codex:gpt-6.2-sol', { id: notOpen, seen: talk().at(-1).id });

    // Stopped by the user: the card says so, and nothing of it is left running.
    c.agents.dismiss();
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename it, slow' });
    await until('the slow task is reading', () => c.snapshot().activity && c.snapshot().activity.running && c.snapshot().activity.steps.length === 1);
    assert.strictEqual(c.snapshot().workingOn, 'camera', 'the block whose file it reads is the one it is working on');
    assert.strictEqual(c.snapshot().agentRunning, true);
    since();
    await c.onMessage({ type: 'runAgent', task: 'sync' });
    assert.strictEqual(since(), '', 'a second task is refused while one is running');
    const working = c.agents.job.child.pid;
    await c.onMessage({ type: 'stopAgent' });
    await until('stopped', () => !c.snapshot().activity.running);
    assert.deepStrictEqual([c.snapshot().activity.error, talk().at(-1).error], ['Stopped.', 'Stopped.']);
    assert.throws(() => process.kill(-working, 0), 'everything it had started is gone');

    // It changed code and left the map as it was: it is not sent back to it. Bringing the map up to date is the user's to ask for, with Update map.
    tidy();
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'persistent' });
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'gpt-6.3-astra' });
    since();
    const forgot = await ended('Change the camera and forget the map', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Change the camera and forget the map' }));
    said = since();
    assert.ok(!said.includes('CLASSIFY:'), 'with one model picked for everything nothing is sized up');
    const runs = said.split('\nBG:').slice(1);
    assert.strictEqual(runs.length, 1, said);
    assert.match(runs[0], /--model gpt-6\.3-astra --config model_reasoning_effort=persistent resume (\S+) -\|/);
    assert.deepStrictEqual([forgot.reply, forgot.error, forgot.effort], ['All **done** by Codex.', '', 'persistent']);
    assert.ok(!forgot.steps.some((step) => /map/.test(step)), forgot.steps.join(' / '));
    assert.strictEqual(talk().at(-1).reply, 'All **done** by Codex.');
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'auto' });
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'auto' });

    // What goes wrong is said in words that help, and what it says while it waits for the internet is no failure.
    const refused = await ended('Add this: model is refused', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Add this: model is refused' }));
    assert.strictEqual(refused.error, 'Codex cannot use the model "gpt-6.3-astra": there may be no model of that name, or your plan may not include it. Pick another model in the bar below the map.');
    const unsigned = await ended('Rename when not signed in', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename when not signed in' }));
    assert.strictEqual(unsigned.error, 'Codex is not signed in. Open a terminal, type codex and sign in there once; then ask again here.');
    const waited = await ended('Rename with no internet here', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename with no internet here' }));
    assert.deepStrictEqual([waited.error, waited.steps], ['', ['Read src/camera.py', 'Waiting for the internet: Codex cannot reach its service', 'Command: pytest']]);
    // While its tools are not known a task is not started: they would work outside the folder it is shut in.
    fs.writeFileSync(tools, 'broken');
    since();
    const unknown = await ended('Rename with broken settings', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename with broken settings' }));
    assert.match(unknown.error, /^Codex could not be started in the background\. .*config\.toml:3:1: expected a value/);
    assert.ok(!since().includes('BG:'), 'it was not started');
    fs.writeFileSync(tools, '[]');

    // Told not to try what it builds, it is started all the same and asked not to run the project.
    await c.onMessage({ type: 'setSetting', key: 'letAgentTry', value: 'no' });
    since();
    await ended('Rename the last one', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the last one' }));
    said = since();
    assert.ok(said.includes('Rename the last one') && said.includes('do not run the project') && !said.includes('mcp_servers'));
    await c.onMessage({ type: 'setSetting', key: 'letAgentTry', value: 'yes' });

    // Once it could not say which models it has: the next task asks it again, so Automatic does not stay without them.
    c.agents.codexModels = [];
    assert.strictEqual(c.agents.model('codex', 'best'), '');
    assert.strictEqual((await ended('Rename once more', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename once more' }))).model, 'gpt-6.2-sol');
    assert.strictEqual(c.snapshot().codexModels.length, 4);

    // Carried on in a terminal, where it can ask: the same conversation, with the model it was held with.
    const lastTalk = (await onDisk()).held['codex:gpt-6.2-sol'].id;
    await c.onMessage({ type: 'continueInTerminal' });
    await until('the conversation is open in a terminal', () => heard().includes(`ARGS:resume --no-daemon --config approval_policy=on-request --sandbox workspace-write --model gpt-6.2-sol ${lastTalk}\n`));
    assert.deepStrictEqual(terminals(), ['VibeCanvas: Codex (gpt-6.2-sol)']);
    assert.ok(c.snapshot().activity === null && talk().at(-1).moved === true);
    // A later task for that model goes there too, for as long as it is open.
    await c.onMessage({ type: 'runAgent', task: 'sync' });
    await until('typed into that terminal', () => /LINE:.*back in step with the code/.test(heard()));
    await closeTerminals();
    since();

    // Automatic can be given other models, by kind or by full name, and planning one of its own.
    await c.onMessage({ type: 'setSetting', key: 'codexPlanModel', value: 'sol' });
    await c.onMessage({ type: 'setSetting', key: 'codexBestModel', value: 'gpt-6.2-astra' });
    assert.deepStrictEqual(['best', 'plan'].map((tier) => c.agents.model('codex', tier)), ['gpt-6.2-astra', 'gpt-6.2-sol']);
    assert.strictEqual((await ended('Suggest where it fits: Count the cats', () => c.onMessage({ type: 'propose', text: 'Count the cats', inside: null }))).model, 'gpt-6.2-sol');
    await c.onMessage({ type: 'setSetting', key: 'codexBestModel', value: '' });
    assert.strictEqual((await ended('Add a cat', () => c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a cat' }))).model, '', 'left as Codex itself is set, no model is named');
    assert.ok(since().includes(`${SHUT} -|`));
    for (const name of ['codex.planModel', 'codex.bestModel']) await setting(name, undefined);

    // In a terminal, for people who want to watch: what is picked goes to the session, whose terminal is named after it.
    await c.onMessage({ type: 'setSetting', key: 'runAgentIn', value: 'terminal' });
    assert.strictEqual(c.snapshot().background, false);
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'default' });
    await c.onMessage({ type: 'runAgent', task: 'sync' });
    await until('Codex started as it is set itself', () => /ARGS:This project uses VibeCanvas.*back in step/.test(heard()));
    assert.deepStrictEqual(terminals(), ['VibeCanvas: Codex']);
    assert.strictEqual(c.snapshot().agentRunning, true);
    await closeTerminals();
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'gpt-6.2-sol' });
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'high' });
    const kept = vscode.workspace.getConfiguration('vibecanvas');
    assert.deepStrictEqual([kept.get('codex.model'), kept.get('codex.effort')], ['gpt-6.2-sol', 'high']);
    assert.deepStrictEqual([kept.get('model'), kept.get('effort')], ['auto', 'auto'], 'what Claude Code is set to is left alone');
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a weekly total' });
    await until('Codex started with the model and the effort', () => /ARGS:--model gpt-6\.2-sol --config model_reasoning_effort=high This project uses VibeCanvas[\s\S]*Add a weekly total/.test(heard()));
    assert.deepStrictEqual(terminals(), ['VibeCanvas: Codex (gpt-6.2-sol, high)']);
    // That session keeps both: a later task for the same model is typed into it, whatever effort is picked by then, and no command goes with it.
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'ultra' });
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a monthly total' });
    await until('typed into the open session', () => /LINE:.*Add a monthly total/.test(heard()));
    assert.deepStrictEqual(terminals(), ['VibeCanvas: Codex (gpt-6.2-sol, high)']);
    assert.ok(!/LINE:\s*\//.test(heard()));
    // Another model has a terminal of its own. This one does not go as far as Ultra, so it gets the most it has.
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'gpt-6-luna' });
    // A task that comes before Codex has said how far that is waits for the answer.
    c.agents.codexModels = null;
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a yearly total' });
    await until('Codex started on the other model', () => /ARGS:--model gpt-6-luna --config model_reasoning_effort=max This project uses VibeCanvas[\s\S]*Add a yearly total/.test(heard()));
    assert.deepStrictEqual(terminals(), ['VibeCanvas: Codex (gpt-6-luna, max)', 'VibeCanvas: Codex (gpt-6.2-sol, high)']);
    await closeTerminals();
    // A session that goes on for hours by itself is for building: anything else for that model has one of its own.
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'gpt-6.3-astra' });
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'persistent' });
    since();
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a daily total' });
    await until('Codex started for hours', () => /ARGS:--model gpt-6\.3-astra --config model_reasoning_effort=persistent This project uses VibeCanvas[\s\S]*Add a daily total/.test(heard()));
    await c.onMessage({ type: 'runAgent', task: 'sync' });
    await until('and another for the map', () => /ARGS:--model gpt-6\.3-astra --config model_reasoning_effort=max This project uses VibeCanvas.*back in step/.test(heard()));
    assert.deepStrictEqual(terminals(), ['VibeCanvas: Codex (gpt-6.3-astra, max)', 'VibeCanvas: Codex (gpt-6.3-astra, persistent)']);
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add an hourly total' });
    await until('the next thing to build goes to the first', () => /LINE:.*Add an hourly total/.test(heard()));
    assert.strictEqual(terminals().length, 2);
    await closeTerminals();
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: 'gpt-6-luna' });
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'ultra' });

    // What is no model's name, or no level of effort, is not saved; typed by hand, it is passed over.
    await c.onMessage({ type: 'setSetting', key: 'codexModel', value: '--yolo' });
    await c.onMessage({ type: 'setSetting', key: 'codexBestModel', value: 'astra --yolo' });
    await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: 'endless' });
    assert.deepStrictEqual(shown('codexModel', 'codexBestModel', 'codexEffort'), ['gpt-6-luna', 'astra', 'ultra']);
    await setting('codex.model', '--yolo');
    await setting('codex.bestModel', '--yolo');
    await setting('codex.effort', 'high -c sandbox_mode=danger-full-access');
    assert.deepStrictEqual([c.agents.chosenModel('codex'), c.agents.model('codex', 'best'), c.agents.effort('codex', 'gpt-6.2-sol', true)], [null, '', '']);
    assert.deepStrictEqual(shown('codexModel', 'codexBestModel', 'codexEffort'), ['auto', '', 'auto']);
    await setting('codex.bestModel', undefined);

    // A Codex from before it could be asked: the model can still be named by hand, and the effort stays within what every model has.
    await setting('codex.model', 'gpt-6.2-sol');
    await setting('codex.effort', 'max');
    await setting('codexPath', standIn('old-codex', `echo "error: unrecognized subcommand 'models'" >&2; exit 2`, '0.140.0'));
    await until('the older Codex could not say', () => c.snapshot().codexModels && c.snapshot().codexModels.length === 0);
    // In the background it would change what its user has it trust, so there it is not started at all.
    await c.onMessage({ type: 'setSetting', key: 'runAgentIn', value: 'background' });
    const old = await ended('Update the map', () => c.onMessage({ type: 'runAgent', task: 'sync' }));
    assert.match(old.error, /^This version of Codex cannot work in the background\. Update Codex, or have it work in a terminal: /);
    assert.ok(!/^(BG|LOOK):/m.test(since()));
    await c.onMessage({ type: 'setSetting', key: 'runAgentIn', value: 'terminal' });
    fs.writeFileSync(codexLog, '');
    await c.onMessage({ type: 'runAgent', task: 'sync' });
    await until('the older Codex started', () => /ARGS:--model gpt-6\.2-sol --config model_reasoning_effort=high This project/.test(heard()));
    await closeTerminals();
    // On Automatic it is left to its own settings: which model is the strongest is not known.
    await setting('codex.model', undefined);
    await c.onMessage({ type: 'runAgent', task: 'sync' });
    await until('the older Codex started as it is set', () => /ARGS:--config model_reasoning_effort=high This project/.test(heard()));
    await closeTerminals();
    // A program that cannot be started at all is no answer either, and nothing else comes of it.
    const broken = path.join(path.dirname(root), 'broken-codex');
    fs.writeFileSync(broken, 'not a program', { mode: 0o755 });
    await setting('codexPath', broken);
    await until('the broken one is found', () => c.agents.found.get('codex') === broken);
    await c.agents.askCodexModels();
    assert.deepStrictEqual(c.snapshot().codexModels, []);

    // The chats of these tasks are deleted one by one, with what either agent remembers of them; the first one is as it was left.
    for (const { id } of c.agents.chat.chats) if (id !== before) c.agents.deleteChat(id);
    await c.onMessage({ type: 'openChat', chat: before });
    assert.deepStrictEqual(c.agents.chat.chats.map((x) => x.id), [before]);
    assert.ok(!(await fs.promises.readFile(chatFile, 'utf8').then(() => onDisk()).then(JSON.stringify)).includes('codex'), 'nothing of them is left on disk');

    // Back to Claude Code alone and a map just written, as the rest of this test has it.
    for (const file of [cameraPy, path.join(root, 'src', 'extra.py'), mapFile]) fs.utimesSync(file, new Date(), new Date());
    for (const name of ['codex.model', 'codex.effort']) await setting(name, undefined);
    await setting('codexPath', '/nonexistent/codex');
    await c.onMessage({ type: 'setSetting', key: 'agent', value: 'auto' });
    await until('Claude Code alone again', () => c.snapshot().agents.length === 1 && c.snapshot().agent === 'claude');
    console.log('CODEX: yes');
  };
  await codexAtWork();

  // ---- closing the canvas gives its pane back ----
  const panes = () => vscode.window.tabGroups.all.map((g) => `${g.viewColumn}:${g.tabs.map((t) => t.label).join(',')}`).join(' | ');
  // (The file made for the earlier steps is gone by now; this one is still there.)
  const extraPy = path.join(root, 'src', 'extra.py');
  assert.ok(fs.existsSync(extraPy) && fs.existsSync(path.join(root, 'AGENTS.md')));
  const closeCode = async () => {
    for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) if (!(t.input instanceof vscode.TabInputWebview)) await vscode.window.tabGroups.close(t);
  };
  // Which pane a file's tab is in, once it is the tab shown there. Read from the tabs themselves: the editor
  // that has the keyboard, which shownCode() reads, only follows a new pane while this test window is in front.
  const paneShowing = (file) => {
    for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) if (t.isActive && t.input instanceof vscode.TabInputText && t.input.uri.fsPath === file) return g.viewColumn;
    return null;
  };
  // Another tab shares the canvas's pane, and a second pane is in front when the canvas is closed.
  await closeCode();
  c.panel.reveal(c.panel.viewColumn, false);
  await until('the canvas keeps its pane', () => c.panel.active && c.pane && c.pane.column === c.panel.viewColumn);
  const sharedColumn = c.panel.viewColumn;
  await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'src', 'camera.py')), { viewColumn: sharedColumn, preview: false });
  c.panel.reveal(sharedColumn, false);
  await until('the canvas is in front of its neighbour', () => c.panel.active);
  await openInVsCode(extraPy);
  await until('a second pane is in front', () => shownCode() && shownCode().document.uri.fsPath === extraPy && shownCode().viewColumn !== sharedColumn, 8000).catch((err) => {
    const e = shownCode();
    throw new Error(`${err.message}; panes: ${panes()}; code shown: ${e ? e.document.uri.fsPath + '@' + e.viewColumn : 'none'}; expected ${extraPy}; pane in front ${vscode.window.tabGroups.activeTabGroup.viewColumn}; canvas active ${c.panel && c.panel.active} at ${c.panel && c.panel.viewColumn}`);
  });
  const besideColumn = shownCode().viewColumn;
  const front = () => vscode.window.tabGroups.activeTabGroup.viewColumn;
  const trail = [`before ${front()}`];
  c.panel.dispose();
  await until('the canvas is closed', () => !c.panel && !vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.input instanceof vscode.TabInputWebview)));
  trail.push(`closed ${front()}`);
  await c.paneWork;
  trail.push(`given back ${front()}`);
  assert.strictEqual(c.pane, null);
  await until('the pane the user was in is in front again', () => front() === besideColumn, 3000).catch((err) => {
    throw new Error(`${err.message}: ${trail.join(', ')}, now ${front()}; panes ${panes()}`);
  });
  console.log('PANE GIVEN BACK: ' + trail.join(', '));
  // The pane the canvas was in takes files again.
  await vscode.commands.executeCommand(sharedColumn === 1 ? 'workbench.action.focusFirstEditorGroup' : 'workbench.action.focusSecondEditorGroup');
  const rules = path.join(root, 'AGENTS.md');
  await openInVsCode(rules);
  await until('a file opens and is shown', () => paneShowing(rules) !== null).catch((err) => {
    throw new Error(`${err.message}; panes: ${panes()}; pane in front ${front()}; test window in front: ${vscode.window.state.focused}`);
  });
  assert.strictEqual(paneShowing(rules), sharedColumn, 'files open in the pane the canvas was in again: ' + panes());

  // With the canvas as the only thing open, closing it leaves one ordinary pane, not a kept empty one.
  await closeCode();
  await vscode.commands.executeCommand('vibecanvas.open');
  await until('the canvas is back and keeps its pane', () => c.panel && c.panel.active && c.pane && c.pane.column === c.panel.viewColumn);
  assert.strictEqual(vscode.window.tabGroups.all.length, 1, panes());
  c.panel.dispose();
  await until('the canvas is closed again', () => !c.panel);
  await c.paneWork;
  await sleep(300);
  await openInVsCode(extraPy);
  await until('the file is open', () => paneShowing(extraPy) !== null);
  assert.strictEqual(vscode.window.tabGroups.all.length, 1, 'the file opened in the pane the canvas left: ' + panes());
  await vscode.commands.executeCommand('vibecanvas.open');
  await until('the canvas is open for the rest', () => !!c.panel);

  // Broken JSON keeps the last good map on screen and says so.
  fs.writeFileSync(path.join(dir, 'graph.json'), '{ "nodes": [');
  await until('error reported', () => !!c.error);
  assert.strictEqual(c.graph.nodes.length, 11);

  // ---- a project with nothing in it yet: words become a plan of the whole system before anything is built ----
  fs.rmSync(path.join(dir, 'graph.json'));
  fs.rmSync(path.join(dir, 'inside'), { recursive: true, force: true });
  await until('there is no map any more', () => !c.hasGraph && !c.error && c.graph.nodes.length === 0);
  // (Back to the usual way of running the agent, as a new user has it: in the background, with no terminal open.)
  await vscode.workspace.getConfiguration('vibecanvas').update('runAgentIn', undefined, vscode.ConfigurationTarget.Global);
  for (const t of vscode.window.terminals) if (t.name.startsWith('VibeCanvas')) t.dispose();
  await until('the terminals are closed', () => c.snapshot().agentRunning === false && !c.agents.has('claude', 'best'));
  await c.onMessage({ type: 'setItems', items: [] });
  c.agents.dismiss();
  const beforeFresh = logged();
  await c.onMessage({ type: 'plan', text: 'A diary for our allotment group', inside: null });
  await until('plan of a new system finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Plan: A diary for our allotment group' && !c.snapshot().activity.running).catch((err) => {
    const a = c.snapshot().activity;
    throw new Error(`${err.message}; task shown: ${a ? JSON.stringify({ title: a.title, running: a.running, error: a.error }) : 'none'}; busy: ${c.agents.busy}; waiting on the canvas: ${JSON.stringify(c.snapshot().items.map((i) => [i.type, i.state]))}; map blocks: ${c.graph.nodes.length}`);
  });
  const freshLog = logged().slice(beforeFresh.length);
  assert.match(freshLog, new RegExp('--model opus [^|]*--tools Read,Glob,Grep,Write,Edit\\|' + TOLD + 'This project uses VibeCanvas[^\\n]*starting a new system[^\\n]*SEE A PLAN'), 'the plan is made by the best model, which may read and write the plan only');
  assert.match(freshLog, /"title"[\s\S]*What the user wrote:\nA diary for our allotment group/);
  assert.strictEqual(c.snapshot().lastChange === null || c.snapshot().lastChange.title !== 'Plan: A diary for our allotment group', true, 'a plan is not a change to undo');
  fs.writeFileSync(path.join(dir, 'proposal.json'), JSON.stringify({
    title: 'Allotment diary',
    about: 'Members note what they did on the plot.',
    summary: 'Two parts to start with.',
    nodes: [{ id: 'sign-in', label: 'Sign in', kind: 'ui' }, { id: 'diary', label: 'Diary', kind: 'ui' }],
    edges: [{ from: 'sign-in', to: 'diary', label: 'who is writing', main: true }],
  }));
  await until('the plan of the new system is shown', () => c.snapshot().proposal && c.snapshot().proposal.title === 'Allotment diary');
  assert.strictEqual(c.snapshot().proposal.about, 'Members note what they did on the plot.');
  assert.strictEqual(c.snapshot().hasGraph, false, 'there is still no map: nothing is built yet');
  // Agreed to: it is built under the plan's own name.
  c.agents.dismiss();
  const beforeFreshBuild = logged();
  await c.onMessage({ type: 'proposalAccept' });
  await until('build of the new system finished', () => c.snapshot().activity && c.snapshot().activity.title === 'Build: Allotment diary' && !c.snapshot().activity.running);
  assert.match(logged().slice(beforeFreshBuild.length), /approved the plan in \.vibecanvas\/proposal\.json[^\n]*its title and about when it has them/);
  assert.doesNotMatch(logged().slice(beforeFreshBuild.length), /also marked other changes/, 'nothing else was waiting, so nothing else is mentioned');

  // ---- the chats: kept from one session to the next, carried on by the agent, started anew and picked again when asked ----
  const lastTurn = () => c.agents.chat.turns[c.agents.chat.turns.length - 1];
  const finished = (title) => until(`"${title}" finished`, () => c.snapshot().activity && c.snapshot().activity.title === title && !c.snapshot().activity.running);
  /** Runs one task and gives back what the stand-in agent was started with for it. */
  const runAndLog = async (message, title) => {
    c.agents.dismiss();
    const from = logged().length;
    await c.onMessage(message);
    await finished(title);
    return logged().slice(from);
  };
  assert.deepStrictEqual([lastTurn().title, lastTurn().reply], ['Build: Allotment diary', 'All done.']);
  const saidSoFar = c.agents.chat.turns.length;
  assert.ok(saidSoFar >= 20 && saidSoFar <= 40, 'every task that ran in the background is there: ' + saidSoFar);
  const planTurn = c.agents.chat.turns.find((t) => t.title === 'Plan: A diary for our allotment group');
  assert.deepStrictEqual([planTurn.kind, planTurn.words], ['Plan', 'A diary for our allotment group']);
  let disk = await onDisk();
  assert.deepStrictEqual(disk.turns, JSON.parse(JSON.stringify(c.agents.chat.turns)), 'what is on disk is what the canvas shows');
  assert.strictEqual(disk.next, lastTurn().id + 1);

  // The window is closed and opened again: the chat is read back, and the next task carries on where its model left off.
  disk.held.sonnet = { id: 'conv-from-disk', seen: lastTurn().id };
  fs.writeFileSync(chatFile, JSON.stringify(disk));
  await c.agents.load();
  assert.strictEqual(c.agents.chat.turns.length, saidSoFar);
  let ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --resume conv-from-disk --tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas/, 'carried on, with nothing to be told: it had heard everything');
  assert.deepStrictEqual((await onDisk()).held.sonnet, { id: 'conv-1', seen: lastTurn().id }, 'the conversation goes on under the name Claude Code now gives it');

  // A conversation that Claude Code no longer has does not stand in the way: the task starts once more in a new one,
  // told what was said so far. (Claude Code has two ways of saying so; both are understood.)
  for (const [gone, logs] of [['conv-gone', 'GONE'], ['conv-lost', 'LOST']]) {
    disk = await onDisk();
    disk.held.sonnet = { id: gone, seen: lastTurn().id };
    fs.writeFileSync(chatFile, JSON.stringify(disk));
    await c.agents.load();
    ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
    assert.match(ran, new RegExp(`^${logs}:-p [^\\n]*--model sonnet --resume ${gone} [^\\n]*\\nBG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --tools Read,Glob,Grep,Write,Edit\\|Before the task, for your information\\.`));
    assert.strictEqual(ran.match(/<request>/g).length, 8, 'the newest eight requests of the chat');
    assert.match(ran, /\(\d+ earlier requests are left out\)/);
    assert.match(ran, /Now the task itself\.\n\nThis project uses VibeCanvas[^\n]*back in step with the code/);
    assert.deepStrictEqual([c.snapshot().activity.error, c.snapshot().activity.reply, c.snapshot().activity.steps], ['', 'All done.', ['Started a new conversation: the earlier one could not be carried on', 'Read src/camera.py', 'Command: pytest']]);
    assert.deepStrictEqual((await onDisk()).held.sonnet, { id: 'conv-1', seen: lastTurn().id });
    assert.deepStrictEqual(lastTurn().steps, c.snapshot().activity.steps, 'the chat says that a new conversation was started');
  }

  // The same when the conversation has outgrown the model.
  disk = await onDisk();
  disk.held.sonnet = { id: 'conv-long', seen: lastTurn().id };
  fs.writeFileSync(chatFile, JSON.stringify(disk));
  await c.agents.load();
  ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^LONG:[^\n]*--resume conv-long [^\n]*\nBG:-p [^|]*--model sonnet --tools Read,Glob,Grep,Write,Edit\|Before the task, for your information\./);
  assert.deepStrictEqual([c.snapshot().activity.error, c.snapshot().activity.reply], ['', 'All done.']);
  assert.strictEqual((await onDisk()).held.sonnet.id, 'conv-1');

  // A task that fails for a reason of its own is not started again, and the conversation is kept for the next one.
  disk = await onDisk();
  disk.held.sonnet = { id: 'conv-limit', seen: lastTurn().id };
  fs.writeFileSync(chatFile, JSON.stringify(disk));
  await c.agents.load();
  ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^LIMIT:[^\n]*--resume conv-limit [^\n]*\n$/, 'tried once');
  assert.deepStrictEqual([c.snapshot().activity.error, c.snapshot().activity.steps], ['You have reached your usage limit. It resets at 3pm.', []]);
  assert.strictEqual((await onDisk()).held.sonnet.id, 'conv-limit');
  assert.strictEqual(lastTurn().error, 'You have reached your usage limit. It resets at 3pm.', 'what went wrong is part of the chat');

  // Started again without the conversation and failing all the same: the fault was not the conversation's, so it is kept.
  disk = await onDisk();
  disk.held.opus = { id: 'conv-long', seen: lastTurn().id };
  fs.writeFileSync(chatFile, JSON.stringify(disk));
  await c.agents.load();
  ran = await runAndLog({ type: 'runAgent', task: 'build', text: 'This cannot be done' }, 'This cannot be done');
  assert.match(ran, /LONG:[^\n]*--model opus --resume conv-long [^\n]*\nBG:-p [^|]*--model opus --settings [^|]*\|Before the task/);
  assert.deepStrictEqual([c.snapshot().activity.error, c.snapshot().activity.steps], ['API Error: 529 Overloaded', []]);
  assert.strictEqual((await onDisk()).held.opus.id, 'conv-long');

  // A new chat: the agent starts with nothing remembered. The chat that was under way stays, to be read and to be picked again.
  // (The last task was carried on in a terminal, which is still open: it holds the conversation of the chat that is left.)
  await c.onMessage({ type: 'continueInTerminal' });
  await until('carried on in a terminal', () => c.agents.has('claude', 'best') && /ARGS:--model opus --resume conv-2/.test(logged()));
  assert.strictEqual(lastTurn().moved, true);
  const firstChat = c.agents.chat.chat;
  const saidBefore = c.agents.chat.turns.length;
  const heldFirst = (await onDisk()).held;
  assert.deepStrictEqual([heldFirst.sonnet.id, heldFirst.opus.id], ['conv-limit', 'conv-long'], 'each model that took part in it has its conversation');
  assert.deepStrictEqual(c.agents.chat.chats.map((x) => [x.id, x.title, x.count]), [[1, 'Update the map', saidBefore]], 'so far it has all been one chat');
  await c.onMessage({ type: 'newChat' });
  disk = await onDisk();
  const secondChat = disk.next;
  assert.deepStrictEqual([c.agents.chat.fresh, c.agents.chat.turns, c.agents.chat.chat], [true, [], secondChat], 'the new chat has nothing in it yet');
  assert.strictEqual(c.snapshot().activity, null);
  assert.strictEqual(c.agents.has('claude'), false, 'the canvas no longer types into that terminal');
  assert.deepStrictEqual(terminals(), ['VibeCanvas: Claude Code (opus)'], 'which stays open, for the user to finish there');
  assert.strictEqual(c.snapshot().agentRunning, false);
  assert.deepStrictEqual(c.agents.chat.chats.map((x) => [x.id, x.count]), [[firstChat, saidBefore]], 'what was said is still there, to be chosen');
  assert.deepStrictEqual([disk.held, disk.chat, disk.shelved, disk.turns.length], [{}, secondChat, { [firstChat]: heldFirst }, saidBefore], 'and the conversations the agent had in it wait for it');
  ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas/, 'no conversation is carried on, and nothing of the old chat is told');
  assert.strictEqual(c.agents.chat.fresh, false);
  assert.deepStrictEqual([lastTurn().chat, lastTurn().id, c.agents.chat.turns.length], [secondChat, secondChat, 1], 'the first request of the new chat');
  // Another model in the new chat is told of the new chat only.
  ran = await runAndLog({ type: 'runAgent', task: 'build', text: 'Add a welcome page' }, 'Add a welcome page');
  assert.match(ran, /--model opus --settings [^|]*\|Before the task, for your information\./);
  assert.deepStrictEqual(ran.match(/<user_asked>\n[^\n]*\n/g), ['<user_asked>\nUpdate the map\n']);
  assert.deepStrictEqual([lastTurn().words, lastTurn().chat], ['Add a welcome page', secondChat]);
  assert.doesNotMatch(logged(), /LINE:.*Add a welcome page/, 'nothing was typed into the terminal of the old chat');
  for (const t of vscode.window.terminals) if (t.name.startsWith('VibeCanvas')) t.dispose();
  await until('that terminal is closed', () => terminals().length === 0);
  assert.deepStrictEqual(c.agents.chat.chats.map((x) => [x.id, x.title, x.count]), [[secondChat, 'Update the map', 2], [firstChat, 'Update the map', saidBefore]], 'the chat used last is the first to choose from');

  // Back to the first chat: it is the one shown, and the agent carries on the conversation it had in it.
  const heldSecond = (await onDisk()).held;
  assert.deepStrictEqual(heldSecond, { sonnet: { id: 'conv-1', seen: secondChat }, opus: { id: 'conv-1', seen: secondChat + 1 } });
  assert.strictEqual(c.snapshot().activity.reply, 'All done.');
  await c.onMessage({ type: 'openChat', chat: firstChat });
  assert.deepStrictEqual([c.agents.chat.chat, c.agents.chat.fresh, c.agents.chat.turns.length], [firstChat, false, saidBefore]);
  assert.strictEqual(c.snapshot().activity, null, 'the last answer belongs to the chat that was left, and went with it');
  disk = await onDisk();
  assert.deepStrictEqual([disk.chat, disk.held, disk.shelved], [firstChat, heldFirst, { [secondChat]: heldSecond }]);
  ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^LIMIT:[^\n]*--model sonnet --resume conv-limit /, 'the conversation of that chat, and no other');
  assert.doesNotMatch(ran, /Add a welcome page/, 'nothing of the other chat is told');
  assert.deepStrictEqual([lastTurn().chat, c.agents.chat.turns.length], [firstChat, saidBefore + 1], 'what is asked now is part of the chat that was picked');
  assert.deepStrictEqual(c.agents.chat.chats.map((x) => x.id), [firstChat, secondChat]);
  // And to the second again: its own conversation, told only what it missed there.
  await c.onMessage({ type: 'openChat', chat: secondChat });
  assert.deepStrictEqual([c.agents.chat.chat, c.agents.chat.turns.map((t) => t.title)], [secondChat, ['Update the map', 'Add a welcome page']]);
  ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^BG:-p [^|]*--model sonnet --resume conv-1 --tools [^|]*\|Before the task, for your information\./);
  assert.deepStrictEqual(ran.match(/<user_asked>\n[^\n]*\n/g), ['<user_asked>\nAdd a welcome page\n']);
  // A chat that is not there, or the one under way already, changes nothing. Nor does anything that is not a number.
  const asItWas = JSON.stringify(c.agents.chat);
  for (const chat of [secondChat, 9999, 0, -1, 1.5, '1', null, undefined]) await c.onMessage({ type: 'openChat', chat });
  for (const chat of [9999, '1', null]) await c.onMessage({ type: 'deleteChat', chat });
  assert.strictEqual(JSON.stringify(c.agents.chat), asItWas);
  assert.strictEqual(c.snapshot().activity.reply, 'All done.', 'and the last answer stays where it is');

  // While the agent works, the chat it works in stays the one under way, and no chat is deleted.
  c.agents.dismiss();
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Tidy the names, slow' });
  await until('a task is under way', () => c.snapshot().activity && c.snapshot().activity.running && c.snapshot().activity.steps.length === 1);
  await c.onMessage({ type: 'openChat', chat: firstChat });
  await c.onMessage({ type: 'newChat' });
  await c.deleteChat(firstChat, true);
  await c.deleteChat(secondChat, true);
  assert.deepStrictEqual([c.agents.chat.chat, c.agents.chat.chats.map((x) => x.id)], [secondChat, [secondChat, firstChat]]);
  await c.onMessage({ type: 'stopAgent' });
  await until('stopped', () => !c.snapshot().activity.running);
  assert.deepStrictEqual([lastTurn().title, lastTurn().error, lastTurn().chat], ['Tidy the names, slow', 'Stopped.', secondChat]);

  // A chat that is deleted is gone whole, on the canvas and on disk. Another one than the chat under way leaves that one as it is.
  await c.deleteChat(firstChat, true);
  assert.deepStrictEqual([c.agents.chat.chat, c.agents.chat.chats.map((x) => [x.id, x.count]), c.agents.chat.turns.length], [secondChat, [[secondChat, 4]], 4]);
  assert.strictEqual(c.snapshot().activity.error, 'Stopped.', 'the last task of the chat under way stays');
  disk = await onDisk();
  assert.deepStrictEqual([disk.shelved, disk.turns.every((t) => t.chat === secondChat), disk.turns.length], [{}, true, 4]);
  assert.strictEqual(disk.held.sonnet.id, 'conv-1');
  // The chat under way: a new one takes its place, and the agent starts from nothing. The numbers go on.
  const numbered = disk.next;
  await c.deleteChat(secondChat, true);
  assert.deepStrictEqual([c.agents.chat.turns, c.agents.chat.fresh, c.agents.chat.chats, c.agents.chat.chat], [[], true, [], numbered]);
  assert.strictEqual(c.snapshot().activity, null, 'the last answer goes with it: it was part of the chat');
  assert.deepStrictEqual(await onDisk(), { version: 1, next: numbered, chat: numbered, held: {}, shelved: {}, turns: [] });
  ran = await runAndLog({ type: 'runAgent', task: 'sync' }, 'Update the map');
  assert.match(ran, /^BG:-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --tools Read,Glob,Grep,Write,Edit\|This project uses VibeCanvas/);
  assert.deepStrictEqual(c.agents.chat.turns.map((t) => [t.id, t.chat, t.title]), [[numbered, numbered, 'Update the map']]);
  // A file that cannot be read costs the chat and nothing else.
  await c.agents.saved;
  fs.writeFileSync(chatFile, '{ not json');
  await c.agents.load();
  assert.strictEqual(c.agents.chat.turns.length, 1, 'what this session knows is kept');

  // The window is closed in the middle of a task: the chat keeps what was asked, and that it was not finished.
  // (Last of all: this is the end of the agent side for this window.)
  // First before Claude Code has so much as taken the task: its conversation then knows nothing of it, and is not said to.
  c.agents.dismiss();
  // (The file is still the damaged one from just above: what the session holds is what counts, and what is written next.)
  const heldBefore = JSON.parse(JSON.stringify(Object.fromEntries(c.agents.kept.held)));
  assert.deepStrictEqual(heldBefore, { sonnet: { id: 'conv-1', seen: numbered } });
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the alert block, slow to start' });
  await until('the task is under way', () => c.snapshot().activity && c.snapshot().activity.running);
  await new Promise((done) => setTimeout(done, 400));
  assert.deepStrictEqual(c.snapshot().activity.steps, []);
  c.agents.dispose();
  let closed = JSON.parse(fs.readFileSync(chatFile, 'utf8'));
  assert.deepStrictEqual(closed.turns.map((t) => [t.id, t.title, t.error, t.steps]), [
    [numbered, 'Update the map', '', ['Read src/camera.py', 'Command: pytest']],
    [numbered + 1, 'Rename the alert block, slow to start', 'Stopped: the window was closed before it finished.', []],
  ], 'written before the window is gone');
  assert.deepStrictEqual(closed.held, heldBefore, 'the next task for that model is told of it');
  await new Promise((done) => setTimeout(done, 300));
  assert.strictEqual(c.agents.chat.turns.length, 2, 'the task that was cut short is kept once');
  // And once Claude Code had taken the task: its conversation is there to be carried on, and knows what was asked.
  const beforeLast = logged().length;
  await c.onMessage({ type: 'runAgent', task: 'build', text: 'Rename the alert block, slow' });
  await until('the last task is under way', () => c.snapshot().activity && c.snapshot().activity.running && c.snapshot().activity.steps.length === 1);
  assert.match(logged().slice(beforeLast), /--model sonnet --resume conv-1 [^|]*\|Before the task[\s\S]*<user_asked>\nRename the alert block, slow to start\n<\/user_asked>\n<outcome>\nIt stopped without finishing: Stopped: the window was closed before it finished\.\n<\/outcome>/);
  c.agents.dispose();
  closed = JSON.parse(fs.readFileSync(chatFile, 'utf8'));
  assert.deepStrictEqual(closed.turns.map((t) => [t.id, t.title, t.error, t.steps]).slice(-1), [[numbered + 2, 'Rename the alert block, slow', 'Stopped: the window was closed before it finished.', ['Read src/camera.py']]]);
  assert.deepStrictEqual(closed.held, { sonnet: { id: 'conv-1', seen: numbered + 2 } });

  // The run buttons above the map. Each runs its command as a task of its own, in the project folder or in the
  // folder it names, and the canvas follows how the run goes: finished, failed with the number it gave, or stopped.
  // (The map was taken away earlier on: one of its own is written for this, and taken away again after.)
  const hadMap = fs.existsSync(path.join(dir, 'graph.json'));
  const runMap = hadMap ? JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8')) : { title: 'Run buttons', nodes: [{ id: 'camera', label: 'Camera', status: 'built' }], edges: [] };
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  runMap.run = [
    { name: 'Say hello', command: 'echo hello > said.txt', at: 'camera', main: true },
    { name: 'Fail on purpose', command: 'exit 3' },
    { name: 'Keep going', command: 'sleep 30' },
    { name: 'Where am I', command: 'pwd > where.txt', folder: 'sub' },
  ];
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(runMap));
  await until('the run buttons', () => (c.snapshot().runs || []).length === 4);
  const runOf = (name) => c.snapshot().runs.find((b) => b.name === name);
  const going = (name) => vscode.tasks.taskExecutions.filter((t) => t.task.definition.type === 'vibecanvas' && t.task.definition.name === name).length;
  const said = () => (fs.existsSync(path.join(root, 'said.txt')) ? fs.readFileSync(path.join(root, 'said.txt'), 'utf8').trim() : '');
  assert.deepStrictEqual(runOf('Say hello'), { name: 'Say hello', command: 'echo hello > said.txt', about: '', main: true, at: 'camera', original: 'echo hello > said.txt', state: 'idle' });
  assert.strictEqual(runOf('Fail on purpose').main, undefined, 'only the one marked main stands on the map');
  await c.onMessage({ type: 'run', name: 'Say hello' });
  await until('a run that finishes', () => runOf('Say hello').state === 'done', 20000);
  assert.strictEqual(said(), 'hello');
  await c.onMessage({ type: 'run', name: 'Where am I' });
  await until('a run in its own folder', () => runOf('Where am I').state === 'done', 20000);
  assert.strictEqual(fs.realpathSync(fs.readFileSync(path.join(root, 'sub', 'where.txt'), 'utf8').trim()), fs.realpathSync(path.join(root, 'sub')));
  await c.onMessage({ type: 'run', name: 'Fail on purpose' });
  await until('a run that fails', () => runOf('Fail on purpose').state === 'failed', 20000);
  assert.strictEqual(runOf('Fail on purpose').code, 3, 'with the number it ended with');
  await c.onMessage({ type: 'run', name: 'Keep going' });
  await until('a run that keeps going', () => runOf('Keep going').state === 'running' && going('Keep going') === 1, 20000);
  await c.onMessage({ type: 'stopRun', name: 'Keep going' });
  await until('stopped', () => runOf('Keep going').state === 'idle' && going('Keep going') === 0, 20000);
  assert.strictEqual(runOf('Keep going').code, undefined, 'a stop is not a problem');
  // Run again while it runs: the run before is stopped first, and one goes on.
  await c.onMessage({ type: 'run', name: 'Keep going' });
  await until('running', () => runOf('Keep going').state === 'running' && going('Keep going') === 1, 20000);
  await c.onMessage({ type: 'run', name: 'Keep going' });
  await until('running again', () => runOf('Keep going').state === 'running' && going('Keep going') === 1, 20000);
  await sleep(1000);
  assert.deepStrictEqual([runOf('Keep going').state, going('Keep going')], ['running', 1], 'and keeps going');
  await c.onMessage({ type: 'stopRun', name: 'Keep going' });
  await until('stopped again', () => runOf('Keep going').state === 'idle' && going('Keep going') === 0, 20000);

  // The user's own words: run, and kept for the next press; Back to the original undoes that.
  await c.onMessage({ type: 'run', name: 'Say hello', command: 'echo changed > said.txt' });
  await until('the changed words run', () => runOf('Say hello').state === 'done' && said() === 'changed', 20000);
  assert.deepStrictEqual([runOf('Say hello').command, runOf('Say hello').original], ['echo changed > said.txt', 'echo hello > said.txt']);
  await c.onMessage({ type: 'resetRun', name: 'Say hello' });
  assert.strictEqual(runOf('Say hello').command, 'echo hello > said.txt');
  // Words kept without running them go when the map's own command is rewritten: they were a change to the old one.
  await c.onMessage({ type: 'editRun', name: 'Say hello', command: 'echo kept > said.txt' });
  assert.strictEqual(runOf('Say hello').command, 'echo kept > said.txt');
  runMap.run[0].command = 'echo hello again > said.txt';
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(runMap));
  await until('the rewritten command', () => runOf('Say hello').original === 'echo hello again > said.txt');
  assert.strictEqual(runOf('Say hello').command, 'echo hello again > said.txt');
  // Only what the map lists is run.
  await c.onMessage({ type: 'run', name: 'Not on the map', command: 'echo no > nope.txt' });
  await sleep(1500);
  assert.ok(!fs.existsSync(path.join(root, 'nope.txt')));
  delete runMap.run;
  if (hadMap) fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(runMap));
  else fs.rmSync(path.join(dir, 'graph.json'));
  await until('no run buttons', () => c.snapshot().runs.length === 0);
  fs.rmSync(path.join(root, 'said.txt'), { force: true });
  fs.rmSync(path.join(root, 'sub'), { recursive: true, force: true });
  console.log('RUN BUTTONS: yes');

  // What an earlier version had left on the disk was cleared meanwhile, and closing the window leaves nothing.
  assert.deepStrictEqual([fs.existsSync(earlier), fs.existsSync(path.join(earlier, 'snapshots'))], [true, false]);
  await c.beginChange('The last change');
  assert.ok(fs.existsSync(c.snaps.store));
  await c.close();
  assert.strictEqual(fs.existsSync(path.dirname(c.snaps.store)), false);

  console.log('HOST TESTS PASSED');
};
