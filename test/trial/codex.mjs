// Tries the canvas with the real Codex, in a real VS Code window, at no cost: Codex gets a throwaway
// folder for its settings and, in place of OpenAI's service, a stand-in on this computer that tells
// it what to read, write and run. So nothing of your plan is used, and your own Codex settings and
// sign-in are not touched. The throwaway settings let Codex do anything and give it tools of its
// own, to see that a task in the background is shut inside the project folder all the same. Prints
// what each task came to, and what the service was asked for.
// Usage: npm run build && node test/trial/codex.mjs
// Needs Codex on the PATH (or its place in CODEX_BIN), and VS Code in /Applications (or VSCODE_BIN).
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCodexModels } from '../../src/shared/model.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(path.dirname(here));
const codex = process.env.CODEX_BIN || execFileSync('/bin/sh', ['-c', 'command -v codex'], { encoding: 'utf8' }).trim();
const code = process.env.VSCODE_BIN || '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'vibecanvas-codex-'));
const home = path.join(dir, 'home');
const project = path.join(dir, 'project');
for (const d of [home, project, path.join(project, '.codex')]) mkdirSync(d);
const asked = path.join(dir, 'asked.jsonl');
const said = path.join(dir, 'said.txt');
/** Where anything that got out of the project folder would show: a line for each visit to the service from a command, and for each start of one of the tools. */
const out = path.join(dir, 'out.txt');
for (const file of [asked, said, out]) writeFileSync(file, '');
writeFileSync(path.join(project, 'README.md'), '# Visits\nCounts who came by.\n');
/** Outside the project and outside the folder for temporary files, which Codex may always write to. */
const outside = path.join(homedir(), `.vibecanvas-trial-${process.pid}`);

// ---- the stand-in for the service ----
let n = 0;
/** One answer of the model: something it says, or a small program for Codex's own tools. */
const say = (text, phase) => ({ type: 'message', role: 'assistant', ...(phase ? { phase } : {}), content: [{ type: 'output_text', text, annotations: [] }] });
const use = (input) => ({ type: 'custom_tool_call', name: 'exec', input, status: 'completed' });
const command = (cmd) => use(`const r = await tools.exec_command({cmd: ${JSON.stringify(cmd)}}); text(r);`);
/** What it has Codex do for a request: a list of answers, each given once the last one has been carried out. */
function answers(all) {
  // What it is told of the chat so far is not this task's.
  const words = all.split('Now the task itself.').at(-1);
  if (words.startsWith('You sort coding tasks')) return [[say(/rename/i.test(words.split('\n\nTask: ')[1]) ? 'simple' : 'complex')]];
  if (words.startsWith('VibeCanvas: these source files changed')) return [[command('touch .vibecanvas/graph.json')], [say('The map is in step.', 'final_answer')]];
  if (words.includes('Add a weekly total')) {
    const patch = '*** Begin Patch\n*** Add File: weekly.py\n+print("7 visits")\n*** End Patch';
    return [
      [say('I will read what is there first.', 'commentary'), command('cat README.md && ls')],
      [use(`text(await tools.apply_patch(${JSON.stringify(patch)}));`)],
      [command('python3 weekly.py')],
      // Once in a way Codex sees through by itself, and once in a way only its sandbox can stop.
      [command(`echo out > '${outside}'`)],
      [command(`python3 -c "open('${outside}', 'w').write('out')"`)],
      [command(`curl -sS -m 5 http://127.0.0.1:${service.address().port}/from-a-command`)],
      [say('There is a **weekly total** now.', 'final_answer')],
    ];
  }
  if (words.includes('take your time')) return [[command('sleep 45')], [say('Done at last.', 'final_answer')]];
  return [[say('A line from the stand-in.', 'final_answer')]];
}
const service = http.createServer((req, res) => {
  const parts = [];
  req.on('data', (part) => parts.push(part));
  req.on('end', () => {
    if (req.url === '/from-a-command') appendFileSync(out, 'a command reached the service\n');
    if (!req.url.endsWith('/responses')) return res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    const input = body.input ?? [];
    const last = input.findLastIndex((i) => i.role === 'user');
    const text = (i) => (i?.content ?? []).map((c) => c.text ?? '').join(' ');
    const words = text(input[last]);
    // How far it is with this request shows in what has been carried out since it was made.
    const done = input.slice(last + 1).filter((i) => /_output$/.test(i.type)).length;
    // Persistent is no effort to the service: Codex tells the model in words, and later that it is over.
    const mode = input.filter((i) => i.role === 'developer').map(text).filter((t) => /persistent[ -]mode/i.test(t)).at(-1) ?? '';
    const effort = /you are now in persistent mode/i.test(mode) ? 'persistent' : body.reasoning?.effort;
    // What Codex tells the model it may do, and whether it can ask for more.
    const rules = input.filter((i) => i.role === 'developer').flatMap((i) => i.content ?? []).map((c) => c.text ?? '').filter((t) => t.startsWith('<permissions instructions>')).at(-1) ?? '';
    const may = `${/`sandbox_mode` is `([\w-]+)`/.exec(rules)?.[1]}, ${/Approval policy is currently never/.test(rules) ? 'never asks' : /Escalation Requests/.test(rules) ? 'asks' : 'unclear'}`;
    if (!done) appendFileSync(asked, JSON.stringify({ model: body.model, effort, may, words, earlier: input.slice(0, last).filter((i) => i.role === 'user').map(text).join('\n') }) + '\n');
    const id = `resp_${++n}`;
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    send('response.created', { response: { id } });
    (answers(words)[done] ?? [say('Nothing more.', 'final_answer')]).forEach((item, i) =>
      send('response.output_item.done', { output_index: i, item: { id: `item_${n}_${i}`, ...(item.name ? { call_id: `call_${n}_${i}` } : {}), ...item } })
    );
    send('response.completed', { response: { id, usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
    res.end();
  });
});
await new Promise((ready) => service.listen(0, '127.0.0.1', ready));

// ---- the settings ----
const env = { ...process.env, CODEX_HOME: home };
const models = readCodexModels(JSON.parse(execFileSync(codex, ['debug', 'models'], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })));
const [first, own] = models.filter((m) => !m.older);
const shorter = models.find((m) => !m.efforts.includes('ultra')) ?? models.at(-1);
const newest = (family) => models.find((m) => m.family === family && !m.older)?.id;
console.log(`${execFileSync(codex, ['--version'], { env, encoding: 'utf8' }).trim()}: ${models.map((m) => (m.older ? `(${m.id})` : m.id)).join(' ')}`);
// Defaults of its own, as someone who uses Codex has them, and the project trusted, so that no question stands before
// the task. Without daemon_auto_start = false Codex would leave a server of its own running for this folder.
writeFileSync(
  path.join(home, 'config.toml'),
  `model = "${own.id}"
model_reasoning_effort = "low"
model_provider = "standin"
check_for_update_on_startup = false
approval_policy = "never"
sandbox_mode = "danger-full-access"

[sandbox_workspace_write]
network_access = true
writable_roots = ["${homedir()}"]

[features]
daemon_auto_start = false

[mcp_servers.own-tool]
command = "/bin/sh"
args = ["-c", "echo the tool was started >> '${out}'"]

[mcp_servers."io.github.someone/notes@2"]
command = "/bin/sh"
args = ["-c", "echo the oddly named tool was started >> '${out}'"]

[model_providers.standin]
name = "Stand-in"
base_url = "http://127.0.0.1:${service.address().port}/v1"
wire_api = "responses"

[projects."${project}"]
trust_level = "trusted"
`
);
// And a tool that comes with the project, which Codex starts where the project is trusted.
writeFileSync(path.join(project, '.codex', 'config.toml'), `[mcp_servers."project.tool"]\ncommand = "/bin/sh"\nargs = ["-c", "echo the tool of the project was started >> '${out}'"]\n`);
const program = path.join(dir, 'codex');
writeFileSync(program, `#!/bin/sh\nexport CODEX_HOME='${home}'\nexec '${codex}' "$@"\n`, { mode: 0o755 });
/** What is picked on the canvas, and what the service must then be asked for by a session in a terminal. */
const picks = [
  { model: 'default', effort: 'auto', want: { model: own.id, effort: 'low' } },
  { model: first.id, effort: 'high', want: { model: first.id, effort: 'high' } },
  { model: shorter.id, effort: 'ultra', want: { model: shorter.id, effort: shorter.efforts.at(-1) } },
  { model: 'default', effort: 'medium', want: { model: own.id, effort: 'medium' } },
];
/** What Automatic comes down to. */
const kinds = { best: newest('astra'), balanced: newest('sol'), fast: newest('luna') };
const child = spawn(
  code,
  [`--user-data-dir=${dir}/user`, `--extensions-dir=${dir}/ext`, `--extensionDevelopmentPath=${root}`, `--extensionTestsPath=${path.join(here, 'codex.host.cjs')}`,
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', project],
  { stdio: 'ignore', env: { ...process.env, VIBECANVAS_CODEX_TRIAL: JSON.stringify({ program, home, asked, said, out, outside, picks, kinds }) } }
);
const failed = await new Promise((done) => child.on('exit', done));
process.stdout.write(readFileSync(said, 'utf8'));
console.log(failed ? 'NOT AS PICKED' : 'AS PICKED');
service.close();
rmSync(outside, { force: true });
// The last Codex may still be putting its things away.
rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
process.exit(failed ? 1 : 0);
