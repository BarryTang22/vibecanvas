// The run buttons above the map. Each one runs a command of the project in a terminal of its own,
// as a VS Code task, so the canvas can tell whether it is still running, finished or ended with a
// problem, and can stop it. The user's own changes to a command are kept for this project.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { RUN_LENGTH } from '../shared/model.ts';
import type { RunButton, RunCommand, RunState } from '../shared/model.ts';

/** The kind of task a run button starts, as package.json declares it. */
export const RUN_TASK = 'vibecanvas';
/** Where the user's changes to commands are kept, in VS Code's storage for this project. */
const EDITS = 'vibecanvas.runEdits';
/** What a program gives back when it is stopped from outside, by Ctrl+C or by being asked to end: a stop, not a problem. */
const STOPPED = new Set([130, 143]);

/** The user's change to a command, and the command as the map had it then. */
interface Edit {
  command: string;
  base: string;
}

interface Live {
  state: RunState;
  code?: number;
  /** The run as VS Code knows it, once it has started. */
  execution?: vscode.TaskExecution;
  /** Set when the user asked for it to stop, so how it ends counts as a stop. */
  stopping?: boolean;
}

export class Runs implements vscode.Disposable {
  private live = new Map<string, Live>();
  private subs: vscode.Disposable[];
  private readonly root: string;
  private readonly memento: vscode.Memento;
  private readonly changed: () => void;

  constructor(root: string, memento: vscode.Memento, changed: () => void) {
    this.root = root;
    this.memento = memento;
    this.changed = changed;
    this.subs = [
      vscode.tasks.onDidEndTaskProcess((e) => this.ended(e.execution, e.exitCode)),
      // A task can end without a program that ended, as when it could not start at all.
      vscode.tasks.onDidEndTask((e) => {
        const live = this.find(e.execution);
        if (live?.execution === e.execution) this.ended(e.execution, undefined);
      }),
    ];
  }

  dispose() {
    for (const d of this.subs) d.dispose();
  }

  private edits(): Record<string, Edit> {
    const kept = this.memento.get<Record<string, Edit>>(EDITS);
    return kept && typeof kept === 'object' ? kept : {};
  }

  /** The buttons as the canvas shows them: the user's change to each command, when it was made to the command the map still has. */
  buttons(list: RunCommand[] | undefined): RunButton[] {
    const edits = this.edits();
    return (list ?? []).map((r) => {
      const edit = edits[r.name];
      const live = this.live.get(r.name);
      return {
        ...r,
        command: edit && edit.base === r.command && typeof edit.command === 'string' ? edit.command : r.command,
        original: r.command,
        state: live?.state ?? 'idle',
        ...(live?.code !== undefined ? { code: live.code } : {}),
      };
    });
  }

  /**
   * Forgets the changes made to commands the map no longer has, or has rewritten since: the agent
   * knows the project as it is now, and an old change may no longer fit it. A map that does not
   * list any ways to run it leaves the changes as they are, as while it is being written.
   */
  async prune(list: RunCommand[] | undefined) {
    if (!list) return;
    const edits = this.edits();
    const keep = Object.fromEntries(Object.entries(edits).filter(([name, e]) => list.some((r) => r.name === name && r.command === e?.base)));
    if (Object.keys(keep).length !== Object.keys(edits).length) await this.memento.update(EDITS, keep);
  }

  /** Keeps the user's own words for a command; words that are the map's again, or none, put it back to the map's. */
  async edit(r: RunCommand, command: string) {
    const words = command.replace(/[\r\n\t]+/g, ' ').trim();
    // The box takes no more than this: longer words do not come from it, and are not kept.
    if (words.length > RUN_LENGTH) return;
    const edits = { ...this.edits() };
    if (!words || words === r.command) delete edits[r.name];
    else edits[r.name] = { command: words, base: r.command };
    await this.memento.update(EDITS, edits);
    this.changed();
  }

  /** Runs a button's command in its own terminal, in the place of its last run, which is stopped first if it is still going. */
  async run(r: RunCommand, command: string) {
    const name = r.name;
    if (this.live.get(name)?.state === 'running') await this.stop(name, true);
    const cwd = r.folder ? path.join(this.root, r.folder) : this.root;
    if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      vscode.window.showWarningMessage(`VibeCanvas: “${name}” runs in the folder ${r.folder}, which is not in the project.`);
      return;
    }
    const scope = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(this.root)) ?? vscode.TaskScope.Workspace;
    const task = new vscode.Task({ type: RUN_TASK, name }, scope, name, 'VibeCanvas', new vscode.ShellExecution(command, { cwd }));
    // Its terminal shows, without taking the keyboard from the canvas; a run again clears what the last one wrote.
    task.presentationOptions = {
      reveal: vscode.TaskRevealKind.Always,
      focus: false,
      panel: vscode.TaskPanelKind.Dedicated,
      clear: true,
      echo: true,
      showReuseMessage: false,
    };
    const live: Live = { state: 'running' };
    this.live.set(name, live);
    this.changed();
    try {
      const execution = await vscode.tasks.executeTask(task);
      live.execution = execution;
      // Stopped before VS Code had started it.
      if (live.stopping && live.state === 'running') execution.terminate();
    } catch (err) {
      if (this.live.get(name) === live) this.live.set(name, { state: 'failed' });
      this.changed();
      vscode.window.showWarningMessage(`VibeCanvas could not run “${name}”: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Stops a run. With `wait`, it returns once the run has ended, or after a few seconds. */
  async stop(name: string, wait = false) {
    const live = this.live.get(name);
    if (!live || live.state !== 'running') return;
    live.stopping = true;
    const going = vscode.tasks.taskExecutions.filter((t) => this.isOurs(t, name));
    for (const t of going) t.terminate();
    // Nothing of it is running any more as far as VS Code knows: it has stopped.
    if (!going.length && live.execution) {
      this.live.set(name, { state: 'idle' });
      this.changed();
      return;
    }
    if (!wait) return;
    const end = Date.now() + 4000;
    while (this.live.get(name) === live && live.state === 'running' && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  }

  /** How a run ended: no problem, a problem with the number it gave back, or a stop. */
  private ended(t: vscode.TaskExecution, code: number | undefined) {
    const live = this.find(t);
    if (!live || live.state !== 'running') return;
    // A run is matched to the one VS Code reports once it is known; before that, by its button.
    if (live.execution && live.execution !== t) return;
    const stopped = live.stopping || code === undefined || STOPPED.has(code);
    live.state = stopped ? 'idle' : code === 0 ? 'done' : 'failed';
    if (live.state === 'failed') live.code = code;
    this.changed();
  }

  private find(t: vscode.TaskExecution): Live | undefined {
    return this.isOurs(t) ? this.live.get(String(t.task.definition.name)) : undefined;
  }

  private isOurs(t: vscode.TaskExecution, name?: string): boolean {
    const d = t.task.definition;
    return d.type === RUN_TASK && (name === undefined || d.name === name);
  }

  /** The state of one button, for tests. */
  state(name: string): { state: RunState; code?: number } | undefined {
    const live = this.live.get(name);
    return live && { state: live.state, ...(live.code !== undefined ? { code: live.code } : {}) };
  }
}
