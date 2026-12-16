'use strict';
// The part of codex.mjs that runs inside VS Code: it picks each model and effort as the canvas does and starts a task.
const assert = require('assert');
const fs = require('fs');
const vscode = require('vscode');
const pkg = require('../../package.json');

const { program, asked, said, picks } = JSON.parse(process.env.VIBECANVAS_CODEX_TRIAL);
const say = (line) => fs.appendFileSync(said, line + '\n');
async function until(what, check, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out waiting for: ' + what);
}

exports.run = async function run() {
  try {
    const c = (await vscode.extensions.getExtension(`${pkg.publisher}.${pkg.name}`).activate()).getController();
    await c.ready;
    await vscode.commands.executeCommand('vibecanvas.createExample');
    await vscode.workspace.getConfiguration('vibecanvas').update('codexPath', program, vscode.ConfigurationTarget.Global);
    await c.onMessage({ type: 'setSetting', key: 'agent', value: 'codex' });
    await until('Codex to say which models it has', () => c.snapshot().agent === 'codex' && c.snapshot().codexModels);
    assert.ok(c.snapshot().codexModels.length, 'Codex has models to pick from');
    // Codex also asks for a title for the conversation; the task itself starts with the canvas's own words.
    const tasks = () => fs.readFileSync(asked, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.words.startsWith('This project uses VibeCanvas'));
    const open = () => vscode.window.terminals.filter((t) => t.name.startsWith('VibeCanvas'));
    for (const { model, effort, want } of picks) {
      await c.onMessage({ type: 'setSetting', key: 'codexModel', value: model });
      await c.onMessage({ type: 'setSetting', key: 'codexEffort', value: effort });
      const before = tasks().length;
      await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add a weekly total' });
      await until(`the service to be asked, with ${model} and ${effort} picked`, () => tasks().length > before);
      const { words, ...got } = tasks()[before];
      say(`  ${model}, ${effort}: terminal "${open().map((t) => t.name).join('", "')}", asked for ${got.model}, ${got.effort}`);
      assert.ok(words.includes('Add a weekly total'), 'the request arrives whole');
      assert.deepStrictEqual(got, want);
      for (const t of open()) t.dispose();
      await until('its terminal to close', () => !open().length && !c.snapshot().agentRunning);
    }
  } catch (err) {
    say(String(err && err.stack ? err.stack : err));
    throw err;
  }
};
