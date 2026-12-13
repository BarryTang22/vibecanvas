// Runs one canvas task against a project with the real Claude Code, the way the extension does in the background.
// Usage: node trial.mjs <projectDir> <task> [text] [blockId]
// Tasks: map, sync, plain, check, propose, revise, buildProposal, build, feedback,
// inside (draw the inside of the block named by blockId, as "Draw what is inside" does), and
// plan (turn the sketch saved in the project's .vibecanvas/pending.json, the words given, or both into a plan,
// as "Plan it" and "Plan it first" do).
import { spawn } from 'node:child_process';
import { promises as fsp, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const G = await import(REPO + '/src/extension/agentGuide.ts');
const M = await import(REPO + '/src/shared/model.ts');
const P = await import(REPO + '/src/shared/proof.ts');
const { listFiles, proofOf, readMap, survey } = await import(REPO + '/test/trial/project.mjs');
const [root, task, text = '', inside = ''] = process.argv.slice(2);
const dir = path.join(root, '.vibecanvas');
await fsp.mkdir(dir, { recursive: true });
await fsp.writeFile(path.join(dir, 'AGENT_GUIDE.md'), G.guide);
await fsp.writeFile(path.join(dir, G.EXAMPLE_GUIDE), G.exampleGuide);
for (const name of ['CLAUDE.md', 'AGENTS.md']) {
  const t = path.join(root, name);
  const cur = existsSync(t) ? readFileSync(t, 'utf8') : '';
  const next = G.upsertPointer(cur);
  if (next !== cur) writeFileSync(t, next);
}
await fsp.writeFile(path.join(dir, G.HOOK_FILE), G.hookScript, { mode: 0o755 });
const st = path.join(root, '.claude', 'settings.json');
const cur = existsSync(st) ? readFileSync(st, 'utf8') : '';
const next = G.withHook(cur);
if (next && next !== cur) { await fsp.mkdir(path.dirname(st), { recursive: true }); writeFileSync(st, next); }

const map = readMap(path.join(dir, 'graph.json'));
const graph = map?.graph ?? null;
const where = inside && graph ? graph.nodes.find((n) => n.id === inside) : null;
const sources = listFiles(root).filter(M.isSource);
/** What "Draw what is inside" sends for one block: where it is written, where its code is and how much there is. */
const insidePrompt = () => {
  if (!where) throw new Error(`no block "${inside}" on the map`);
  const files = where.files.map(M.claimPath).filter(Boolean);
  return G.prompts.inside({
    id: where.id, label: where.label, file: map.where[where.id] ?? 'graph.json', layer: M.layerFile(where.id), files,
    count: survey(root, graph).places[where.id]?.files ?? 0, overview: M.folderOverview(sources, files),
  });
};
/** What "Plan it" sends: the sketch as the canvas saved it, put into words, with whatever the user typed. */
const planPrompt = () => {
  const saved = path.join(dir, 'pending.json');
  const items = M.normalizeItems(existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : undefined);
  const known = graph ?? M.normalizeGraph({ nodes: [], edges: [] }).graph;
  const sketch = M.sketchOf(items) ? M.sketchText(known, items) : '';
  if (!sketch && !text) throw new Error('nothing to plan from: no sketch in .vibecanvas/pending.json and no words given');
  return G.prompts.plan({ ask: text, sketch, fresh: known.nodes.length === 0 });
};
/** What the canvas tells "Update map" about the places in the code it could not find, when no other words are given. */
const unproven = () => (graph ? P.proofNotice(graph, proofOf(root, graph, survey(root, graph).places).summary) : '');
// Each task: its words, the model the canvas would pick, how far it may reach, and whether it starts a conversation of its own.
const table = {
  map: () => [G.prompts.map({ files: sources.length, overview: M.folderOverview(sources) }), 'opus', 'map'],
  inside: () => [insidePrompt(), 'opus', 'map', true],
  sync: () => [G.prompts.sync(text || unproven()), 'sonnet', 'map'],
  plain: () => [G.prompts.plain, 'sonnet', 'map'],
  plan: () => [planPrompt(), 'opus', 'map'],
  propose: () => [G.prompts.propose(text, where ? { id: where.id, label: where.label } : null), 'opus', 'map'],
  revise: () => [G.prompts.revise(text), 'opus', 'map'],
  buildProposal: () => [G.prompts.buildProposal, 'opus', 'build'],
  build: () => [G.prompts.build(text), 'opus', 'build'],
  feedback: () => [G.prompts.feedback, 'opus', 'build'],
  check: () => [G.prompts.check, 'sonnet', 'build'],
  // A real example followed through the code; the words name the case, when the user named one.
  trace: () => [G.prompts.trace(text), 'sonnet', 'build'],
};
if (!table[task]) throw new Error(`unknown task "${task}"; one of: ${Object.keys(table).join(', ')}`);
const [prompt, model0, reach, fresh = false] = table[task]();
const model = process.env.TRIAL_MODEL || model0;
if (process.env.TRIAL_DRY) {
  console.log(`model ${model}, effort ${process.env.TRIAL_EFFORT || 'as Claude Code is set'}, reach ${reach}, fresh ${fresh}\n\n${prompt}`);
  process.exit(0);
}
const sessFile = path.join(root, '..', path.basename(root) + '.sessions.json');
const sessions = existsSync(sessFile) ? JSON.parse(readFileSync(sessFile, 'utf8')) : {};
const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--model', model];
// TRIAL_EFFORT: the effort level the user would pick on the canvas; without it nothing is said about effort, as on the canvas.
if (process.env.TRIAL_EFFORT) args.push('--effort', process.env.TRIAL_EFFORT);
if (sessions[model] && !fresh && !process.env.TRIAL_FRESH) args.push('--resume', sessions[model]);
if (reach === 'map') args.push('--tools', 'Read,Glob,Grep,Write,Edit');
// TRIAL_NO_MCP: none of the user's own connected services are handed to the agent. For a project
// downloaded from somewhere, and for any trial that should touch nothing but its own folder.
if (process.env.TRIAL_NO_MCP) args.push('--strict-mcp-config');
// Commands run inside Claude Code's own sandbox, as the extension sets it up; TRIAL_NOTRY leaves them refused.
if (!process.env.TRIAL_NOTRY) args.push('--settings', JSON.stringify({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false } }));
// TRIAL_BUDGET: the run is stopped once it has used this much, in dollars at list prices. A limit for trials only.
if (process.env.TRIAL_BUDGET) args.push('--max-budget-usd', process.env.TRIAL_BUDGET);
const log = path.join(root, '..', `${path.basename(root)}.${task}.${Date.now()}.jsonl`);
// As the extension does: a task that must leave the map alone says so to the reminder at the end of the turn.
const env = task === 'trace' ? { ...process.env, VIBECANVAS_LEAVE_MAP: '1' } : process.env;
const child = spawn(process.env.CLAUDE_BIN || 'claude', args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env });
child.stdin.end(prompt);
let pending = '', raw = '';
const steps = [];
child.stderr.on('data', (c) => process.stderr.write(c));
child.stdout.setEncoding('utf8').on('data', (chunk) => {
  raw += chunk; pending += chunk;
  const lines = pending.split('\n'); pending = lines.pop();
  for (const line of lines) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.session_id && !fresh) sessions[model] = e.session_id;
    if (e.type === 'assistant') for (const p of e.message?.content ?? []) {
      if (p?.type === 'tool_use') { const f = p.input?.file_path ? path.relative(root, p.input.file_path) : (p.input?.pattern || p.input?.command || ''); steps.push(`${p.name} ${String(f).slice(0, 90)}`); }
    }
    if (e.type === 'result') {
      console.log('STEPS (' + steps.length + '):\n  ' + steps.join('\n  '));
      console.log(`\nRESULT error=${e.is_error}${e.subtype && e.subtype !== 'success' ? ' (' + e.subtype + ')' : ''} turns=${e.num_turns} seconds=${Math.round(e.duration_ms / 1000)} cost=$${(e.total_cost_usd || 0).toFixed(2)}`);
      console.log('DENIED: ' + JSON.stringify((e.permission_denials || []).map((d) => d?.tool_input?.command ?? d?.tool_name)));
      console.log('\nREPLY:\n' + e.result);
    }
  }
});
child.on('exit', (code) => { writeFileSync(log, raw); writeFileSync(sessFile, JSON.stringify(sessions)); console.log(`\nexit ${code}; log ${log}`); });
