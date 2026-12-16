'use strict';
// The part of codex.mjs that runs inside VS Code: it gives Codex tasks in the background and in a terminal, as the canvas does.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const pkg = require('../../package.json');

const { program, home, asked, said, out, outside, picks, kinds } = JSON.parse(process.env.VIBECANVAS_CODEX_TRIAL);
const say = (line) => fs.appendFileSync(said, line + '\n');
async function until(what, check, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out waiting for: ' + what);
}

exports.run = async function run() {
  try {
    const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const c = (await vscode.extensions.getExtension(`${pkg.publisher}.${pkg.name}`).activate()).getController();
    await c.ready;
    await vscode.commands.executeCommand('vibecanvas.createExample');
    await vscode.workspace.getConfiguration('vibecanvas').update('codexPath', program, vscode.ConfigurationTarget.Global);
    const set = (key, value) => c.onMessage({ type: 'setSetting', key, value });
    await set('agent', 'codex');
    await until('Codex to say which models it has', () => c.snapshot().agent === 'codex' && c.snapshot().codexModels);
    assert.ok(c.snapshot().codexModels.length, 'Codex has models to pick from');
    /** Everything the service was asked since the last time. Codex also asks for a title for a conversation: that is not a task. */
    let seen = 0;
    const requests = () => fs.readFileSync(asked, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((r) => /^(This project uses VibeCanvas|Before the task|You sort coding tasks|VibeCanvas: |Say it again)/.test(r.words));
    const since = () => {
      const all = requests();
      const part = all.slice(seen);
      seen = all.length;
      return part;
    };
    const open = () => vscode.window.terminals.filter((t) => t.name.startsWith('VibeCanvas'));
    const close = async () => {
      for (const t of open()) t.dispose();
      await until('the terminal to close', () => !open().length && !c.snapshot().agentRunning);
    };
    const who = (r) => `${r.model}, ${r.effort}`;
    const SHUT = 'workspace-write, never asks';

    // ---- in the background ----
    // The map was written a while ago, so what a task changes from here on is newer than it.
    const aWhileAgo = new Date(Date.now() - 600e3);
    fs.utimesSync(path.join(root, '.vibecanvas', 'graph.json'), aWhileAgo, aWhileAgo);
    /** Runs one task to its end. */
    const task = async (text) => {
      c.agents.dismiss();
      await c.onMessage({ type: 'runAgent', task: 'build', text });
      await until(`“${text}” to finish`, () => c.snapshot().activity && !c.snapshot().activity.running);
      const card = c.snapshot().activity;
      const got = since();
      say(`  ${text}: ${card.error || card.reply} [${card.steps.join(' | ')}] ${(card.tookMs / 1000).toFixed(1)} s; asked for ${got.map(who).join('; ')}`);
      return { card, got };
    };
    await set('codexEffort', 'high');
    const weekly = await task('Add a weekly total');
    assert.deepStrictEqual([weekly.card.error, weekly.card.reply], ['', 'There is a **weekly total** now.']);
    // Sized up by the quickest model, done by the strongest, and sent back to the map it had left behind, in the same conversation.
    assert.deepStrictEqual(weekly.got.map(who), [`${kinds.fast}, low`, `${kinds.best}, high`, `${kinds.best}, high`]);
    assert.ok(weekly.got[2].earlier.includes('Add a weekly total'));
    assert.deepStrictEqual(weekly.got.map((r) => r.may), ['read-only, never asks', SHUT, SHUT]);
    assert.deepStrictEqual(weekly.card.steps.slice(0, 4), ['Read README.md', 'Looked through the project', 'Wrote weekly.py', 'Command: python3 weekly.py']);
    assert.deepStrictEqual(weekly.card.steps.slice(-2), ['Went back to bring the map up to date', 'Command: touch .vibecanvas/graph.json']);
    assert.strictEqual(fs.readFileSync(path.join(root, 'weekly.py'), 'utf8'), 'print("7 visits")\n');
    // It could not write outside the folder, reach the internet, or start a tool of the user's or the project's, though the settings allow all three.
    assert.strictEqual(fs.existsSync(outside), false, 'it wrote outside the project');
    assert.strictEqual(fs.readFileSync(out, 'utf8'), '');
    assert.deepStrictEqual(open(), [], 'no terminal was opened');

    // The next one carries on that conversation when it goes to the same model, at whatever effort is picked by then.
    await set('codexModel', kinds.best);
    await set('codexEffort', 'persistent');
    const monthly = await task('Add a monthly total');
    assert.deepStrictEqual(monthly.got.map(who), [`${kinds.best}, persistent`]);
    assert.ok(monthly.got[0].earlier.includes('Add a weekly total'), 'it remembers the first task');
    await set('codexEffort', 'low');
    // Another model is told in short what was said; back with the first, so is that one.
    await set('codexModel', kinds.balanced);
    const other = await task('Add a yearly total');
    assert.deepStrictEqual(other.got.map(who), [`${kinds.balanced}, low`]);
    assert.ok(!other.got[0].earlier.includes('weekly total') && /^Before the task[\s\S]*Add a weekly total[\s\S]*There is a \*\*weekly total\*\* now/.test(other.got[0].words));

    // Stopped: at once, and with nothing left running.
    c.agents.dismiss();
    await c.onMessage({ type: 'runAgent', task: 'build', text: 'Add it all up and take your time' });
    await until('the long task to be under way', () => c.snapshot().activity.steps.includes('Command: sleep 45'));
    const group = c.agents.job.child.pid;
    const at = Date.now();
    await c.onMessage({ type: 'stopAgent' });
    await until('it to stop', () => !c.snapshot().activity.running);
    say(`  stopped after ${Date.now() - at} ms: ${c.snapshot().activity.error}`);
    assert.strictEqual(c.snapshot().activity.error, 'Stopped.');
    assert.throws(() => process.kill(-group, 0), 'something it started is still running');
    since();

    // Carried on in a terminal: the same conversation, with all that was said in it.
    const again = await task('Add one more');
    assert.ok(again.got[0].earlier.includes('Add a yearly total'), 'a task that was stopped does not end the conversation');
    await c.onMessage({ type: 'continueInTerminal' });
    await until('the conversation to open', () => open().length === 1);
    await new Promise((r) => setTimeout(r, 4000));
    open()[0].sendText('Say it again', false);
    await new Promise((r) => setTimeout(r, 400));
    open()[0].sendText('\r', false);
    await until('it to be asked in the terminal', () => requests().length > seen);
    const [there] = since();
    say(`  carried on in terminal "${open()[0].name}": asked for ${who(there)}; there it ${there.may}`);
    assert.ok(there.earlier.includes('Add a yearly total') && there.earlier.includes('Add one more'));
    assert.strictEqual(who(there), `${kinds.balanced}, low`);
    assert.strictEqual(there.may, 'workspace-write, asks', 'in a terminal it can ask for more');
    // Back in this chat from another, with that terminal still open: the conversation is there, and nowhere else until it is closed.
    const chat = c.agents.chat.chat;
    await c.onMessage({ type: 'newChat' });
    await c.onMessage({ type: 'openChat', chat });
    const elsewhere = await task('Add it here');
    assert.match(elsewhere.card.error, /^Codex still has this conversation open in a terminal or another window\. Close it there/);
    assert.strictEqual(elsewhere.got.length, 0);
    const pid = await open()[0].processId;
    await close();
    // Codex takes a moment to put the conversation away (a quarter of a second, when this was written).
    await until('Codex to have ended', () => {
      try {
        return !process.kill(pid, 0);
      } catch {
        return true;
      }
    });
    const back = await task('Add it here now');
    assert.ok(back.card.error === '' && back.got[0].earlier.includes('Say it again'), 'what was said in the terminal is remembered');
    assert.strictEqual(back.got[0].may, SHUT, 'and back in the background it is shut in again');

    // With its conversations gone from this computer it starts another, and is told in short what was said.
    fs.rmSync(path.join(home, 'sessions'), { recursive: true });
    for (const name of fs.readdirSync(home)) if (/^state.*\.sqlite/.test(name)) fs.rmSync(path.join(home, name));
    const lost = await task('Add another');
    assert.deepStrictEqual([lost.card.error, lost.card.steps[0]], ['', 'Started a new conversation: the earlier one could not be carried on']);
    assert.match(lost.got[0].words, /^Before the task[\s\S]*Add one more/);
    assert.strictEqual(fs.readFileSync(out, 'utf8').includes('reached'), false);
    // Archived in Codex by its user, it is out of reach too.
    const put = c.agents.kept.held.get(`codex:${kinds.balanced}`).id;
    execFileSync(program, ['archive', put], { stdio: 'ignore' });
    const archived = await task('Add a last one');
    assert.deepStrictEqual([archived.card.error, archived.card.steps[0]], ['', 'Started a new conversation: the earlier one could not be carried on']);

    // ---- in a terminal, with whatever is picked ----
    await set('runAgentIn', 'terminal');
    for (const { model, effort, want } of picks) {
      await set('codexModel', model);
      await set('codexEffort', effort);
      await c.onMessage({ type: 'runAgent', task: 'build', text: 'Say hello' });
      await until(`the service to be asked, with ${model} and ${effort} picked`, () => requests().length > seen);
      const [{ words, earlier, may, ...got }] = since();
      say(`  ${model}, ${effort}: terminal "${open().map((t) => t.name).join('", "')}", asked for ${got.model}, ${got.effort}`);
      assert.ok(words.includes('Say hello'), 'the request arrives whole');
      assert.deepStrictEqual(got, want);
      assert.strictEqual(may, 'danger-full-access, never asks', 'a terminal goes by the settings of its user');
      await close();
    }
  } catch (err) {
    say(String(err && err.stack ? err.stack : err));
    throw err;
  }
};
