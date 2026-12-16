// How the canvas starts each coding agent, and what it makes of the lines they print. The lines of
// Codex are the ones the real program printed (0.177.4), shortened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { claude } from '../src/extension/claude.ts';
import { codex } from '../src/extension/codex.ts';
import type { News, Start } from '../src/extension/program.ts';
import { inWords, takeApart, unwrap } from '../src/extension/shell.ts';

const ROOT = '/work/pets';
const start = (more: Partial<Start> = {}): Start => ({ model: '', effort: '', reach: 'build', tries: true, found: [], ...more });

// ---- what a command line does, in plain words ----

/** The steps a command comes to, with the file it ends on behind an arrow. */
const said = (line: string) => {
  const w = inWords(line, ROOT, (file) => path.relative(ROOT, file) || file);
  return w && w.steps.join('; ') + (w.file ? ` -> ${w.file}` : '');
};

test('a command that only looks around is told in plain words', () => {
  const cases: [string, string][] = [
    // Reading.
    ['cat src/a.py', 'Read src/a.py -> src/a.py'],
    ["sed -n '1,40p' src/a.py && cat 'my notes.txt'", 'Read src/a.py, my notes.txt -> my notes.txt'],
    ['sed -n 1,200p .vibecanvas/AGENT_GUIDE.md', 'Read .vibecanvas/AGENT_GUIDE.md -> .vibecanvas/AGENT_GUIDE.md'],
    ['sed -n -e 1,5p -e 9p a.py', 'Read a.py -> a.py'],
    ['head -n 20 a.py; tail -c 100 b.py', 'Read a.py, b.py -> b.py'],
    ['nl -ba src/a.py | sed -n 1,80p', 'Read src/a.py -> src/a.py'],
    ['wc -l src/*.py', 'Read src/*.py'],
    ['cat a.py a.py', 'Read a.py -> a.py'],
    ['jq .nodes .vibecanvas/graph.json', 'Read .vibecanvas/graph.json -> .vibecanvas/graph.json'],
    ['cat < a.py', 'Read a.py -> a.py'],
    ['cat "$HOME/x"', 'Read $HOME/x -> $HOME/x'],
    ['cat a.py 2>/dev/null || true', 'Read a.py -> a.py'],
    ['cat a.py 2>&1', 'Read a.py -> a.py'],
    ['cat README.md\n\n# the rest\ncat src/a.py', 'Read README.md, src/a.py -> src/a.py'],
    ['cat README.md \\\n  src/a.py', 'Read README.md, src/a.py -> src/a.py'],
    ["echo '--- a' && cat a.py && printf '\\n' && pwd", 'Read a.py -> a.py'],
    // From another folder.
    ['cd src && cat a.py', 'Read src/a.py -> src/a.py'],
    ['cd /work/pets/src && cat ../README.md', 'Read README.md -> README.md'],
    // Searching.
    ['rg "open_door" src', 'Searched for open_door'],
    ["rg -n --glob '*.py' 'def (open|close)' src tests", 'Searched for def (open|close)'],
    ['rg -nC 3 crop src', 'Searched for crop'],
    ['grep -rn -A 2 "crop" src | head -20', 'Searched for crop'],
    ['LC_ALL=C grep -e one -e two a.txt', 'Searched for one'],
    ['git grep -n door', 'Searched for door'],
    ["find . -name '*.py' -not -path './.venv/*' | sort | head", 'Searched for *.py'],
    ["rg --files -g '*.ts'", 'Searched for *.ts'],
    // Looking through a folder.
    ['ls -la', 'Looked through the project'],
    ['ls src', 'Looked through src'],
    ['tree -L 2 src', 'Looked through src'],
    ['rg --files', 'Looked through the project'],
    ['git ls-files | wc -l', 'Looked through the project'],
    ['find src -maxdepth 2 -type f', 'Looked through src'],
    // Several of these in one line, in the order they are done.
    ['ls && cat a.py && rg door', 'Looked through the project; Read a.py; Searched for door -> a.py'],
    // Writing a whole file.
    ["cat > src/new.py <<'EOF'\nimport os\nprint('$x')\nEOF", 'Wrote src/new.py -> src/new.py'],
    ['cat > "my notes.txt" << END\nhello\nEND\n', 'Wrote my notes.txt -> my notes.txt'],
    ['printf "x" > out.txt', 'Wrote out.txt -> out.txt'],
    ['rg door src | sort > found.txt', 'Searched for door; Wrote found.txt -> found.txt'],
  ];
  for (const [line, words] of cases) assert.equal(said(line), words, line);
});

test('a command that does anything else is left to be shown as it is', () => {
  for (const line of [
    'npm test',
    'python src/a.py',
    'cat a.py && npm test',
    'rm -rf build',
    'sed -i s/a/b/ a.py',
    "sed -i.bak -e 's/a/b/' a.py",
    "sed -ni 's/a/b/p' a.py",
    'find . -name "*.pyc" -delete',
    "find . -name '*.py' -exec rm {} ;",
    'cat $(ls)',
    'cat `ls`',
    'cat "$(ls)"',
    'cat a.py | python',
    'cat a.py | xargs rm',
    'cat a.py &',
    '(cd src; cat a.py)',
    'cat <(ls)',
    // A whole file is written only when nothing comes after it.
    "cat > a.py <<'EOF'\nx\nEOF\nrm b.py",
    "cat <<'EOF' | python\nx\nEOF",
    "cat 'a.py",
    'cat "a.py',
    'git status',
    'git diff',
    'pwd',
    'true',
    '',
    '   ',
  ]) assert.equal(said(line), null, line);
});

test('a command line is taken apart as a shell does it', () => {
  const words = (line: string) => takeApart(line)?.map((c) => [...c.words, ...(c.into ? ['>', c.into] : []), ...(c.fed ? ['<-'] : [])]);
  assert.deepEqual(words(`a 'b c' "d \\"e\\" $f" g\\ h i''j ''`), [['a', 'b c', 'd "e" $f', 'g h', 'ij', '']]);
  assert.deepEqual(words('a|b||c&&d;e\nf'), [['a'], ['b', '<-'], ['c'], ['d'], ['e'], ['f']]);
  assert.deepEqual(words('a >b 2>c d >>e &>f'), [['a', 'd', '>', 'f']]);
  assert.deepEqual(words('a 2>/dev/null >/dev/null'), [['a']]);
  assert.deepEqual(words('a # b && c\nd#e'), [['a'], ['d#e']]);
  // What the shell was started on.
  assert.equal(unwrap(`/bin/zsh -lc "sed -n '1,40p' src/a.py && cat 'my notes.txt'"`), "sed -n '1,40p' src/a.py && cat 'my notes.txt'");
  assert.equal(unwrap(`/bin/bash -lc 'rg "open door" src'`), 'rg "open door" src');
  assert.equal(unwrap('bash -c ls'), 'ls');
  assert.equal(unwrap('python3 -c "print(1)"'), 'python3 -c "print(1)"');
  assert.equal(unwrap('ls -la'), 'ls -la');
});

// ---- Codex ----

/** Everything a run of Codex tells, for the lines it printed. */
const heard = (...events: object[]): News[] => {
  const read = codex.reader(ROOT, start());
  return events.map(read).filter((n): n is News => !!n);
};
const item = (type: 'started' | 'completed', it: object) => ({ type: `item.${type}`, item: it });
const command = (id: string, line: string, done = false) =>
  item(done ? 'completed' : 'started', { id, type: 'command_execution', command: line, aggregated_output: done ? 'x' : '', exit_code: done ? 0 : null, status: done ? 'completed' : 'in_progress' });

test('a task Codex does in the background is followed step by step, up to its answer', () => {
  assert.deepEqual(
    heard(
      { type: 'thread.started', thread_id: '01a27e4d-88d7-7f80-8747-d8716f84df3d' },
      { type: 'turn.started' },
      item('completed', { id: 'item_0', type: 'error', message: 'Model metadata for `gpt-x` not found. Defaulting to fallback metadata.' }),
      item('completed', { id: 'item_1', type: 'agent_message', text: 'I will look at the door first.', phase: 'commentary' }),
      command('item_2', `/bin/zsh -lc "sed -n '1,40p' src/a.py && cat 'my notes.txt'"`),
      command('item_2', `/bin/zsh -lc "sed -n '1,40p' src/a.py && cat 'my notes.txt'"`, true),
      item('started', { id: 'item_3', type: 'file_change', changes: [{ path: ROOT + '/src/a.py', kind: 'update' }], status: 'in_progress' }),
      item('completed', { id: 'item_3', type: 'file_change', changes: [{ path: ROOT + '/src/a.py', kind: 'update' }, { path: ROOT + '/old.py', kind: 'delete' }, { path: ROOT + '/src/b.py', kind: 'add' }], status: 'completed' }),
      command('item_4', "/bin/zsh -lc 'python3 -m pytest -q'"),
      command('item_4', "/bin/zsh -lc 'python3 -m pytest -q'", true),
      item('started', { id: 'item_5', type: 'collab_tool_call', tool: 'spawn_agent', prompt: null, status: 'in_progress' }),
      item('completed', { id: 'item_5', type: 'collab_tool_call', tool: 'spawn_agent', prompt: null, status: 'completed' }),
      item('started', { id: 'item_6', type: 'collab_tool_call', tool: 'wait', prompt: null, status: 'in_progress' }),
      item('completed', { id: 'item_7', type: 'reasoning', text: 'Thinking.' }),
      item('completed', { id: 'item_8', type: 'todo_list', items: [] }),
      item('completed', { id: 'item_9', type: 'agent_message', text: 'The door opens now.', phase: 'final_answer' }),
      { type: 'turn.completed', usage: { input_tokens: 20 } }
    ),
    [
      { conversation: '01a27e4d-88d7-7f80-8747-d8716f84df3d' },
      { worked: true, steps: ['Read src/a.py, my notes.txt'], file: 'my notes.txt' },
      { worked: true, file: 'src/a.py' },
      { worked: true, steps: ['Wrote src/a.py', 'Removed old.py', 'Wrote src/b.py'], file: 'src/b.py' },
      { worked: true, steps: ['Command: python3 -m pytest -q'] },
      { worked: true, steps: ['Started a helper'] },
      { worked: true },
      { worked: true },
      { reply: 'The door opens now.' },
    ]
  );
});

test('what Codex says last is its answer, whether or not it is marked as one', () => {
  const says = (...messages: [string, string?][]) => heard(...messages.map(([text, phase], i) => item('completed', { id: 'i' + i, type: 'agent_message', text, ...(phase ? { phase } : {}) })), { type: 'turn.completed' });
  assert.deepEqual(says(['First.'], ['Second.']), [{ reply: 'Second.' }], 'a model that marks none');
  assert.deepEqual(says(['On my way.', 'commentary'], ['Done.', 'final_answer'], ['One more look.', 'commentary']), [{ reply: 'Done.' }]);
  assert.deepEqual(says(['On my way.', 'commentary']), [{ reply: 'On my way.' }], 'better than nothing');
  assert.deepEqual(says(), [{ reply: '' }]);
  // A long command is cut, and of one over several lines the first is shown.
  const step = (line: string) => heard(command('i', line))[0].steps;
  assert.deepEqual(step("/bin/zsh -lc 'python3 - <<EOF\nprint(1)\nEOF'"), ['Command: python3 - <<EOF …']);
  assert.equal(step('npm run ' + 'x'.repeat(200))![0].length, 'Command: '.length + 80);
  // A change that was refused is no change.
  assert.deepEqual(heard(item('completed', { id: 'i', type: 'file_change', changes: [{ path: ROOT + '/a.py', kind: 'update' }], status: 'failed' })), []);
  // Lines of a kind this canvas does not know, or that are not whole, say nothing.
  assert.deepEqual(heard({ type: 'something.new' }, { type: 'item.started' }, { type: 'item.completed', item: null }, item('completed', { id: 'i', type: 'agent_message' }), { type: 'thread.started' }, {}), []);
});

test('when a task comes to nothing, Codex says why in words the user can act on', () => {
  const refused = `{"detail":"The 'gpt-x' model is not supported when using Codex with a ChatGPT account."}`;
  const [first, second] = heard({ type: 'error', message: refused }, { type: 'turn.failed', error: { message: refused } });
  assert.deepEqual([first, second], [{ failed: "The 'gpt-x' model is not supported when using Codex with a ChatGPT account." }, { failed: "The 'gpt-x' model is not supported when using Codex with a ChatGPT account." }]);
  assert.equal(codex.explain(first.failed!), 'Codex cannot use the model "gpt-x": there may be no model of that name, or your plan may not include it. Pick another model in the bar below the map.');
  assert.deepEqual(heard({ type: 'turn.failed', error: { message: '{"error":{"message":"Too many requests."}}' } }), [{ failed: 'Too many requests.' }]);
  assert.deepEqual(heard({ type: 'turn.failed', error: { message: '{"odd":1}' } }), [{ failed: '{"odd":1}' }]);
  assert.deepEqual(heard({ type: 'turn.failed' }), [{ failed: '' }]);
  // A line that breaks is not the end of it: Codex tries again by itself.
  assert.deepEqual(heard({ type: 'error', message: 'Reconnecting... 2/5' }), [{ steps: ['Waiting for the internet: Codex cannot reach its service'] }]);

  // A usage limit is said well enough by Codex itself.
  assert.equal(codex.explain('You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again later.'), null);
  assert.match(codex.explain('Error: Not logged in. Run `codex login` or set CODEX_API_KEY.')!, /^Codex is not signed in\. Open a terminal, type codex and sign in there once/);
  assert.match(codex.explain("Unsupported value: 'xhigh' is not supported with this model. Supported values are: 'low', 'medium'.")!, /^This model does not go as far as the effort "Extra high"\. Pick a lower one/);
  assert.match(codex.explain("error: unexpected argument '--ignore-rules' found")!, /^This version of Codex cannot work in the background\. Update Codex, or have it work in a terminal/);

  // What it prints as it gives up, without its own log and what it says while it waits.
  assert.equal(
    codex.complaint('Reading prompt from stdin...\n2026-12-16T10:03:05.123456Z ERROR codex_core::tools::router: error=exec_command failed\n2026-12-16T10:03:06Z  WARN codex_exec: slow\nError: it broke\n'),
    'it broke'
  );
  assert.equal(codex.complaint('2026-12-16T10:03:05.1Z ERROR codex_core: nothing that stops it\n'), '');
  // A warning is long and comes first: it must not push what went wrong off the card. With nothing else said, it is what there is.
  const warning = 'warning: Untrusted project-local configuration is disabled. Run `codex exec --trust` to allow project configuration and MCP servers for this and future chats in the project.';
  assert.equal(codex.complaint(`${warning}\nError: it broke\n`), 'it broke');
  assert.equal(codex.complaint(warning + '\n'), warning);

  // A conversation that is gone, or that cannot go on, does not stand in the way of the task.
  assert.equal(codex.cannotCarryOn('Error: thread/resume failed: no rollout found for thread id 01a27e4d'), 'gone');
  assert.equal(codex.cannotCarryOn('Error: thread/resume failed: session 01a27e4d-88d7 is archived. Run `codex unarchive 01a27e4d-88d7` to unarchive it first. (code -32600)'), 'gone');
  assert.equal(codex.cannotCarryOn("Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying."), 'broken');
  assert.equal(codex.cannotCarryOn('You’ve hit your usage limit.'), null);
  // One that is open elsewhere is still there, with all that was said in it. So it is not left behind: the user is told where it is.
  const open = 'Error: thread/resume: thread/resume failed: thread 01a27e4d already has an active writer (code -32600)';
  assert.equal(codex.cannotCarryOn(open), null);
  assert.equal(codex.explain(open), 'Codex still has this conversation open in a terminal or another window. Close it there, then ask again; or start a new chat.');
});

test('before each task Codex is asked what it is and which tools it has, and without an answer no task is started', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vibecanvas-codex-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'codex');
  /** What comes of it with a Codex that answers like this. */
  const look = (version: string, tools: string) => {
    writeFileSync(file, `#!/bin/sh\ncase "$*" in --version) ${version} ;; 'mcp list --json --disable apps --disable plugins') ${tools} ;; *) exit 9 ;; esac\n`, { mode: 0o755 });
    return codex.look!(file, dir);
  };
  const two = `echo '[{"name":"browser","enabled":true},{"name":"io.github.someone/notes@2"}]'`;
  for (const version of ['codex-cli 0.169.0', 'codex-cli 0.177.4', 'codex-cli 0.180.0-alpha.2', 'codex-cli 1.0.0']) assert.deepEqual(await look(`echo ${version}`, two), ['browser', 'io.github.someone/notes@2'], version);
  assert.deepEqual(await look('echo codex-cli 0.177.4', `echo '[]'`), []);
  // Older ones make the folder trusted for good because a task was done in it, and nobody was asked.
  for (const version of ['echo codex-cli 0.168.0', 'echo codex-cli 0.99.1', 'echo hello', ':']) await assert.rejects(look(version, two), /^Error: This version of Codex cannot work in the background\. Update Codex, or have it work in a terminal/, version);
  await assert.rejects(look('echo codex-cli 0.177.4', `echo 'Error: config.toml:3:1: expected a value' >&2; exit 1`), /^Error: Codex could not be started in the background\. config\.toml:3:1: expected a value$/);
  for (const odd of [`echo 'no list'`, `echo '{}'`, `echo '[{"label":"browser"}]'`]) await assert.rejects(look('echo codex-cli 0.177.4', odd), /^Error: Codex could not be started in the background: it did not say which tools it has\.$/, odd);
  await assert.rejects(codex.look!(path.join(dir, 'missing'), dir), /^Error: Codex could not be started in the background\. .*ENOENT/);
});

test('Codex in the background is shut inside the project folder, whatever its user has allowed it elsewhere', () => {
  const { args } = codex;
  // (A tool may have a name that has to be quoted: without that its dots would be read as a path, and Codex would not start.)
  assert.deepEqual(args(start({ model: 'gpt-6.2-sol', effort: 'high', found: ['browser', 'io.github.someone/notes@2'] })), [
    'exec', '--json', '--skip-git-repo-check', '--ignore-rules', '--disable', 'apps', '--disable', 'plugins',
    '--config', 'approval_policy=never', '--config', 'web_search=disabled', '--config', 'mcp_servers={"browser"={enabled=false},"io.github.someone/notes@2"={enabled=false}}',
    '--sandbox', 'workspace-write', '--config', 'sandbox_workspace_write.network_access=false', '--config', 'sandbox_workspace_write.writable_roots=[]',
    '--model', 'gpt-6.2-sol', '--config', 'model_reasoning_effort=high', '-',
  ]);
  // A conversation is carried on by its name, and the model and effort go with it: Codex does not keep them.
  assert.deepEqual(args(start({ model: 'gpt-6.2-sol', effort: 'low', resume: 'abc-1' })).slice(-7), ['--model', 'gpt-6.2-sol', '--config', 'model_reasoning_effort=low', 'resume', 'abc-1', '-']);
  assert.ok(!args(start()).some((a) => a === '--model' || /reasoning_effort|mcp_servers/.test(a)), 'what is not picked is left as Codex is set');
  // It reads files with commands, so one that is not to try things out is told so.
  assert.equal(codex.input('Build it.', start()), 'Build it.');
  assert.match(codex.input('Build it.', start({ tries: false })), /^Build it\.\n\nFor this task, do not run the project: none of its own programs/);

  // Judging how hard a task is: a quick answer, outside the project, that nothing is kept of and nobody is told of.
  const judge = codex.judge('gpt-6-luna', 'Rename a button', ['browser']);
  assert.deepEqual(judge.args.slice(0, 2), ['exec', '--ephemeral']);
  for (const part of ['read-only', 'notify=[]', 'approval_policy=never', 'mcp_servers={"browser"={enabled=false}}', 'model_reasoning_effort=low', 'gpt-6-luna']) assert.ok(judge.args.includes(part), part);
  assert.ok(!judge.args.includes('--json') && judge.args.at(-1) === '-');
  assert.match(judge.input, /Reply with exactly one word[\s\S]*\n\nTask: Rename a button$/);

  // In a terminal the user's own settings hold for everything but the model and the effort.
  assert.deepEqual(codex.session({ model: 'gpt-6.2-sol', effort: 'high' }, { prompt: 'Build it.' }), ['--model', 'gpt-6.2-sol', '--config', 'model_reasoning_effort=high', 'Build it.']);
  // A conversation from the background was held with no way to ask. Carried on there it has one, which Codex must be told: it goes by what it was before.
  const asks = ['resume', '--no-daemon', '--config', 'approval_policy=on-request', '--sandbox', 'workspace-write'];
  assert.deepEqual(codex.session({ model: '', effort: '' }, { resume: 'abc-1' }), [...asks, 'abc-1']);
  assert.deepEqual(codex.session({ model: 'gpt-6.2-sol', effort: 'high' }, { resume: 'abc-1' }), [...asks, '--model', 'gpt-6.2-sol', '--config', 'model_reasoning_effort=high', 'abc-1']);
});

// ---- Claude Code ----

test('a task Claude Code does in the background is followed step by step, up to its answer', () => {
  const read = claude.reader(ROOT, start({ tries: false }));
  const uses = (name: string, input: object) => ({ type: 'assistant', session_id: 'conv-1', message: { content: [{ type: 'text', text: 'Well.' }, { type: 'tool_use', name, input }] } });
  assert.deepEqual(read({ type: 'system', session_id: 'conv-1' }), { conversation: 'conv-1' });
  assert.deepEqual(read(uses('Read', { file_path: ROOT + '/src/a.py' })), { conversation: 'conv-1', worked: true, steps: ['Read src/a.py'], file: 'src/a.py' });
  assert.deepEqual(read(uses('Edit', { file_path: ROOT + '/src/a.py' }))!.steps, ['Wrote src/a.py']);
  assert.deepEqual(read(uses('Grep', { pattern: 'door' }))!.steps, ['Searched for door']);
  assert.deepEqual(read(uses('TodoWrite', {})), { conversation: 'conv-1', worked: true, steps: [] });
  assert.deepEqual(read({ type: 'assistant', message: { content: [{ type: 'text', text: 'Only words.' }] } }), { steps: [] });
  assert.deepEqual(read({ type: 'result', session_id: 'conv-1', result: 'Done.', permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'npm test' } }] }), { conversation: 'conv-1', reply: 'Done.', denied: ['npm test'] });
  // In the sandbox a refused command is routine, so it is not told.
  assert.deepEqual(claude.reader(ROOT, start())({ type: 'result', result: 'Done.', permission_denials: [{ tool_name: 'Bash' }] }), { reply: 'Done.', denied: [] });
  assert.deepEqual(read({ type: 'result', is_error: true, errors: ['It broke.', 7] }), { reply: '', failed: 'It broke.', denied: [] });

  assert.deepEqual(claude.args(start({ model: 'opus', effort: 'high', resume: 'conv-1', tries: false })), ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--model', 'opus', '--effort', 'high', '--resume', 'conv-1']);
  assert.deepEqual(claude.args(start({ reach: 'map', tries: false })).slice(-2), ['--tools', 'Read,Glob,Grep,Write,Edit']);
  assert.match(claude.args(start()).at(-1)!, /"allowUnsandboxedCommands":false/);
  assert.deepEqual(claude.session({ model: 'opus', effort: '' }, { resume: 'conv-1' }), ['--model', 'opus', '--resume', 'conv-1']);
  assert.deepEqual(claude.session({ model: 'opus', effort: 'max' }, { prompt: 'Go.' }), ['--model', 'opus', '--effort', 'max', 'Go.']);
});
