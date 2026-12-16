// Renders a graph.json with the built canvas in headless Chrome and saves screenshots.
// Usage: node test/preview.mjs <graph.json> <output.png> [level-id] [light|dark] [block-id-to-click]
// A map kept in layers is put together from the "inside" folder beside it. When the map sits in a
// project's .vibecanvas folder, the project's files are counted too, as the canvas counts them.
// A sketch saved in pending.json beside the map is shown as drawn; a proposal.json there (a suggestion or
// a plan) is shown in its place, as after "Plan it". PREVIEW_SKETCH=1 shows the sketch even when a plan exists.
// The map itself may be missing: a project with nothing built yet has only the sketch or the plan.
// A real example saved beside the map (example.json and its pictures) is there to be played:
// PREVIEW_PLAY=example opens it (or, with none saved, the card that says one is being made), PREVIEW_PLAY=story
// the story; PREVIEW_STEP=4 stops at the fourth card.
// PREVIEW_STILL=1 holds everything that moves, so a picture on its way rests halfway along its line.
// PREVIEW_STATE='{"agentRunning":true}' lays those fields over the state, to see a card in a state that is hard to reach.
// PREVIEW_REPLY=<file> shows the card of a finished task with that file's text as the agent's closing message,
// to see how a real one sits on the canvas; PREVIEW_TASK names the task ("Show a real example" when left out).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { normalizeChecks, normalizeGraph, normalizeItems, normalizeProposal, planSketch } from '../src/shared/model.ts';
import { proofOf, readMap, survey, traceOf } from './trial/project.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [graphFile, out, level, theme, click] = process.argv.slice(2);
const map = readMap(graphFile) ?? { graph: normalizeGraph({ nodes: [], edges: [] }).graph, problems: [], where: {} };
const inProject = path.basename(path.dirname(path.resolve(graphFile))) === '.vibecanvas';
const seen = inProject ? survey(path.dirname(path.dirname(path.resolve(graphFile))), map.graph) : null;
// A checks.json next to the map is shown too, as the canvas would after a Check.
const checksFile = path.join(path.dirname(graphFile), 'checks.json');
const state = {
  type: 'state', hasGraph: existsSync(graphFile), guideInstalled: true,
  graph: map.graph,
  problems: map.problems, error: null, items: [], layout: {}, drift: {}, awaitingAgent: false,
  unmapped: seen ? seen.unclaimed.slice(0, 200) : [], unmappedCount: seen ? seen.unclaimed.length : 0, places: seen ? seen.places : {}, drawing: null,
  agents: [{ id: 'claude', label: 'Claude Code' }], agent: 'claude', agentRunning: false, background: true, activity: null,
  settings: {
    agent: 'auto', runAgentIn: 'background', letAgentTry: 'yes',
    model: 'auto', effort: 'auto', bestModel: 'opus', planModel: '', balancedModel: 'sonnet', fastModel: 'haiku',
    codexModel: 'auto', codexEffort: 'auto', codexBestModel: 'astra', codexPlanModel: '', codexBalancedModel: 'sol', codexFastModel: 'luna',
  },
  sourceCount: seen ? seen.sources.length : 10, lastChange: null, proposal: null,
  checks: null,
  // In a project, the map is held against the code as the canvas holds it.
  ...(seen ? { proof: proofOf(path.dirname(path.dirname(path.resolve(graphFile))), map.graph, seen.places).report } : {}),
};
// The colours VS Code's own light theme hands to a panel; without them the canvas falls back to its dark defaults.
const LIGHT = `:root{--vscode-editor-background:#ffffff;--vscode-editor-foreground:#3b3b3b;--vscode-descriptionForeground:#616161;--vscode-editorWidget-background:#f8f8f8;--vscode-editorWidget-border:#c8c8c8;--vscode-sideBar-background:#f8f8f8;--vscode-focusBorder:#005fb8;--vscode-textLink-foreground:#005fb8;--vscode-testing-iconPassed:#388a34;--vscode-editorWarning-foreground:#bf8803;--vscode-editorError-foreground:#e51400;--vscode-button-background:#005fb8;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#3b3b3b;--vscode-input-background:#ffffff;--vscode-input-foreground:#3b3b3b;--vscode-input-border:#cecece;--vscode-editorLineNumber-foreground:#6e7681}`;
if (existsSync(checksFile)) state.checks = normalizeChecks(JSON.parse(readFileSync(checksFile, 'utf8')), state.graph);
if (inProject) state.trace = traceOf(path.dirname(path.dirname(path.resolve(graphFile))), state.graph)?.trace ?? null;
if (process.env.PREVIEW_REPLY) {
  state.activity = { agent: 'claude', title: process.env.PREVIEW_TASK || 'Show a real example', model: 'opus', running: false, steps: [], reply: readFileSync(process.env.PREVIEW_REPLY, 'utf8').trim(), error: '', denied: [], canContinue: true, startedAt: 1, tookMs: 201000 };
}
// PREVIEW_STATE lays a few fields over the state, as JSON: {"agentRunning":true,"background":false,"settings":{"runAgentIn":"terminal"}}.
if (process.env.PREVIEW_STATE) {
  const { settings, ...over } = JSON.parse(process.env.PREVIEW_STATE);
  Object.assign(state, over, { settings: { ...state.settings, ...settings } });
}
const pendingFile = path.join(path.dirname(graphFile), 'pending.json');
const proposalFile = path.join(path.dirname(graphFile), 'proposal.json');
if (existsSync(pendingFile)) state.items = normalizeItems(JSON.parse(readFileSync(pendingFile, 'utf8')));
if (existsSync(proposalFile) && !process.env.PREVIEW_SKETCH) {
  state.proposal = normalizeProposal(JSON.parse(readFileSync(proposalFile, 'utf8')), state.graph);
  if (state.proposal) state.items = planSketch(state.items);
}
const dir = mkdtempSync(path.join(tmpdir(), 'vibecanvas-preview-'));
writeFileSync(path.join(dir, 'index.html'), `<!DOCTYPE html><html><head><meta charset="UTF-8">
<link rel="stylesheet" href="${pathToFileURL(path.join(root, 'dist/webview.css'))}"></head>
${theme === 'light' ? `<style>${LIGHT}</style>` : ''}<body class="${theme === 'light' ? 'vscode-light' : 'vscode-dark'}"><div id="root"></div>
<script src="${pathToFileURL(path.join(root, 'dist/webview.js'))}"></script></body></html>`);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
// PREVIEW_WIDTH tries a narrower window, such as the canvas with code open beside it.
const page = await browser.newPage({ viewport: { width: Number(process.env.PREVIEW_WIDTH) || 1400, height: Number(process.env.PREVIEW_HEIGHT) || 820 }, deviceScaleFactor: Number(process.env.PREVIEW_SCALE) || 1, reducedMotion: process.env.PREVIEW_STILL ? 'reduce' : 'no-preference' });
await page.addInitScript(([s, lvl]) => {
  window.acquireVsCodeApi = () => ({
    getState: () => (lvl ? { level: lvl } : undefined),
    setState() {},
    postMessage(msg) { if (msg.type === 'ready') window.postMessage(s, '*'); },
  });
}, [state, level || null]);
await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
await page.waitForSelector('.vc-node');
await page.waitForTimeout(700);
// A plan starts its own walk-through when it arrives; the picture is of the plan as a whole.
if (state.proposal && !process.env.PREVIEW_TOUR) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('#proposal');
  await page.waitForTimeout(700);
}
if (click) {
  await page.click(`.vc-node[data-id="${click}"]`);
  // PREVIEW_AWAY shows the block picked but no longer pointed at, as after arriving from a file.
  if (process.env.PREVIEW_AWAY) await page.mouse.move(4, 4);
  // PREVIEW_POINT shows it pointed at once the view has settled.
  if (process.env.PREVIEW_POINT) {
    await page.waitForTimeout(700);
    await page.mouse.move(4, 4);
    await page.hover(`.vc-node[data-id="${click}"]`);
  }
  await page.waitForTimeout(700);
}
if (process.env.PREVIEW_PLAY) {
  await page.getByRole('button', { name: '▶ Play' }).click();
  // With no example saved, the tab makes one: the picture then shows the card that says it is being made.
  const making = process.env.PREVIEW_PLAY === 'example' && !state.trace;
  if (process.env.PREVIEW_PLAY === 'example') await page.getByRole('tab', { name: making && !state.agentRunning ? 'Make a real example' : 'A real example' }).click();
  await page.waitForSelector('#tour');
  if (!making) {
    for (let i = 1; i < (Number(process.env.PREVIEW_STEP) || 1); i++) await page.getByRole('button', { name: 'Next', exact: true }).click();
    if (Number(process.env.PREVIEW_STEP) <= 1) await page.getByRole('button', { name: 'Pause' }).click();
  }
  // The view glides to the block of the step; the picture is taken once it has arrived.
  await page.waitForTimeout(1400);
}
// PREVIEW_PRESS presses a button by the words on it before the picture is taken, such as a note in the header.
if (process.env.PREVIEW_PRESS) {
  await page.getByRole('button', { name: process.env.PREVIEW_PRESS }).first().click();
  await page.waitForTimeout(400);
}
await page.screenshot({ path: out });
await browser.close();
