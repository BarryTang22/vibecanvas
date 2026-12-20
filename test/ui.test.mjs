// Drives the built canvas in headless Chrome with a stand-in for the VS Code API.
// Needs Google Chrome installed. Screenshots land in test/screenshots/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { graph as example, big, bigFiles, bigInside, bigOpened, codexCatalogue } from './fixture.ts';
import { graph as shipped } from '../src/extension/example.ts';
import { mergeLayers, normalizeGraph, places, readCodexModels } from '../src/shared/model.ts';
import { chatsOf } from '../src/shared/chat.ts';
import { sharePage, sharedState } from '../src/shared/share.ts';
import { checkProof } from '../src/shared/proof.ts';
import { normalizeTrace } from '../src/shared/trace.ts';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const shots = path.join(root, 'test', 'screenshots');
mkdirSync(shots, { recursive: true });

const base = {
  type: 'state',
  hasGraph: true,
  graph: normalizeGraph(example).graph,
  problems: [],
  error: null,
  items: [],
  layout: {},
  drift: { head: { changed: ['src/model/head.py'], missing: [] } },
  unmapped: ['scripts/train.py'],
  awaitingAgent: false,
  agents: [{ id: 'claude', label: 'Claude Code' }],
  agent: 'claude',
  agentRunning: false,
  background: true,
  activity: null,
  settings: {
    agent: 'auto', runAgentIn: 'background', letAgentTry: 'yes',
    model: 'auto', effort: 'auto', bestModel: 'opus', planModel: '', balancedModel: 'sonnet', fastModel: 'haiku',
    codexModel: 'auto', codexEffort: 'auto', codexBestModel: 'astra', codexPlanModel: '', codexBalancedModel: 'sol', codexFastModel: 'luna',
  },
  sourceCount: 12,
  lastChange: null,
  proposal: null,
  checks: null,
};

/** The same with Codex at work in place of Claude Code, once it has said which models it offers. */
const withCodex = (settings = {}) => ({
  ...base,
  agents: [...base.agents, { id: 'codex', label: 'Codex' }],
  agent: 'codex',
  codexModels: readCodexModels(codexCatalogue),
  settings: { ...base.settings, agent: 'codex', ...settings },
});

/** A large project as the canvas shows it: the map put together from its layers, and what its files say. */
const large = (top, layers = []) => {
  const graph = normalizeGraph(mergeLayers(top, layers).raw).graph;
  const files = bigFiles();
  const seen = places(graph, files);
  return { ...base, graph, drift: {}, unmapped: seen.unclaimed, unmappedCount: seen.unclaimed.length, places: seen.places, sourceCount: files.length - 1, drawing: null };
};

let browser;
let page;
const shot = (name) => page.screenshot({ path: path.join(shots, name + '.png') });
const sent = (type) => page.evaluate((t) => window.__sent.filter((m) => m.type === t), type);
const block = (label) => page.locator('.vc-node', { hasText: label });
/** One of the buttons under the words of a request: 'chats', 'model' or 'effort'. `bar` is where it stands. */
const pick = (which, bar = '#ask') => page.locator(`${bar} .pick.${which} > button`);
/** The list such a button opens. */
const listOf = (which, bar = '#ask') => page.locator(`${bar} .pick.${which} .list`);
/** What a list offers, each choice on one line. */
const choices = async (list) => (await list.getByRole('menuitemradio').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
/** True when the end of some words is left off for want of room. A hair too little is enough for that, so it is measured against the words at full width. */
const cutShort = (el) => {
  const whole = el.cloneNode(true);
  Object.assign(whole.style, { position: 'fixed', maxWidth: 'none', width: 'max-content' });
  el.parentElement.append(whole);
  const short = whole.getBoundingClientRect().width > el.getBoundingClientRect().width;
  whole.remove();
  return short;
};
/** The choice that is ticked. */
const ticked = async (list) => (await list.locator('[aria-checked="true"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
/**
 * Sends the chats as the extension does, apart from the state: the one under way in full, and of
 * every chat enough to choose it. `all` is every request that is kept, `chat` the chat under way.
 */
const chats = (all, chat) =>
  page.evaluate((m) => window.postMessage(m, '*'), {
    type: 'chat',
    turns: all.filter((t) => t.chat === chat),
    fresh: !all.some((t) => t.chat === chat),
    chat,
    chats: chatsOf({ turns: all, held: new Map(), shelved: new Map(), next: 0, chat }),
  });

async function open(state) {
  const dir = mkdtempSync(path.join(tmpdir(), 'vibecanvas-ui-'));
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<link rel="stylesheet" href="${pathToFileURL(path.join(root, 'dist/webview.css'))}"></head>
<body class="vscode-dark"><div id="root"></div>
<script src="${pathToFileURL(path.join(root, 'dist/webview.js'))}"></script></body></html>`;
  writeFileSync(path.join(dir, 'index.html'), html);
  page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  page.on('pageerror', (err) => assert.fail('page error: ' + err.message));
  await page.addInitScript((initial) => {
    let state = initial;
    window.__sent = [];
    window.__push = (patch) => {
      state = { ...state, ...patch };
      window.postMessage(state, '*');
    };
    window.acquireVsCodeApi = () => ({
      getState: () => undefined,
      setState() {},
      postMessage(msg) {
        window.__sent.push(msg);
        if (msg.type === 'ready') window.__push({});
        if (msg.type === 'setItems') window.__push({ items: msg.items });
        // A setting that is picked is saved by the extension and comes back with the next state.
        if (msg.type === 'setSetting') {
          const settings = { ...state.settings, [msg.key]: msg.value };
          window.__push({ settings, background: settings.runAgentIn === 'background' });
        }
      },
    });
  }, state);
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
}

before(async () => {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
});
after(() => browser?.close());

test('shows the top level and drills into a block', async () => {
  await open(base);
  await assert.doesNotReject(page.waitForSelector('.vc-node'));
  assert.equal(await page.locator('.vc-node').count(), 6);
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__edge').length === 6);
  // A block shows its name, an icon and small badges; the words behind it appear when it is pointed at.
  assert.equal((await block('Classifier').innerText()).split('\n')[0], 'Classifier');
  assert.equal(await block('Classifier').getByLabel('2 blocks inside').count(), 1);
  assert.equal(await block('Classifier').getByLabel('Its code changed after the map was updated').count(), 1);
  // Code that changed since the map was drawn is the everyday state of a project: a quiet mark, not a warning.
  assert.equal(await block('Classifier').locator('.changed').count(), 1);
  assert.equal(await page.locator('.vc-node .alert').count(), 0);
  assert.equal(await block('Classifier').getByRole('img', { name: 'Building' }).count(), 1);
  assert.equal(await page.locator('.vc-wire-label').count(), 0, 'no connection labels until asked for');
  // The marked main flow is drawn apart from the supporting connection.
  assert.equal(await page.locator('.vc-wire.main').count(), 4);
  assert.equal(await page.locator('.vc-wire.support').count(), 2);
  await page.waitForTimeout(400);
  // The main flow is one straight row on screen, read from left to right; what is off it hangs below.
  const places = [];
  for (const name of ['Camera input', 'Preprocessing', 'Classifier', 'Decision rules', 'Pet door', 'Phone alert']) places.push(await block(name).boundingBox());
  const onRow = places.slice(0, 5);
  for (const place of onRow) assert.ok(Math.abs(place.y - onRow[0].y) < 1, 'the blocks of the main flow share one line');
  for (let i = 1; i < onRow.length; i++) assert.ok(onRow[i].x > onRow[i - 1].x + onRow[i - 1].width, 'and follow each other from left to right');
  assert.ok(places[5].y > onRow[0].y + onRow[0].height, 'a helper hangs under the row');
  await shot('1-top');

  await block('Classifier').hover();
  const tip = page.locator('.vc-tip');
  await tip.waitFor();
  assert.match(await tip.innerText(), /An AI part · Building/i);
  assert.match(await tip.innerText(), /Predicts cat or dog with a confidence score\./);
  assert.match(await tip.innerText(), /2 blocks inside\. Click to open\./);
  assert.deepEqual((await page.locator('.vc-wire-label').allInnerTexts()).sort(), ['image tensor', 'label, confiden…'], 'its own connections name themselves, cut to fit the gap');
  await page.waitForTimeout(500);
  await shot('1b-pointing-at-a-block');
  await page.mouse.move(5, 300);
  await tip.waitFor({ state: 'detached' });

  await block('Classifier').click();
  assert.equal(await page.locator('#details h2').innerText(), 'Classifier');
  assert.ok(await page.getByRole('button', { name: 'Open (2 blocks inside)' }).isVisible());

  await page.getByRole('button', { name: 'Open (2 blocks inside)' }).click();
  await page.waitForSelector('.vc-stub');
  assert.equal(await page.locator('.vc-node').count(), 2);
  assert.equal(await page.locator('.vc-stub').count(), 2);
  assert.match(await page.locator('#crumbs').innerText(), /Cat\/dog classifier\s*›\s*Classifier/);
  await page.waitForTimeout(400);
  await shot('2-inside');

  await block('Cat/dog head').click();
  assert.match(await page.locator('#details').innerText(), /changed since the map was updated/);

  await page.locator('#crumbs button').click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 6);
});

test('requests: prompt, connect, remove, send', async () => {
  await open(base);
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);

  await block('Decision rules').click();
  await page.waitForTimeout(350); // the diagram re-fits beside the panel that just opened
  // With an agent connected, asking is done in the bar; the panel only shows details.
  assert.match(await page.locator('#details').innerText(), /type what you want in the bar below the map/);
  assert.equal(await page.getByRole('button', { name: 'Add request' }).count(), 0);

  await page.getByRole('button', { name: 'Ask to remove this block' }).click();
  assert.match(await block('Decision rules').getAttribute('class'), /removing/);
  await page.getByRole('button', { name: 'Keep this block' }).click();

  // Drag from one block's dot onto another block.
  await block('Pet door').hover();
  const port = await block('Pet door').locator('.vc-port').boundingBox();
  const target = await block('Phone alert').boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 40, target.y + 30, { steps: 8 });
  await page.mouse.up();
  assert.match(await page.locator('#changes').innerText(), /Connect Pet door → Phone alert/);
  await page.locator('.vc-wire.requested').waitFor({ state: 'attached' });
  await page.getByLabel('What should flow along this connection').fill('door state');
  await page.locator('#crumbs').click();
  assert.match(await page.locator('#changes').innerText(), /door state/);

  await block('Camera input').click();
  await page.getByRole('button', { name: 'Ask to remove this block' }).click();
  await page.keyboard.press('Escape');
  assert.match(await page.locator('#changes').innerText(), /Remove Camera input/);
  await page.waitForTimeout(300);
  await shot('3-requests');

  // The bar sends the canvas changes along with the words typed into it.
  assert.match(await page.locator('#changes').innerText(), /Your changes, not sent yet \(2\)/i);
  assert.equal(await page.getByRole('button', { name: /Send to/ }).count(), 0);
  assert.match(await page.locator('#ask .waiting').innerText(), /2 canvas changes/);
  await page.locator('#ask textarea').fill('Keep it small.');
  await page.locator('#ask textarea').press('Enter');
  assert.deepEqual(await sent('send'), [{ type: 'send', via: 'agent' }]);
  await page.getByRole('button', { name: 'Update map' }).click();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'sync' }]);

  // Who does the work is picked under the words of a request: the model, and how hard it thinks. Each is a short list.
  assert.equal(await page.locator('#tools').getByRole('button', { name: /Agent/ }).count(), 0, 'the toolbar has no button for it');
  assert.equal(await pick('model').getAttribute('aria-label'), 'Model: Automatic');
  assert.equal(await pick('effort').getAttribute('aria-label'), 'Effort: Default');
  assert.equal(await page.locator('#ask .pick input, #ask .pick textarea, #ask .pick select').count(), 0, 'there is nothing to type');
  const MODELS = ['Fable most capable', 'Opus strong', 'Sonnet balanced', 'Haiku fastest'];
  const PLAN = 'Opus plans, draws the map and builds what is hard; Sonnet does the rest.';
  await pick('model').click();
  const models = listOf('model');
  assert.deepEqual(await choices(models), ['Automatic a fitting model for each task', ...MODELS, 'As Claude Code is set']);
  assert.deepEqual(await ticked(models), ['Automatic a fitting model for each task']);
  // On Automatic one sentence says which model does what.
  assert.equal(await models.locator('.note').innerText(), PLAN);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-checked')), 'true', 'the keyboard is on the choice that stands');
  // The list stands above the bar, inside the map, and is no wider than the bar.
  const bar = await page.locator('#ask').boundingBox();
  const over = await models.boundingBox();
  assert.ok(over.y + over.height <= bar.y && over.y >= 40 && over.x >= bar.x - 0.5 && over.x + over.width <= bar.x + bar.width + 0.5, 'the list is above the bar and inside it from side to side');
  await page.waitForTimeout(200);
  await shot('9-model-list');
  // Escape closes the list and nothing else; the keyboard is back on its button.
  await page.keyboard.press('Escape');
  assert.equal(await models.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Model: Automatic');
  assert.match(await page.locator('#changes').innerText(), /Your changes, not sent yet/i, 'what was open at the side is still open');
  // A press anywhere else closes it too.
  await pick('model').click();
  await models.waitFor();
  await page.locator('#bar').click({ position: { x: 300, y: 8 } });
  assert.equal(await models.count(), 0);

  // The settings that are made once and then left alone are one step further: a card of lists, with nothing to type.
  await pick('model').click();
  await models.getByRole('menuitem', { name: 'More settings…' }).click();
  const panel = page.getByRole('dialog', { name: 'More settings' });
  assert.ok(await panel.locator('option[value="codex"]').isDisabled(), 'an agent that is not installed cannot be chosen');
  assert.equal(await panel.locator('input, textarea').count(), 0, 'there is nothing to type');
  assert.equal(await panel.getByLabel('Model', { exact: true }).count() + (await panel.getByLabel('Effort').count()), 0, 'the model and the effort are picked under the request, and only there');
  // While the model is Automatic, the same sentence. The choices behind it open only when asked for.
  assert.ok((await panel.innerText()).replace(/\s+/g, ' ').includes(`While the model is Automatic ${PLAN} Change`));
  assert.equal(await panel.getByLabel('Plans').count(), 0);
  assert.equal(await panel.locator('select').count(), 3, 'three choices, each a list: the agent, where it works, may it try');
  for (const select of await panel.locator('select').all()) {
    const fits = await select.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(el).font}`;
      probe.textContent = el.selectedOptions[0].textContent;
      document.body.append(probe);
      const wide = probe.getBoundingClientRect().width;
      probe.remove();
      return wide <= el.clientWidth - 26;
    });
    assert.ok(fits, `what is chosen can be read whole: ${await select.locator('option:checked').innerText()}`);
  }
  await page.waitForTimeout(200);
  await shot('9a-more-settings');
  await panel.getByLabel('Where Claude Code works').selectOption('terminal');
  await panel.getByRole('button', { name: 'Change' }).click();
  const NAMED = ['Fable (most capable)', 'Opus (strong)', 'Sonnet (balanced)', 'Haiku (fastest)'];
  assert.deepEqual(await panel.getByLabel('Plans').locator('option').allInnerTexts(), ['The same as for hard tasks', ...NAMED]);
  assert.deepEqual(await panel.getByLabel('Hard tasks and drawing the map').locator('option').allInnerTexts(), [...NAMED, 'As Claude Code is set']);
  assert.deepEqual(await panel.getByLabel('Simple tasks, map updates, examples').locator('option').allInnerTexts(), NAMED);
  await panel.getByLabel('Plans').selectOption('fable');
  await panel.getByLabel('Hard tasks and drawing the map').selectOption('');
  await panel.getByLabel('Judging how hard a task is').selectOption('sonnet');
  await panel.getByRole('button', { name: 'Open in VS Code settings' }).click();
  assert.equal((await sent('openSettings')).length, 1);
  await panel.getByRole('button', { name: 'Close' }).click();
  assert.equal(await panel.count(), 0);

  // One press on a choice and it holds: the button says so, and the list is gone.
  await pick('model').click();
  await models.getByRole('menuitemradio', { name: /^Sonnet/ }).click();
  assert.equal(await models.count(), 0);
  await page.locator('#ask .pick.model > button[aria-label="Model: Sonnet"]').waitFor();
  assert.equal((await pick('model').innerText()).replace(/\s+/g, ' '), 'Model Sonnet');
  await pick('effort').click();
  const efforts = listOf('effort');
  assert.deepEqual(await choices(efforts), ['Default as Claude Code is set', 'Low', 'Medium', 'High', 'Extra high', 'Max']);
  assert.deepEqual(await ticked(efforts), ['Default as Claude Code is set']);
  assert.equal(await efforts.locator('.note').innerText(), 'More effort thinks longer: slower, and it uses more of your plan.');
  await page.waitForTimeout(200);
  await shot('9b-effort-list');
  // By keyboard: the arrows move through the list, Enter picks.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await efforts.count(), 0);
  await page.locator('#ask .pick.effort > button[aria-label="Effort: High"]').waitFor();
  // With one model for everything the list has no sentence about which model does what.
  await pick('model').click();
  assert.deepEqual(await ticked(models), ['Sonnet balanced']);
  assert.equal(await models.locator('.note').count(), 0);
  await page.keyboard.press('Escape');
  assert.deepEqual(await sent('setSetting'), [
    { type: 'setSetting', key: 'runAgentIn', value: 'terminal' },
    { type: 'setSetting', key: 'planModel', value: 'fable' },
    { type: 'setSetting', key: 'bestModel', value: '' },
    { type: 'setSetting', key: 'fastModel', value: 'sonnet' },
    { type: 'setSetting', key: 'model', value: 'sonnet' },
    { type: 'setSetting', key: 'effort', value: 'high' },
  ]);
  const items = (await sent('setItems')).at(-1).items;
  assert.deepEqual(items.map((i) => i.type).sort(), ['addEdge', 'note', 'removeNode']);
});

test('the model and the effort that are set show under the request, in their lists and on a running task', async () => {
  const set = (settings) => ({ ...base, drift: {}, unmapped: [], settings: { ...base.settings, ...settings } });
  // One model for every task, and more effort than usual.
  await open(set({ model: 'opus', effort: 'xhigh' }));
  await page.waitForSelector('.vc-node');
  assert.equal(await pick('model').getAttribute('aria-label'), 'Model: Opus');
  assert.equal(await pick('effort').getAttribute('aria-label'), 'Effort: Extra high');
  await pick('model').click();
  assert.deepEqual(await ticked(listOf('model')), ['Opus strong']);
  await page.keyboard.press('Escape');
  await pick('effort').click();
  const efforts = listOf('effort');
  assert.deepEqual(await ticked(efforts), ['Extra high']);
  assert.equal(await efforts.getByText('A terminal that is already open').count(), 0);
  await page.waitForTimeout(200);
  await shot('9c-picked');
  // A terminal that is open was started with the effort set then, and the list says so.
  await page.evaluate(() => window.__push({ agentRunning: true }));
  await efforts.getByText('A terminal that is already open keeps the effort it started with.').waitFor();
  // A task that runs says which model it is on and, when one was set, at what effort.
  await page.evaluate(() => window.__push({ agentRunning: true, activity: { agent: 'claude', title: 'Update the map', model: 'opus', effort: 'xhigh', running: true, steps: [], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() } }));
  await page.locator('#activity').getByText('Claude Code (opus, extra high effort) is working').waitFor();
  assert.equal(await efforts.getByText('A terminal that is already open').count(), 0, 'a task in the background is not a terminal');
  await page.keyboard.press('Escape');
  // With one model for everything there is nothing to match to kinds of task.
  await pick('model').click();
  await listOf('model').getByRole('menuitem', { name: 'More settings…' }).click();
  const one = page.getByRole('dialog', { name: 'More settings' });
  await one.getByLabel('Coding agent').waitFor();
  assert.equal(await one.getByRole('button', { name: 'Change' }).count(), 0);
  assert.equal(await one.getByText('While the model is Automatic').count(), 0);
  // Escape closes the card.
  await page.keyboard.press('Escape');
  assert.equal(await one.count(), 0);
  await page.close();

  // Automatic, with a planning model of its own and a model the list does not offer, typed into the VS Code settings.
  await open(set({ planModel: 'fable', bestModel: 'claude-opus-5-5', effort: 'low' }));
  await page.waitForSelector('.vc-node');
  assert.equal(await pick('effort').getAttribute('aria-label'), 'Effort: Low');
  await pick('model').click();
  assert.equal(await listOf('model').locator('.note').innerText(), 'Fable plans; claude-opus-5-5 draws the map and builds what is hard; Sonnet does the rest.');
  await listOf('model').getByRole('menuitem', { name: 'More settings…' }).click();
  const auto = page.getByRole('dialog', { name: 'More settings' });
  assert.match(await auto.innerText(), /Fable plans; claude-opus-5-5 draws the map and builds what is hard; Sonnet does the rest\./);
  await auto.getByRole('button', { name: 'Change' }).click();
  assert.equal(await auto.getByLabel('Hard tasks and drawing the map').inputValue(), 'claude-opus-5-5');
  assert.ok((await auto.getByLabel('Hard tasks and drawing the map').locator('option').allInnerTexts()).includes('claude-opus-5-5'), 'a name that is set stays on the list');
  assert.equal(await auto.getByLabel('Plans').inputValue(), 'fable');
  await auto.getByRole('button', { name: 'Done' }).click();
  assert.equal(await auto.getByLabel('Plans').count(), 0);
  await page.close();

  // Left as Claude Code itself is set (a choice saved by an earlier version can mean this).
  await open(set({ model: 'default' }));
  await page.waitForSelector('.vc-node');
  assert.equal(await pick('model').getAttribute('aria-label'), 'Model: As Claude Code is set');
  await pick('model').click();
  assert.deepEqual(await ticked(listOf('model')), ['As Claude Code is set']);
  await page.close();

  // A full model name, typed into the VS Code settings, is shown as what is set and stays on the list.
  await open(set({ model: 'claude-opus-5-5' }));
  await page.waitForSelector('.vc-node');
  assert.equal(await pick('model').getAttribute('aria-label'), 'Model: claude-opus-5-5');
  await pick('model').click();
  assert.deepEqual(await ticked(listOf('model')), ['claude-opus-5-5']);
  assert.equal((await choices(listOf('model'))).length, 7);
  await page.close();

  // Beside code, at 700 wide: the bar, its lists and the card of settings are all inside the window.
  await open(set({}));
  await page.setViewportSize({ width: 700, height: 760 });
  await page.waitForSelector('.vc-node');
  const inside = async (what, name) => {
    const b = await what.boundingBox();
    assert.ok(b.x >= 0 && b.x + b.width <= 700 && b.y >= 0, `${name} is inside the window (${Math.round(b.x)} to ${Math.round(b.x + b.width)})`);
    return b;
  };
  await inside(page.locator('#ask'), 'the bar');
  for (const which of ['model', 'effort']) {
    await pick(which).click();
    await inside(listOf(which), `the ${which} list`);
    await page.keyboard.press('Escape');
  }
  await pick('model').click();
  await page.waitForTimeout(200);
  await shot('9d-narrow');
  await listOf('model').getByRole('menuitem', { name: 'More settings…' }).click();
  const narrow = page.getByRole('dialog', { name: 'More settings' });
  await narrow.getByRole('button', { name: 'Change' }).click();
  const box = await inside(narrow, 'the card');
  for (const select of await narrow.locator('select').all()) {
    const b = await select.boundingBox();
    assert.ok(b.x >= box.x && b.x + b.width <= box.x + box.width + 0.5, 'each list is inside the card');
  }
  await page.waitForTimeout(200);
  await shot('9e-more-settings-narrow');
  await page.close();

  // Much narrower still, as a slim column beside code: the words "Model" and "Effort" go, the choices stay.
  await open(set({ model: 'sonnet', effort: 'high' }));
  await page.setViewportSize({ width: 420, height: 700 });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(300);
  const slim = await page.locator('#ask').boundingBox();
  assert.ok(slim.x >= 0 && slim.x + slim.width <= 420, 'the bar is inside the window');
  assert.equal((await pick('model').innerText()).replace(/\s+/g, ' ').trim(), 'Sonnet');
  assert.equal((await pick('effort').innerText()).replace(/\s+/g, ' ').trim(), 'High');
  const send = await page.locator('#ask button.send').boundingBox();
  assert.ok(send.x + send.width <= slim.x + slim.width, 'the button that sends is inside the bar');
  await shot('9f-slim');
  await page.close();

  // The tightest it gets: a chat with a long name, and a model whose full name was typed into the VS Code settings.
  // The name of the chat gives way first, then the model's; the effort stays whole and nothing leaves the bar.
  await open(set({ model: 'us.anthropic.claude-sonnet-5-5-v1:0', effort: 'max' }));
  await page.setViewportSize({ width: 500, height: 700 });
  await page.waitForSelector('.vc-node');
  await chats([{ id: 1, chat: 1, at: Date.now() - 3600e3, title: 'x', words: 'Keep a record of every decision the door makes, and tell me how to try it', model: 'opus', reply: 'Done.', error: '', steps: [], denied: [] }], 1);
  await pick('chats').waitFor();
  await page.waitForTimeout(300);
  const tight = await page.locator('#ask').boundingBox();
  const cut = (el) => el.scrollWidth > el.clientWidth;
  assert.equal(await pick('effort').locator('b').innerText(), 'Max');
  assert.equal(await pick('effort').locator('b').evaluate(cut), false, 'the effort is not cut short');
  assert.equal(await pick('chats').locator('.name').evaluate(cut), true, 'the name of the chat is what gives way');
  for (const which of ['chats', 'model', 'effort']) {
    const b = await pick(which).boundingBox();
    assert.ok(b.x >= tight.x && b.x + b.width <= tight.x + tight.width + 0.5, `the ${which} button is inside the bar`);
    assert.ok(b.width >= 40, `the ${which} button is wide enough to press`);
  }
  const last = await page.locator('#ask button.send').boundingBox();
  assert.ok(last.x + last.width <= tight.x + tight.width, 'the button that sends is inside the bar');
  // The bar lights up for typing, not for the lists under it.
  const edge = () => page.locator('#ask').evaluate((el) => getComputedStyle(el).borderTopColor);
  const calm = await edge();
  await pick('effort').click();
  await listOf('effort').waitFor();
  assert.equal(await edge(), calm, 'a list that is open does not light the bar up');
  await page.keyboard.press('Escape');
  await page.locator('#ask textarea').focus();
  assert.notEqual(await edge(), calm, 'typing does');
  await shot('9g-tight');
  await page.close();
});

test('with Codex at work its own models are offered, and the effort goes as far as the model that is picked', async () => {
  await open({ ...withCodex(), drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  const models = listOf('model');
  const efforts = listOf('effort');
  const last = async () => (await sent('setSetting')).at(-1);

  // As with Claude Code, each task gets a fitting model until one is picked for all of them.
  assert.equal(await pick('model').getAttribute('aria-label'), 'Model: Automatic');
  assert.equal(await pick('effort').getAttribute('aria-label'), 'Effort: Default');
  await pick('model').click();
  const AUTO = 'Automatic a fitting model for each task';
  const OWN = 'As Codex is set';
  const newest = [
    'GPT-6.2-Sol fast, go-to model for coding and everyday work',
    'GPT-6.3-Astra most capable and intuitive model',
    'GPT-6.1 Terra efficient model that excels at visual understanding and computer use',
    'GPT-6-Luna fast and affordable model for easier tasks',
  ];
  assert.deepEqual(await choices(models), [AUTO, ...newest, OWN]);
  assert.deepEqual(await ticked(models), [AUTO]);
  assert.equal(await models.locator('.note').innerText(), 'GPT-6.3-Astra plans, draws the map and builds what is hard; GPT-6.2-Sol does the rest.');
  await page.waitForTimeout(200);
  await shot('9h-codex-models');

  // The older ones wait behind a line of their own, by name only: what Codex says of them is there on pointing.
  const fold = models.getByRole('menuitem', { name: 'Older models' });
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await choices(models), [AUTO, ...newest, OWN, 'GPT-6.2-Astra', 'GPT-6-Sol', 'GPT-5.5']);
  assert.equal(await models.getByRole('menuitemradio', { name: 'GPT-5.5' }).getAttribute('title'), 'legacy coding model');
  await page.waitForTimeout(200);
  await shot('9i-codex-older-models');
  // By keyboard: opening them leads to the first of them, and the arrows go on from there.
  const focused = () => page.evaluate(() => document.activeElement.textContent);
  assert.equal(await focused(), 'GPT-6.2-Astra');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'and they can be put away again');
  assert.equal(await models.count(), 1, 'the list itself stays open');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'GPT-5.5');

  // Picking one closes the list and is saved; the button says which it is.
  await models.getByRole('menuitemradio', { name: 'GPT-6.2-Sol' }).click();
  assert.equal(await models.count(), 0);
  assert.deepEqual(await last(), { type: 'setSetting', key: 'codexModel', value: 'gpt-6.2-sol' });
  await page.locator('#ask .pick.model > button[aria-label="Model: GPT-6.2-Sol"]').waitFor();

  // This one goes as far as Ultra.
  const LEVELS = ['Default as Codex is set', 'Low', 'Medium', 'High', 'Extra high', 'Max', 'Ultra helpers share the work', 'Persistent keeps at it for hours'];
  await pick('effort').click();
  assert.deepEqual(await choices(efforts), LEVELS.slice(0, 7));
  assert.deepEqual(await ticked(efforts), [LEVELS[0]]);
  assert.match(await efforts.locator('.note').innerText(), /slower, and it uses more of your plan/);
  await page.waitForTimeout(200);
  await shot('9j-codex-effort');
  await efforts.getByRole('menuitemradio', { name: 'Ultra' }).click();
  assert.deepEqual(await last(), { type: 'setSetting', key: 'codexEffort', value: 'ultra' });
  await page.locator('#ask .pick.effort > button[aria-label="Effort: Ultra"]').waitFor();

  // Another one stops at Max: that is then what a task gets, so that is what is shown.
  await pick('model').click();
  await models.getByRole('menuitemradio', { name: 'GPT-6-Luna' }).click();
  await page.locator('#ask .pick.effort > button[aria-label="Effort: Max"]').waitFor();
  await pick('effort').click();
  assert.deepEqual(await choices(efforts), LEVELS.slice(0, 6));
  assert.deepEqual(await ticked(efforts), ['Max']);
  await page.keyboard.press('Escape');

  // And the strongest goes on to Persistent, which says what it means before it is picked.
  await pick('model').click();
  await models.getByRole('menuitemradio', { name: 'GPT-6.3-Astra' }).click();
  await pick('effort').click();
  assert.deepEqual(await choices(efforts), LEVELS);
  assert.match(await efforts.getByRole('menuitemradio', { name: 'Persistent' }).getAttribute('title'), /for hours, up to a day, using far more of your plan\. Only building goes on like this; everything else gets Max\./);
  await efforts.getByRole('menuitemradio', { name: 'Persistent' }).click();
  assert.deepEqual(await last(), { type: 'setSetting', key: 'codexEffort', value: 'persistent' });
  await page.locator('#ask .pick.effort > button[aria-label="Effort: Persistent"]').waitFor();
  // On Automatic the strongest of the models at work says how far it goes.
  await pick('model').click();
  await models.getByRole('menuitemradio', { name: 'Automatic' }).click();
  await page.locator('#ask .pick.model > button[aria-label="Model: Automatic"]').waitFor();
  assert.equal(await pick('effort').getAttribute('aria-label'), 'Effort: Persistent');

  // An older one that is picked is in sight the next time, with the rest still put away.
  await page.evaluate((s) => window.__push({ settings: s }), withCodex({ codexModel: 'gpt-5.5', codexEffort: 'ultra' }).settings);
  await page.locator('#ask .pick.effort > button[aria-label="Effort: Extra high"]').waitFor();
  await pick('model').click();
  assert.deepEqual(await choices(models), [AUTO, ...newest, 'GPT-5.5 legacy coding model', OWN]);
  assert.deepEqual(await ticked(models), ['GPT-5.5 legacy coding model']);
  assert.equal(await models.locator('.note').count(), 0, 'with one model for everything nothing is matched');
  await page.keyboard.press('Escape');

  // One that was typed into the VS Code settings stays on the list, with the levels every model has.
  await page.evaluate((s) => window.__push({ settings: s }), withCodex({ codexModel: 'gpt-7-nova', codexEffort: 'high' }).settings);
  await page.locator('#ask .pick.model > button[aria-label="Model: gpt-7-nova"]').waitFor();
  await pick('model').click();
  assert.deepEqual(await ticked(models), ['gpt-7-nova']);
  await page.keyboard.press('Escape');
  await pick('effort').click();
  assert.deepEqual(await choices(efforts), LEVELS.slice(0, 5));
  await page.keyboard.press('Escape');

  // Before Codex has answered nothing is said about it. A Codex that cannot say which models it has is told apart from that.
  await page.evaluate((s) => window.__push({ settings: s, codexModels: null }), withCodex({ codexModel: 'default' }).settings);
  await page.locator('#ask .pick.model > button[aria-label="Model: As Codex is set"]').waitFor();
  await pick('model').click();
  assert.deepEqual(await choices(models), [AUTO, OWN]);
  assert.deepEqual(await ticked(models), [OWN]);
  assert.equal(await models.locator('.note').count(), 0);
  await page.evaluate(() => window.__push({ codexModels: [] }));
  await models.getByText('This Codex does not say which models it has. Update Codex to pick one here.').waitFor();
  await page.keyboard.press('Escape');
  await pick('effort').click();
  assert.deepEqual(await choices(efforts), LEVELS.slice(0, 4));

  // While a terminal is open: what that terminal goes on with, and how to get to the next request.
  await page.evaluate(() => window.__push({ agentRunning: true }));
  await efforts.getByText('A terminal that is already open keeps the effort it started with.').waitFor();
  await page.keyboard.press('Escape');
  const words = page.locator('#ask textarea');
  assert.ok(await words.isDisabled());
  assert.equal(await words.getAttribute('placeholder'), 'When Codex has finished, close its terminal to go on here');
  await page.evaluate(() => window.__push({ agentRunning: false }));
  await page.locator('#ask textarea[placeholder="Ask Codex to build or change something"]').waitFor();
  await page.close();

  // Claude Code has its own two, and neither agent's choice touches the other's.
  await open({ ...withCodex({ agent: 'claude', codexModel: 'gpt-6.2-sol', codexEffort: 'ultra' }), agent: 'claude', codexModels: null, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  assert.equal(await pick('model').getAttribute('aria-label'), 'Model: Automatic');
  assert.equal(await pick('effort').getAttribute('aria-label'), 'Effort: Default');
  await page.close();

  // In a slim column beside code, with a chat to choose as well: everything stays inside, and it is what Codex says of a model that gives way, not its name.
  await open({ ...withCodex({ codexModel: 'gpt-6.3-astra', codexEffort: 'xhigh' }), drift: {}, unmapped: [] });
  await page.setViewportSize({ width: 420, height: 700 });
  await page.waitForSelector('.vc-node');
  await chats([{ id: 1, chat: 1, at: Date.now() - 3600e3, title: 'x', words: 'Keep a record of every decision the door makes', model: 'opus', reply: 'Done.', error: '', steps: [], denied: [] }], 1);
  await pick('chats').waitFor();
  await page.waitForTimeout(300);
  const bar = await page.locator('#ask').boundingBox();
  for (const what of [pick('chats'), pick('model'), pick('effort'), page.locator('#ask button.send')]) {
    const b = await what.boundingBox();
    assert.ok(b.x >= bar.x && b.x + b.width <= bar.x + bar.width + 0.5, 'each button is inside the bar');
  }
  for (const which of ['model', 'effort']) assert.equal(await pick(which).locator('b').evaluate(cutShort), false, `the ${which} is not cut short`);
  await pick('model').click();
  const list = listOf('model');
  const b = await list.boundingBox();
  assert.ok(b.x >= bar.x - 0.5 && b.x + b.width <= bar.x + bar.width + 0.5, 'the list is no wider than the bar');
  const terra = list.getByRole('menuitemradio', { name: 'GPT-6.1 Terra' });
  assert.equal(await terra.locator('.name').evaluate(cutShort), false);
  assert.equal(await terra.locator('.hint').evaluate(cutShort), true);
  assert.equal(await terra.getAttribute('title'), 'efficient model that excels at visual understanding and computer use', 'the whole of it is there on pointing');
  assert.equal(await list.evaluate((el) => el.scrollWidth > el.clientWidth), false, 'nothing sticks out of the list');
  await page.waitForTimeout(200);
  await shot('9k-codex-slim');
  await page.close();
});

test('the settings that are made once are the same for Codex as for Claude Code', async () => {
  await open({ ...withCodex(), drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await pick('model').click();
  await listOf('model').getByRole('menuitem', { name: 'More settings…' }).click();
  const card = page.getByRole('dialog', { name: 'More settings' });
  const offered = async (label) => card.getByLabel(label).locator('option').allInnerTexts();
  assert.equal(await card.getByText('Where Claude Code works').count(), 0);
  assert.deepEqual(await offered('Where Codex works'), ['In the background, progress on the canvas', 'In a terminal, with your own Codex settings']);
  assert.deepEqual(await offered('May it try what it builds'), ['Yes: only inside this folder, no internet', 'No: it is told not to run your project']);
  assert.ok((await card.innerText()).replace(/\s+/g, ' ').includes('While the model is Automatic GPT-6.3-Astra plans, draws the map and builds what is hard; GPT-6.2-Sol does the rest. Change'));
  await page.waitForTimeout(200);
  await shot('9l-codex-settings');

  // Which model does what: the newest of each kind, and what is picked stays the newest of that kind.
  await card.getByRole('button', { name: 'Change' }).click();
  const KINDS = ['GPT-6.2-Sol (fast, go-to model for coding and everyday work)', 'GPT-6.3-Astra (most capable and intuitive model)', 'GPT-6.1 Terra (efficient model that excels at visual understanding and computer use)', 'GPT-6-Luna (fast and affordable model for easier tasks)'];
  assert.deepEqual(await offered('Plans'), ['The same as for hard tasks', ...KINDS]);
  assert.deepEqual(await offered('Hard tasks and drawing the map'), [...KINDS, 'As Codex is set']);
  assert.deepEqual(await offered('Simple tasks, map updates, examples'), KINDS);
  assert.deepEqual(await offered('Judging how hard a task is'), KINDS);
  assert.equal(await card.getByLabel('Hard tasks and drawing the map').locator('option:checked').innerText(), KINDS[1]);
  assert.equal(await card.getByLabel('Judging how hard a task is').locator('option:checked').innerText(), KINDS[3]);
  await card.getByLabel('Plans').selectOption({ label: KINDS[2] });
  await card.getByText('GPT-6.1 Terra plans; GPT-6.3-Astra draws the map and builds what is hard; GPT-6.2-Sol does the rest.').waitFor();
  await card.getByLabel('May it try what it builds').selectOption('no');
  await card.getByLabel('Where Codex works').selectOption('terminal');
  assert.deepEqual(await sent('setSetting'), [
    { type: 'setSetting', key: 'codexPlanModel', value: 'terra' },
    { type: 'setSetting', key: 'letAgentTry', value: 'no' },
    { type: 'setSetting', key: 'runAgentIn', value: 'terminal' },
  ]);
  // A full name typed into the VS Code settings stays on the list.
  await page.evaluate((s) => window.__push({ settings: s }), withCodex({ codexBestModel: 'gpt-6.2-astra' }).settings);
  await card.getByText('GPT-6.2-Astra plans, draws the map and builds what is hard; GPT-6.2-Sol does the rest.').waitFor();
  assert.deepEqual(await offered('Hard tasks and drawing the map'), [...KINDS, 'gpt-6.2-astra', 'As Codex is set']);

  // Where Codex can only work in a terminal, as on Windows, there is nothing to choose about that.
  await page.evaluate(() => window.__push({ background: false }));
  await card.getByText('On Windows, Codex works in a VS Code terminal.').waitFor();
  assert.equal(await card.getByLabel('Where Codex works').count() + (await card.getByLabel('May it try what it builds').count()), 0);
  await page.close();
});

test('in a canvas made short by a terminal under it, every list can be seen to its end', async () => {
  /** Where a list stands, and how much of it cannot be seen without scrolling. */
  const stands = async (list) => {
    const b = await list.boundingBox();
    return { top: b.y, low: b.y + b.height, left: b.x, right: b.x + b.width, hidden: await list.locator('.view').evaluate((el) => el.scrollHeight - el.clientHeight) };
  };
  /** True when nothing lies over this choice: it is what a press there would reach. */
  const reachable = (choice) =>
    choice.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
  const tall = async (height, width = 1180) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
  };
  // This is the room a canvas has on a laptop with VS Code's terminal open: 321 dots.
  for (const [state, levels] of [[withCodex({ codexModel: 'gpt-6.3-astra', codexEffort: 'high' }), 8], [base, 6]]) {
    await open({ ...state, drift: {}, unmapped: [] });
    await tall(321);
    await page.waitForSelector('.vc-node');
    for (const which of ['effort', 'model']) {
      await pick(which).click();
      const at = await stands(listOf(which));
      assert.equal(at.hidden, 0, `all of the ${which} list is in sight`);
      assert.ok(at.top >= 7.5 && at.low <= 313.5, `and all of it is inside the canvas (${at.top} to ${at.low})`);
      assert.equal(await listOf(which).locator('.beyond').count(), 0, 'nothing says there is more');
      for (const choice of await listOf(which).getByRole('menuitemradio').all()) assert.ok(await reachable(choice), await choice.innerText());
      await page.waitForTimeout(150);
      await shot(`9m-short-${state.agent}-${which}`);
      await page.keyboard.press('Escape');
    }
    await pick('effort').click();
    assert.equal((await choices(listOf('effort'))).length, levels);
    await page.keyboard.press('Escape');
    if (state.agent === 'claude') await page.close();
    else await page.close();
  }

  // Where there is room the list stands clear of the bar; with less, it lies over the words, then over the bar itself.
  await open({ ...withCodex({ codexModel: 'gpt-6.3-astra', codexEffort: 'persistent' }), drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  const efforts = listOf('effort');
  const bar = async () => page.locator('#ask').boundingBox();
  await tall(760);
  await pick('effort').click();
  let at = await stands(efforts);
  let b = await bar();
  assert.ok(Math.abs(at.low - (b.y - 6)) < 1, 'right above the bar');
  assert.ok(Math.abs(at.right - (b.x + b.width)) < 1, 'in line with its edge');
  // The window is made smaller while the list is open: it moves along.
  await tall(340);
  at = await stands(efforts);
  b = await bar();
  assert.ok(at.low > b.y && at.top >= 7.5 && at.low <= 332.5 && at.hidden === 0, 'over the bar, and whole');
  await page.keyboard.press('Escape');

  // Shorter than the list itself: it is scrolled, and its edge shows on which side there is more.
  await tall(170);
  await pick('effort').click();
  at = await stands(efforts);
  assert.ok(at.hidden > 20 && at.top >= 7.5 && at.low <= 162.5, 'as much of it as there is room for');
  const more = async () => [await efforts.locator('.beyond.above').count(), await efforts.locator('.beyond.below').count()];
  assert.deepEqual(await more(), [1, 0], 'Persistent is picked, so the list opens at its end');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Persistentkeeps at it for hours');
  assert.ok(await reachable(efforts.getByRole('menuitemradio', { name: 'Persistent' })));
  await page.waitForTimeout(150);
  await shot('9n-shortest');
  // The keyboard reaches every choice, each clear of the fading edge, and goes round from the last to the first.
  for (const level of ['Default', 'Low', 'Medium', 'High', 'Extra high', 'Max', 'Ultra', 'Persistent']) {
    await page.keyboard.press('ArrowDown');
    const choice = efforts.locator('button:focus');
    assert.ok((await choice.innerText()).startsWith(level), level);
    assert.ok(await reachable(choice), level + ' is in sight');
    if (level === 'Default') assert.deepEqual(await more(), [0, 1]);
    if (level === 'Max') assert.deepEqual(await more(), [1, 1]);
  }
  assert.deepEqual(await more(), [1, 0]);
  await page.keyboard.press('Escape');

  // A double click opens the list and no more: its second press does not pick what has come under the pointer.
  const before = (await sent('setSetting')).length;
  await pick('effort').dblclick();
  await page.waitForTimeout(100);
  assert.equal(await efforts.count(), 1, 'it is still open');
  assert.equal((await sent('setSetting')).length, before, 'and nothing was picked');
  await page.keyboard.press('Escape');

  // Unfolding the older models makes the list longer: it makes room for them, and what does not fit is scrolled to.
  await tall(321);
  await pick('model').click();
  const short = await stands(listOf('model'));
  await listOf('model').getByRole('menuitem', { name: 'Older models' }).click();
  await page.waitForTimeout(150);
  const long = await stands(listOf('model'));
  assert.ok(long.low - long.top >= short.low - short.top && long.top >= 7.5 && long.low <= 313.5, 'it stays inside the canvas');
  assert.ok(await reachable(listOf('model').locator('button:focus')), 'the first of the older ones is in sight');
  await page.waitForTimeout(150);
  await shot('9o-short-older');
  await page.keyboard.press('Escape');

  // The list of chats, when there are many.
  const day = 24 * 3600e3;
  const many = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, chat: i + 1, at: Date.now() - (20 - i) * day, title: 'Chat ' + (i + 1), words: 'Chat ' + (i + 1), model: 'opus', reply: 'Done.', error: '', steps: [], denied: [] }));
  await chats(many, 20);
  await pick('chats').click();
  at = await stands(listOf('chats'));
  assert.ok(at.top >= 7.5 && at.low <= 313.5 && at.hidden > 0);
  assert.equal(await listOf('chats').locator('.beyond.below').count(), 1, 'it says that there are more');
  await page.keyboard.press('End');
  assert.ok(await reachable(listOf('chats').locator('button:focus')));
  await page.close();

  // An empty canvas is scrolled when it is too short for all it says, and its lists are whole there too.
  const none = { ...withCodex({ codexEffort: 'persistent' }), hasGraph: false, graph: { title: 'Untitled system', nodes: [], edges: [] }, unmapped: [], drift: {} };
  await open(none);
  await tall(321);
  const empty = page.locator('#empty');
  await empty.getByRole('heading', { name: 'No map yet' }).waitFor();
  assert.ok((await empty.getByRole('heading').boundingBox()).y >= 36, 'it starts with its heading, below the toolbar');
  for (const which of ['model', 'effort']) {
    await pick(which, '#empty').click();
    at = await stands(listOf(which, '#empty'));
    assert.ok(at.hidden === 0 && at.top >= 7.5 && at.low <= 313.5, `all of the ${which} list is in sight`);
    await page.waitForTimeout(150);
    await shot('9p-short-empty-' + which);
    await page.keyboard.press('Escape');
  }
  await empty.getByRole('button', { name: 'Try the example map' }).scrollIntoViewIfNeeded();
  assert.ok(await reachable(empty.getByRole('button', { name: 'Try the example map' })), 'and its last words can be reached');
  await tall(760);
  const head = await empty.getByRole('heading').boundingBox();
  const foot = await empty.locator('.small').boundingBox();
  assert.ok(Math.abs(head.y - 37 - (760 - foot.y - foot.height)) < 12, 'with room to spare it stands in the middle');
  await page.close();
});

test('dragging a block saves its position; new blocks from the agent are highlighted', async () => {
  await open(base);
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  const box = await block('Camera input').boundingBox();
  await page.mouse.move(box.x + 60, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 140, { steps: 8 });
  await page.mouse.up();
  const saved = (await sent('saveLayout')).at(-1);
  assert.ok(saved && saved.layout.camera, 'the new position is sent to the extension');
  const moved = await block('Camera input').boundingBox();
  assert.ok(moved.y > box.y + 60, 'the block stays where it was dropped');

  // Tidy puts the blocks back where the automatic layout would place them.
  await page.getByRole('button', { name: 'Tidy' }).click();
  assert.equal((await sent('saveLayout')).at(-1).layout.camera, undefined, 'the dragged position is forgotten');
  await page.waitForTimeout(500);
  assert.ok(Math.abs((await block('Camera input').boundingBox()).y - box.y) < 30, 'the block is back in line');
  await page.mouse.move(box.x + 60, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 140, { steps: 8 });
  await page.mouse.up();

  const graph = structuredClone(base.graph);
  graph.nodes.push({ id: 'audit', label: 'Audit trail', kind: 'store', summary: 'Keeps every decision.', status: 'planned', parent: null, inputs: [], outputs: [], files: [] });
  graph.edges.push({ from: 'decide', to: 'audit', label: 'decision' });
  await page.evaluate((g) => window.__push({ graph: g }), graph);
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 7);
  assert.match(await block('Audit trail').getAttribute('class'), /fresh/);
  assert.doesNotMatch(await block('Pet door').getAttribute('class'), /fresh/);
  await shot('4-live-update');
});

test('Codex works in the background like Claude Code: its steps, its answer, and a chat both can take part in', async () => {
  const earlier = { id: 1, chat: 1, at: Date.now() - 7200e3, title: 'Add an alert', words: 'Add an alert', model: 'opus', reply: 'The phone now rings.', error: '', steps: ['Wrote src/alert.py'], denied: [], tookMs: 61000 };
  const next = { agent: 'codex', title: 'Make it louder', words: 'Make it louder', model: 'gpt-6.3-astra', effort: 'persistent', running: true, steps: ['Read src/alert.py'], reply: '', error: '', denied: [], canContinue: true, startedAt: Date.now() - 4000 };
  await open({ ...withCodex({ codexEffort: 'persistent' }), drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await chats([earlier], 1);
  await page.evaluate((a) => window.__push({ agentRunning: true, activity: a }), next);
  const card = page.locator('#activity');
  await card.getByText('Codex (gpt-6.3-astra, persistent effort) is working').waitFor();
  assert.equal(await card.locator('.now').innerText(), 'Read src/alert.py');
  assert.equal(await page.locator('#ask textarea').getAttribute('placeholder'), 'Codex is working…');

  // Its answer is there to be read while it is still at work, and it can still be stopped.
  const answered = { ...next, steps: [...next.steps, 'Wrote src/alert.py', 'Ran the checks'], reply: 'It rings **twice as loud** now.' };
  await page.evaluate((a) => window.__push({ activity: a }), answered);
  await card.locator('.reply').getByText('It rings twice as loud now.').waitFor();
  assert.equal(await card.locator('.now').innerText(), 'Ran the checks');
  assert.equal(await card.getByRole('button', { name: 'Stop' }).count(), 1);
  await page.waitForTimeout(200);
  await shot('10a-codex-answered');
  await card.locator('.reply').click();
  const panel = page.locator('#chat');
  await panel.getByText('Codex (gpt-6.3-astra, persistent effort) is working').waitFor();
  const turns = panel.locator('.turn');
  assert.equal(await turns.last().locator('.prose, .answer').first().innerText().then((x) => x.startsWith('It rings twice as loud now.')), true);
  assert.equal(await turns.last().locator('.now').innerText(), 'Ran the checks');
  // The requests the other agent did say so.
  assert.match(await turns.first().locator('.when').innerText(), /^Claude Code · /);
  await page.waitForTimeout(200);
  await shot('10b-both-agents');

  // Finished, and kept: what this agent did needs no name.
  const done = { ...answered, running: false, tookMs: 9000, steps: [...answered.steps, 'Wrote .vibecanvas/graph.json'] };
  await page.evaluate((a) => window.__push({ agentRunning: false, activity: a }), done);
  await chats([earlier, { id: 2, chat: 1, at: next.startedAt, title: next.title, words: next.words, agent: 'codex', model: next.model, effort: next.effort, reply: done.reply, error: '', steps: done.steps, denied: [], tookMs: 9000 }], 1);
  await panel.getByText('Chat with Codex').waitFor();
  assert.equal(await turns.count(), 2);
  assert.match(await turns.last().locator('.when').innerText(), /^\d\d?:\d\d(?: [AP]M)? · took 9 s/);
  await panel.getByRole('button', { name: 'Continue in terminal' }).click();
  assert.deepEqual(await sent('continueInTerminal'), [{ type: 'continueInTerminal' }]);

  // With Claude Code picked again, it is the other way round; a task under way goes by the name of whoever does it.
  await page.evaluate(() => window.__push({ agent: 'claude' }));
  await panel.getByText('Chat with Claude Code').waitFor();
  assert.match(await turns.last().locator('.when').innerText(), /^Codex · /);
  assert.doesNotMatch(await turns.first().locator('.when').innerText(), /Claude Code/);
  await page.evaluate((a) => window.__push({ agentRunning: true, activity: a }), next);
  await panel.getByText('Codex (gpt-6.3-astra, persistent effort) is working').waitFor();
  await page.locator('#ask textarea[placeholder="Codex is working…"]').waitFor();
  await page.close();
});

test('flags, errors and the empty state', async () => {
  await open({ ...base, problems: ['Two blocks share the id "x"; the second was skipped.'], error: 'graph.json is not valid JSON.' });
  await page.waitForSelector('.vc-node');
  assert.match(await page.locator('#banner').innerText(), /not valid JSON/);
  await page.getByRole('button', { name: '1 file not on the map' }).click();
  assert.match(await page.locator('#popover').innerText(), /scripts\/train\.py/);
  await page.locator('#popover button').click();
  assert.deepEqual(await sent('openFile'), [{ type: 'openFile', path: 'scripts/train.py' }]);

  const none = { ...base, hasGraph: false, graph: { title: 'Untitled system', nodes: [], edges: [] }, unmapped: [], drift: {} };

  // A project with code: one click maps it, or a typed task starts a build.
  await open(none);
  await page.getByRole('button', { name: 'Map this project' }).click();
  const build = page.getByRole('button', { name: 'Build with Claude Code' });
  assert.ok(await build.isDisabled(), 'nothing to build until something is typed');
  await page.getByLabel('What should the agent build').fill('Add a web page that shows the last ten decisions.');
  await build.click();
  assert.deepEqual(await sent('runAgent'), [
    { type: 'runAgent', task: 'map' },
    { type: 'runAgent', task: 'build', text: 'Add a web page that shows the last ten decisions.' },
  ]);
  await shot('5-empty-existing-project');

  // A new project: no code to map, and both agents to choose from.
  await open({ ...withCodex(), ...none, agents: [...base.agents, { id: 'codex', label: 'Codex' }], agent: 'codex', sourceCount: 0 });
  assert.match(await page.locator('#empty .small').innerText(), /^Codex works in the background: it reads and edits files in this folder, and tries what it builds there with no internet\. Try the example map instead\.$/);
  await page.evaluate((s) => window.__push({ settings: s }), withCodex({ letAgentTry: 'no' }).settings);
  await page.locator('#empty .small').getByText('Codex works in the background: it reads and edits files in this folder. Try').waitFor();
  await page.evaluate(() => window.__push({ background: false }));
  await page.locator('#empty .small').getByText('Codex works in a VS Code terminal, with your own Codex settings. Try').waitFor();
  // Codex has a model and an effort to pick here as well. Which of the two agents does the work is changed behind them.
  assert.equal(await pick('effort', '#empty').getAttribute('aria-label'), 'Effort: Default');
  await pick('model', '#empty').click();
  await listOf('model', '#empty').getByRole('menuitem', { name: 'More settings…' }).click();
  await page.getByLabel('What should the agent build').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Map this project' }).count(), 0);
  await page.getByLabel('Coding agent').selectOption('claude');
  assert.deepEqual(await sent('setSetting'), [{ type: 'setSetting', key: 'agent', value: 'claude' }]);
  await shot('6-empty-new-project');

  // While the agent works on the first map.
  await open({ ...none, agentRunning: true });
  assert.match(await page.locator('#empty').innerText(), /Claude Code is working/);

  // Before there is a map, what the agent is doing can be watched at the side all the same.
  await open({ ...none, agentRunning: true, activity: { agent: 'claude', title: 'Map this project', model: 'opus', running: true, steps: ['Read main.py'], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() } });
  await page.locator('#activity').getByRole('button', { name: 'Show details (1 step)' }).click();
  assert.deepEqual(await page.locator('#chat .steps li').allInnerTexts(), ['Read main.py']);
  assert.match(await page.locator('#empty').innerText(), /Claude Code is working/);
  await page.evaluate(() => window.__push({ agentRunning: false, activity: null }));
  await page.locator('#chat').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#side').count(), 0);

  // No agent installed: the request can be copied for another one.
  await open({ ...none, agents: [], agent: null });
  await page.getByRole('button', { name: 'Get Claude Code' }).click();
  await page.getByRole('button', { name: 'Get Codex' }).click();
  assert.deepEqual(await sent('getAgent'), [{ type: 'getAgent', agent: 'claude' }, { type: 'getAgent', agent: 'codex' }]);
  assert.match(await page.locator('#empty').innerText(), /To use another agent, copy the request and paste it there\./);
  await shot('6b-no-agent');
  await page.getByRole('button', { name: 'Copy the request' }).click();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'map' }]);
  // And with a map, Update map copies its request too.
  await open({ ...base, agents: [], agent: null });
  await page.waitForSelector('.vc-node');
  const copies = page.getByRole('button', { name: 'Update map' });
  assert.match(await copies.getAttribute('title'), /^Copy a request that has your coding agent bring the map back in step/);
  await copies.click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'sync' });
});

test('agent activity: progress, stop, result and commands it could not run', async () => {
  const activity = { agent: 'claude', title: 'Update the map', model: 'sonnet', running: true, steps: ['Read main.py', 'Searched for **/*.py'], reply: '', error: '', denied: [], canContinue: true };
  await open({ ...base, agentRunning: true, activity });
  const card = page.locator('#activity');
  assert.match(await card.innerText(), /Claude Code \(sonnet\) is working/);
  assert.match(await card.innerText(), /Searched for \*\*\/\*\.py/);
  assert.equal(await card.getByRole('button', { name: 'Continue in terminal' }).count(), 0, 'not offered while it runs');
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(300);
  await shot('7-agent-working');
  await card.getByRole('button', { name: 'Stop' }).click();
  assert.deepEqual(await sent('stopAgent'), [{ type: 'stopAgent' }]);

  await page.evaluate((a) => window.__push({ agentRunning: false, activity: a }), {
    ...activity,
    running: false,
    steps: [...activity.steps, 'Wrote .vibecanvas/graph.json', 'Command: python3 main.py'],
    reply: 'The map now includes the event log.\nI could not run the script to check it.',
    denied: ['python3 main.py'],
  });
  await card.getByText('Done').waitFor();
  assert.match(await card.innerText(), /The map now includes the event log/);
  assert.match(await card.innerText(), /could not run 1 command from here, so this may be unfinished or untested\. In a terminal it can ask your permission and carry on\./);
  assert.doesNotMatch(await card.innerText(), /python3 main\.py/, 'the command itself is a detail');
  await page.waitForTimeout(300);
  await shot('8-agent-finished');
  // With commands it could not run, carrying on in a terminal is offered on the card itself.
  await card.getByRole('button', { name: 'Continue in terminal' }).click();
  assert.deepEqual(await sent('continueInTerminal'), [{ type: 'continueInTerminal' }]);
  // The details open at the side, where there is room for them: the card over the map stays small.
  await card.getByRole('button', { name: /Show details \(4 steps\)/ }).click();
  const panel = page.locator('#chat');
  await panel.waitFor();
  assert.equal(await card.count(), 0, 'the card steps aside for the panel');
  assert.match(await panel.innerText(), /The map now includes the event log\.\nI could not run the script to check it\./);
  assert.match(await panel.innerText(), /could not run 1 command from here, so this may be unfinished or untested\. In a terminal it can ask your permission and carry on\./);
  assert.match(await panel.innerText(), /python3 main\.py/);
  assert.doesNotMatch(await panel.innerText(), /Wrote \.vibecanvas\/graph\.json/, 'the steps wait behind a link of their own');
  await panel.getByRole('button', { name: 'What it did (4 steps)' }).click();
  assert.match(await panel.innerText(), /Wrote \.vibecanvas\/graph\.json/);
  await page.waitForTimeout(300);
  await shot('8a-agent-finished-details');
  await panel.getByRole('button', { name: 'Continue in terminal' }).click();
  assert.equal((await sent('continueInTerminal')).length, 2);
  // Closing the chat puts the finished task away with it: nothing is left over the map.
  await panel.getByRole('button', { name: 'Close the chat' }).click();
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(await sent('dismissActivity'), [{ type: 'dismissActivity' }]);
  // The task is taken away, as VS Code's side does on that message. The next one starts as the small card again.
  await page.evaluate(() => window.__push({ activity: null }));
  await card.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#side').count(), 0);
  assert.equal(await pick('chats').count(), 0, 'with nothing said and nothing kept there is no chat to choose');

  // A task that changed code says where, marks those blocks, and can be undone and redone.
  const change = { title: 'Ignore low confidence', files: 2, blocks: ['decide', 'head'], undone: false };
  await page.evaluate(([a, c]) => window.__push({ activity: a, lastChange: c }), [{ ...activity, running: false, reply: 'Done.' }, change]);
  await card.getByText(/Changed 2 files in Decision rules and Cat\/dog head/).waitFor();
  assert.deepEqual(await page.locator('.vc-node.touched').evaluateAll((els) => els.map((e) => e.dataset.id).sort()), ['decide', 'model'], 'a changed inner block marks the block it is inside');
  assert.equal(await block('Decision rules').getByLabel('Changed by the last task').count(), 1);
  await page.waitForTimeout(300);
  await shot('8b-agent-changed-code');
  await card.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await sent('undoChange'), [{ type: 'undoChange' }]);
  await page.evaluate((c) => window.__push({ lastChange: c }), { ...change, files: 2, blocks: [], undone: true });
  await card.getByText(/Undone\. The project is back/).waitFor();
  assert.equal(await page.locator('.vc-node.touched').count(), 0);
  assert.equal(await page.locator('#tools').getByRole('button', { name: 'Redo' }).count(), 1, 'also in the toolbar, for when the card is closed');

  await page.evaluate((a) => window.__push({ activity: a, lastChange: null }), { ...activity, running: false, steps: [], error: 'Stopped.', canContinue: false });
  await card.getByText('Stopped.').waitFor();
  assert.match(await card.getAttribute('class'), /failed/);
});

test('a long answer is read at the side, laid out, while the card over the map stays small', async () => {
  const reply = [
    '## What I changed',
    '',
    'I added an **event log** so every decision the door makes is written down, and fixed a slip in `main.py`.',
    '',
    '### The parts I touched',
    '',
    '- **Decision rules** now records *why* it opened or stayed shut',
    '- **Pet door** reads the log before it moves',
    '  - it waits 2 seconds after the last entry',
    '  - a stuck door is reported once, not every second',
    '- Phone alert is ~~unchanged~~ told about low confidence too',
    '',
    '| Block | Before | After |',
    '|:------|:------:|------:|',
    '| Decision rules | no record | writes each decision |',
    '| Pet door | moved at once | waits for the log |',
    '| Phone alert | cats only | cats and `low confidence` |',
    '',
    '### How to try it',
    '',
    '1. Open the camera page',
    '2. Hold up a photo of a cat',
    '3. Watch the log fill in:',
    '',
    '```text',
    '12:01:07  cat  0.93  door opened',
    '12:01:19  dog  0.88  door stayed shut',
    '```',
    '',
    '> I could not run the camera here, so the last step is untested.',
    '',
    '- [x] Event log written',
    '- [ ] Tried with a real camera',
    '',
    'More about the format is in [the notes](docs/log-format.md) and at https://example.com/logs.',
  ].join('\n');
  const activity = {
    agent: 'claude', title: 'Keep a record of every decision the door makes, and tell me how to try it', model: 'opus', running: false,
    steps: ['Read main.py', 'Searched for **/*.py', 'Wrote src/log.py', 'Wrote main.py', 'Wrote .vibecanvas/graph.json'],
    reply, error: '', denied: [], canContinue: true, startedAt: 1, tookMs: 157000,
  };
  await open({ ...base, activity });
  await page.waitForSelector('.vc-node');
  const card = page.locator('#activity');
  const panel = page.locator('#chat');
  const inSight = (edge) => page.waitForFunction((x) => [...document.querySelectorAll('.vc-node')].every((n) => n.getBoundingClientRect().right <= x), edge);

  // The card shows the first lines as plain words, without the marks the agent wrote, and stays small.
  const first = await card.locator('.reply').innerText();
  assert.match(first, /^What I changed\nI added an event log so every decision/);
  assert.doesNotMatch(first, /[#*`|]/, 'no marks left in what the card shows');
  assert.ok((await card.boundingBox()).height < 170, 'three lines of the answer at most');
  assert.equal(await card.getByRole('button', { name: 'Continue in terminal' }).count(), 0, 'kept for the side, unless a command was refused');
  assert.equal(await page.locator('#side').count(), 0);
  await page.waitForTimeout(300);
  await shot('8c-long-answer-on-the-card');

  // Pressing the answer moves it to the side, and the map makes room beside it.
  await page.getByRole('button', { name: '1 file not on the map' }).click();
  await page.locator('#popover').waitFor();
  // The list that is open covers the right half of the card; the answer is pressed where it shows.
  await card.locator('.reply').click({ position: { x: 30, y: 10 } });
  await panel.waitFor();
  assert.equal(await card.count(), 0, 'the card over the map steps aside');
  assert.equal(await page.locator('#popover').count(), 0, 'and so does a list that was open');
  assert.match(await page.locator('#app').getAttribute('class'), /reading/);
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'body', 'the keyboard carries on in the answer');
  const side = await page.locator('#side').boundingBox();
  assert.ok(side.width === 440 && side.x === 840, 'the side is wider while an answer is read there');
  await inSight(side.x);
  assert.match(await panel.locator('.head').innerText(), /^Chat with Claude Code/);
  // What was asked stands over the answer, as the user's own words; how long it took, quietly under it.
  assert.equal(await panel.locator('.ask').innerText(), 'Keep a record of every decision the door makes, and tell me how to try it');
  assert.match(await panel.locator('.did .when').innerText(), /took 2 min 37 s$/);
  // Under the request, the chat is named after what it began with.
  assert.equal(await pick('chats').getAttribute('aria-label'), 'Chat: Keep a record of every decision the door makes, and tell me how to try it');

  // The answer as the agent meant it to be read.
  const prose = panel.locator('.prose');
  assert.deepEqual(await prose.locator('h3, h4, h5').evaluateAll((els) => els.map((e) => e.tagName + ' ' + e.textContent)), ['H4 What I changed', 'H5 The parts I touched', 'H5 How to try it']);
  assert.deepEqual(await prose.locator('strong').allInnerTexts(), ['event log', 'Decision rules', 'Pet door']);
  assert.deepEqual(await prose.locator('em').allInnerTexts(), ['why']);
  assert.deepEqual(await prose.locator('s').allInnerTexts(), ['unchanged']);
  assert.deepEqual(await prose.locator('p code, td code').allInnerTexts(), ['main.py', 'low confidence']);
  assert.equal(await prose.locator('ul > li').count(), 7);
  assert.deepEqual(await prose.locator('ul ul > li').allInnerTexts(), ['it waits 2 seconds after the last entry', 'a stuck door is reported once, not every second']);
  assert.deepEqual(await prose.locator('ol > li').allInnerTexts(), ['Open the camera page', 'Hold up a photo of a cat', 'Watch the log fill in:']);
  assert.deepEqual(await prose.locator('th').allInnerTexts(), ['Block', 'Before', 'After']);
  assert.deepEqual(await prose.locator('tbody tr').nth(2).locator('td').allInnerTexts(), ['Phone alert', 'cats only', 'cats and low confidence']);
  assert.deepEqual(await prose.locator('tbody tr').first().locator('td').evaluateAll((els) => els.map((e) => getComputedStyle(e).textAlign)), ['left', 'center', 'right']);
  assert.equal(await prose.locator('pre code').innerText(), '12:01:07  cat  0.93  door opened\n12:01:19  dog  0.88  door stayed shut');
  assert.equal(await prose.locator('blockquote').innerText(), 'I could not run the camera here, so the last step is untested.');
  assert.deepEqual(await prose.locator('li.task').evaluateAll((els) => els.map((e) => e.querySelector('.box').getAttribute('aria-label') + ': ' + e.querySelector('p').textContent)), ['Done: Event log written', 'To do: Tried with a real camera']);
  assert.doesNotMatch(await prose.innerText(), /\*\*|##|```|~~|\|--|\]\(/, 'none of the marks are shown as typed');
  assert.ok(await panel.locator('.body').evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing in the answer is wider than the panel');
  // A web address opens outside; a path in the project opens that file.
  assert.equal(await prose.locator('a').getAttribute('href'), 'https://example.com/logs');
  await prose.getByRole('button', { name: 'the notes' }).click();
  assert.deepEqual(await sent('openFile'), [{ type: 'openFile', path: 'docs/log-format.md' }]);
  await page.waitForTimeout(300);
  await shot('8d-answer-at-the-side');

  // What the agent did is one press further, and where it changed the code is said here too.
  assert.equal(await panel.locator('.steps').count(), 0);
  await panel.getByRole('button', { name: 'What it did (5 steps)' }).click();
  assert.deepEqual(await panel.locator('.steps li').allInnerTexts(), activity.steps);
  await panel.getByRole('button', { name: 'Hide the steps' }).click();
  assert.equal(await panel.locator('.steps').count(), 0);
  await page.evaluate(() => window.__push({ lastChange: { title: 'Keep a record', files: 3, blocks: ['decide', 'door'], undone: false } }));
  await panel.getByText('Changed 3 files in Decision rules and Pet door.').waitFor();
  await panel.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await sent('undoChange'), [{ type: 'undoChange' }]);

  // A list opened from the toolbar keeps clear of the wider side.
  await page.getByRole('button', { name: '1 file not on the map' }).click();
  const list = await page.locator('#popover').boundingBox();
  assert.ok(list.x + list.width <= side.x, 'the list sits beside the panel, not over it');
  await page.getByRole('button', { name: '1 file not on the map' }).click();

  // Something picked on the map shares the side with the answer: two tabs say which of them is showing.
  assert.equal(await page.getByRole('tab').count(), 0, 'no tabs while there is nothing to choose between');
  // (The reader had gone some way down the answer, and had opened its steps.)
  await panel.getByRole('button', { name: 'What it did (5 steps)' }).click();
  await panel.locator('.body').evaluate((el) => (el.scrollTop = 140));
  await block('Decision rules').click();
  await page.locator('#details h2').waitFor();
  assert.equal(await page.locator('#details h2').innerText(), 'Decision rules');
  assert.ok(await panel.isHidden());
  assert.equal(await card.count(), 0, 'the answer stays at the side, behind its tab');
  assert.deepEqual(await page.getByRole('tab').allInnerTexts(), ['Chat', 'Decision rules']);
  assert.equal(await page.getByRole('tab', { name: 'Decision rules' }).getAttribute('aria-selected'), 'true');
  assert.equal((await page.locator('#side').boundingBox()).width, 440, 'the side keeps its width from one tab to the other');
  await page.waitForTimeout(300);
  await shot('8e-answer-and-a-block');
  await page.getByRole('tab', { name: 'Chat' }).click();
  await panel.waitFor();
  assert.ok(await page.locator('#details').isHidden());
  assert.equal(await page.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected'), 'true');
  // The chat kept its place behind the tab: the reader is where they were, with what they had opened.
  assert.equal(await panel.locator('.body').evaluate((el) => el.scrollTop), 140);
  assert.deepEqual(await panel.locator('.steps li').allInnerTexts(), activity.steps);
  // Picking the same block again shows it again.
  await block('Decision rules').click();
  await page.locator('#details h2').waitFor();
  assert.ok(await panel.isHidden());
  // The list of chats under the request brings the chat back too. It does not put the task away.
  await page.evaluate(() => (window.__sent.length = 0));
  await pick('chats').click();
  assert.deepEqual(await ticked(listOf('chats')), ['Keep a record of every decision the door makes, and tell me how to try it Today']);
  await listOf('chats').locator('[aria-checked="true"]').click();
  await panel.waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected'), 'true');
  assert.deepEqual(await sent('dismissActivity'), []);
  assert.deepEqual(await sent('openChat'), [], 'it is the chat under way already');
  assert.equal(await panel.locator('.body').evaluate((el) => el.scrollTop), 140);
  await panel.getByRole('button', { name: 'Hide the steps' }).click();
  await block('Decision rules').click();
  await page.locator('#details h2').waitFor();

  // A task that starts while answers are read at the side is shown there, step by step.
  const next = { agent: 'claude', title: 'Make the door wait longer', model: 'sonnet', running: true, steps: ['Read src/door.py'], reply: '', error: '', denied: [], canContinue: true, startedAt: Date.now() };
  await page.evaluate((a) => window.__push({ agentRunning: true, activity: a, lastChange: null }), next);
  await panel.getByText('Claude Code (sonnet) is working').waitFor();
  assert.match(await page.getByRole('tab', { name: 'Chat' }).getAttribute('class'), /running/);
  assert.deepEqual(await panel.locator('.steps li').allInnerTexts(), ['Read src/door.py']);
  assert.equal(await card.count(), 0);
  await page.evaluate((a) => window.__push({ activity: { ...a, steps: [...a.steps, 'Wrote src/door.py'] } }), next);
  await panel.getByText('Wrote src/door.py').waitFor();
  await panel.getByRole('button', { name: 'Stop' }).click();
  assert.deepEqual(await sent('stopAgent'), [{ type: 'stopAgent' }]);
  // While it works the user looks at a block; the answer arrives behind its tab and does not push in.
  await page.getByRole('tab', { name: 'Decision rules' }).click();
  await page.evaluate((a) => window.__push({ agentRunning: false, activity: { ...a, running: false, reply: 'The door now waits **five** seconds.', tookMs: 4000 } }), next);
  await page.waitForFunction(() => document.querySelector('#side .tabs button')?.className === 'done');
  assert.ok(await panel.isHidden());
  await page.getByRole('tab', { name: 'Chat' }).click();
  assert.equal(await panel.locator('.prose strong').innerText(), 'five');
  // What arrived meanwhile is shown from its start.
  assert.ok(await panel.locator('.body').evaluate((el) => { const turn = el.querySelector('.turn').getBoundingClientRect(); const box = el.getBoundingClientRect(); return turn.top >= box.top - 1 && turn.top < box.bottom; }), 'the request and its answer are in sight');
  // With nothing picked on the map the answer has the side to itself again.
  await page.locator('.react-flow__pane').click({ position: { x: 24, y: 120 } });
  await page.waitForFunction(() => document.querySelectorAll('[role=tab]').length === 0);
  await panel.waitFor();

  // Whatever the agent writes comes out as words: a tag is not made into anything, and only safe links are links.
  const hostile = '<img src=x onerror="window.__hacked=1"> <script>window.__hacked=2</script>\n\n[press](javascript:window.__hacked=3) and [that](command:workbench.action.closeWindow) and [up](../../outside.txt)\n\n<b>not bold</b>';
  await page.evaluate(([a, text]) => window.__push({ activity: { ...a, running: false, reply: text } }), [next, hostile]);
  await panel.getByText('<b>not bold</b>').waitFor();
  assert.equal(await prose.locator('img, script, a, button, b').count(), 0);
  assert.match(await prose.innerText(), /^<img src=x onerror="window\.__hacked=1"> <script>window\.__hacked=2<\/script>\s+press and that and up\s+<b>not bold<\/b>$/);
  assert.equal(await page.evaluate(() => window.__hacked), undefined);

  // Closing the chat gives the map its width back, and the finished task goes with it.
  await page.evaluate(() => (window.__sent.length = 0));
  await panel.getByRole('button', { name: 'Close the chat' }).click();
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(await sent('dismissActivity'), [{ type: 'dismissActivity' }]);
  await page.evaluate(() => window.__push({ activity: null }));
  await card.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#side').count(), 0);
  assert.doesNotMatch((await page.locator('#app').getAttribute('class')) ?? '', /reading/);
  await inSight(1280);
  // On the card the same answer is plain words too.
  await page.evaluate(([a, text]) => window.__push({ activity: { ...a, running: false, reply: text } }), [next, hostile]);
  assert.match(await card.locator('.reply').innerText(), /^<img src=x/);

  // In a narrow pane the answer goes under the map, and takes half of the height.
  await page.evaluate((a) => window.__push({ activity: a }), activity);
  await card.getByRole('button', { name: 'Show details (5 steps)' }).click();
  await panel.waitFor();
  await page.setViewportSize({ width: 700, height: 760 });
  await page.waitForTimeout(500);
  const under = await page.locator('#side').boundingBox();
  const stage = await page.locator('#stage').boundingBox();
  assert.ok(under.width === 700 && under.height <= 381 && Math.abs(under.y - (stage.y + stage.height)) <= 1, 'under the map, at most half of the height');
  assert.ok(await panel.locator('.body').evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing wider than the pane');
  await shot('8f-answer-narrow');
});

test('chats are kept: one is read at the side and carried on, another is picked or a new one started under the request', async () => {
  // Times are counted from noon today, so that the days come out the same whenever this runs.
  const noon = new Date().setHours(12, 0, 0, 0);
  const day = 86_400_000;
  const turns = [
    { id: 1, chat: 1, at: noon - 3 * day, title: 'Map this project', model: 'opus', reply: 'I drew the map: **six** main parts, from the camera to the pet door.', error: '', steps: ['Read main.py', 'Searched for **/*.py', 'Wrote .vibecanvas/graph.json'], denied: [], tookMs: 95000 },
    { id: 2, chat: 1, at: noon - day, title: 'Suggest where it fits: Keep a diary of the door', kind: 'Suggest where it fits', words: 'Keep a diary of every time the door opened,\nso I can look back at it.', model: 'opus', reply: 'It fits at the end, after **Pet door**.', error: '', steps: ['Wrote .vibecanvas/proposal.json'], denied: [], tookMs: 41000 },
    { id: 3, chat: 1, at: noon - day + 60000, title: 'Build: Keep a diary of the door', model: 'opus', effort: 'high', reply: '', error: 'Stopped.', steps: [], denied: [], tookMs: 9000, moved: true },
    { id: 4, chat: 4, at: noon - 3600e3, title: 'Keep a record of every decision', words: 'Keep a record of every decision the door makes', model: 'opus', reply: '## What I changed\n\nI added an **event log**.\n\n' + Array.from({ length: 30 }, (_, i) => `${i + 1}. step ${i + 1} of trying it`).join('\n'), error: '', steps: ['Read main.py', 'Wrote src/log.py'], denied: ['python3 main.py'], tookMs: 157000 },
    { id: 5, chat: 4, at: noon - 1800e3, title: 'Update the map', model: 'sonnet', reply: 'The map is back in step.', error: '', steps: ['Wrote .vibecanvas/graph.json'], denied: [], tookMs: 21000 },
  ];
  const RECORD = 'Keep a record of every decision the door makes';
  await open(base);
  await page.waitForSelector('.vc-node');
  const card = page.locator('#activity');
  const panel = page.locator('#chat');
  const button = pick('chats');
  const list = listOf('chats');
  const said = () => panel.locator('.turn');
  const lines = () => panel.locator('.sep').allInnerTexts();
  /** True when the newest request is where the reader is looking. */
  const newestInSight = () =>
    panel.locator('.body').evaluate((el) => {
      const all = el.querySelectorAll('.turn');
      const last = all[all.length - 1].getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return last.top >= box.top - 1 && last.top < box.bottom;
    });

  // Nothing said yet: no chat to choose. Chats kept from earlier days are one press away, under the request, and nothing is laid over the map for them.
  assert.equal(await button.count(), 0);
  await chats(turns, 4);
  await button.waitFor();
  assert.equal(await button.getAttribute('aria-label'), `Chat: ${RECORD}`, 'the button names the chat the next request goes to');
  assert.equal((await card.count()) + (await page.locator('#side').count()), 0, 'the map is left as it was');
  assert.equal(await page.locator('#tools').getByRole('button', { name: 'Chat', exact: true }).count(), 0, 'the toolbar has no button for it');

  // The list: a new chat first, then every chat that is kept, the one used last on top, each named after what it began with, and its day.
  await button.click();
  assert.deepEqual(await choices(list), ['New chat nothing remembered', `${RECORD} Today`, 'Map this project Yesterday']);
  assert.deepEqual(await ticked(list), [`${RECORD} Today`], 'the chat under way is ticked');
  const bar = await page.locator('#ask').boundingBox();
  const over = await list.boundingBox();
  assert.ok(over.y + over.height <= bar.y && over.x >= bar.x - 0.5 && over.x + over.width <= bar.x + bar.width + 0.5, 'the list is above the bar and inside it from side to side');
  await page.waitForTimeout(200);
  await shot('8f-chats-to-choose');
  // Picking the chat under way shows it at the side.
  await list.getByRole('menuitemradio', { name: new RegExp('^' + RECORD) }).click();
  await panel.waitFor();
  assert.equal(await list.count(), 0);
  assert.deepEqual(await sent('openChat'), [], 'it is the chat under way already');
  assert.match(await panel.getAttribute('class'), /idle/);
  assert.equal(await panel.locator('.head').innerText(), 'Chat with Claude Code\n×');
  assert.equal((await page.locator('#side').boundingBox()).width, 440);

  // That chat and no other: its requests with their answers, oldest first, under the day they were made.
  assert.equal(await said().count(), 2);
  assert.deepEqual(await lines(), ['Today']);
  assert.deepEqual(await panel.locator('.ask .words').allInnerTexts(), [RECORD, 'Update the map']);
  assert.deepEqual(await panel.locator('.prose strong').allInnerTexts(), ['event log'], 'each answer laid out');
  assert.match(await said().nth(0).locator('.denied').innerText(), /could not run 1 command from here[\s\S]*python3 main\.py/);
  assert.equal(await said().nth(0).locator('.denied p').innerText(), 'It could not run 1 command from here, so this may be unfinished or untested.', 'an earlier answer does not offer what only the last task can do');
  assert.match(await said().nth(1).locator('.did .when').innerText(), /11[:.]30.* · took 21 s$/);
  // It opens where the reader left off: at the newest request.
  assert.ok(await newestInSight());
  await page.waitForTimeout(300);
  await shot('8g-chat-at-the-side');

  // The steps behind each answer are one press away, each answer's own.
  await said().nth(1).getByRole('button', { name: 'What it did (1 step)' }).click();
  assert.equal(await panel.locator('.steps').count(), 1);
  assert.deepEqual(await said().nth(1).locator('.steps li').allInnerTexts(), ['Wrote .vibecanvas/graph.json']);

  // At the very top: where the chat is kept, and the way to remove it.
  await panel.locator('.body').evaluate((el) => (el.scrollTop = 0));
  assert.match(await panel.locator('.kept').innerText(), /^Kept on this computer only\.\s+Delete this chat$/);
  await page.waitForTimeout(200);
  await shot('8h-chat-from-the-top');
  await panel.getByRole('button', { name: 'Delete this chat' }).click();
  assert.deepEqual(await sent('deleteChat'), [{ type: 'deleteChat', chat: 4 }], 'the extension asks before it removes anything');

  // Going back to an earlier chat: picked from the list, it is the one read at the side, and the one the next request goes to.
  await button.click();
  await list.getByRole('menuitemradio', { name: /^Map this project/ }).click();
  assert.deepEqual(await sent('openChat'), [{ type: 'openChat', chat: 1 }]);
  await chats(turns, 1);
  await panel.getByText('It fits at the end').waitFor();
  assert.equal(await button.getAttribute('aria-label'), 'Chat: Map this project');
  assert.equal(await said().count(), 3);
  const days = await lines();
  assert.ok(/\d/.test(days[0]) && !/Today|Yesterday/.test(days[0]), days[0]);
  assert.deepEqual(days.slice(1), ['Yesterday']);
  assert.deepEqual(await panel.locator('.ask .words').allInnerTexts(), ['Map this project', 'Keep a diary of every time the door opened,\nso I can look back at it.', 'Build: Keep a diary of the door']);
  assert.deepEqual(await panel.locator('.ask .kind').allInnerTexts(), ['Suggest where it fits'], 'what was to be done with the words, where it was not simply "do this"');
  assert.deepEqual(await panel.locator('.prose strong').allInnerTexts(), ['six', 'Pet door']);
  assert.equal(await said().nth(2).locator('.problem').innerText(), 'Stopped.');
  assert.match(await said().nth(2).getAttribute('class'), /failed/);
  assert.equal(await said().nth(2).locator('.moved').innerText(), 'Carried on in a terminal from here.');
  assert.match(await said().nth(2).locator('.ask').getAttribute('title'), /^Yesterday, .*· opus · high effort$/);
  assert.equal(await said().nth(2).locator('.did .link').count(), 0, 'a task that did nothing has no steps to show');
  assert.equal(await panel.locator('.steps').count(), 0, 'another chat opens with nothing unfolded');
  assert.ok(await newestInSight(), 'and at its newest request');
  await button.click();
  assert.deepEqual(await ticked(list), ['Map this project Yesterday']);
  // Escape closes the list and nothing else: the chat stays open at the side.
  await page.keyboard.press('Escape');
  assert.equal(await list.count(), 0);
  assert.equal(await panel.count(), 1);
  await page.waitForTimeout(200);
  await shot('8h2-an-earlier-chat');
  // And back to today's.
  await button.click();
  await list.getByRole('menuitemradio', { name: new RegExp('^' + RECORD) }).click();
  assert.deepEqual(await sent('openChat'), [{ type: 'openChat', chat: 1 }, { type: 'openChat', chat: 4 }]);
  await chats(turns, 4);
  await panel.getByText('The map is back in step.').waitFor();
  assert.equal(await said().count(), 2);

  // A new request joins the chat at the end, in the user's own words, with what the agent is doing under it.
  const next = { agent: 'claude', title: 'Make the door wait longer before it closes, say five s', words: 'Make the door wait longer before it closes, say five seconds.\nAnd tell me where you changed it.', model: 'sonnet', running: true, steps: ['Read src/door.py'], reply: '', error: '', denied: [], canContinue: true, startedAt: Date.now() };
  await page.evaluate((a) => window.__push({ agentRunning: true, activity: a }), next);
  await panel.getByText('Claude Code (sonnet) is working').waitFor();
  assert.equal(await said().count(), 3, 'what was said before is still there');
  assert.equal(await said().last().locator('.ask .words').innerText(), next.words);
  assert.deepEqual(await said().last().locator('.steps li').allInnerTexts(), ['Read src/door.py']);
  assert.ok(await newestInSight(), 'the reader is taken to it');
  assert.equal(await card.count(), 0);
  assert.ok(await panel.getByRole('button', { name: 'New chat' }).isDisabled(), 'not in the middle of a task');
  // While the agent works its chat stays the one under way: no other can be picked, and no new one started.
  await button.click();
  assert.ok(await list.getByRole('menuitemradio', { name: /^New chat/ }).isDisabled());
  assert.ok(await list.getByRole('menuitemradio', { name: /^Map this project/ }).isDisabled());
  assert.ok(await list.getByRole('menuitemradio', { name: new RegExp('^' + RECORD) }).isEnabled());
  assert.equal(await list.locator('.note').innerText(), 'The chat can be changed once the agent has finished.');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await shot('8i-chat-new-request');
  // Closing the chat while the agent works leaves the small card, with its progress and its Stop.
  await panel.getByRole('button', { name: 'Close the chat' }).click();
  await card.getByText('Claude Code (sonnet) is working').waitFor();
  assert.equal(await panel.count(), 0);
  assert.deepEqual(await sent('dismissActivity'), [], 'a running task is not put away');
  await button.click();
  await list.locator('[aria-checked="true"]').click();
  await panel.waitFor();
  assert.equal(await said().count(), 3);

  // The answer arrives in the same place, and stays one request when the extension has kept it.
  const answer = 'The door now waits **five** seconds.\n\nI changed it in `src/door.py`.';
  await page.evaluate(([a, reply]) => window.__push({ agentRunning: false, activity: { ...a, running: false, steps: [...a.steps, 'Wrote src/door.py'], reply, tookMs: 14000 }, lastChange: { title: a.title, files: 1, blocks: ['door'], undone: false } }), [next, answer]);
  await said().last().locator('.prose strong').waitFor();
  assert.equal(await panel.locator('.head').innerText(), 'Chat with Claude Code\n×');
  assert.match(await panel.getAttribute('class'), /done/);
  await said().last().getByRole('button', { name: 'What it did (2 steps)' }).click();
  const kept = { id: 6, chat: 4, at: next.startedAt, title: next.title, words: next.words, model: 'sonnet', reply: answer, error: '', steps: [...next.steps, 'Wrote src/door.py'], denied: [], tookMs: 14000 };
  await chats([...turns, kept], 4);
  await page.waitForTimeout(200);
  assert.equal(await said().count(), 3, 'the task and its kept record are one and the same request');
  assert.deepEqual(await said().last().locator('.steps li').allInnerTexts(), kept.steps, 'what the reader had opened stays open');
  // Only the newest answer has the way back: undoing is about the last change.
  assert.equal(await panel.getByText('Changed 1 file in Pet door.').count(), 1);
  assert.equal(await said().last().getByRole('button', { name: 'Undo' }).count(), 1);
  assert.equal(await panel.getByRole('button', { name: 'Continue in terminal' }).count(), 1);
  await page.waitForTimeout(200);
  await shot('8j-chat-answered');

  // A new chat: asked for with one press. It is empty and says what it is; what was said before waits in the list.
  await page.evaluate(() => (window.__sent.length = 0));
  await panel.getByRole('button', { name: 'New chat' }).click();
  assert.deepEqual(await sent('newChat'), [{ type: 'newChat' }]);
  // (The extension puts the last task away with the chat it belonged to.)
  await page.evaluate(() => window.__push({ activity: null }));
  await chats([...turns, kept], 7);
  await panel.locator('.hint').waitFor();
  assert.equal(await panel.locator('.hint').innerText(), 'A new chat. The agent starts it with nothing remembered, and what you ask next begins it.');
  assert.equal(await said().count(), 0);
  assert.deepEqual(await lines(), []);
  assert.equal(await panel.locator('.kept').count(), 0, 'nothing in it to delete');
  assert.ok(await panel.getByRole('button', { name: 'New chat' }).isDisabled(), 'it is new already');
  assert.equal(await button.getAttribute('aria-label'), 'Chat: New chat');
  await button.click();
  assert.deepEqual(await choices(list), ['New chat', `${RECORD} Today`, 'Map this project Yesterday']);
  assert.deepEqual(await ticked(list), ['New chat']);
  await page.waitForTimeout(200);
  await shot('8k-new-chat');
  await page.keyboard.press('Escape');
  // The first request of the new chat gives it its name, from the moment it is sent.
  const first = { agent: 'claude', title: 'Add a sound when the door opens', words: 'Add a sound when the door opens', model: 'opus', running: true, steps: [], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() + 5 };
  await page.evaluate((a) => window.__push({ agentRunning: true, activity: a, lastChange: null }), first);
  await panel.getByText('Starting…').waitFor();
  assert.equal(await panel.locator('.hint').count(), 0);
  assert.equal(await said().count(), 1);
  assert.equal(await button.getAttribute('aria-label'), 'Chat: Add a sound when the door opens');
  await button.click();
  assert.deepEqual(await choices(list), ['New chat nothing remembered', 'Add a sound when the door opens Today', `${RECORD} Today`, 'Map this project Yesterday']);
  assert.deepEqual(await ticked(list), ['Add a sound when the door opens Today']);
  await page.keyboard.press('Escape');
  const firstKept = { id: 7, chat: 7, at: first.startedAt, title: first.title, words: first.words, model: 'opus', reply: 'It chirps now.', error: '', steps: [], denied: [], tookMs: 3000 };
  await page.evaluate((a) => window.__push({ agentRunning: false, activity: { ...a, running: false, reply: 'It chirps now.', tookMs: 3000 } }), first);
  await chats([...turns, kept, firstKept], 7);
  await panel.getByText('It chirps now.').waitFor();
  assert.equal(await said().count(), 1);
  assert.ok(await panel.getByRole('button', { name: 'New chat' }).isEnabled());
  await button.click();
  assert.deepEqual(await choices(list), ['New chat nothing remembered', 'Add a sound when the door opens Today', `${RECORD} Today`, 'Map this project Yesterday'], 'the newest chat is on top');
  await page.keyboard.press('Escape');

  // Carried on in a terminal: the card is gone, the chat stays open and says where the conversation went.
  await page.evaluate(() => window.__push({ activity: null }));
  await chats([...turns, kept, { ...firstKept, moved: true }], 7);
  await said().last().locator('.moved').waitFor();
  assert.equal(await panel.count(), 1, 'the chat is there without a task');
  assert.match(await panel.getAttribute('class'), /idle/);
  assert.equal(await panel.getByRole('button', { name: 'Continue in terminal' }).count(), 0);

  // Whatever was typed or answered comes out as words, in the chat and in the list. Something long that was pasted in is cut to its start.
  const pasted = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of a log that was pasted in`).join('\n');
  const HOSTILE = '<img src=x onerror="window.__hacked=1"> <script>window.__hacked=2</script>';
  const odd = [
    { id: 8, chat: 7, at: Date.now() + 10, title: '<img src=x onerror="window.__hacked=1">', kind: '<b>kind</b>', words: HOSTILE, model: 'opus', reply: 'Fine.', error: '', steps: ['<i>step</i>'], denied: ['<u>rm</u>'], tookMs: 1 },
    { id: 9, chat: 7, at: Date.now() + 20, title: 'line 1 of a log', words: pasted, model: 'opus', reply: 'Read.', error: '', steps: [], denied: [], tookMs: 1 },
    { id: 10, chat: 10, at: Date.now() + 30, title: '<img src=x onerror="window.__hacked=4">', words: '<img src=x onerror="window.__hacked=4"> as the name of a chat', model: 'opus', reply: 'Named.', error: '', steps: [], denied: [], tookMs: 1 },
  ];
  await chats([...turns, kept, firstKept, ...odd], 7);
  await panel.getByText('Read.').waitFor();
  assert.equal(await panel.locator('img, script, b, i, u').count(), 0);
  assert.equal(await said().nth(1).locator('.ask').innerText(), '<b>kind</b>\n' + HOSTILE);
  await button.click();
  assert.equal(await list.locator('img, script').count(), 0);
  assert.equal((await choices(list))[1], '<img src=x onerror="window.__hacked=4"> as the name of a chat Today');
  assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), 'a long name is cut, the list is not made wider');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__hacked), undefined);
  const long = said().last().locator('.ask');
  assert.match(await long.getAttribute('class'), /cut/);
  const cut = (await long.boundingBox()).height;
  assert.ok(cut < 200, 'eight lines of it at most: ' + cut);
  await long.getByRole('button', { name: 'Show all of it' }).click();
  assert.ok((await long.boundingBox()).height > cut * 3);
  await long.getByRole('button', { name: 'Show less' }).click();
  assert.match(await long.getAttribute('class'), /cut/);
  assert.ok(await panel.locator('.body').evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing in the chat is wider than the panel');

  // Closed with nothing going on, the map has its whole width again and the chat waits in the list under the request.
  await page.evaluate(() => (window.__sent.length = 0));
  await panel.getByRole('button', { name: 'Close the chat' }).click();
  await panel.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#side').count(), 0);
  assert.deepEqual(await sent('dismissActivity'), [], 'there was no task to put away');
  await button.waitFor();

  // Many chats: the list scrolls inside the room there is above the bar, and never leaves the map.
  const many = Array.from({ length: 40 }, (_, i) => ({ id: 20 + i, chat: 20 + i, at: noon - i * 60000, title: `Chat number ${i + 1}`, model: 'opus', reply: 'Yes.', error: '', steps: [], denied: [] }));
  await chats(many, 59);
  await button.click();
  assert.equal((await choices(list)).length, 41);
  const tall = await list.boundingBox();
  const stage = await page.locator('#stage').boundingBox();
  assert.ok(tall.y >= stage.y && tall.y + tall.height <= (await page.locator('#ask').boundingBox()).y, `the list stays between the top of the map and the bar (${Math.round(tall.y)} to ${Math.round(tall.y + tall.height)})`);
  assert.ok(await list.locator('.view').evaluate((el) => el.scrollHeight > el.clientHeight), 'and scrolls');
  assert.equal(await list.locator('.beyond.below').count(), 1, 'its edge says that there is more');
  await page.waitForTimeout(200);
  await shot('8l-many-chats');
  await page.keyboard.press('Escape');

  // Every chat deleted: with nothing kept, the button goes too.
  await chats([], 60);
  await button.waitFor({ state: 'detached' });

  // A record that has lost its times, as a file changed by hand might, still shows each request once, and no day is made up for it.
  const bare = (id, title, reply) => ({ id, chat: 1, at: 0, title, model: '', reply, error: '', steps: [], denied: [] });
  await chats([bare(1, 'First', 'One.'), bare(2, 'Second', 'Two.')], 1);
  await button.click();
  assert.deepEqual(await choices(list), ['New chat nothing remembered', 'First']);
  await list.getByRole('menuitemradio', { name: 'First' }).click();
  await panel.waitFor();
  assert.deepEqual(await panel.locator('.ask .words').allInnerTexts(), ['First', 'Second']);
  assert.deepEqual(await panel.locator('.prose').allInnerTexts(), ['One.', 'Two.']);
  assert.equal(await panel.locator('.sep').count(), 0);
});

test('the side panel stays hidden until needed; pointing at a block brings out its connections', async () => {
  const graph = normalizeGraph({
    title: 'Two-way',
    nodes: [{ id: 'a', label: 'Asker', kind: 'ui' }, { id: 'b', label: 'Answerer', kind: 'service' }, { id: 'c', label: 'Log', kind: 'store' }, { id: 'd', label: 'Clock', kind: 'odd' }],
    edges: [{ from: 'a', to: 'b', label: 'question' }, { from: 'b', to: 'a', label: 'answer' }, { from: 'b', to: 'c', label: 'entry' }, { from: 'd', to: 'c', label: 'time' }],
  }).graph;
  await open({ ...base, graph, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);

  assert.equal(await page.locator('#side').count(), 0, 'no panel with nothing selected');
  assert.equal(await page.getByRole('button', { name: 'Requests' }).count(), 0, 'with an agent connected the bar is the way to ask');

  // Without an agent, requests are written in the panel and copied by hand.
  await page.evaluate(() => window.__push({ agents: [], agent: null }));
  await page.getByRole('button', { name: 'Requests' }).click();
  await page.getByLabel('Anything else to tell the agent').waitFor();
  assert.equal(await page.locator('#ask').count(), 0);
  await page.getByRole('button', { name: 'Requests' }).click();
  assert.equal(await page.locator('#side').count(), 0);
  await page.evaluate((b) => window.__push({ agents: b.agents, agent: b.agent }), { agents: base.agents, agent: base.agent });
  await page.waitForSelector('#ask');
  await page.waitForFunction(() => document.querySelectorAll('.vc-wire').length === 3);
  await page.waitForTimeout(400);

  // The two directions between Asker and Answerer are one line with an arrow at each end.
  assert.equal(await page.locator('.vc-wire').count(), 3);
  assert.equal(await page.locator('.vc-wire[marker-start]').count(), 1);
  assert.match(await block('Clock').getAttribute('class'), /kind-block/, 'an unknown kind gets the plain icon');
  // Pointing at a line names it.
  const wire = await page.locator('.react-flow__edge', { has: page.locator('.vc-wire[marker-start]') }).boundingBox();
  await page.mouse.move(wire.x + wire.width / 2, wire.y + wire.height / 2);
  await page.locator('.vc-wire-label', { hasText: 'question' }).waitFor();
  await page.mouse.move(5, 300);
  await page.mouse.move(8, 304);
  await page.waitForFunction(() => document.querySelectorAll('.vc-wire-label').length === 0);

  await block('Log').hover();
  await page.waitForFunction(() => document.querySelectorAll('.vc-wire.hot').length === 2);
  assert.equal(await page.locator('.vc-wire.dim').count(), 1);
  assert.match(await block('Asker').getAttribute('class'), /dim/);
  assert.doesNotMatch(await block('Clock').getAttribute('class'), /dim/);
  await page.waitForTimeout(300); // let the fade finish
  await shot('10-hover');
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('.vc-wire.hot, .vc-wire.dim').length === 0);

  // Selecting opens the panel; clicking the background closes it again.
  await block('Answerer').click();
  await page.locator('#side').waitFor();
  assert.match(await page.locator('#details').innerText(), /Answerer/);
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
  await page.locator('#side').waitFor({ state: 'detached' });
});

test('clicking a block with blocks inside opens it in place', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);

  await block('Classifier').click();
  const frame = page.locator('.vc-frame[data-id="model"]');
  await frame.waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.vc-node').count(), 7, 'the block gave way to the two blocks inside it');
  assert.equal(await block('Feature backbone').count(), 1);
  assert.match(await page.locator('#crumbs').innerText(), /^Cat\/dog classifier$/, 'still on the same level');
  assert.match(await page.locator('#details').innerText(), /Classifier/, 'and its details are shown');

  // The inner blocks sit inside the frame, and connections now reach them directly.
  const outer = await frame.boundingBox();
  for (const label of ['Feature backbone', 'Cat/dog head']) {
    const inner = await block(label).boundingBox();
    assert.ok(inner.x > outer.x && inner.y > outer.y && inner.x + inner.width < outer.x + outer.width && inner.y + inner.height < outer.y + outer.height, `${label} is inside the frame`);
  }
  assert.equal(await page.locator('.vc-wire').count(), 7);
  assert.equal(await page.locator('.vc-wire.main').count(), 5);
  // Nothing else overlaps the frame.
  for (const label of ['Preprocessing', 'Decision rules', 'Camera input']) {
    const b = await block(label).boundingBox();
    assert.ok(b.x + b.width <= outer.x || b.x >= outer.x + outer.width || b.y + b.height <= outer.y || b.y >= outer.y + outer.height, `${label} stays clear of the frame`);
  }
  await shot('11-opened-in-place');

  // A second block can be opened beside it.
  await block('Preprocessing').click();
  await page.locator('.vc-frame[data-id="preprocess"]').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.vc-node').count(), 8);
  await shot('12-two-opened');

  // The frame's buttons close it, or go into it.
  await page.getByRole('button', { name: 'Close Preprocessing' }).click();
  await page.locator('.vc-frame[data-id="preprocess"]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.vc-node').count(), 7);
  await page.getByRole('button', { name: 'Open Classifier on its own' }).click();
  await page.waitForSelector('.vc-stub');
  assert.match(await page.locator('#crumbs').innerText(), /Cat\/dog classifier\s*›\s*Classifier/);
  assert.equal(await page.locator('.vc-frame').count(), 0);

  // Going back up starts with everything closed.
  await page.locator('#crumbs button').click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 6);
});

test('the ask bar sends words straight to the agent, about the selected block when there is one', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  const bar = page.locator('#ask textarea');
  const go = page.locator('#ask button[type=submit]');
  assert.equal(await go.isDisabled(), true, 'nothing to send yet');

  // With nothing selected the words are a task for the whole project.
  await bar.fill('Add a night mode');
  await bar.press('Enter');
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'build', text: 'Add a night mode' });
  assert.equal(await bar.inputValue(), '');

  // With a block selected they become a request about that block, sent at once.
  await block('Decision rules').click();
  assert.equal(await page.locator('#ask .about').innerText(), 'Decision rules');
  await bar.fill('Ignore low confidence');
  await go.click();
  const items = (await sent('setItems')).at(-1).items;
  assert.equal(items.at(-1).node, 'decide');
  assert.equal(items.at(-1).text, 'Ignore low confidence');
  assert.deepEqual((await sent('send')).at(-1), { type: 'send', via: 'agent' });
  await page.waitForTimeout(400);
  await shot('13-ask-bar');

  // While the agent works the bar waits.
  await open({ ...base, drift: {}, unmapped: [], agentRunning: true });
  await page.waitForSelector('.vc-node');
  assert.equal(await page.locator('#ask textarea').isDisabled(), true);
});

test('finding a block by name goes to it, at whatever level it is', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.getByLabel('Find a block').fill('zzz');
  assert.match(await page.locator('#find').innerText(), /No block with that name/);
  await page.getByLabel('Find a block').fill('backb');
  await page.getByRole('option', { name: 'Feature backbone' }).click();
  await page.waitForSelector('.vc-stub');
  assert.match(await page.locator('#crumbs').innerText(), /Cat\/dog classifier\s*›\s*Classifier/);
  assert.match(await block('Feature backbone').getAttribute('class'), /selected/);
  assert.match(await page.locator('#details').innerText(), /Feature backbone/);
  assert.equal(await page.getByLabel('Find a block').inputValue(), '');
});

test('Play walks through the main flow one step at a time', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Play' }).click();
  const tour = page.locator('#tour');
  await tour.waitFor();
  assert.equal(await page.locator('#ask').count(), 0, 'the caption takes the place of the ask bar');
  assert.match(await tour.innerText(), /1 \/ 5[\s\S]*Camera input/);
  assert.match(await block('Camera input').getAttribute('class'), /playing/);
  assert.match(await block('Pet door').getAttribute('class'), /dim/, 'what has not been reached yet is faded');
  assert.match(await block('Phone alert').getAttribute('class'), /dim/, 'and so is what is off the main flow');

  // It moves on by itself: a dot travels along the connection to the next block.
  await tour.getByText('2 / 5').waitFor({ timeout: 4000 });
  assert.match(await tour.innerText(), /Preprocessing[\s\S]*It gets raw image from “Camera input”/);
  assert.equal(await page.locator('.vc-wire.flowing').count(), 1);
  assert.equal(await page.locator('.vc-dot').count(), 1);
  assert.doesNotMatch(await block('Camera input').getAttribute('class'), /dim|playing/);
  await page.waitForTimeout(900);
  // The block being told sits in the middle of the canvas, a little above centre, at a size that reads.
  const pane = await page.locator('.react-flow').boundingBox();
  const lit = await block('Preprocessing').boundingBox();
  assert.ok(Math.abs(lit.x + lit.width / 2 - (pane.x + pane.width / 2)) < 12, 'centred left to right');
  assert.ok(Math.abs(lit.y + lit.height / 2 - (pane.y + pane.height / 2 - 45)) < 12, 'and just above the middle');
  assert.ok(lit.width >= 190, 'large enough to read');
  await shot('14-play');

  // Pause holds it; Next and Back step by hand.
  await tour.getByRole('button', { name: 'Pause' }).click();
  await page.waitForTimeout(3000);
  assert.match(await tour.innerText(), /2 \/ 5/);
  await tour.getByRole('button', { name: 'Next' }).click();
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /4 \/ 5[\s\S]*Decision rules/);
  await tour.getByRole('button', { name: 'Back' }).click();
  assert.match(await tour.innerText(), /3 \/ 5[\s\S]*Classifier/);
  await tour.getByRole('button', { name: 'Next' }).click();
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.equal(await tour.getByRole('button', { name: 'Next' }).isDisabled(), true);
  await tour.getByRole('button', { name: 'Replay' }).click();
  assert.match(await tour.innerText(), /1 \/ 5/);

  await page.keyboard.press('Escape');
  await page.locator('#ask').waitFor();
  await page.waitForTimeout(500);
  const whole = await block('Pet door').boundingBox();
  const start = await block('Camera input').boundingBox();
  assert.ok(start.x > 0 && whole.x + whole.width < 1280, 'the whole map is back in view when the walk-through closes');
  assert.equal(await page.locator('.vc-node.dim, .vc-node.playing').count(), 0);
});

test('Details during Play walks through the inside of a block, then carries on where it left off', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Play' }).click();
  const tour = page.locator('#tour');
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.equal(await tour.getByRole('button', { name: 'Details' }).count(), 0, 'a block with nothing inside has no details');
  await tour.getByRole('button', { name: 'Next' }).click();
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /3 \/ 5[\s\S]*Classifier/);

  await tour.getByRole('button', { name: 'Details' }).click();
  await page.waitForSelector('.vc-stub');
  assert.match(await page.locator('#crumbs').innerText(), /Cat\/dog classifier\s*›\s*Classifier/);
  assert.match(await tour.innerText(), /1 \/ 5[\s\S]*Inside “Classifier”[\s\S]*Predicts cat or dog/, 'the inside opens with what the block is for');
  assert.equal(await tour.getByRole('button', { name: 'Pause' }).count(), 1, 'and plays by itself');
  await tour.getByText('3 / 5').waitFor({ timeout: 7000 });
  assert.match(await tour.innerText(), /Feature backbone/);
  await page.waitForTimeout(500);
  await shot('15-play-details');

  await tour.getByRole('button', { name: 'Back up' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 6);
  assert.match(await page.locator('#crumbs').innerText(), /^Cat\/dog classifier$/);
  assert.match(await tour.innerText(), /3 \/ 5[\s\S]*Classifier/, 'back at the block it left');
  await tour.getByText('4 / 5').waitFor({ timeout: 4000 });
  assert.equal(await tour.getByRole('button', { name: 'Back up' }).count(), 0);

  // Leaving by hand in the middle of the inside ends the whole walk-through.
  await tour.getByRole('button', { name: 'Back', exact: true }).click();
  await tour.getByRole('button', { name: 'Details' }).click();
  await page.waitForSelector('.vc-stub');
  await page.locator('#crumbs button').click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 6);
  assert.equal(await tour.count(), 0);
  await page.getByRole('button', { name: 'Play' }).click();
  assert.match(await tour.innerText(), /1 \/ 5/);
  assert.equal(await tour.getByRole('button', { name: 'Back up' }).count(), 0, 'a new walk-through starts clean');
});

test('Play opens with what the system is for, in everyday words, and can ask for plainer words', async () => {
  await open({ ...base, graph: normalizeGraph(shipped).graph, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Play' }).click();
  const tour = page.locator('#tour');
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.innerText(), /1 \/ 6[\s\S]*Smart pet door[\s\S]*opens only for the cat/);
  assert.equal(await page.locator('.vc-node.dim, .vc-node.playing').count(), 0, 'the opening is about the whole picture');
  await tour.getByRole('button', { name: 'Next' }).click();
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /Tidy up the photo[\s\S]*like cropping a picture[\s\S]*It gets the photo from “Camera at the door”/);
  await page.waitForTimeout(1300);
  await shot('16-play-plain-words');
  await tour.getByRole('button', { name: /Rewrite in plain words/ }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'plain' });
  assert.equal(await tour.count(), 0);
});

test('adding something new: the agent suggests where it fits, the canvas shows it, and nothing is built until agreed', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);

  // Adding starts with one question, not with placing and wiring a block.
  await page.getByRole('button', { name: 'Add block' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add something new' });
  assert.equal(await dialog.getByRole('button', { name: 'Suggest where it fits' }).isDisabled(), true);
  await dialog.getByLabel('What should the new part do').fill('Keep a diary of every time the door opened');
  await dialog.getByRole('button', { name: 'Suggest where it fits' }).click();
  assert.deepEqual(await sent('propose'), [{ type: 'propose', text: 'Keep a diary of every time the door opened', inside: null }]);
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.locator('.vc-node').count(), 6, 'nothing is drawn until the suggestion arrives');

  // The suggestion arrives: it is drawn dashed and walked through straight away.
  const proposal = {
    ask: 'Keep a diary of every time the door opened',
    summary: 'A diary fits right after the decision is made, so it can note each one. Your phone message could then include the day so far.',
    nodes: [{ id: 'diary', label: 'Door diary', kind: 'store', summary: 'Notes every decision.', story: 'Each time a decision is made, a line is added to the diary, like a guest book.', parent: null }],
    edges: [{ from: 'decide', to: 'diary', label: 'what was decided' }, { from: 'diary', to: 'notify', label: 'the day so far' }],
  };
  await page.evaluate((p) => window.__push({ proposal: p }), proposal);
  const tour = page.locator('#tour');
  await tour.waitFor();
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.innerText(), /1 \/ 3[\s\S]*The suggestion[\s\S]*A diary fits right after the decision/);
  assert.match(await block('Door diary').getAttribute('class'), /requested/);
  assert.equal(await page.locator('.vc-wire.requested').count(), 2);
  assert.equal(await tour.getByRole('button', { name: 'Details' }).count(), 0);
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /2 \/ 3[\s\S]*New: Door diary[\s\S]*like a guest book[\s\S]*It gets what was decided from “Decision rules”/);
  assert.match(await block('Door diary').getAttribute('class'), /playing/);
  assert.doesNotMatch(await block('Decision rules').getAttribute('class'), /dim/, 'where it comes from stays lit');
  assert.equal(await page.locator('.vc-wire.flowing').count(), 1);
  await page.waitForTimeout(1300);
  await shot('17-suggestion-playing');
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /3 \/ 3[\s\S]*Phone alert[\s\S]*would then get the day so far from the new part/);

  // Clicking the suggested block explains it without offering to edit it.
  await page.keyboard.press('Escape');
  const bar = page.locator('#proposal');
  await bar.waitFor();
  assert.equal(await page.locator('#ask').count(), 0);
  assert.match(await bar.innerText(), /Suggested: 1 new block and 2 new connections[\s\S]*Nothing is built yet/);
  await page.waitForTimeout(500);
  await block('Door diary').click();
  assert.match(await page.locator('#details').innerText(), /Suggested, not built yet/);
  await page.waitForTimeout(400);
  await shot('18-suggestion-waiting');

  // The answer: show it again, ask for it to be different, build it, or drop it.
  await bar.getByRole('button', { name: 'Show me' }).click();
  await tour.waitFor();
  await page.keyboard.press('Escape');
  await bar.getByLabel('What should be different about the suggestion').fill('Put it inside the decision block instead');
  await bar.getByLabel('What should be different about the suggestion').press('Enter');
  assert.deepEqual(await sent('proposalRevise'), [{ type: 'proposalRevise', text: 'Put it inside the decision block instead' }]);
  await bar.getByRole('button', { name: 'Build it' }).click();
  assert.deepEqual(await sent('proposalAccept'), [{ type: 'proposalAccept' }]);
  await bar.getByRole('button', { name: 'Discard' }).click();
  assert.deepEqual(await sent('proposalDiscard'), [{ type: 'proposalDiscard' }]);
  await page.evaluate(() => window.__push({ proposal: null }));
  await page.locator('#ask').waitFor();
  assert.equal(await block('Door diary').count(), 0);
  assert.equal(await bar.count(), 0);

  // Asked from inside a block, the request says which block was open, so the agent starts looking there.
  await block('Classifier').click();
  await page.getByRole('button', { name: 'Open (2 blocks inside)' }).click();
  await page.waitForSelector('.vc-stub');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Add block' }).click();
  await dialog.getByLabel('What should the new part do').fill('Skip blurry photos');
  await dialog.getByRole('button', { name: 'Suggest where it fits' }).click();
  assert.deepEqual((await sent('propose')).at(-1), { type: 'propose', text: 'Skip blurry photos', inside: 'model' });

  // A suggestion that sits inside an inner block takes the canvas down to that block.
  await page.evaluate((p) => window.__push({ proposal: p }), {
    ask: 'Skip blurry photos',
    summary: 'It fits inside the cat/dog head, before the answer is given.',
    nodes: [{ id: 'blur', label: 'Blur check', kind: 'process', summary: 'Sets aside photos too blurry to judge.', story: 'A blurry photo is set aside.', parent: 'head' }],
    edges: [],
  });
  await tour.waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  assert.match(await page.locator('#crumbs').innerText(), /Classifier\s*›\s*Cat\/dog head/);
  assert.match(await block('Blur check').getAttribute('class'), /requested/);
  await shot('18b-suggestion-two-layers-down');
});

test('Check marks each block as working or not, and a block that did not work can be sent for fixing', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.node-status.check').count(), 0);
  assert.equal(await page.locator('.flag.tried').count(), 0, 'no summary until something was tried');
  // The legend explains only what is on screen: three kinds of status and two kinds of line, nothing about checks or requests yet.
  assert.deepEqual(await page.locator('#legend span').allInnerTexts(), ['Built', 'Building', 'Planned', 'Main flow', 'Supporting']);

  // The offer above the ask bar asks the agent to try the system; the toolbar stays short.
  for (const name of ['Check', 'Labels', 'History']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, `no ${name} button in the toolbar`);
  await page.locator('#next').getByRole('button', { name: 'Check that it works' }).click();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'check' }]);

  // Its report arrives: ticks and crosses on the blocks, and lines it could not find in the code are flagged.
  await page.evaluate(() => window.__push({
    checks: {
      summary: 'Mostly works.',
      blocks: [
        { id: 'camera', result: 'works', note: 'Took a photo when something moved.' },
        { id: 'crop', result: 'works', note: 'Cut a photo down.' },
        { id: 'normalise', result: 'works', note: 'Shrank it.' },
        { id: 'backbone', result: 'works', note: 'Picked out shapes.' },
        { id: 'head', result: 'broken', note: 'It always answers cat.' },
        { id: 'decide', result: 'untried', note: 'It is not built yet.' },
        { id: 'door', result: 'works', note: 'Opened.', stale: true },
      ],
      doubts: [{ from: 'camera', to: 'notify', note: 'Nothing sends the photo to the phone.' }],
    },
  }));
  await page.waitForSelector('.node-status.check');
  // One mark per block: the tick or cross takes the place of the status dot.
  assert.equal(await page.locator('.node-badges .check').count(), 0);
  assert.equal(await block('Camera input').locator('.node-status').count(), 1);
  assert.equal(await block('Decision rules').locator('.node-status:not(.check)').count(), 1, 'a block that was not tried keeps its status dot');
  assert.equal(await block('Camera input').getByLabel('Tried, and it works').count(), 1);
  assert.equal(await block('Preprocessing').getByLabel('Tried, and it works').count(), 1, 'everything inside it works');
  assert.equal(await block('Classifier').getByLabel('A part inside did not work when tried').count(), 1);
  assert.match(await block('Classifier').getAttribute('class'), /check-broken/);
  assert.equal(await block('Decision rules').locator('.check').count(), 0, 'not tried, so no mark');
  assert.equal(await block('Pet door').locator('.check').count(), 0, 'its code changed since, so the tick is gone');
  assert.deepEqual(await page.locator('#legend span').allInnerTexts(), ['Planned', '✓\nTried, works', '✕\nDid not work', 'Main flow', 'Supporting']);

  // One line sums the check up, counting the parts nobody has seen work.
  const summary = page.locator('.flag.tried');
  assert.equal(await summary.innerText(), '4 work · 1 failed · 2 not confirmed · 1 connection in doubt');
  await summary.click();
  const report = page.getByRole('dialog', { name: 'How it did when tried' });
  assert.match(await report.innerText(), /Mostly works\.[\s\S]*Did not work\s+Cat\/dog head\s+It always answers cat\.[\s\S]*Not confirmed: nobody has seen these work\s+Decision rules\s+It is not built yet\.\s+Pet door\s+Changed since it was last tried\.[\s\S]*Camera input → Phone alert\s+Nothing sends the photo to the phone\.[\s\S]*Works: Camera input, Animal crop, Resize and normalise, Feature backbone\./i);
  await page.waitForTimeout(300);
  await shot('19b-check-summary');
  // A name in the report goes to that block, wherever it sits.
  await report.getByRole('button', { name: 'Cat/dog head' }).click();
  assert.match(await page.locator('#crumbs').innerText(), /Classifier/);
  assert.equal(await page.locator('#details h2').innerText(), 'Cat/dog head');
  await page.locator('#crumbs').getByRole('button').first().click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');

  // The side panel says it in a sentence.
  await block('Camera input').click();
  assert.match(await page.locator('#details').innerText(), /does it work\?[\s\S]*Tried, and it works\.[\s\S]*Took a photo when something moved/i);
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } });
  await block('Decision rules').click();
  assert.match(await page.locator('#details').innerText(), /Could not be tried\.[\s\S]*It is not built yet/);
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } });
  await block('Pet door').click();
  assert.match(await page.locator('#details').innerText(), /Changed since it was last tried\./);
  assert.doesNotMatch(await page.locator('#details').innerText(), /Opened\./);
  await page.waitForTimeout(400);
  await shot('19-check-results');

  // A block with a broken part inside names it; the broken part itself offers the fix.
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } });
  await block('Classifier').click();
  assert.match(await page.locator('#details').innerText(), /Did not work inside: Cat\/dog head\./);
  await page.getByRole('button', { name: 'Open (2 blocks inside)' }).click();
  await page.waitForSelector('.vc-stub');
  await page.waitForTimeout(400);
  await block('Cat/dog head').click();
  assert.match(await page.locator('#details').innerText(), /Tried, and it did not work\.[\s\S]*It always answers cat/);
  await page.locator('#details').getByRole('button', { name: 'Fix this' }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'build', text: 'Fix the part called "Cat/dog head". When it was tried: It always answers cat.' });
});

test('Share saves the map as one page that opens in a plain browser, to look at and play but not to change', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.getByRole('button', { name: 'Share' }).click();
  assert.deepEqual(await sent('share'), [{ type: 'share' }]);

  // The page the extension writes: the canvas's own files with the map inside, and nothing of the work in progress.
  const working = {
    ...base,
    graph: { ...base.graph, title: 'Cat </script><script>window.__hacked = 1</script> door' },
    items: [{ id: 'r1', type: 'prompt', node: 'camera', text: 'Use a better camera', state: 'draft' }],
    activity: { agent: 'claude', title: 'Secret task', model: 'opus', running: false, steps: [], reply: 'Done.', error: '', denied: [], canContinue: true },
    lastChange: { title: 'Secret task', files: 2, blocks: ['camera'], undone: false },
    checks: { summary: 'Works.', blocks: [{ id: 'camera', result: 'works', note: 'Took a photo.' }], doubts: [] },
    trace: { title: 'A photo of our own tabby', steps: [{ at: 'camera', says: 'The camera takes this photo.', shows: { text: 'taken at our door' }, ran: true, problem: '' }, { at: 'crop', says: 'Cut down.', shows: null, ran: true, problem: '' }] },
    runs: [{ name: 'Start the secret door', command: 'python secret_door.py', original: 'python secret_door.py', about: '', state: 'running' }],
  };
  working.graph.run = [{ name: 'Start the secret door', command: 'python secret_door.py', about: '' }];
  const html = sharePage(sharedState(working, '12 December 2026'), readFileSync(path.join(root, 'dist/webview.css'), 'utf8'), readFileSync(path.join(root, 'dist/webview.js'), 'utf8'));
  assert.ok(!html.includes('Secret task') && !html.includes('Use a better camera'), 'work in progress stays out of the copy');
  assert.ok(!html.includes('secret_door') && !html.includes('Start the secret door'), 'and so do the ways to run it: there is nothing to run them in');
  assert.ok(!html.includes('our own tabby') && !html.includes('taken at our door'), 'and so does a real example, which is the project\'s own data');
  assert.ok(!html.includes('sourceMappingURL'));
  const dir = mkdtempSync(path.join(tmpdir(), 'vibecanvas-share-'));
  writeFileSync(path.join(dir, 'map.html'), html);

  // Opened like any web page: no VS Code behind it.
  const copy = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  copy.on('pageerror', (err) => assert.fail('page error: ' + err.message));
  await copy.goto(pathToFileURL(path.join(dir, 'map.html')).href);
  await copy.waitForSelector('.vc-node');
  await copy.waitForTimeout(500);
  assert.equal(await copy.evaluate(() => window.__hacked), undefined, 'a title cannot break out of the page');
  assert.equal(await copy.locator('.vc-node').count(), 6);
  assert.match(await copy.locator('#bar').innerText(), /A copy to look at, saved 12 December 2026/);
  for (const name of ['Add block', 'Share', 'Check', 'Update map', 'Undo', /^Agent/, /^Requests/]) {
    assert.equal(await copy.getByRole('button', { name }).count(), 0, `no ${name} button in a copy`);
  }
  assert.equal(await copy.locator('#ask').count(), 0);
  assert.equal(await copy.locator('#activity').count(), 0);
  assert.equal(await copy.locator('#runs').count(), 0);
  assert.equal(await copy.locator('.vc-node').first().locator('.vc-port').isVisible(), false);
  assert.equal(await copy.locator('.vc-node', { hasText: 'Camera input' }).getByLabel('Tried, and it works').count(), 1, 'how it did when tried travels with the copy');

  // Looking still works: details, opening a block, and Play.
  await copy.locator('.vc-node', { hasText: 'Classifier' }).click();
  const details = copy.locator('#details');
  assert.match(await details.innerText(), /Predicts cat or dog/);
  assert.equal(await details.getByRole('button', { name: /remove/i }).count(), 0);
  assert.equal(await details.locator('textarea').count(), 0);
  assert.equal(await details.locator('button.link').count(), 0, 'file names are plain text: there is no project to open them from');
  assert.equal(await copy.locator('#changes').isVisible(), false);
  await details.getByRole('button', { name: 'Open (2 blocks inside)' }).click();
  await copy.waitForSelector('.vc-stub');
  assert.equal(await copy.locator('.vc-node').count(), 2);
  await copy.getByRole('button', { name: 'Cat </script>' }).click();
  await copy.waitForTimeout(400);
  await copy.getByRole('button', { name: '▶ Play' }).click();
  const tour = copy.locator('#tour');
  await tour.waitFor();
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.innerText(), /1 \/ \d/);
  assert.equal(await tour.getByRole('button', { name: /plain words/ }).count(), 0, 'nothing in a copy asks the agent for anything');
  assert.equal(await tour.locator('.tabs').count(), 0, 'and with no example in it, Play has only the story to tell');
  await copy.waitForTimeout(600);
  await copy.screenshot({ path: path.join(shots, '20-shared-copy.png') });
  await copy.close();
});

test('with nothing typed, the ask bar offers what would move the project on', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  const next = page.locator('#next');
  // Nothing has been tried yet, one part is only planned, and no real example has been followed through.
  assert.deepEqual(await next.getByRole('button').allInnerTexts(), ['Check that it works', 'Build “Decision rules”', 'Show a real example']);
  await next.getByRole('button', { name: 'Build “Decision rules”' }).click();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'build', text: 'Build the part called "Decision rules". Chooses an action from the label, ignoring low-confidence predictions.' }]);

  // A part that failed comes first, then a map that has fallen behind.
  await page.evaluate(() => window.__push({
    unmapped: ['scripts/train.py'],
    checks: { summary: '', doubts: [], blocks: [
      { id: 'camera', result: 'works', note: '' }, { id: 'crop', result: 'works', note: '' }, { id: 'normalise', result: 'works', note: '' },
      { id: 'backbone', result: 'works', note: '' }, { id: 'head', result: 'broken', note: 'It always answers cat.' },
    ] },
  }));
  await page.waitForFunction(() => document.querySelector('#next')?.textContent.includes('Fix'));
  // A map that is behind is no step of its own: Update map stands out above the map then.
  assert.deepEqual(await next.getByRole('button').allInnerTexts(), ['Fix “Cat/dog head”', 'Build “Decision rules”']);
  await next.getByRole('button', { name: 'Fix “Cat/dog head”' }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'build', text: 'Fix the part called "Cat/dog head". When it was tried: It always answers cat.' });
  await page.waitForTimeout(300);
  await shot('21-next-steps');

  // They step aside as soon as the user types, picks a block, or the agent is at work.
  await page.locator('#ask textarea').fill('Something else');
  assert.equal(await next.count(), 0);
  await page.locator('#ask textarea').fill('');
  assert.equal(await next.count(), 1);
  await block('Camera input').click();
  assert.equal(await next.count(), 0);
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } });
  await page.evaluate(() => window.__push({ agentRunning: true, activity: { agent: 'claude', title: 'Fix it', model: 'opus', running: true, steps: ['Read src/model/head.py'], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() - 83000 } }));
  await page.locator('#activity').waitFor();
  assert.equal(await next.count(), 0);
  assert.match(await page.locator('#activity .time').innerText(), /^1 min 2\d s$/, 'the card counts how long the task has been going');
  await page.evaluate(() => window.__push({ agentRunning: false, activity: { agent: 'claude', title: 'Fix it', model: 'opus', running: false, steps: [], reply: 'Fixed.', error: '', denied: [], canContinue: true, startedAt: 1, tookMs: 157000 } }));
  await page.waitForFunction(() => document.querySelector('#activity .time')?.textContent === 'took 2 min 37 s');
});

test('the first sight of a map walks through it unasked, once, and ends with what to do next', async () => {
  await open({ ...base, drift: {}, unmapped: [], introduce: true });
  const tour = page.locator('#tour');
  await tour.waitFor();
  assert.deepEqual(await sent('introduced'), [{ type: 'introduced' }]);
  await tour.getByRole('button', { name: 'Pause' }).click();
  const total = Number((await tour.locator('.count').innerText()).split('/')[1]);
  assert.equal(total, 6, 'the five steps of the map, then one closing step');
  for (let i = 1; i < total; i++) await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /That is the whole picture[\s\S]*type it in the bar below[\s\S]*Undo takes the last change back/);
  await page.waitForTimeout(400);
  await shot('22-first-walk-through-end');
  await page.keyboard.press('Escape');
  await page.locator('#ask').waitFor();

  // Pressing Play later tells the story without the closing step, and nothing starts by itself again.
  await page.evaluate(() => window.__push({ introduce: false }));
  await page.getByRole('button', { name: '▶ Play' }).click();
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.locator('.count').innerText(), /1 \/ 5/);
  assert.equal((await sent('introduced')).length, 1);
});


test('the block the agent is working on lights up while it works', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  assert.equal(await page.locator('.vc-node.working').count(), 0);

  // The agent is writing a file of a block two layers down: at the top level, the block around it lights up.
  const running = { agent: 'claude', title: 'Fix the head', model: 'opus', running: true, steps: ['Wrote src/model/head.py'], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now(), file: 'src/model/head.py' };
  await page.evaluate((a) => window.__push({ agentRunning: true, activity: a, workingOn: 'head' }), running);
  await page.waitForSelector('.vc-node.working');
  assert.deepEqual(await page.locator('.vc-node.working').evaluateAll((els) => els.map((e) => e.dataset.id)), ['model']);
  assert.ok((await page.locator('#legend span').allInnerTexts()).includes('Being worked on'));
  await page.waitForTimeout(500);
  await shot('25-working-here');

  // Inside that block, it is the part itself.
  await block('Classifier').click();
  await page.getByRole('button', { name: 'Open (2 blocks inside)' }).click();
  await page.waitForSelector('.vc-stub');
  assert.deepEqual(await page.locator('.vc-node.working').evaluateAll((els) => els.map((e) => e.dataset.id)), ['head']);

  // It moves with the agent, and goes out when the task ends.
  await page.evaluate(() => window.__push({ workingOn: 'backbone' }));
  await page.waitForFunction(() => document.querySelector('.vc-node.working')?.dataset.id === 'backbone');
  await page.evaluate((a) => window.__push({ agentRunning: false, activity: { ...a, running: false, reply: 'Fixed.' }, workingOn: null }), running);
  await page.waitForFunction(() => !document.querySelector('.vc-node.working'));
});

test('a large project shows its main parts first; the inside of a part is drawn when it is asked for', async () => {
  await open(large(big));
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.vc-node').count(), 6);
  assert.equal(await page.getByRole('button', { name: /not on the map/ }).count(), 0, 'whole folders are covered, so nothing is left over');

  // A big part with nothing drawn inside it yet looks like a stack in outline, and says how much code it holds.
  assert.equal(await page.locator('.vc-node.deeper').count(), 4);
  assert.equal(await block('The models').getByLabel('Its inside is not drawn yet: 3,036 code files').count(), 1);
  assert.equal((await block('The models').locator('.more').innerText()).trim(), '3,036');
  assert.equal(await block('Model chooser').locator('.more').count(), 0, 'a small part is an ordinary block');
  assert.equal(await block('Online model library').locator('.more').count(), 0);
  assert.match(await page.locator('#legend').innerText(), /More inside, not drawn yet/);
  // With most of the map still unopened, looking inside the biggest part is what is offered next, once the
  // map says how the project is run (it does not yet).
  assert.deepEqual(await page.locator('#next').getByRole('button').allInnerTexts(), ['Add ways to run it', 'Look inside “The models”']);
  await shot('26-large-project-top');

  await block('The models').hover();
  const tip = page.locator('.vc-tip');
  await tip.waitFor();
  assert.match(await tip.innerText(), /Its inside is not drawn yet \(3,036 code files\)\. Click it, then “Draw what is inside”\./);
  await page.mouse.move(5, 300);
  await tip.waitFor({ state: 'detached' });

  // Clicking a part takes the file list to its folder, and offers to have its inside drawn.
  assert.deepEqual(await sent('follow'), []);
  await block('The models').click();
  await page.waitForTimeout(350);
  assert.deepEqual(await sent('follow'), [{ type: 'follow', node: 'models' }]);
  assert.equal(await page.locator('.vc-frame').count(), 0, 'there is nothing inside it to open yet');
  const details = page.locator('#details');
  assert.match(await details.innerText(), /What is inside\s+Not drawn yet\. This part holds 3,036 code files\./i);
  assert.match(await details.innerText(), /Claude Code reads this part and draws the blocks inside it\. Your code is not changed\./);
  await shot('27-large-project-part');
  await details.getByRole('button', { name: 'Draw what is inside' }).click();
  assert.deepEqual(await sent('mapInside'), [{ type: 'mapInside', node: 'models' }]);

  // While the agent draws it, the part says so and lights up.
  const activity = { agent: 'claude', title: 'Draw what is inside “The models”', model: 'opus', running: true, steps: ['Read src/toolkit/models/__init__.py'], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() };
  await page.evaluate((a) => window.__push({ agentRunning: true, drawing: 'models', workingOn: 'models', activity: a }), activity);
  const drawing = details.getByRole('button', { name: 'Drawing it now…' });
  await drawing.waitFor();
  assert.ok(await drawing.isDisabled());
  await page.waitForFunction(() => document.querySelector('.vc-node[data-id="models"]').classList.contains('working'));

  // The inside arrives: the part opens in place by itself, since the user asked to look inside it.
  const drawn = large(bigOpened, [{ name: 'models.json', raw: bigInside }]);
  await page.evaluate(([state, a]) => window.__push({ ...state, agentRunning: false, drawing: null, workingOn: null, activity: { ...a, running: false, reply: 'Drew the 3 blocks inside.', tookMs: 95000 } }), [drawn, activity]);
  const frame = page.locator('.vc-frame[data-id="models"]');
  await frame.waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.vc-node').count(), 8, 'the part gave way to the three blocks inside it');
  assert.equal(await block('One model, for example BERT').locator('.more').count(), 0);
  const others = block('The other 575 models');
  assert.ok(await others.evaluate((el) => el.classList.contains('deeper') && el.classList.contains('kind-many')), 'the look-alike parts are one block that can be opened further');
  assert.equal((await others.locator('.more').innerText()).trim(), '3,025');
  assert.deepEqual(await sent('follow'), [{ type: 'follow', node: 'models' }, { type: 'follow', node: 'models' }], 'the file list is taken to the part that opened');
  await shot('28-large-project-part-opened');

  // Going into the part: the bar says where it lives in the project, and that takes the file list there too.
  await page.getByRole('button', { name: 'Open The models on its own' }).click();
  await page.waitForSelector('.vc-stub');
  await page.waitForTimeout(400);
  assert.match(await page.locator('#crumbs').innerText(), /Language toolkit\s*›\s*The models/);
  const where = page.locator('#crumbs .where');
  assert.match(await where.innerText(), /src\/toolkit\/models\s*3,036 code files/);
  assert.equal((await sent('follow')).length, 3);
  await where.click();
  assert.deepEqual((await sent('follow')).at(-1), { type: 'follow', node: 'models' });
  await shot('29-large-project-inside');

  // One layer down the same offer is made for what is still unopened, in the details and as the next step.
  await page.evaluate(() => window.__push({ activity: null }));
  await page.locator('#next').getByRole('button').first().waitFor();
  assert.deepEqual(await page.locator('#next').getByRole('button').allInnerTexts(), ['Add ways to run it', 'Look inside “The other 575 models”']);
  await page.locator('#next').getByRole('button', { name: 'Look inside “The other 575 models”' }).click();
  assert.deepEqual((await sent('mapInside')).at(-1), { type: 'mapInside', node: 'other-models' });
  await others.click();
  await page.waitForTimeout(350);
  assert.deepEqual((await sent('follow')).at(-1), { type: 'follow', node: 'other-models' });
  assert.match(await details.innerText(), /Many parts built the same way/i);
  assert.match(await details.innerText(), /This part holds 3,025 code files\./);
});

test('the walk-through leaves the file list alone, and a copy to look at offers nothing to draw', async () => {
  await open(large(bigOpened, [{ name: 'models.json', raw: bigInside }]));
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '▶ Play' }).click();
  const tour = page.locator('#tour');
  await tour.waitFor();
  await page.waitForTimeout(3200);
  await tour.getByRole('button', { name: 'Pause' }).click();
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.deepEqual(await sent('follow'), [], 'only going somewhere by hand moves the file list');

  const state = large(big);
  const html = sharePage(sharedState({ ...state, drawing: 'models', watchLimit: 60000 }, '13 December 2026'), readFileSync(path.join(root, 'dist/webview.css'), 'utf8'), readFileSync(path.join(root, 'dist/webview.js'), 'utf8'));
  const dir = mkdtempSync(path.join(tmpdir(), 'vibecanvas-share-'));
  writeFileSync(path.join(dir, 'map.html'), html);
  const copy = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  copy.on('pageerror', (err) => assert.fail('page error: ' + err.message));
  await copy.goto(pathToFileURL(path.join(dir, 'map.html')).href);
  await copy.waitForSelector('.vc-node');
  await copy.waitForTimeout(500);
  assert.equal(await copy.locator('.vc-node.deeper').count(), 4, 'how much is inside each part travels with the copy');
  assert.equal(await copy.getByText(/files are counted/).count(), 0);
  await copy.locator('.vc-node', { hasText: 'The models' }).click();
  assert.match(await copy.locator('#details').innerText(), /Not drawn yet\. This part holds 3,036 code files\./);
  assert.equal(await copy.getByRole('button', { name: /Draw what is inside|Drawing it now/ }).count(), 0);
  await copy.close();
});

test('a file opened in VS Code takes the map to the block it belongs to, and leaves the file list alone', async () => {
  await open(large(bigOpened, [{ name: 'models.json', raw: bigInside }]));
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  // What VS Code tells the canvas when a file is opened: the file, and the block that covers it.
  const tell = (file, node) => page.evaluate((m) => window.postMessage(m, '*'), { type: 'opened', file, node });
  const crumbs = page.locator('#crumbs');
  const note = page.locator('#opened');

  // A file from inside a part: the map goes into that part, picks the block and says how the two belong together.
  await tell('src/toolkit/models/bert/part3.py', 'one-model');
  await page.waitForSelector('.vc-stub');
  await page.waitForTimeout(400);
  assert.match(await crumbs.innerText(), /Language toolkit\s*›\s*The models/);
  assert.match(await block('One model, for example BERT').getAttribute('class'), /selected/);
  assert.match(await block('One model, for example BERT').getAttribute('class'), /fresh/, 'the block is lit up for a moment');
  assert.match(await page.locator('#details').innerText(), /One model, for example BERT/);
  assert.equal((await note.innerText()).replace(/\s+/g, ' ').trim(), 'part3.py is part of One model, for example BERT');
  assert.equal(await note.locator('.file').getAttribute('title'), 'src/toolkit/models/bert/part3.py');
  // The picture stays calm on arrival: the block is outlined, but none of its connections is lit up or named,
  // and a side link to something outside this level stays out of sight.
  assert.equal(await page.locator('.vc-wire.hot').count(), 0);
  assert.equal(await page.locator('.vc-wire-label').count(), 0);
  assert.deepEqual(await page.locator('.vc-stub.aside').allInnerTexts(), ['Text preparation']);
  assert.equal(await page.locator('.vc-wire.aside').count(), 1);
  await shot('31-file-opened');
  // Pointing at the block is what brings its connections out, side links included.
  await page.waitForTimeout(300);
  await page.mouse.move(5, 300);
  await block('One model, for example BERT').hover();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.vc-stub.aside').count(), 0);
  assert.equal(await page.locator('.vc-wire.aside').count(), 0);
  assert.equal(await page.locator('.vc-wire.hot').count(), 3);
  assert.ok((await page.locator('.vc-wire-label').count()) >= 2);
  await page.mouse.move(5, 300);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.vc-wire.hot').count(), 0, 'and it is calm again once the pointer has left');
  assert.equal(await page.locator('.vc-stub.aside').count(), 1);

  // With code open beside it the canvas has half the room: the name of the place keeps a line of its own,
  // no button is cut off, and the details go below the map so the map keeps the whole width.
  await page.setViewportSize({ width: 700, height: 760 });
  await page.waitForTimeout(400);
  const boxOf = (sel) => page.locator(sel).boundingBox();
  const [stage, side, place, tools] = [await boxOf('#stage'), await boxOf('#side'), await boxOf('#crumbs'), await boxOf('#tools')];
  assert.ok(stage.width > 690, 'the map keeps the whole width');
  assert.ok(side.y >= stage.y + stage.height - 1 && side.width > 690, 'the details are below the map');
  assert.ok(tools.y >= place.y + place.height - 1, 'the buttons are below the name of the place');
  assert.ok(tools.x >= 0 && tools.x + tools.width <= 700, 'no button is cut off');
  assert.ok(stage.height > 250, 'the map still has room: ' + stage.height);
  assert.match(await block('One model, for example BERT').getAttribute('class'), /selected/);
  await shot('32-file-opened-code-beside');
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(400);

  // A file from another block on the same level: only the pick moves.
  await tell('src/toolkit/models/model7/part0.py', 'other-models');
  await page.waitForTimeout(300);
  assert.match(await crumbs.innerText(), /Language toolkit\s*›\s*The models/);
  assert.match(await block('The other 575 models').getAttribute('class'), /selected/);
  assert.doesNotMatch(await block('One model, for example BERT').getAttribute('class'), /selected/);
  assert.match(await note.innerText(), /part0\.py is part of\s+The other 575 models/);

  // A file from a part at the top: the map comes back up to it.
  await tell('src/toolkit/chooser/part1.py', 'chooser');
  await page.waitForTimeout(400);
  assert.doesNotMatch(await crumbs.innerText(), /›/);
  assert.match(await block('Model chooser').getAttribute('class'), /selected/);

  // A file no block covers: the map stays where it is and says so.
  await tell('README.md', null);
  await page.waitForTimeout(200);
  assert.equal((await note.innerText()).replace(/\s+/g, ' ').trim(), 'README.md is not part of any block on the map');
  assert.match(await block('Model chooser').getAttribute('class'), /selected/);
  // A block that is no longer on the map is treated the same way.
  await tell('src/old/gone.py', 'no-such-block');
  await page.waitForTimeout(200);
  assert.match(await note.innerText(), /gone\.py is not part of any block on the map/);
  // The line goes away by itself.
  await note.waitFor({ state: 'detached', timeout: 9000 });

  // The file list is where all of this came from, so the map never moves it in return.
  assert.deepEqual(await sent('follow'), []);
  // Picking a block by hand still does.
  await block('Text preparation').click();
  await page.waitForTimeout(300);
  assert.deepEqual(await sent('follow'), [{ type: 'follow', node: 'text' }]);

  // A walk-through that is showing is not interrupted.
  await page.getByRole('button', { name: '▶ Play' }).click();
  const tour = page.locator('#tour');
  await tour.waitFor();
  await tour.getByRole('button', { name: 'Pause' }).click();
  const said = await tour.innerText();
  await tell('src/toolkit/models/bert/part3.py', 'one-model');
  await page.waitForTimeout(400);
  assert.doesNotMatch(await crumbs.innerText(), /›/);
  assert.equal(await note.count(), 0);
  assert.equal(await tour.innerText(), said);
});

test('a map too wide for the window opens where its story starts, at a size that reads, with an overview', async () => {
  const steps = Array.from({ length: 12 }, (_, i) => ({ id: `s${i + 1}`, label: `Step ${i + 1}`, kind: i ? 'process' : 'input', status: 'built' }));
  const helpers = [3, 6, 9].map((i) => ({ id: `h${i}`, label: `Notes for ${i}`, kind: 'store', status: 'built' }));
  const wide = normalizeGraph({
    title: 'A long story',
    nodes: [...helpers, ...steps],
    edges: [
      ...steps.slice(1).map((step, i) => ({ from: steps[i].id, to: step.id, label: 'next', main: true })),
      ...helpers.map((h) => ({ from: `s${h.id.slice(1)}`, to: h.id, label: 'notes' })),
    ],
  }).graph;
  await open({ ...base, graph: wide, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForSelector('.react-flow__minimap');
  await page.waitForTimeout(500);
  const pane = await page.locator('.react-flow').boundingBox();
  const at = (id) => page.locator(`.vc-node[data-id="${id}"]`).boundingBox();
  const first = await at('s1');
  assert.ok(first.x >= pane.x && first.x < pane.x + 120, 'the first step of the row is at the left of the window');
  assert.ok(first.width > 120 && first.width < 140, 'at a size that can be read');
  assert.ok(Math.abs(first.y + first.height / 2 - (pane.y + pane.height / 2)) < 90, 'with the row about half-way down');
  assert.ok((await at('s2')).x > first.x + first.width, 'the story goes on to the right');
  assert.ok((await at('s12')).x > pane.x + pane.width, 'and runs on past the edge of the window');
  const helper = await at('h3');
  assert.ok(helper.y > first.y + first.height && helper.y + helper.height < pane.y + pane.height, 'a helper of an early step is in sight under the row');
  await shot('35-wide-map-starts-at-the-beginning');
});

/** Drags from one block's connecting dot onto another block. */
async function connect(from, to) {
  await block(from).hover();
  const port = await block(from).locator('.vc-port').boundingBox();
  const target = await block(to).boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 40, target.y + 30, { steps: 8 });
  await page.mouse.up();
}

test('a new project can start from a sketch: named blocks, connected by hand, turned into a plan before anything is built', async () => {
  const none = { ...base, hasGraph: false, graph: { title: 'Untitled system', about: '', nodes: [], edges: [] }, unmapped: [], drift: {}, sourceCount: 0 };
  await open(none);

  // A project with no code offers three ways to start; the plan comes first.
  const planFirst = page.getByRole('button', { name: 'Plan it first' });
  assert.ok(await planFirst.isDisabled(), 'nothing to plan until something is typed');
  assert.match(await page.locator('#empty').innerText(), /sketch it as blocks[\s\S]*builds nothing until you agree/);
  await page.getByLabel('What should the agent build').fill('A website for our allotment group.');
  await planFirst.click();
  assert.deepEqual(await sent('plan'), [{ type: 'plan', text: 'A website for our allotment group.', inside: null }]);
  assert.equal((await sent('runAgent')).length, 0, 'planning first builds nothing');

  // Sketching: a blank canvas with the first block on it, waiting for its name.
  await page.getByRole('button', { name: 'Sketch it myself' }).click();
  await page.waitForSelector('.vc-node');
  assert.equal(await page.locator('#empty').count(), 0);
  assert.match(await page.locator('#crumbs').innerText(), /Your sketch/);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'vc-name', 'the name is ready to be typed');
  await page.locator('#vc-name').fill('Sign in');
  await page.locator('#vc-name').press('Enter');
  await page.waitForFunction(() => document.querySelector('#app').classList.contains('no-side'));
  const bar = page.locator('#sketch');
  assert.match(await bar.innerText(), /Your sketch: 1 block\n/);
  assert.equal(await page.locator('#ask').count(), 0, 'a sketch has its own bar');

  // More blocks land beside the last one; a name is all each needs.
  for (const name of ['Diary', 'Weekly report']) {
    await page.getByRole('button', { name: 'Add block' }).click();
    await page.locator('#vc-name').fill(name);
    await page.locator('#vc-name').press('Enter');
    await page.waitForFunction(() => document.querySelector('#app').classList.contains('no-side'));
  }
  await page.waitForTimeout(400);
  const drawn = [];
  for (const name of ['Sign in', 'Diary', 'Weekly report']) drawn.push(await block(name).boundingBox());
  assert.ok(drawn[1].x > drawn[0].x + drawn[0].width && drawn[2].x > drawn[1].x + drawn[1].width, 'each new block stands to the right of the last');
  assert.ok(Math.abs(drawn[0].y - drawn[1].y) < 1 && Math.abs(drawn[1].y - drawn[2].y) < 1, 'on one line');
  assert.match(await block('Diary').getAttribute('class'), /requested/);

  await connect('Sign in', 'Diary');
  await page.locator('.vc-wire.requested').waitFor({ state: 'attached' });
  await page.locator('#crumbs').click();
  await page.keyboard.press('Escape');
  assert.match(await bar.innerText(), /Your sketch: 3 blocks and 1 connection\n/);
  assert.match(await page.locator('#legend').innerText(), /Your sketch, not built yet/);
  // Blocks are added in one place, the toolbar; what cannot work before there is a map is switched off.
  assert.equal(await page.getByRole('button', { name: /Add block/ }).count(), 1);
  assert.ok(await page.getByRole('button', { name: 'Share' }).isDisabled());
  assert.equal(await page.getByRole('button', { name: 'Update map' }).count(), 0);
  await page.waitForTimeout(400);
  await shot('36-sketch-on-a-blank-canvas');

  // A block can say more than its name, but does not have to.
  await block('Diary').click();
  assert.match(await page.locator('#details').innerText(), /A block you drew\. A name is enough/);
  await page.locator('#vc-what').fill('Keeps a note of every visit.');
  await page.locator('#crumbs').click();
  await page.keyboard.press('Escape');

  // Plan it: the sketch and the words typed go to the agent. Nothing is sent to be built.
  await bar.getByLabel('Anything to add about your sketch').fill('For our allotment group');
  await bar.getByLabel('Anything to add about your sketch').press('Enter');
  assert.deepEqual((await sent('plan')).at(-1), { type: 'plan', text: 'For our allotment group', inside: null });
  assert.equal((await sent('send')).length, 0);
  const mine = (await sent('setItems')).at(-1).items;
  assert.deepEqual(mine.map((i) => [i.type, i.label, i.summary ?? '']), [
    ['addNode', 'Sign in', ''], ['addNode', 'Diary', 'Keeps a note of every visit.'], ['addNode', 'Weekly report', ''], ['addEdge', '', ''],
  ]);

  // The plan arrives. It stands in for the sketch: the user's blocks are in it, fleshed out, with what was missing.
  const plan = {
    title: 'Allotment diary',
    about: 'Members sign in and note what they did on the plot; everyone gets a report each week.',
    ask: 'For our allotment group',
    summary: 'I kept your three blocks and added a place to keep the notes, because the diary and the report both need it.',
    nodes: [
      { id: 'sign-in', label: 'Sign in', kind: 'ui', summary: 'Members say who they are.', story: 'A member types their name and plot number.', parent: null },
      { id: 'diary', label: 'Diary', kind: 'ui', summary: 'Keeps a note of every visit.', story: 'After each visit a member writes a line about what they did.', parent: null },
      { id: 'notes', label: 'Kept notes', kind: 'store', summary: 'Where every note is kept.', story: 'Every line written in the diary is kept here.', parent: null },
      { id: 'report', label: 'Weekly report', kind: 'output', summary: 'Sums up the week.', story: 'Once a week the notes are gathered into one page.', parent: null },
      { id: 'write', label: 'Write a note', kind: 'ui', summary: 'The box to type in.', story: 'A box to type what you did.', parent: 'diary' },
      { id: 'look-back', label: 'Look back', kind: 'ui', summary: 'Earlier notes.', story: 'Your earlier notes, newest first.', parent: 'diary' },
    ],
    edges: [
      { from: 'sign-in', to: 'diary', label: 'who is writing', main: true },
      { from: 'diary', to: 'notes', label: 'a new note', main: true },
      { from: 'notes', to: 'report', label: 'the week’s notes', main: true },
      { from: 'write', to: 'look-back', label: 'the new note' },
    ],
  };
  await page.evaluate(([items, p]) => window.__push({ items, proposal: p }), [mine.map((i) => ({ ...i, state: 'planned' })), plan]);
  const tour = page.locator('#tour');
  await tour.waitFor();
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.innerText(), /1 \/ 5[\s\S]*Allotment diary[\s\S]*I kept your three blocks/);
  assert.equal(await page.locator('.vc-node').count(), 4, 'the plan is drawn once: the sketch does not show beside it');
  assert.match(await page.locator('#crumbs').innerText(), /Allotment diary/);
  // Each block is told once, in the order the plan flows; with nothing built yet, none is called new.
  const told = [];
  for (let i = 0; i < 4; i++) {
    await tour.getByRole('button', { name: 'Next' }).click();
    told.push((await tour.locator('.words strong').innerText()).trim());
  }
  assert.deepEqual(told, ['Sign in', 'Diary', 'Kept notes', 'Weekly report']);
  assert.match(await tour.innerText(), /5 \/ 5[\s\S]*It gets the week’s notes from “Kept notes”/);
  // A block of the plan that has blocks inside can be looked into before anything is built.
  await tour.getByRole('button', { name: 'Back' }).click();
  await tour.getByRole('button', { name: 'Back' }).click();
  assert.match(await tour.innerText(), /3 \/ 5[\s\S]*Diary/);
  await tour.getByRole('button', { name: 'Details' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 2);
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.innerText(), /1 \/ 3[\s\S]*Inside “Diary”[\s\S]*After each visit/);
  await tour.getByRole('button', { name: 'Back up' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 4);
  await page.keyboard.press('Escape');

  // The plan's main path is drawn as the row the eye follows, like a built map.
  const waiting = page.locator('#proposal');
  await waiting.waitFor();
  // With nothing built yet everything in it is new, so the bar calls it the plan and leaves the word out.
  assert.match(await waiting.innerText(), /The plan: 6 blocks and 4 connections[\s\S]*Nothing is built yet/);
  assert.equal(await waiting.getByRole('button', { name: 'More' }).count(), 0, 'a short account is shown whole');
  await page.waitForTimeout(500);
  const row = [];
  for (const name of ['Sign in', 'Diary', 'Kept notes', 'Weekly report']) row.push(await block(name).boundingBox());
  for (let i = 1; i < row.length; i++) {
    assert.ok(Math.abs(row[i].y - row[0].y) < 1 && row[i].x > row[i - 1].x + row[i - 1].width, 'the plan reads from left to right');
  }
  assert.equal(await page.locator('.vc-wire.requested.main').count(), 3);
  assert.match(await page.locator('#legend').innerText(), /Suggested, not built yet/);
  assert.ok(await page.getByRole('button', { name: 'Add block' }).isDisabled(), 'a plan is answered, not drawn on');
  await shot('37-plan-from-a-sketch');
  await block('Diary').click();
  assert.match(await page.locator('#details').innerText(), /Suggested, not built yet[\s\S]*Keeps a note of every visit/);
  await page.getByRole('button', { name: 'Open (2 blocks inside)' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 2);
  assert.ok(await page.getByRole('button', { name: '▶ Play' }).isEnabled(), 'Play tells the plan wherever blocks of it are in view');
  await page.locator('#crumbs button').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.vc-node').length === 4);

  // Dropping the plan gives the sketch back, to change by hand and plan again.
  await waiting.getByRole('button', { name: 'Discard' }).click();
  assert.deepEqual(await sent('proposalDiscard'), [{ type: 'proposalDiscard' }]);
  await page.evaluate((items) => window.__push({ items, proposal: null }), mine);
  await bar.waitFor();
  assert.equal(await page.locator('.vc-node').count(), 3);
  assert.equal(await block('Kept notes').count(), 0);
  assert.match(await bar.innerText(), /Your sketch: 3 blocks and 1 connection/);

  // Throwing the sketch away asks once more, then the project is back where it started.
  await bar.getByRole('button', { name: 'Discard' }).click();
  assert.equal(await page.locator('.vc-node').count(), 3, 'one click does not throw the drawing away');
  await bar.getByRole('button', { name: 'Really discard?' }).click();
  await page.locator('#empty').waitFor();
  assert.deepEqual((await sent('setItems')).at(-1).items, []);
});

test('on a map, blocks drawn by hand are a sketch: planned first, never built as drawn', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map((n) => n.style.transform).sort().join('|'));

  // Add block offers both ways in: say it, or draw it.
  await page.getByRole('button', { name: 'Add block' }).click();
  await page.getByRole('button', { name: 'Or sketch it myself' }).click();
  await page.locator('#vc-name').fill('Event log');
  await page.locator('#vc-what').fill('Records every decision.');
  await page.locator('#crumbs').click();
  assert.equal(await block('Event log').count(), 1);
  const after = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map((n) => n.style.transform).sort().join('|'));
  for (const place of before.split('|')) assert.ok(after.includes(place), 'existing blocks stay put');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await connect('Decision rules', 'Event log');
  await page.locator('.vc-wire.requested').waitFor({ state: 'attached' });
  await page.locator('#crumbs').click();
  await page.keyboard.press('Escape');

  // The sketch has its bar; the ask bar and the list of requests step aside for it.
  const bar = page.locator('#sketch');
  assert.match(await bar.innerText(), /Your sketch: 1 block and 1 connection\n/);
  assert.equal(await page.locator('#ask').count(), 0);
  await page.waitForFunction(() => document.querySelector('#app').classList.contains('no-side'));

  // While sketching, Add block adds the next block straight away.
  await page.getByRole('button', { name: 'Add block' }).click();
  assert.equal(await page.getByRole('dialog', { name: 'Add something new' }).count(), 0);
  await page.locator('#vc-name').fill('Weekly summary');
  await page.locator('#vc-name').press('Enter');
  assert.match(await bar.innerText(), /Your sketch: 2 blocks and 1 connection\n/);

  // A plain request made alongside stays a request, listed as before; the sketch is not in that list.
  await block('Phone alert').click();
  await page.getByRole('button', { name: 'Ask to remove this block' }).click();
  assert.match(await page.locator('#changes').innerText(), /Your changes, not sent yet \(1\)[\s\S]*Remove Phone alert[\s\S]*made together with the plan, when you press Build it/i);
  assert.doesNotMatch(await page.locator('#changes').innerText(), /Event log|Weekly summary|Connect/);
  await page.locator('#crumbs').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await shot('38-sketch-on-a-map');

  // With code open beside the canvas there is half the room: the sketch's bar still fits, with every button whole.
  const fitsIn = async (sel, width) => {
    const box = await page.locator(sel).boundingBox();
    const cut = await page.locator(`${sel} :is(button, input, .waiting)`).evaluateAll((els, w) => els.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left < 0 || r.right > w || r.width < 40 || el.scrollWidth > el.clientWidth + 1 && el.tagName === 'BUTTON';
    }).map((el) => el.textContent || el.placeholder), width);
    assert.ok(box.x >= 0 && box.x + box.width <= width, `${sel} is inside the window`);
    assert.deepEqual(cut, [], 'nothing in it is cut off or squeezed away');
  };
  await page.setViewportSize({ width: 700, height: 760 });
  await page.waitForTimeout(400);
  await fitsIn('#sketch', 700);
  // The map is too wide to read whole in that room, so the view stays with the sketch: the block drawn last
  // is whole on screen, clear of the bar, and the next one added is too.
  const clearOfBar = async (name) => {
    const [b, pane, barBox] = [await block(name).boundingBox(), await page.locator('.react-flow').boundingBox(), await bar.boundingBox()];
    return b.x >= pane.x && b.x + b.width <= pane.x + pane.width && b.y >= pane.y && b.y + b.height <= barBox.y;
  };
  assert.ok(await clearOfBar('Weekly summary'), 'the block drawn last is in view above the bar');
  await page.getByRole('button', { name: 'Add block' }).click();
  await page.locator('#vc-name').fill('Yearly review');
  await page.locator('#vc-name').press('Enter');
  await page.waitForTimeout(500);
  assert.ok(await clearOfBar('Yearly review'), 'a block added in a narrow window is in view above the bar');
  await shot('38b-sketch-on-a-map-narrow');
  // (Taken back, so that the rest reads as before.)
  await block('Yearly review').click();
  await page.getByRole('button', { name: 'Discard this block' }).click();
  await page.keyboard.press('Escape');
  assert.match(await bar.innerText(), /Your sketch: 2 blocks and 1 connection\n/);
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(400);

  await bar.getByRole('button', { name: 'Plan it' }).click();
  assert.deepEqual(await sent('plan'), [{ type: 'plan', text: '', inside: null }]);
  assert.equal((await sent('send')).length, 0, 'a sketch is never sent to be built as drawn');

  // While the agent plans, the sketch stays in view and its bar waits.
  await page.evaluate(() => window.__push({ agentRunning: true }));
  await page.waitForFunction(() => document.querySelector('#sketch button.primary')?.disabled === true);
  assert.equal(await block('Event log').count(), 1);

  // The plan arrives and stands in for the sketch. The other change waits with it, and Build it says so.
  const mine = (await sent('setItems')).at(-1).items;
  const thePlan = {
    ask: 'An event log and a weekly summary',
    summary: 'The log notes each decision, and the summary is made from the log once a week.',
    nodes: [
      { id: 'event-log', label: 'Event log', kind: 'store', summary: 'Records every decision.', story: 'Each decision is written down as it is made.', parent: null },
      { id: 'weekly-summary', label: 'Weekly summary', kind: 'output', summary: 'Sums up the week.', story: 'Once a week the log is turned into a short summary.', parent: null },
    ],
    edges: [{ from: 'decide', to: 'event-log', label: 'what was decided' }, { from: 'event-log', to: 'weekly-summary', label: 'the week’s decisions' }],
  };
  await page.evaluate(([items, proposal]) => window.__push({
    agentRunning: false,
    items: items.map((i) => (i.type === 'removeNode' ? i : { ...i, state: 'planned' })),
    proposal,
  }), [mine, thePlan]);
  const tour = page.locator('#tour');
  await tour.waitFor();
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.equal(await page.locator('.vc-node').count(), 8, 'six built blocks and the two of the plan, each drawn once');
  assert.match(await tour.innerText(), /1 \/ 3[\s\S]*The suggestion/);
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /New: Event log[\s\S]*It gets what was decided from “Decision rules”/);
  await tour.getByRole('button', { name: 'Next' }).click();
  assert.match(await tour.innerText(), /New: Weekly summary[\s\S]*It gets the week’s decisions from “Event log”/);
  await page.keyboard.press('Escape');
  const answer = page.locator('#proposal');
  await answer.waitFor();
  assert.match(await answer.locator('.waiting').innerText(), /\+ 1 canvas change/);
  assert.match(await block('Phone alert').getAttribute('class'), /removing/);
  await page.waitForTimeout(500);
  await shot('39-plan-from-a-sketch-on-a-map');
  // The plan's bar, with the note about the change that goes with it, fits in half the room too.
  await page.setViewportSize({ width: 700, height: 760 });
  await page.waitForTimeout(400);
  await fitsIn('#proposal', 700);
  await shot('39b-plan-from-a-sketch-narrow');
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(400);

  // However much the agent writes about its plan (a real one came back with 130 words), the bar keeps to
  // three lines of it, so the map stays in view. "More" opens the rest, and the walk-through tells it in full.
  assert.equal(await answer.getByRole('button', { name: 'More' }).count(), 0, 'a short account is shown whole');
  const brief = (await answer.boundingBox()).height;
  const account = Array.from({ length: 12 }, (_, i) => `Sentence ${i + 1} says a little more about how the sketch was read.`).join(' ');
  await page.evaluate((proposal) => window.__push({ proposal }), { ...thePlan, summary: account });
  await tour.waitFor();
  await tour.getByRole('button', { name: 'Pause' }).click();
  assert.match(await tour.innerText(), /Sentence 1 says[\s\S]*Sentence 12 says/, 'the walk-through opens with the whole account');
  await page.keyboard.press('Escape');
  await answer.waitFor();
  await answer.getByRole('button', { name: 'More' }).waitFor();
  // The walk-through was closed before it reached a block; the map is still fitted clear of the bar that took its place.
  await page.waitForTimeout(500);
  const top = (await answer.boundingBox()).y;
  for (const box of await page.locator('.vc-node').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom))) {
    assert.ok(box <= top + 1, `no block lies under the plan's bar: ${Math.round(box)} against ${Math.round(top)}`);
  }
  const held = (await answer.boundingBox()).height;
  assert.ok(held < brief + 75 && held < 200, `three lines and a way to the rest, not a wall of words: ${held} against ${brief}`);
  for (const [width, name] of [[1280, '39c-long-account-kept-short'], [700, '39d-long-account-narrow']]) {
    await page.setViewportSize({ width, height: 760 });
    await page.waitForTimeout(400);
    const [barBox, pane] = [await answer.boundingBox(), await page.locator('.react-flow').boundingBox()];
    assert.ok(barBox.height < pane.height * 0.4, `at ${width} wide the bar leaves most of the map in view: ${Math.round(barBox.height)} of ${Math.round(pane.height)}`);
    await shot(name);
  }
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(400);
  await answer.getByRole('button', { name: 'More' }).click();
  assert.ok((await answer.boundingBox()).height > held + 40, 'More opens the rest');
  assert.match(await answer.locator('.words p').innerText(), /Sentence 12 says/);
  await answer.getByRole('button', { name: 'Less' }).click();
  assert.ok(Math.abs((await answer.boundingBox()).height - held) < 2, 'Less folds it again');
});

test('a very large project says what the canvas could not list or count', async () => {
  const none = { ...base, hasGraph: false, graph: { title: 'Untitled system', nodes: [], edges: [] }, unmapped: [], drift: {} };
  await open({ ...none, sourceCount: 5346 });
  assert.match(await page.locator('#empty').innerText(), /This project has 5,346 source files, too many to draw in one go\. Claude Code draws the main parts first\. Then you open any part to have its inside drawn\. It will not change your code\./);
  await page.getByRole('button', { name: 'Map this project' }).click();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'map' }]);
  await shot('30-empty-large-project');

  // Files no block covers: the first of them by name, the rest as a number.
  await open({ ...base, unmapped: Array.from({ length: 200 }, (_, i) => `lib/part${i}.py`), unmappedCount: 1234, watchLimit: 60000 });
  await page.waitForSelector('.vc-node');
  await page.getByRole('button', { name: '1,234 files not on the map' }).click();
  assert.equal(await page.locator('#popover li').count(), 200);
  assert.match(await page.locator('#popover').innerText(), /…and 1,034 more\./);
  assert.match(await page.locator('#flags').innerText(), /Only the first 60,000 files are counted/);
});

// ---- the map held against the code -------------------------------------------

/** The example's code, as far as these tests need it: what the canvas would read from the project. */
const code = {
  'src/camera.py': 'import cv2\n\n\ndef on_motion(frame):\n    photo = grab(frame)\n    return photo\n',
  'src/preprocess/crop.py': 'def crop_to_animal(photo):\n    box = find_animal(photo)\n    return photo.crop(box)\n',
  'src/preprocess/normalise.py': 'def normalise(photo):\n    small = photo.resize((224, 224))\n    return (small - MEAN) / DEVIATION\n',
  'src/model/backbone.py': 'class Backbone:\n    def features(self, tensor):\n        return self.net(tensor)\n',
  'src/model/head.py': 'def cat_or_dog(features):\n    return LABELS[int(score(features) > 0.5)]\n',
  'src/door.py': 'def run(frame):\n    tidy = normalise(crop_to_animal(on_motion(frame)))\n    return cat_or_dog(Backbone().features(tidy))\n',
};
const at = (file, line, quote, note) => ({ file, line, quote, note });
/** The example with each part that has code pointing to it, and what the canvas finds when it looks each one up. */
const held = (files = code, change = () => {}) => {
  const raw = structuredClone(example);
  const node = (id) => raw.nodes.find((n) => n.id === id);
  const edge = (from, to) => raw.edges.find((e) => e.from === from && e.to === to);
  // The map says line 40; the canvas finds the words on line 4 and shows that.
  node('camera').proof = [at('src/camera.py', 40, 'def on_motion(frame):', 'Here a photo is taken when something moves.')];
  node('crop').proof = [at('src/preprocess/crop.py', 1, 'def crop_to_animal(photo):', 'Here the photo is cut down to the animal.')];
  node('normalise').proof = [at('src/preprocess/normalise.py', 2, 'photo.resize((224, 224))', 'Here the photo is made small.')];
  node('backbone').proof = [at('src/model/backbone.py', 2, 'def features(self, tensor):', 'Here the shapes in the photo are picked out.')];
  node('head').proof = [at('src/model/head.py', 1, 'def cat_or_dog(features):', 'Here it is decided: cat or dog.')];
  edge('camera', 'crop').proof = [at('src/door.py', 2, 'crop_to_animal(on_motion(frame))', 'Here the photo is handed on to be cut down.')];
  edge('crop', 'normalise').proof = [at('src/door.py', 2, 'normalise(crop_to_animal(', 'Here the cut photo is handed on to be made small.')];
  edge('normalise', 'backbone').proof = [at('src/door.py', 3, 'Backbone().features(tidy)', 'Here the small photo goes to be looked at.')];
  change(node, edge);
  const graph = normalizeGraph(raw).graph;
  return { graph, proof: checkProof(graph, (file) => files[file] ?? null) };
};

test('the map is held against the code: one quiet note when every part is found, and each line a click away', async () => {
  await open({ ...base, drift: {}, unmapped: [], ...held() });
  await page.waitForSelector('.vc-node');
  const note = page.locator('#bar .flag.proof');
  assert.equal(await note.innerText(), 'Found in the code');
  assert.doesNotMatch(await note.getAttribute('class'), /bad/);
  assert.equal(await page.locator('.vc-node .alert').count(), 0, 'nothing is marked on the picture');
  assert.doesNotMatch((await page.getByRole('button', { name: 'Update map' }).getAttribute('class')) ?? '', /primary/);
  assert.deepEqual(await page.locator('#next').getByRole('button').allInnerTexts(), ['Check that it works', 'Build “Decision rules”', 'Show a real example'], 'a map that is found asks for nothing');
  await note.click();
  const pop = page.locator('#popover');
  assert.match(await pop.innerText(), /VibeCanvas looks each one up itself, again whenever the code changes\./);
  assert.match(await pop.innerText(), /All 8 were found\./);
  assert.match(await pop.innerText(), /Whether the code works is a separate question\./, 'it says what this does not show');
  await shot('32-found-in-the-code');
  await note.click();
  assert.equal(await pop.count(), 0);

  // A block's details say where it is in the code, in everyday words; a click opens that very line.
  await block('Camera input').click();
  const details = page.locator('#details');
  const rows = details.locator('ul.in-code li');
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.getByRole('button').innerText(), 'Here a photo is taken when something moves.');
  assert.equal(await rows.locator('.file-count').innerText(), 'camera.py, line 4', 'the line is where the canvas found it, not where the map guessed');
  await rows.getByRole('button').click();
  assert.deepEqual(await sent('openFile'), [{ type: 'openFile', path: 'src/camera.py', line: 4 }]);
  assert.doesNotMatch(await details.innerText(), /def on_motion/, 'the code itself stays in the code');
  await page.waitForTimeout(300);
  await shot('33-a-block-in-the-code');

  // A connection says where its two blocks meet.
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } });
  const wire = await page.locator('.react-flow__edge[data-id="camera→preprocess"]').boundingBox();
  await page.mouse.click(wire.x + wire.width / 2, wire.y + wire.height / 2);
  await details.getByRole('heading', { name: 'Camera input → Preprocessing' }).waitFor();
  assert.equal(await details.locator('ul.in-code button').innerText(), 'Here the photo is handed on to be cut down.');
  assert.equal(await details.locator('ul.in-code .file-count').innerText(), 'door.py, line 2');
  await details.locator('ul.in-code button').click();
  assert.deepEqual((await sent('openFile')).at(-1), { type: 'openFile', path: 'src/door.py', line: 2 });

  // A copy for sharing says what was found, and carries none of the code the map quotes.
  const html = sharePage(sharedState({ ...base, drift: {}, unmapped: [], ...held() }, '13 December 2026'), readFileSync(path.join(root, 'dist/webview.css'), 'utf8'), readFileSync(path.join(root, 'dist/webview.js'), 'utf8'));
  const data = html.slice(html.indexOf('"type":"state"'), html.indexOf('"shared":"13 December 2026"'));
  assert.ok(data.includes('Here a photo is taken when something moves.'), 'the everyday sentence goes with the copy');
  for (const quote of ['def on_motion(frame):', 'crop_to_animal(on_motion(frame))', 'photo.resize((224, 224))']) assert.ok(!html.includes(quote), 'no quoted code in a copy');
  const dir = mkdtempSync(path.join(tmpdir(), 'vibecanvas-share-'));
  writeFileSync(path.join(dir, 'map.html'), html);
  const copy = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  copy.on('pageerror', (err) => assert.fail('page error: ' + err.message));
  await copy.goto(pathToFileURL(path.join(dir, 'map.html')).href);
  await copy.waitForSelector('.vc-node');
  await copy.locator('#bar .flag.proof').click();
  assert.match(await copy.locator('#popover').innerText(), /VibeCanvas looked each one up when this copy was saved\./);
  assert.match(await copy.locator('#popover').innerText(), /All 8 were found\./);
  await copy.locator('#bar .flag.proof').click();
  await copy.locator('.vc-node', { hasText: 'Camera input' }).click();
  assert.match(await copy.locator('#details ul.in-code').innerText(), /Here a photo is taken when something moves\.\s+camera\.py, line 4/);
  assert.equal(await copy.locator('#details button.link').count(), 0, 'nothing in a copy opens a file');
  await copy.close();
});

test('what the map says and the code does not have is marked, explained in plain words, and put right by Update map', async () => {
  // The code moved on: one file is gone, one line was rewritten, one block never said where it is, one connection is no longer there.
  const moved = { ...code, 'src/model/head.py': 'def dog_or_cat(features):\n    return 0\n' };
  delete moved['src/camera.py'];
  const lost = held(moved, (node, edge) => {
    delete node('backbone').proof;
    edge('crop', 'normalise').proof[0].quote = 'normalise(crop_to_face(';
  });
  await open({ ...base, drift: {}, unmapped: [], ...held() });
  await page.waitForSelector('.vc-node');
  await page.evaluate((s) => window.__push(s), lost);
  const note = page.locator('#bar .flag.proof');
  await page.waitForFunction(() => document.querySelector('#bar .flag.proof')?.textContent === '4 not found in the code');
  assert.match(await note.getAttribute('class'), /bad/);
  assert.match(await page.getByRole('button', { name: 'Update map' }).getAttribute('class'), /primary/, 'the way to put it right stands out');
  assert.ok(!(await page.locator('#next').getByRole('button').allInnerTexts()).includes('Update the map'), 'one way to put it right, not two');

  // On the picture: a small mark on the block and on the one around it. Nothing on the lines.
  assert.equal(await block('Camera input').getByLabel('The map points to a file that is not there').count(), 1);
  assert.equal(await block('Classifier').getByLabel('A block inside it was not found in the code').count(), 1);
  assert.equal(await block('Preprocessing').locator('.alert').count(), 0, 'a connection that was not found marks no block');
  assert.equal(await page.locator('.vc-node .alert').count(), 2);
  await page.waitForTimeout(500); // a picture that has just been redrawn takes no notice of the pointer for a moment
  await block('Camera input').hover();
  await page.locator('.vc-tip li.alert').waitFor();
  assert.equal(await page.locator('.vc-tip li.alert').innerText(), 'The map points to a file that is not there. Press Update map to refresh it.');
  await page.mouse.move(5, 300);

  await note.click();
  const pop = page.locator('#popover');
  assert.deepEqual(await pop.locator('li button').allInnerTexts(), ['Camera input', 'Feature backbone', 'Cat/dog head', 'Animal crop → Resize and normalise']);
  assert.deepEqual(await pop.locator('li div').allInnerTexts(), [
    'The map points to a file that is not there.',
    'The map does not say where this is in the code.',
    'The line the map points to is not in the code.',
    'The line the map points to is not in the code.',
  ]);
  assert.match(await pop.innerText(), /The other 4 were found\. Press Update map and Claude Code looks again\./);
  await page.waitForTimeout(300);
  await shot('34-not-found-in-the-code');

  // Each one leads to its block, wherever that is, and the details say the same thing there.
  await pop.getByRole('button', { name: 'Cat/dog head' }).click();
  const details = page.locator('#details');
  await details.getByRole('heading', { name: 'Cat/dog head' }).waitFor();
  const row = details.locator('ul.in-code li.lost');
  assert.equal(await row.getByRole('button').innerText(), 'Here it is decided: cat or dog.');
  assert.equal(await row.locator('.file-note').innerText(), 'The line the map points to is not in the code.');
  await row.getByRole('button').click();
  assert.deepEqual((await sent('openFile')).at(-1), { type: 'openFile', path: 'src/model/head.py', line: 1 }, 'the file is still one click away');
  await page.waitForTimeout(300);
  await shot('35-a-block-not-found');
  await block('Feature backbone').click();
  await details.getByRole('heading', { name: 'Feature backbone' }).waitFor();
  assert.equal(await details.locator('ul.in-code li.lost').innerText(), 'The map does not say where this is in the code.');
  assert.equal(await details.locator('ul.in-code button').count(), 0);

  // A file that is gone cannot be opened, so its sentence is plain text.
  await page.getByRole('button', { name: 'Cat/dog classifier' }).click();
  await block('Camera input').click();
  await details.getByRole('heading', { name: 'Camera input' }).waitFor();
  assert.equal(await details.locator('ul.in-code li.lost .file-note').innerText(), 'The map points to a file that is not there.');
  assert.equal(await details.locator('ul.in-code button').count(), 0);

  // Update map is told what was not found; pressing it is all the user does.
  await page.getByRole('button', { name: 'Update map' }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'sync' });

  // Once the agent has put the map right, the marks go and the quiet note is back.
  await page.evaluate((s) => window.__push(s), held());
  await page.waitForFunction(() => document.querySelector('#bar .flag.proof')?.textContent === 'Found in the code');
  assert.equal(await page.locator('.vc-node .alert').count(), 0);
});

test('a map drawn before the canvas could check it is not called wrong: one offer to check it, and no marks', async () => {
  // No block or connection says where it is in the code yet.
  await open({ ...base, drift: {}, unmapped: [], proof: checkProof(base.graph, (file) => code[file] ?? null) });
  await page.waitForSelector('.vc-node');
  assert.equal(await page.locator('#bar .flag.proof').count(), 0, 'no note about something the map never claimed');
  assert.equal(await page.locator('.vc-node .alert').count(), 0);
  assert.doesNotMatch((await page.getByRole('button', { name: 'Update map' }).getAttribute('class')) ?? '', /primary/);
  const next = page.locator('#next');
  assert.deepEqual(await next.getByRole('button').allInnerTexts(), ['Link the map to the code', 'Check that it works', 'Build “Decision rules”']);
  await block('Camera input').click();
  assert.equal(await page.locator('#details ul.in-code').count(), 0);
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 300 } });
  await page.waitForTimeout(300);
  await shot('36-a-map-not-checked-yet');
  await next.getByRole('button', { name: 'Link the map to the code' }).click();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'sync' }]);

  // A map that has fallen behind is offered one way to put it right, not two: Update map, above the map.
  await page.evaluate(() => window.__push({ unmapped: ['scripts/train.py'] }));
  await page.waitForFunction(() => !document.querySelector('#next')?.textContent.includes('Link the map to the code'));
  assert.deepEqual(await next.getByRole('button').allInnerTexts(), ['Check that it works', 'Build “Decision rules”']);
  assert.match(await page.getByRole('button', { name: 'Update map' }).getAttribute('class'), /primary/);
});

// ---- a real example, played on the map ----

/** One case as the agent writes it down: a photo followed from the camera to the answer. */
const followed = {
  title: 'A photo of a tabby cat at the door',
  steps: [
    { at: 'camera', says: 'The camera takes this photo.', shows: { image: '.vibecanvas/example/1-photo.png' }, ran: true },
    { at: 'crop', says: 'Everything but the cat is cut away.', shows: { image: '.vibecanvas/example/2-cropped.png' }, ran: true },
    { at: 'normalise', says: 'The photo is shrunk to 224 by 224 dots.', shows: { image: '.vibecanvas/example/3-small.png' }, ran: true },
    { at: 'backbone', says: 'The photo becomes 512 numbers that describe its shapes and fur.', shows: { text: '512 numbers. The first few: 0.12, 1.83, 0, 0.47' }, ran: true },
    { at: 'head', says: 'It is 93% sure this is the cat.', shows: { bars: [['cat', 0.93, '93%'], ['dog', 0.07, '7%']] }, ran: true },
  ],
};
/** Three small pictures drawn on the spot, standing in for the ones the agent would have saved. */
const drawPictures = async () => {
  const easel = await browser.newPage();
  const drawn = await easel.evaluate(() => {
    const draw = (w, h, zoom, grey) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = grey ? '#999' : '#cbbeaa';
      g.fillRect(0, 0, w, h);
      g.fillStyle = grey ? '#333' : '#76645a';
      const x = w / 2, y = h / 2 + 10 * zoom, r = 34 * zoom;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      for (const side of [-1, 1]) { g.beginPath(); g.moveTo(x + side * r * 0.9, y - r * 0.3); g.lineTo(x + side * r * 0.75, y - r * 1.6); g.lineTo(x + side * r * 0.15, y - r * 0.85); g.fill(); }
      g.fillStyle = grey ? '#ddd' : '#c4ce60';
      for (const side of [-1, 1]) { g.beginPath(); g.arc(x + side * r * 0.4, y - r * 0.15, r * 0.17, 0, 7); g.fill(); }
      return c.toDataURL('image/png');
    };
    return { '.vibecanvas/example/1-photo.png': draw(320, 240, 1, false), '.vibecanvas/example/2-cropped.png': draw(150, 170, 1.6, false), '.vibecanvas/example/3-small.png': draw(120, 120, 1.2, true) };
  });
  await easel.close();
  return drawn;
};
/** The example as the canvas hands it to the page: read the canvas's way, each picture with somewhere to load it from. */
const traced = (pictures, raw = followed, graph = base.graph) => {
  const trace = normalizeTrace(raw, graph);
  return { ...trace, steps: trace.steps.map((s) => (s.shows?.image && pictures[s.shows.image] ? { ...s, shows: { ...s.shows, src: pictures[s.shows.image] } } : s)) };
};

test('a real example is played on the map: what each block gave out travels on to the next, step by step', async () => {
  const pictures = await drawPictures();
  await open({ ...base, drift: {}, unmapped: [], trace: traced(pictures) });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#tour').count(), 0, 'an example that was there when the canvas opened is not played unasked');
  assert.ok(!(await page.locator('#next').innerText()).includes('Show a real example'), 'and with one there, another is not offered');

  // Play still tells the story first; the example is one press away on the same card.
  await page.getByRole('button', { name: '▶ Play' }).click();
  const tour = page.locator('#tour');
  await tour.waitFor();
  assert.deepEqual(await tour.getByRole('tab').allInnerTexts(), ['The story', 'A real example']);
  assert.equal(await tour.getByRole('tab', { name: 'The story' }).getAttribute('aria-selected'), 'true');
  assert.match(await tour.innerText(), /1 \/ 5[\s\S]*Camera input/);
  await tour.getByRole('tab', { name: 'A real example' }).click();
  await tour.getByText('1 / 6').waitFor();
  assert.equal(await tour.getByRole('tab', { name: 'A real example' }).getAttribute('aria-selected'), 'true');
  assert.match(await tour.innerText(), /A real example\s+A photo of a tabby cat at the door\s+Each step shows what really came out when the code was run\.\s+Follow a different case/);
  assert.equal(await tour.getByRole('button', { name: /plain words/ }).count(), 0);
  assert.equal(await page.locator('.vc-node.playing').count(), 0, 'the opening card is about the example, not about one block');
  await tour.getByRole('button', { name: 'Pause' }).click();
  const next = tour.getByRole('button', { name: 'Next', exact: true });
  const place = await next.boundingBox();
  const size = await tour.boundingBox();

  // Where it comes in: the block lights up, and the card shows the photo itself.
  await next.click();
  assert.match(await tour.innerText(), /2 \/ 6/);
  assert.match(await tour.locator('.words').innerText(), /^Camera input\s+The camera takes this photo\.$/);
  assert.match(await block('Camera input').getAttribute('class'), /playing/);
  assert.equal(await tour.locator('.exhibit img').getAttribute('src'), pictures['.vibecanvas/example/1-photo.png']);
  assert.equal(await tour.locator('.exhibit img').getAttribute('alt'), 'What came out of “Camera input”');
  assert.equal(await page.locator('.vc-parcel, .vc-dot').count(), 0, 'nothing has travelled yet');

  // On to the next block: the photo travels along the line, and the card shows what this block made of it.
  await next.click();
  assert.match(await tour.locator('.words').innerText(), /^Animal crop\s*in “Preprocessing”\s+Everything but the cat is cut away\.$/);
  assert.match(await block('Preprocessing').getAttribute('class'), /playing/);
  assert.doesNotMatch(await block('Camera input').getAttribute('class'), /dim|playing/);
  assert.equal(await page.locator('.vc-wire.flowing').count(), 1);
  assert.equal(await page.locator('.vc-parcel image').getAttribute('href'), pictures['.vibecanvas/example/1-photo.png'], 'what travels is what the block before gave out');
  assert.equal(await page.locator('.vc-dot').count(), 0);
  assert.equal(await page.locator('.vc-wire-label').count(), 0, 'the picture says what the line carries, so its name stays away');
  assert.equal(await tour.locator('.exhibit img').getAttribute('src'), pictures['.vibecanvas/example/2-cropped.png']);
  await page.waitForTimeout(900);
  await shot('37-example-step');

  // A second step in the same block: it stays lit and nothing travels.
  await next.click();
  assert.match(await tour.locator('.words').innerText(), /^Resize and normalise\s*in “Preprocessing”/);
  assert.match(await block('Preprocessing').getAttribute('class'), /playing/);
  assert.equal(await page.locator('.vc-parcel, .vc-dot').count(), 0);

  // What came out as words or amounts is shown as such.
  await next.click();
  assert.match(await block('Classifier').getAttribute('class'), /playing/);
  assert.equal(await page.locator('.vc-parcel image').getAttribute('href'), pictures['.vibecanvas/example/3-small.png']);
  assert.equal(await tour.locator('.exhibit.said').innerText(), '512 numbers. The first few: 0.12, 1.83, 0, 0.47');
  await next.click();
  assert.match(await tour.innerText(), /6 \/ 6/);
  assert.deepEqual(await tour.locator('.exhibit .grid .name').allInnerTexts(), ['cat', 'dog']);
  assert.deepEqual(await tour.locator('.exhibit .grid .value').allInnerTexts(), ['93%', '7%']);
  assert.deepEqual(await tour.locator('.exhibit .grid .bar i').evaluateAll((bars) => bars.map((b) => b.style.width)), ['100%', '8%']);
  assert.equal(await next.isDisabled(), true);
  await page.waitForTimeout(700);
  await shot('38-example-amounts');

  // Whatever a step shows, the card keeps its size and the buttons their place, so Next is never chased.
  for (const back of [5, 4, 3, 2, 1]) {
    await tour.getByRole('button', { name: 'Back', exact: true }).click();
    assert.match(await tour.innerText(), new RegExp(`${back} / 6`));
    assert.deepEqual(await next.boundingBox(), place, `Next stays where it was at card ${back}`);
    assert.deepEqual(await tour.boundingBox(), size, `and the card is the same size at card ${back}`);
  }

  // Pressing what is shown brings it up large; Escape puts it away again and leaves the example where it was.
  await next.click();
  await tour.getByRole('button', { name: 'Resume' }).click();
  await tour.getByRole('button', { name: 'Show larger what came out of “Camera input”' }).click();
  const large = page.locator('#large');
  await large.waitFor();
  assert.match(await large.innerText(), /Camera input\s+The camera takes this photo\./);
  const big = await large.locator('img').boundingBox();
  assert.ok(big.width >= 300, 'the picture is shown at a size that can be studied');
  assert.equal(await tour.getByRole('button', { name: 'Resume' }).count(), 1, 'the example waits while it is looked at');
  await page.waitForTimeout(300);
  await shot('39-example-large');
  await page.keyboard.press('Escape');
  await large.waitFor({ state: 'detached' });
  assert.match(await tour.innerText(), /2 \/ 6/);
  await tour.getByRole('button', { name: /^Show larger/ }).click();
  await large.click();
  await large.waitFor({ state: 'detached' });

  // Left to itself it moves on, more slowly than the story: there is something to look at.
  await tour.getByRole('button', { name: 'Resume' }).click();
  await page.waitForTimeout(3000);
  assert.match(await tour.innerText(), /2 \/ 6/, 'not yet');
  await tour.getByText('3 / 6').waitFor({ timeout: 3000 });

  // Details goes into the block and tells the steps that happen there, with what comes in and goes on at its edges.
  await tour.getByRole('button', { name: 'Details' }).click();
  await page.waitForSelector('.vc-stub');
  await tour.getByText('1 / 5').waitFor();
  assert.match(await tour.innerText(), /A real example, inside “Preprocessing”/);
  await tour.getByRole('button', { name: 'Pause' }).click();
  await next.click();
  assert.match(await tour.locator('.words').innerText(), /^Camera input\s+The camera takes this photo\.$/);
  assert.match(await page.locator('.vc-stub', { hasText: 'Camera input' }).getAttribute('class'), /playing/);
  await next.click();
  assert.match(await block('Animal crop').getAttribute('class'), /playing/);
  assert.doesNotMatch(await tour.locator('.words').innerText(), /in “/, 'the block is on screen itself here');
  assert.equal(await page.locator('.vc-parcel image').getAttribute('href'), pictures['.vibecanvas/example/1-photo.png']);
  await next.click();
  await next.click();
  assert.match(await tour.locator('.words').innerText(), /^Feature backbone\s*in “Classifier”/);
  assert.match(await page.locator('.vc-stub', { hasText: 'Classifier' }).getAttribute('class'), /playing/);
  await tour.getByRole('button', { name: '↑ Back up' }).click();
  await tour.getByText('3 / 6').waitFor();
  assert.match(await tour.locator('.words').innerText(), /^Animal crop/);

  // The story is one press away again, and closing leaves the map as it was.
  await tour.getByRole('tab', { name: 'The story' }).click();
  await tour.getByText('1 / 5').waitFor();
  assert.equal(await tour.locator('.exhibit').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('#ask').waitFor();
  assert.equal(await page.locator('.vc-node.dim, .vc-node.playing, .vc-parcel').count(), 0);

  // Beside an editor the canvas is narrow: the card still holds the picture, the words and every button.
  await page.setViewportSize({ width: 700, height: 760 });
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '▶ Play' }).click();
  await tour.getByRole('tab', { name: 'A real example' }).click();
  await tour.getByRole('button', { name: 'Pause' }).click();
  await next.click();
  await next.click();
  const card = await tour.boundingBox();
  for (const part of [tour.locator('.exhibit'), tour.locator('.words'), tour.getByRole('button', { name: 'Close the walk-through' }), tour.locator('.count')]) {
    const box = await part.boundingBox();
    assert.ok(box.x >= card.x && box.x + box.width <= card.x + card.width + 0.5 && box.y >= card.y && box.y + box.height <= card.y + card.height + 0.5, 'everything stays on the card');
  }
  assert.ok((await tour.locator('.words').boundingBox()).width >= 220, 'with room left for the words');
  await page.waitForTimeout(900);
  await shot('40-example-narrow');
  await page.close();
});

test('an example says what was only worked out, where the code failed, and where it left the map', async () => {
  const pictures = await drawPictures();
  const trace = traced(pictures, {
    title: 'A photo taken in the dark',
    steps: [
      { at: 'camera', says: 'The camera takes this photo.', shows: { image: '.vibecanvas/example/1-photo.png' }, ran: true },
      { at: 'door', says: 'Going by the code, the door would stay shut.', shows: { image: '.vibecanvas/example/not-there.png' }, ran: false },
      { at: 'head', says: 'Only then does it try to tell cat from dog.', shows: { rows: [['cat', '?'], ['dog', '?']], head: ['Animal', 'How sure'] }, ran: true, problem: 'It stopped here: the photo was not the size it expects.' },
    ],
  });
  await open({ ...base, drift: {}, unmapped: [], trace: { ...trace, stale: true } });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '▶ Play' }).click();
  const tour = page.locator('#tour');
  await tour.getByRole('tab', { name: 'A real example' }).click();
  await tour.getByRole('button', { name: 'Pause' }).click();
  // The opening card: how much was really run, that the code has moved on since, and that the map is left somewhere.
  const opening = await tour.locator('.words').innerText();
  assert.match(opening, /2 of 3 steps show what really came out when the code was run\. The others were worked out by reading the code, and say so\./);
  assert.match(opening, /The code has changed since this example was made\./);
  assert.match(opening, /At one step it goes where the map shows no way\./);
  assert.equal(await tour.getByRole('button', { name: 'Make it again' }).count(), 1);
  assert.equal(await tour.getByRole('button', { name: 'Follow a different case' }).count(), 0);
  await page.waitForTimeout(300);
  await shot('41-example-old');

  const next = tour.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  assert.doesNotMatch(await tour.locator('.words').innerText(), /Worked out|could not be shown|no way/, 'a step that ran and follows the map carries no remark');
  // A step that was not run says so, and a picture the canvas cannot show is not left as a hole.
  await next.click();
  const guessed = await tour.locator('.words').innerText();
  assert.match(guessed, /Worked out by reading the code, not run\./);
  assert.match(guessed, /The picture for this step could not be shown\./);
  assert.equal(await tour.locator('.exhibit').count(), 0);
  assert.match(await tour.getAttribute('class'), /bare/);
  // Where the code failed: the block is marked, and the card says what went wrong. Nothing on the map leads
  // from the door back to the answer, and the card says that too.
  await next.click();
  const failed = await tour.locator('.words').innerText();
  assert.match(failed, /It stopped here: the photo was not the size it expects\./);
  assert.match(failed, /The map shows no way from “Pet door” to here\./);
  assert.match(await block('Classifier').getAttribute('class'), /playing failed/);
  assert.equal(await page.locator('.vc-wire.flowing, .vc-parcel, .vc-dot').count(), 0, 'nothing travels where the map has no line');
  assert.deepEqual(await tour.locator('.exhibit th').allInnerTexts(), ['Animal', 'How sure']);
  assert.deepEqual(await tour.locator('.exhibit td').allInnerTexts(), ['cat', '?', 'dog', '?']);
  await page.waitForTimeout(900);
  await shot('42-example-failed');

  // "Make it again" starts the agent on a new one at once, and a card says where it will play.
  await tour.getByRole('button', { name: 'Back', exact: true }).click();
  await tour.getByRole('button', { name: 'Back', exact: true }).click();
  await tour.getByRole('button', { name: 'Back', exact: true }).click();
  await tour.getByRole('button', { name: 'Make it again' }).click();
  const ask = page.locator('#tour.ask');
  await ask.waitFor();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'trace' }]);
  assert.match(await ask.innerText(), /Making a new example\s+Claude Code is following one typical case through your code\. It plays here when it is ready, usually within a minute\. Your code is not changed\. It replaces the example there is now\./);
  assert.equal(await ask.getByRole('button', { name: 'Make the example' }).count(), 0, 'nothing more to press while it is being made');

  // A picture that is there but will not open is treated like one that is missing: no broken frame, and the card says so.
  await page.keyboard.press('Escape');
  await page.locator('#ask').waitFor();
  const spoiled = { ...trace, title: 'A photo that will not open', steps: [{ ...trace.steps[0], shows: { image: '.vibecanvas/example/1-photo.png', src: 'data:image/png;base64,AAAA' } }, trace.steps[2]] };
  await page.evaluate((t) => window.__push({ trace: t }), spoiled);
  const again = page.locator('#tour.trace');
  await again.waitFor();
  await again.getByRole('button', { name: 'Next', exact: true }).click();
  await again.getByText('The picture for this step could not be shown.').waitFor();
  assert.equal(await again.locator('.exhibit').count(), 0);

  // A table wider than the card: its columns share the room, long cells are shortened, and none is pushed out of sight.
  const long = 'The watering rota for the whole of next week';
  const wide = { ...trace, title: 'A wide table', steps: [{ ...trace.steps[2], problem: '', shows: { head: ['When', 'Who it was that came', 'Sure', 'What the door did'], rows: [['18:31', long, '98%', long]] } }, trace.steps[2]] };
  // It arrives while the example before it is being watched: the new one is shown from its start.
  await page.evaluate((t) => window.__push({ trace: t }), wide);
  await page.getByText('A wide table').waitFor();
  assert.match(await again.locator('.count').innerText(), /^1 \/ 3$/);
  await again.getByRole('button', { name: 'Next', exact: true }).click();
  const table = again.locator('.exhibit.table');
  await table.waitFor();
  const frame = await table.boundingBox();
  assert.ok(frame.width <= 340.5, 'the table keeps to its room on the card: ' + frame.width);
  const cells = await table.locator('td').evaluateAll((all) => all.map((td) => ({ right: td.getBoundingClientRect().right, cut: td.scrollWidth > td.clientWidth, words: td.textContent })));
  assert.equal(cells.length, 4);
  for (const cell of cells) assert.ok(cell.right <= frame.x + frame.width + 0.5, `“${cell.words}” stays inside the table`);
  assert.deepEqual(cells.map((c) => c.cut), [false, true, false, true], 'the short cells are whole, the long ones are shortened');
  await shot('45-example-wide-table');
  // Pressed, it is shown large, where the long cells can be read in full.
  await table.click();
  const whole = page.locator('#large .exhibit.table');
  await whole.waitFor();
  assert.deepEqual(await whole.locator('td').evaluateAll((all) => all.map((td) => td.scrollWidth > td.clientWidth)), [false, false, false, false]);
  // Its backdrop dims the whole map, edge to edge.
  const dimmed = await page.locator('#large').boundingBox();
  const stage = await page.locator('#large').evaluate((el) => { const r = el.offsetParent.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  assert.deepEqual(dimmed, stage);
  await shot('46-example-wide-table-large');
  await page.keyboard.press('Escape');
  await page.close();
});

test('a real example is made with one press, with nothing to type, and plays when it arrives', async () => {
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  // Offered among the next steps. One press starts the agent on a typical case; a card says where it will play.
  await page.locator('#next').getByRole('button', { name: 'Show a real example' }).click();
  const ask = page.locator('#tour.ask');
  await ask.waitFor();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'trace' }]);
  assert.match(await ask.innerText(), /Making a real example\s+Claude Code is following one typical case through your code\. It plays here when it is ready, usually within a minute\. Your code is not changed\./);
  assert.equal(await ask.locator('input, textarea').count(), 0, 'there is nothing to type');
  assert.equal(await ask.getByRole('button', { name: 'Make the example' }).count(), 0);
  assert.equal(await ask.getByRole('tab', { name: 'A real example' }).getAttribute('aria-selected'), 'true');
  await page.waitForTimeout(300);
  await shot('43-example-being-made');

  // While the agent is at it the map is left alone, even once the example's file is there.
  const pictures = await drawPictures();
  const working = { agent: 'claude', title: 'Show a real example', model: 'sonnet', running: true, steps: ['Read src/camera.py'], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() - 5000 };
  await page.evaluate((activity) => window.__push({ agentRunning: true, activity }), working);
  await page.locator('#activity').waitFor();
  await page.evaluate((trace) => window.__push({ trace }), { ...traced(pictures), made: 1000 });
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#tour.trace').count(), 0, 'not played while it is still being written');
  await ask.getByText('Making a real example').waitFor();
  // When the agent has finished, the example plays by itself, from the top.
  await page.evaluate((activity) => window.__push({ agentRunning: false, activity: { ...activity, running: false, reply: 'I followed the photo of the cat through.', tookMs: 61000 } }), working);
  const tour = page.locator('#tour.trace');
  await tour.waitFor();
  assert.match(await tour.innerText(), /1 \/ 6[\s\S]*A photo of a tabby cat at the door/);
  await page.waitForTimeout(400);
  await shot('44-example-arrived');
  // The same example arriving again (the canvas re-reads its files often) does not start it over.
  await tour.getByRole('button', { name: 'Next', exact: true }).click();
  await page.evaluate((trace) => window.__push({ trace }), { ...traced(pictures), made: 1000 });
  await page.waitForTimeout(500);
  assert.match(await tour.innerText(), /2 \/ 6/);
  await page.keyboard.press('Escape');
  await page.evaluate((trace) => window.__push({ trace }), { ...traced(pictures), made: 1000 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#tour').count(), 0, 'nor does it open again once closed');

  // Another case than the typical one is asked for in the user's own words: the bar under the map has the start of the sentence ready.
  await page.evaluate(() => window.__push({ activity: null }));
  await page.getByRole('button', { name: '▶ Play' }).click();
  await page.locator('#tour').getByRole('tab', { name: 'A real example' }).click();
  await tour.getByRole('button', { name: 'Follow a different case' }).click();
  const bar = page.locator('#ask textarea');
  await bar.waitFor();
  await page.waitForFunction(() => document.querySelector('#ask textarea').value !== '', null, { timeout: 5000 }).catch(() => {});
  assert.equal(await bar.inputValue(), 'Show a real example with ');
  assert.equal(await bar.evaluate((el) => el === document.activeElement), true, 'ready to be finished');
  await page.keyboard.type('the dog photo');
  await page.keyboard.press('Enter');
  // The case named goes the same quick way as the button, not through the sizing-up of a build task.
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'trace', text: 'the dog photo' });
  assert.equal(await page.locator('#tour').count(), 0, 'no card says "one typical case" about a case the user named');
  // When it has been made it plays, also when it reads exactly as the one before.
  await page.evaluate((activity) => window.__push({ agentRunning: true, activity }), working);
  await page.locator('#activity').getByText('is working').waitFor();
  await page.evaluate((trace) => window.__push({ trace }), { ...traced(pictures), made: 1500 });
  await page.evaluate((activity) => window.__push({ agentRunning: false, activity: { ...activity, running: false, reply: 'Done.' } }), working);
  await tour.waitFor();
  assert.match(await tour.innerText(), /1 \/ 6[\s\S]*A photo of a tabby cat at the door/);
  await page.keyboard.press('Escape');
  // Anything else typed there is a request like any other.
  await page.evaluate(() => window.__push({ activity: null }));
  await bar.fill('Show the door on the map');
  await page.keyboard.press('Enter');
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'build', text: 'Show the door on the map' });
  // Made again, it plays from the start even when it reads exactly as the one before.
  await page.evaluate((trace) => window.__push({ agentRunning: false, activity: null, trace: { ...trace, stale: true } }), { ...traced(pictures), made: 1500 });
  await page.getByRole('button', { name: '▶ Play' }).click();
  await page.locator('#tour').getByRole('tab', { name: 'A real example' }).click();
  await tour.getByRole('button', { name: 'Make it again' }).click();
  await ask.getByText('Making a new example').waitFor();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'trace' });
  await page.evaluate((activity) => window.__push({ agentRunning: true, activity }), working);
  await page.evaluate((trace) => window.__push({ trace }), { ...traced(pictures), made: 2000 });
  await page.evaluate((activity) => window.__push({ agentRunning: false, activity: { ...activity, running: false, reply: 'Done.' } }), working);
  await tour.waitFor();
  assert.match(await tour.innerText(), /1 \/ 6[\s\S]*A photo of a tabby cat at the door/);
  await page.keyboard.press('Escape');
  await page.close();

  // The same press from Play: with no example yet the second tab says what it does, and does it.
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '▶ Play' }).click();
  const play = page.locator('#tour');
  const card = page.locator('#tour.ask');
  await play.waitFor();
  assert.deepEqual(await play.getByRole('tab').allInnerTexts(), ['The story', 'Make a real example']);
  assert.deepEqual(await sent('runAgent'), [], 'nothing has been asked of the agent yet');
  await play.getByRole('tab', { name: 'Make a real example' }).click();
  await card.waitFor();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'trace' }]);
  assert.equal(await page.locator('.vc-node.playing').count(), 0, 'the story has stopped');
  assert.deepEqual(await card.getByRole('tab').allInnerTexts(), ['The story', 'A real example']);
  // From there the story is one press back, and coming back does not ask a second time.
  await card.getByRole('tab', { name: 'The story' }).click();
  await play.getByText('1 / 5').waitFor();
  await page.evaluate((activity) => window.__push({ agentRunning: true, activity }), working);
  await play.getByRole('tab', { name: 'A real example' }).click();
  await card.getByText('Making a real example').waitFor();
  assert.equal((await sent('runAgent')).length, 1);
  // The agent finished and wrote no example: the card says so and offers another try.
  await page.evaluate((activity) => window.__push({ agentRunning: false, activity: { ...activity, running: false, reply: 'I could not run this project here.' } }), working);
  await card.getByText("No example came out of it. Claude Code's message at the top says why.").waitFor();
  await card.getByRole('button', { name: 'Try again' }).click();
  assert.equal((await sent('runAgent')).length, 2);
  await card.getByText('Making a real example').waitFor();
  // Escape, or the cross, puts the card away; the agent carries on, and this time too it comes back with nothing.
  await page.keyboard.press('Escape');
  await page.locator('#ask').waitFor();
  await page.evaluate((activity) => window.__push({ agentRunning: true, activity }), working);
  await page.locator('#activity').getByText('is working').waitFor();
  await page.evaluate((activity) => window.__push({ agentRunning: false, activity: { ...activity, running: false, reply: 'Still not.' } }), working);
  await page.locator('#activity').getByText('Done').waitFor();

  // While the agent is busy with something else, the press only says so: nothing is started behind its back.
  await page.evaluate(() => window.__push({ agentRunning: true, activity: { agent: 'claude', title: 'Update the map', model: 'sonnet', running: true, steps: [], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() } }));
  await page.getByRole('button', { name: '▶ Play' }).click();
  assert.deepEqual(await play.getByRole('tab').allInnerTexts(), ['The story', 'A real example']);
  await play.getByRole('tab', { name: 'A real example' }).click();
  await card.waitFor();
  assert.match(await card.innerText(), /Claude Code is still working on another task\. An example can be made when it has finished\./);
  assert.equal(await card.getByRole('button', { name: 'Make the example' }).isDisabled(), true);
  assert.equal(await card.getByRole('button', { name: 'Make the example' }).getAttribute('title'), 'Claude Code is still working on the last task');
  assert.equal((await sent('runAgent')).length, 2);
  // Once that task is done the button is there to press.
  await page.evaluate(() => window.__push({ agentRunning: false, activity: null }));
  await card.getByRole('button', { name: 'Make the example' }).click();
  assert.equal((await sent('runAgent')).length, 3);
  await card.getByRole('button', { name: 'Close' }).click();
  // An agent that may only read is said to be so, since nothing will be run.
  await page.evaluate((settings) => window.__push({ agentRunning: false, activity: null, settings: { ...settings, letAgentTry: 'no' } }), base.settings);
  await page.locator('#next').getByRole('button', { name: 'Show a real example' }).click();
  assert.match(await card.innerText(), /Claude Code is set not to try things out, so it works the example out by reading your code\./);
  await page.close();

  // An agent that works in a terminal of its own cannot be followed from here, and the card does not pretend to.
  const inTerminal = { ...base, drift: {}, unmapped: [], settings: { ...base.settings, runAgentIn: 'terminal' }, background: false };
  await open(inTerminal);
  await page.waitForSelector('.vc-node');
  await page.locator('#next').getByRole('button', { name: 'Show a real example' }).click();
  const told = page.locator('#tour.ask');
  await told.waitFor();
  assert.deepEqual(await sent('runAgent'), [{ type: 'runAgent', task: 'trace' }]);
  assert.match(await told.innerText(), /Making a real example\s+Claude Code has been asked in its terminal to follow one typical case through your code\. It plays here when it is ready\./);
  // Its terminal stays open, which the canvas counts as an agent at work: the card goes on saying what was asked.
  await page.evaluate(() => window.__push({ agentRunning: true }));
  await page.waitForTimeout(300);
  assert.match(await told.innerText(), /Claude Code has been asked in its terminal/);
  // The canvas cannot tell how it went there, so asking again stays possible.
  await told.getByRole('button', { name: 'Ask again' }).click();
  assert.equal((await sent('runAgent')).length, 2);
  // Coming back to the card by its tab neither asks again nor forgets that it was asked.
  await told.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: '▶ Play' }).click();
  await page.locator('#tour').getByRole('tab', { name: 'A real example' }).click();
  assert.match(await told.innerText(), /Claude Code has been asked in its terminal/);
  assert.equal((await sent('runAgent')).length, 2);
  // When the example is there it plays, terminal or not.
  await page.evaluate((trace) => window.__push({ trace }), { ...traced(await drawPictures()), made: 5000 });
  await page.locator('#tour.trace').waitFor();
  await page.close();

  // With a terminal already open and nothing asked, the card says what stands in the way, as the bar under the map does.
  await open({ ...inTerminal, agentRunning: true });
  await page.waitForSelector('.vc-node');
  await page.getByRole('button', { name: '▶ Play' }).click();
  await page.locator('#tour').getByRole('tab', { name: 'A real example' }).click();
  const shut = page.locator('#tour.ask');
  await shut.waitFor();
  assert.match(await shut.innerText(), /Claude Code has a terminal open and may still be working there\. An example can be made once that terminal is closed\./);
  assert.equal(await shut.getByRole('button', { name: 'Make the example' }).isDisabled(), true);
  assert.equal(await shut.getByRole('button', { name: 'Make the example' }).getAttribute('title'), 'Claude Code still has a terminal open');
  assert.deepEqual(await sent('runAgent'), []);
  await page.close();

  // An agent that never shows itself at work: after a while the card stops saying that an example is being made.
  await open({ ...base, drift: {}, unmapped: [] });
  await page.waitForSelector('.vc-node');
  await page.clock.install();
  await page.locator('#next').getByRole('button', { name: 'Show a real example' }).click();
  const quiet = page.locator('#tour.ask');
  await quiet.getByText('Making a real example').waitFor();
  await page.clock.fastForward(40000);
  assert.equal(await quiet.getByRole('button', { name: 'Make the example' }).count(), 0, 'not yet');
  await page.clock.fastForward(6000);
  await quiet.getByRole('button', { name: 'Make the example' }).waitFor();
  assert.match(await quiet.innerText(), /Claude Code follows one typical case through your code and plays it here\. Your code is not changed\./);
  await page.close();

  // With no agent to make one and no example to play, Play offers nothing but the story.
  await open({ ...base, drift: {}, unmapped: [], agents: [], agent: null });
  await page.waitForSelector('.vc-node');
  await page.getByRole('button', { name: '▶ Play' }).click();
  await page.locator('#tour').waitFor();
  assert.equal(await page.locator('#tour .tabs').count(), 0);
  await page.close();
});


test('the main way to run it is a button along the top of the map and the others wait behind More: one press runs one, and its command can be changed first', async () => {
  const graph = normalizeGraph({
    ...example,
    run: [
      { name: 'Start the pet door', command: 'python src/door.py', about: 'Starts watching at the door; stop it to keep the door shut.', at: 'camera', main: true },
      { name: 'Show the door page', command: 'python -m http.server 8000', folder: 'web', opens: 'http://localhost:8000', main: true },
      { name: 'Get what it needs', command: 'pip install -r requirements.txt', about: 'Installs what the door needs, once.' },
      { name: 'Run the checks', command: 'pytest', at: 'model' },
    ],
  }).graph;
  const buttons = (as = {}, list = graph.run) => list.map((r) => ({ ...r, original: r.command, state: 'idle', ...as[r.name] }));
  const push = (patch) => page.evaluate((p) => window.__push(p), patch);
  /** The buttons that stand on the map, More aside. */
  const onMap = () => page.locator('#runs > .run:not(.rest) > .go .name').allInnerTexts();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  await open({ ...base, graph, drift: {}, unmapped: [], runs: buttons() });
  const bar = page.locator('#runs');
  await bar.waitFor();
  await page.waitForSelector('.vc-node');
  await page.waitForTimeout(400);
  // Only the main ones stand on the map. The others are behind More, which names them when pointed at.
  assert.deepEqual(await onMap(), ['Start the pet door', 'Show the door page']);
  const more = page.getByRole('button', { name: 'More ways to run it (2)' });
  assert.equal(await more.innerText(), 'More');
  assert.equal(await more.getAttribute('title'), 'Get what it needs\nRun the checks');
  // The map is fitted below them: no block lies under the buttons.
  const barBox = await bar.boundingBox();
  for (const top of await page.locator('.vc-node').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))) {
    assert.ok(top > barBox.y + barBox.height, 'no block under the run buttons');
  }

  // Pointing at one lights the block where it starts, and names what it runs.
  const first = bar.locator('.run').first();
  await first.hover();
  await page.waitForFunction(() => document.querySelector('.vc-node.lit')?.textContent.includes('Camera input'));
  assert.equal(await page.locator('.vc-node.lit').count(), 1);
  assert.equal(await first.locator('.go').getAttribute('title'), 'Starts watching at the door; stop it to keep the door shut.\nRuns: python src/door.py');
  await page.mouse.move(640, 420);
  await page.waitForFunction(() => !document.querySelector('.vc-node.lit'));

  // One press runs it.
  await page.getByRole('button', { name: 'Run “Start the pet door”' }).click();
  assert.deepEqual(await sent('run'), [{ type: 'run', name: 'Start the pet door' }]);
  // While it runs, the same button stops it; one for a program that shows pages opens them as well.
  await push({ runs: buttons({ 'Start the pet door': { state: 'running' }, 'Show the door page': { state: 'running' } }) });
  await page.getByRole('button', { name: 'Stop “Start the pet door”, running now' }).click();
  assert.deepEqual(await sent('stopRun'), [{ type: 'stopRun', name: 'Start the pet door' }]);
  assert.equal(await page.getByRole('button', { name: /^Open what/ }).count(), 1, 'only for a program that shows pages, and only while it runs');
  await page.getByRole('button', { name: 'Open what “Show the door page” shows' }).click();
  assert.deepEqual(await sent('openRun'), [{ type: 'openRun', name: 'Show the door page' }]);
  // The agent's progress card stands below them.
  await push({ agentRunning: true, activity: { agent: 'claude', title: 'Rename the alert', model: 'opus', running: true, steps: ['Read src/alert.py'], reply: '', error: '', denied: [], canContinue: false, startedAt: Date.now() - 4000 } });
  await page.locator('#activity').waitFor();
  const below = await page.locator('#activity').boundingBox();
  assert.ok(below.y >= barBox.y + barBox.height + 6, 'the card is below the buttons');
  await page.waitForTimeout(300);
  await shot('22-run-buttons');
  await push({ agentRunning: false, activity: null });

  // The list behind More: the keyboard is in it, and a press on one runs it.
  await more.click();
  const list = page.locator('.run-list');
  await list.waitFor();
  assert.deepEqual(await list.locator('.go .name').allInnerTexts(), ['Get what it needs', 'Run the checks']);
  assert.equal(await focused(), 'Run “Get what it needs”');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'Run “Run the checks”');
  // The keyboard on one lights the block where it starts, as pointing does.
  await page.waitForFunction(() => document.querySelector('.vc-node.lit')?.textContent.includes('Classifier'));
  const listBox = await list.boundingBox();
  assert.ok(listBox.y >= barBox.y + barBox.height, 'the list hides none of the buttons');
  await page.waitForTimeout(200);
  await shot('22d-run-list');
  // (The pointer is moved off the bar first: the button that comes onto the map lands where More was.)
  await page.mouse.move(640, 560);
  await page.keyboard.press('Enter');
  assert.deepEqual((await sent('run')).at(-1), { type: 'run', name: 'Run the checks' });
  assert.equal(await list.count(), 0, 'the list closes');
  // The list takes its light with it.
  await page.waitForFunction(() => !document.querySelector('.vc-node.lit'));
  // It then stands on the map beside the main ones, with the keyboard on it, to be run again or stopped in one press.
  assert.deepEqual(await onMap(), ['Start the pet door', 'Show the door page', 'Run the checks']);
  assert.equal(await focused(), 'Run “Run the checks”');
  assert.equal(await page.getByRole('button', { name: 'More ways to run it (1)' }).count(), 1);

  // A run that ended with a problem is marked, and its card says so and offers it to the agent.
  await push({ runs: buttons({ 'Run the checks': { state: 'failed', code: 2 }, 'Start the pet door': { state: 'done' } }) });
  await page.getByRole('button', { name: 'Run “Start the pet door”, ran without a problem last time' }).waitFor();
  const arrow = page.getByRole('button', { name: 'See or change the command of “Run the checks”' });
  await arrow.click();
  const card = page.locator('.run-card');
  assert.match(await card.innerText(), /stopped with a problem \(exit code 2\)/);
  // A press on the card's own words leaves it open.
  await card.locator('.problem').click();
  assert.equal(await card.count(), 1, 'the card stays open when its words are pressed');
  await page.getByRole('textbox', { name: 'The command it runs' }).focus();
  const input = page.getByRole('textbox', { name: 'The command it runs' });
  assert.equal(await input.inputValue(), 'pytest');
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'command', 'the keyboard is in the command, ready to change it');
  await page.waitForTimeout(200);
  await shot('22b-run-card');
  await card.getByRole('button', { name: 'Ask the agent to fix it' }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), {
    type: 'runAgent',
    task: 'build',
    text: 'Fix “Run the checks”. It runs pytest, and that stopped with exit code 2. Run it yourself to see what goes wrong, and fix the project so the button works.',
  });
  assert.equal(await card.count(), 0);

  // Its words can be changed first: Enter runs what was typed, and the card closes.
  await arrow.click();
  await input.fill('pytest -x');
  await input.press('Enter');
  assert.deepEqual((await sent('run')).at(-1), { type: 'run', name: 'Run the checks', command: 'pytest -x' });
  assert.equal(await card.count(), 0);
  // Words changed and not run are kept when the card closes, for the next press.
  await arrow.click();
  await input.fill('pytest -k door');
  await input.press('Escape');
  assert.deepEqual(await sent('editRun'), [{ type: 'editRun', name: 'Run the checks', command: 'pytest -k door' }]);
  assert.equal(await card.count(), 0);
  assert.equal(await focused(), 'See or change the command of “Run the checks”', 'the keyboard is back on the arrow');
  // Closed with its own arrow, or by the keyboard moving on past it, the card keeps them too.
  await arrow.click();
  await input.fill('pytest -k cat');
  await arrow.click();
  assert.equal(await card.count(), 0);
  assert.deepEqual((await sent('editRun')).at(-1), { type: 'editRun', name: 'Run the checks', command: 'pytest -k cat' });
  await arrow.click();
  await input.fill('pytest -k dog');
  for (let i = 0; i < 6 && (await card.count()); i++) await page.keyboard.press('Tab');
  assert.equal(await card.count(), 0);
  assert.deepEqual((await sent('editRun')).at(-1), { type: 'editRun', name: 'Run the checks', command: 'pytest -k dog' });
  // The extension keeps the change: the button runs it from then on, and the original can be had back.
  await push({ runs: buttons({ 'Run the checks': { command: 'pytest -k door' } }) });
  await page.waitForFunction(() => [...document.querySelectorAll('#runs > .run > .go')].find((b) => b.getAttribute('aria-label') === 'Run “Run the checks”')?.title === 'Runs: pytest -k door');
  await arrow.click();
  assert.equal(await input.inputValue(), 'pytest -k door');
  await card.getByRole('button', { name: 'Back to the original' }).click();
  assert.deepEqual(await sent('resetRun'), [{ type: 'resetRun', name: 'Run the checks' }]);
  assert.equal(await input.inputValue(), 'pytest');
  // Pressing the button with its card open runs the words in the card.
  await input.fill('pytest -q');
  await page.getByRole('button', { name: 'Run “Run the checks”' }).click();
  assert.deepEqual((await sent('run')).at(-1), { type: 'run', name: 'Run the checks', command: 'pytest -q' });
  assert.equal(await card.count(), 0);
  assert.equal((await sent('editRun')).length, 3, 'what was run is not kept a second time');

  // Running something else puts it back in the list, with the mark of how it went.
  await push({ runs: buttons({ 'Run the checks': { state: 'failed', code: 1 } }) });
  await page.getByRole('button', { name: 'Run “Start the pet door”' }).click();
  assert.deepEqual(await onMap(), ['Start the pet door', 'Show the door page']);
  await more.click();
  await list.getByRole('button', { name: 'Run “Run the checks”, stopped with a problem last time' }).waitFor();
  // One from the list that is still running stays on the map, whatever else is run, until it ends.
  await list.getByRole('button', { name: 'Run “Get what it needs”' }).click();
  assert.deepEqual((await sent('run')).at(-1), { type: 'run', name: 'Get what it needs' });
  await push({ runs: buttons({ 'Get what it needs': { state: 'running' } }) });
  await page.getByRole('button', { name: 'Run “Start the pet door”' }).click();
  assert.deepEqual(await onMap(), ['Start the pet door', 'Show the door page', 'Get what it needs']);
  await push({ runs: buttons({ 'Get what it needs': { state: 'done' } }) });
  await page.waitForFunction(() => document.querySelectorAll('#runs > .run:not(.rest)').length === 2);
  await more.click();
  await list.getByRole('button', { name: 'Run “Get what it needs”, ran without a problem last time' }).waitFor();

  // The pencil beside one shows its command in a card, in the list's place, to read or change it first.
  await list.getByRole('button', { name: 'See or change the command of “Get what it needs”' }).click();
  assert.equal(await list.count(), 0);
  assert.match(await card.innerText(), /Installs what the door needs, once\./);
  assert.equal(await input.inputValue(), 'pip install -r requirements.txt');
  // Escape closes it, keeps the changed words, and gives the keyboard back to More.
  await input.fill('pip install --user -r requirements.txt');
  await input.press('Escape');
  assert.deepEqual((await sent('editRun')).at(-1), { type: 'editRun', name: 'Get what it needs', command: 'pip install --user -r requirements.txt' });
  assert.equal(await card.count(), 0);
  assert.equal(await focused(), 'More ways to run it (2)');
  // Run from its card, it runs the words in it, and stands on the map.
  await page.keyboard.press('Enter');
  await list.waitFor();
  await list.getByRole('button', { name: 'See or change the command of “Get what it needs”' }).click();
  await input.fill('pip install -q -r requirements.txt');
  await input.press('Enter');
  assert.deepEqual((await sent('run')).at(-1), { type: 'run', name: 'Get what it needs', command: 'pip install -q -r requirements.txt' });
  assert.equal(await card.count(), 0);
  assert.deepEqual(await onMap(), ['Start the pet door', 'Show the door page', 'Get what it needs']);
  assert.equal(await focused(), 'Run “Get what it needs”, ran without a problem last time');
  // Escape in the list closes it and nothing else.
  await page.getByRole('button', { name: 'More ways to run it (1)' }).click();
  await list.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await list.count(), 0);
  assert.equal(await focused(), 'More ways to run it (1)');

  // In a narrow window the buttons wrap, and an open card or list stays inside the map, under all of them.
  await page.setViewportSize({ width: 500, height: 700 });
  await page.waitForTimeout(400);
  const stage = await page.locator('#stage').boundingBox();
  const boxes = await bar.locator('#runs > .run').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  for (const b of boxes) assert.ok(b.left >= stage.x && b.right <= stage.x + stage.width, 'each button is inside the map');
  await page.getByRole('button', { name: 'See or change the command of “Show the door page”' }).click();
  const placed = await card.boundingBox();
  assert.ok(placed.x >= stage.x && placed.x + placed.width <= stage.x + stage.width, 'the card is inside the map');
  assert.ok(placed.y >= Math.max(...boxes.map((b) => b.bottom)), 'and hides none of the buttons');
  assert.match(await card.innerText(), /Runs in the folder web/);
  await page.waitForTimeout(200);
  await shot('22c-run-narrow');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More ways to run it (1)' }).click();
  const narrowList = await list.boundingBox();
  assert.ok(narrowList.x >= stage.x && narrowList.x + narrowList.width <= stage.x + stage.width, 'the list is inside the map');
  assert.ok(narrowList.y >= Math.max(...boxes.map((b) => b.bottom)), 'and hides none of the buttons');
  await page.keyboard.press('Escape');
  // When one run from the list takes the buttons onto a second row, the map is fitted again: no block lies under them.
  await page.setViewportSize({ width: 500, height: 520 });
  await page.getByRole('button', { name: /^Run “Start the pet door”/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('#runs > .run:not(.rest)').length === 2);
  await page.waitForTimeout(500);
  const oneRow = await bar.boundingBox();
  const under = async (box) => (await page.locator('.vc-node').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))).filter((top) => top < box.y + box.height);
  assert.deepEqual(await under(oneRow), [], 'no block under the run buttons on one row');
  await page.getByRole('button', { name: 'More ways to run it (2)' }).click();
  await list.getByRole('button', { name: /^Run “Get what it needs”/ }).click();
  await page.waitForFunction((h) => document.getElementById('runs').getBoundingClientRect().height > h + 10, oneRow.height);
  await page.waitForTimeout(500);
  assert.deepEqual(await under(await bar.boundingBox()), [], 'nor on two');
  await page.close();

  // A list that marks none as the main one stands behind one button, and the agent is offered the choice.
  const unmarked = normalizeGraph({ ...example, run: graph.run.map(({ main, ...r }) => r) }).graph;
  await open({ ...base, graph: unmarked, drift: {}, unmapped: [], runs: buttons({}, unmarked.run), places: { camera: { path: 'src/camera.py', folder: false, files: 1 } } });
  const all = page.getByRole('button', { name: 'Ways to run it (4)' });
  await all.waitFor();
  assert.equal(await all.innerText(), 'Ways to run it');
  assert.equal(await page.locator('#runs > .run:not(.rest)').count(), 0);
  await page.locator('#next').getByRole('button', { name: 'Pick the main way to run it' }).waitFor();
  await page.waitForTimeout(300);
  await shot('22e-run-unmarked');
  await page.locator('#next').getByRole('button', { name: 'Pick the main way to run it' }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'run' });

  // A map with none has no bar, and leaves no room for one.
  await push({ runs: [] });
  await page.waitForFunction(() => !document.querySelector('#runs'));
  assert.equal(await page.evaluate(() => document.getElementById('stage').style.getPropertyValue('--runs')), '');
  // A map of code that does not say how it is run offers, with one press, to have the agent add the buttons.
  await push({ graph: base.graph, places: { camera: { path: 'src/camera.py', folder: false, files: 1 } } });
  await page.locator('#next').getByRole('button', { name: 'Add ways to run it' }).click();
  assert.deepEqual((await sent('runAgent')).at(-1), { type: 'runAgent', task: 'run' });
});
