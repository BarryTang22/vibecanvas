// Tries the canvas with the real Codex, in a real VS Code window, at no cost: Codex gets a throwaway
// folder for its settings and, in place of OpenAI's service, a stand-in on this computer that
// answers every request with one line. So nothing of your plan is used, and your own Codex settings
// and sign-in are not touched. Prints, for each pick of a model and an effort on the canvas, the
// terminal it opened and what the service was then asked for.
// Usage: npm run build && node test/trial/codex.mjs
// Needs Codex on the PATH (or its place in CODEX_BIN), and VS Code in /Applications (or VSCODE_BIN).
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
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
for (const d of [home, project]) mkdirSync(d);
const asked = path.join(dir, 'asked.jsonl');
const said = path.join(dir, 'said.txt');
for (const file of [asked, said]) writeFileSync(file, '');

/** The stand-in for the service: it notes which model and effort each request asks for. */
let n = 0;
const service = http.createServer((req, res) => {
  const parts = [];
  req.on('data', (part) => parts.push(part));
  req.on('end', () => {
    if (!req.url.endsWith('/responses')) return res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    const words = (body.input ?? []).filter((i) => i.role === 'user').map((i) => (i.content ?? []).map((c) => c.text ?? '').join(' ')).at(-1) ?? '';
    appendFileSync(asked, JSON.stringify({ model: body.model, effort: body.reasoning?.effort, words }) + '\n');
    const id = `resp_${++n}`;
    const item = { type: 'message', role: 'assistant', id: `msg_${n}`, content: [{ type: 'output_text', text: 'A line from the stand-in.', annotations: [] }] };
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    send('response.created', { response: { id } });
    send('response.output_item.done', { output_index: 0, item });
    send('response.completed', { response: { id, usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
    res.end();
  });
});
await new Promise((ready) => service.listen(0, '127.0.0.1', ready));

const env = { ...process.env, CODEX_HOME: home };
const models = readCodexModels(JSON.parse(execFileSync(codex, ['debug', 'models'], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })));
const [first, own] = models.filter((m) => !m.older);
const shorter = models.find((m) => !m.efforts.includes('ultra')) ?? models.at(-1);
console.log(`${execFileSync(codex, ['--version'], { env, encoding: 'utf8' }).trim()}: ${models.map((m) => (m.older ? `(${m.id})` : m.id)).join(' ')}`);
// Defaults of its own, as someone who uses Codex has them, and the project trusted, so that no question stands before
// the task. Without daemon_auto_start = false Codex would leave a server of its own running for this folder.
writeFileSync(
  path.join(home, 'config.toml'),
  `model = "${own.id}"
model_reasoning_effort = "low"
model_provider = "standin"
check_for_update_on_startup = false

[features]
daemon_auto_start = false

[model_providers.standin]
name = "Stand-in"
base_url = "http://127.0.0.1:${service.address().port}/v1"
wire_api = "responses"

[projects."${project}"]
trust_level = "trusted"
`
);
const program = path.join(dir, 'codex');
writeFileSync(program, `#!/bin/sh\nexport CODEX_HOME='${home}'\nexec '${codex}' "$@"\n`, { mode: 0o755 });
/** What is picked on the canvas, and what the service must then be asked for. */
const picks = [
  { model: 'default', effort: 'auto', want: { model: own.id, effort: 'low' } },
  { model: first.id, effort: 'high', want: { model: first.id, effort: 'high' } },
  { model: shorter.id, effort: 'ultra', want: { model: shorter.id, effort: shorter.efforts.at(-1) } },
  { model: 'default', effort: 'medium', want: { model: own.id, effort: 'medium' } },
];
const child = spawn(
  code,
  [`--user-data-dir=${dir}/user`, `--extensions-dir=${dir}/ext`, `--extensionDevelopmentPath=${root}`, `--extensionTestsPath=${path.join(here, 'codex.host.cjs')}`,
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', project],
  { stdio: 'ignore', env: { ...process.env, VIBECANVAS_CODEX_TRIAL: JSON.stringify({ program, asked, said, picks }) } }
);
const failed = await new Promise((done) => child.on('exit', done));
process.stdout.write(readFileSync(said, 'utf8'));
console.log(failed ? 'NOT AS PICKED' : 'AS PICKED');
service.close();
// The last Codex may still be putting its things away.
rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
process.exit(failed ? 1 : 0);
