import * as vscode from 'vscode';
import * as path from 'node:path';
import { promises as fsp } from 'node:fs';
import type { Dir, Dirent } from 'node:fs';
import * as M from '../shared/model.ts';
import * as P from '../shared/proof.ts';
import * as T from '../shared/trace.ts';
import { sharePage, sharedState } from '../shared/share.ts';
import type { AgentId, AgentSettings, AgentTask, CanvasState, SettingKey, Drift, Graph, Item, Layout, WebviewMessage } from '../shared/model.ts';
import { AgentRunner } from './agents.ts';
import type { How, Tier } from './agents.ts';
import * as agentGuide from './agentGuide.ts';
import * as example from './example.ts';
import * as leftovers from './leftovers.ts';
import { Snapshots } from './snapshots.ts';
import { Runs } from './runs.ts';
import type { FileChange } from './snapshots.ts';

const DIR = '.vibecanvas';
/** A model name, or nothing at all. */
const OPTIONAL_MODEL = new RegExp(`^(${M.MODEL_NAME.source.slice(1, -1)})?$`);
const SKIP_DIRS = M.SKIP_DIRS;
/** VS Code's commands that put the keyboard in a pane, by the pane's column. */
const FOCUS_PANE = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'].map((n) => `workbench.action.focus${n}EditorGroup`);
const isCanvasTab = (tab: vscode.Tab | undefined) => tab?.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('vibecanvas.canvas');
/** The canvas keeps track of this many source files and no more; a project beyond that is told so. */
const MAX_FILES = 60000;
/** And it reads no more than this many names of files and folders in one look, so that heaps of data cannot make a look slow. */
const MAX_ENTRIES = 500_000;
/** How many of the files that were out of step before a task, and still are, are kept track of after it. */
const BEHIND_KEPT = 1000;
/** What the canvas keeps in VS Code's storage for the workspace about how far the map is in step: see `InStep`. */
const IN_STEP = 'vibecanvas.inStep';
/**
 * The canvas's own working files in .vibecanvas/, which have no place in the project's history. The map
 * itself (graph.json, the inside/ folder, layout.json, and a plan waiting for a yes) is not among them: it
 * can be kept with the project.
 */
const IGNORED = `# VibeCanvas's working files, kept out of git. The map itself (graph.json, inside/, layout.json and
# proposal.json) is not listed here, so it can be kept with the project.
.gitignore
AGENT_GUIDE.md
EXAMPLE_GUIDE.md
check-map.sh
pending.json
feedback.md
checks.json
example.json
example/
`;
/** How many of the files no block covers are sent to the canvas by name; the rest are only counted. */
const UNMAPPED_SHOWN = 200;
// A file counts as changed when it was written this long after the map was.
const DRIFT_SLACK_MS = 2000;
/** A file the map points to is read to look its quote up, unless it is larger than this. */
const PROOF_MAX_BYTES = 2_000_000;

/** The source files of the project and when each was last written, and its folders. */
interface FileIndex {
  /** Source files by their path from the project root, with "/" between folders. */
  mtime: Map<string, number>;
  /** Every folder that was looked into. The project itself is "". */
  folders: Set<string>;
  /** One file that is not code from each folder that has one, so that a folder with no code in it is still known for a folder. */
  others: string[];
  /** True when the project has more than the canvas looks through. */
  capped: boolean;
}

/**
 * How far the map is in step with the code, as the canvas worked it out after its last task in the
 * background. A map written since by anyone else counts as in step as of that writing.
 */
interface InStep {
  /** When the map's newest file was written, as of this record. */
  map: number;
  /** Source files written after this are not accounted for on the map. */
  upTo: number;
  /** Nor are these older ones, as long as they are as they were then: each with the time it was written. */
  files: Record<string, number>;
}

/** What the canvas notes about a task it gave to the agent in the background, for when it ends. */
interface Task {
  /** Update map and the first map bring the whole map in step; a build accounts for what it changes; the rest leave it as it was. */
  kind: 'sync' | 'build' | 'other';
  startedAt: number;
  /** When the map was last written as the task began. */
  mapTime: number;
}

let controller: CanvasController | null = null;

export function activate(context: vscode.ExtensionContext) {
  const folder = vscode.workspace.workspaceFolders?.[0];

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.text = '$(type-hierarchy-sub) Canvas';
  status.tooltip = 'Open the VibeCanvas architecture map';
  status.command = 'vibecanvas.open';
  status.show();
  context.subscriptions.push(status);

  if (folder) {
    controller = new CanvasController(context, folder.uri.fsPath);
    context.subscriptions.push(controller);
  }

  const withFolder = (fn: (c: CanvasController) => unknown) => () => {
    if (!controller) {
      vscode.window.showWarningMessage('VibeCanvas needs an open folder. Open your project folder first.');
      return undefined;
    }
    return fn(controller);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('vibecanvas.open', withFolder((c) => c.open())),
    vscode.commands.registerCommand('vibecanvas.createExample', withFolder((c) => c.createExample())),
    vscode.commands.registerCommand('vibecanvas.share', withFolder((c) => c.share().then(() => undefined))),
    vscode.commands.registerCommand('vibecanvas.agentSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`)
    ),
    vscode.commands.registerCommand('vibecanvas.mapProject', withFolder((c) => c.open().then(() => c.runAgent('map')))),
    vscode.window.registerWebviewPanelSerializer('vibecanvas.canvas', {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel) {
        if (controller && !controller.panel) controller.attach(panel);
        else panel.dispose();
      },
    })
  );

  // The activity bar icon is the one-click way in: showing its view opens the canvas.
  const home = vscode.window.createTreeView('vibecanvas.home', {
    treeDataProvider: { getTreeItem: (item: vscode.TreeItem) => item, getChildren: () => [] },
  });
  const started = Date.now();
  home.onDidChangeVisibility((e) => {
    // Right after startup VS Code is still restoring the previous session's canvas itself.
    if (e.visible && controller && Date.now() - started > 1500) controller.open();
  });
  context.subscriptions.push(home);

  // Returned for the integration tests.
  return { getController: () => controller };
}

/** VS Code waits a few seconds for this before the window is gone. */
export function deactivate() {
  return controller?.close();
}

/** What has to be known before pressing Undo: which of the changes it cannot take back, and why. */
function whatUndoLeaves(apart: FileChange[], partial: boolean): string {
  const lost = apart.filter((f) => f.how === 'D');
  const stay = apart.length - lost.length;
  return [
    stay === 1 && ' 1 changed file stays as it is: it is too large to keep a copy of.',
    stay > 1 && ` ${stay} changed files stay as they are: they are too large to keep a copy of.`,
    lost.length === 1 && ` ${lost[0].path} was deleted and cannot be brought back: it was too large to keep a copy of.`,
    lost.length > 1 && ` ${lost.length} deleted files cannot be brought back: they were too large to keep a copy of.`,
    partial && ' Very large sets of files, such as data, stay as they are.',
  ]
    .filter(Boolean)
    .join('');
}

export class CanvasController implements vscode.Disposable {
  readonly dir: string;
  panel: vscode.WebviewPanel | null = null;
  graph: Graph = { title: 'Untitled system', about: '', nodes: [], edges: [] };
  hasGraph = false;
  problems: string[] = [];
  error: string | null = null;
  items: Item[] = [];
  layout: Layout = {};
  drift: Drift = {};
  unmapped: string[] = [];
  unmappedCount = 0;
  /** Where each block's code lives, and how many source files it covers. */
  places: Record<string, M.Place> = {};
  /** What was found at each place in the code the map points to, as of the last look through the project. */
  proof: M.ProofReport = { blocks: {}, edges: {} };
  /** The block whose inside the agent has been asked to draw, until it is done. */
  drawing: string | null = null;
  awaitingAgent = false;
  /** True once the extension is shutting down: nothing in VS Code's window is touched from then on. */
  private closing = false;
  sourceCount = 0;
  readonly agents: AgentRunner;
  /** The run buttons above the map: what each one's last run did, and the user's own changes to their commands. */
  readonly runs: Runs;
  /** The start, which happens once the canvas is first wanted: the chat is read, and the agents are looked for. */
  private started: Promise<void> | null = null;
  /** What is done when the window opens, canvas or not. */
  private readonly arrived: Promise<void>;
  private disposables: vscode.Disposable[] = [];
  private timers: Record<string, NodeJS.Timeout> = {};

  private readonly context: vscode.ExtensionContext;
  readonly root: string;
  private readonly snaps: Snapshots;
  private proposal: M.Proposal | null = null;
  private checks: M.Checks | null = null;
  /** When checks.json was written; a block whose code changed after this is no longer vouched for. */
  private checksTime = 0;
  /** One real example followed through the system, as the agent last wrote it down. */
  private trace: M.Trace | null = null;
  /** When example.json was written; code it passes through that changed after this makes it an old example. */
  private traceTime = 0;
  /** The pictures of that example the canvas may show: where each one is, and when it was last written. */
  private pictures = new Map<string, { abs: string; time: number }>();
  /** Which map file each block is written in: graph.json, or the file for the inside of the block around it. */
  private where: Record<string, string> = {};
  /** The project's source files, as last counted. */
  private sources: string[] = [];
  /** The source files that changed since the map was last in step, as of the last look, and when each was written. */
  private behind = new Map<string, number>();
  /** True when the project may have changed while the canvas was not on screen: it is looked through again once it is. */
  private missed = true;
  /** Watches the project's files while the canvas is open. With it closed nothing is looked at. */
  private codeWatcher: vscode.Disposable | null = null;
  /** The task in the background, until what it did to the map has been settled. */
  private task: Task | null = null;
  /** That settling, once the task has ended. */
  private settled: Promise<void> = Promise.resolve();
  private watchLimit = 0;
  /** How long the last look through the project's files took, and which look is the newest. */
  private scanMs = 0;
  private scanRun = 0;
  /** What was last shown in the file list and when, and the showing still under way. */
  private shown = { path: '', at: 0 };
  private showing: Promise<void> = Promise.resolve();
  private showTurn = 0;
  /** The pane the canvas keeps to itself, so that code opens beside the map: its column, and whether it outlives the canvas. */
  private pane: { column: number; stays: boolean } | null = null;
  private paneWork: Promise<void> = Promise.resolve();
  /** A file the canvas itself is opening: not a reason to move the map. */
  private ownOpen: string | null = null;
  /** What the canvas was last told about a file opened in VS Code. */
  lastOpened: M.FileOpened | null = null;
  /** Layers drawn on request since the last restore point was saved. Undoing that task leaves them be. */
  private drawnSince = new Set<string>();
  /**
   * The agent's last task that could change code, and the snapshot taken just before it. Undo takes
   * back `files`; what else changed is in `apart` and, unseen, in the sets of files that make it `partial`.
   */
  private change: { title: string; before: string; known: Set<string>; behind: string[]; files: FileChange[]; apart: FileChange[]; partial: boolean; blocks: string[]; undone: boolean } | null = null;
  /** How long the last look at what that task changed took. */
  private changeMs = 0;

  constructor(context: vscode.ExtensionContext, root: string) {
    this.context = context;
    this.root = root;
    this.dir = path.join(root, DIR);

    // Two levels: the map's own files, and the layers of a large map in the folder beside them.
    const mapWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, DIR + '/**'));
    const onMap = (uri: vscode.Uri) => {
      if (path.basename(uri.fsPath) === 'layout.json') return;
      this.debounce('reload', 120, () => this.reload());
    };
    mapWatcher.onDidChange(onMap);
    mapWatcher.onDidCreate(onMap);
    mapWatcher.onDidDelete(onMap);

    this.snaps = new Snapshots(root, context.storageUri?.fsPath ?? null);
    let working = false;
    this.agents = new AgentRunner(root, () => {
      // When the agent finishes, work out what it changed, and how far the map is in step now.
      if (working && !this.agents.busy) {
        this.drawing = null;
        const task = this.task;
        this.task = null;
        this.settled = this.settle(task).catch((err) => console.error('[vibecanvas]', err));
        this.debounce('change', 50, () => this.refreshChange());
      }
      working = this.agents.busy;
      this.post();
      // The chat is kept outside the project folder, in VS Code's own storage for this workspace: it is the user's, not the project's.
    }, context.storageUri ? path.join(context.storageUri.fsPath, 'chat.json') : null);
    const onSettings = vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('vibecanvas')) return;
      this.agents.detect().then(() => {
        this.post();
        this.askModels();
      });
      this.keepPane();
    });
    // The map follows the code: opening a file takes the canvas to the block that file belongs to.
    const onEditor = vscode.window.onDidChangeActiveTextEditor((editor) => this.fileOpened(editor?.document.uri));
    const onTabs = vscode.window.tabGroups.onDidChangeTabs(() => this.keepPane());
    const onPanes = vscode.window.tabGroups.onDidChangeTabGroups(() => this.keepPane());
    this.runs = new Runs(root, context.workspaceState, () => this.post());
    this.disposables.push(mapWatcher, onSettings, onEditor, onTabs, onPanes, this.agents, this.runs);
    // Until the canvas is opened nothing of the project is read but this: whether it has a map, and the notes an older version left.
    this.arrived = this.arrive().catch((err) => console.error('[vibecanvas]', err));
    // What earlier windows left behind on the disk is cleared once this one is up and running.
    this.debounce('tidy', 3000, () => this.snaps.tidy());
  }

  /**
   * Settled the first time the canvas is wanted: the chat is read before any agent is looked for, and no
   * task can start until one is found, so none can start without it.
   */
  get ready(): Promise<void> {
    return (this.started ??= this.arrived.then(() => this.agents.load()).then(() => this.agents.detect()).then(() => this.reload()));
  }

  /**
   * What is done when the window opens, whether the canvas is used or not: the title bar learns whether
   * there is a map, and the notes that versions up to 0.2.6 left for Claude Code and Codex are taken out.
   */
  private async arrive() {
    void vscode.commands.executeCommand('setContext', 'vibecanvas.hasGraph', await this.exists(this.file('graph.json')));
    const changed = await leftovers.retire(this.root);
    if (!changed.length || this.closing) return;
    const named = changed.length === 1 ? changed[0] : `${changed.slice(0, -1).join(', ')} and ${changed[changed.length - 1]}`;
    vscode.window.showInformationMessage(
      `VibeCanvas: Claude Code and Codex now leave the map alone unless you ask on the canvas, so they spend no time on it while you work. Its notes were taken out of ${named}. An agent session that is already open keeps the old notes until you start it again.`
    );
  }

  /** Starts watching the project's files: the canvas is open. */
  private watchCode() {
    if (this.codeWatcher) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.root, '**/*'));
    const onCode = (uri: vscode.Uri) => {
      const rel = path.relative(this.root, uri.fsPath);
      if (rel.split(path.sep).some((part) => part.startsWith('.'))) return;
      // Out of sight, nothing is looked through: it is done once, when the canvas is on screen again.
      if (!this.panel?.visible) {
        this.missed = true;
        return;
      }
      // A large project takes longer to look through, so it is looked through less often.
      this.debounce('drift', Math.max(500, this.scanMs * 4), () => this.refreshDrift());
      if (this.change && !this.change.undone) this.debounce('change', Math.max(2000, this.changeMs * 4), () => this.refreshChange());
    };
    watcher.onDidChange(onCode);
    watcher.onDidCreate(onCode);
    watcher.onDidDelete(onCode);
    this.codeWatcher = watcher;
  }

  /** Looks through the project again when something may have changed while the canvas was out of sight, once it is on screen. */
  private async catchUp() {
    if (!this.missed || !this.panel?.visible || !this.started) return;
    this.missed = false;
    await this.ready;
    await this.refreshDrift();
    if (this.change && !this.change.undone) await this.refreshChange();
  }

  /** The window is closing: the restore point goes, as nobody can press Undo after this. */
  close(): Promise<void> {
    return this.snaps.close();
  }

  dispose() {
    this.closing = true;
    void this.close();
    for (const t of Object.values(this.timers)) clearTimeout(t);
    for (const d of this.disposables) d.dispose();
    this.codeWatcher?.dispose();
    this.panel?.dispose();
  }

  private debounce(key: string, ms: number, fn: () => Promise<void>) {
    clearTimeout(this.timers[key]);
    this.timers[key] = setTimeout(() => {
      fn().catch((err) => console.error('[vibecanvas]', err));
    }, ms);
  }

  private file(name: string): string {
    return path.join(this.dir, name);
  }

  private async readJson(name: string): Promise<unknown> {
    try {
      return JSON.parse(await fsp.readFile(this.file(name), 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
  }

  private async writeJson(name: string, value: unknown) {
    await fsp.mkdir(this.dir, { recursive: true });
    await fsp.writeFile(this.file(name), JSON.stringify(value, null, 2) + '\n');
  }

  private async exists(p: string): Promise<boolean> {
    try {
      await fsp.access(p);
      return true;
    } catch {
      return false;
    }
  }

  // ---- state -------------------------------------------------------------

  /** Reads the map and what goes with it. `look` looks through the project as well: by default when the canvas is on screen. */
  async reload(look = !!this.panel?.visible) {
    let raw: unknown;
    let layers: M.LayerFile[] = [];
    try {
      raw = await this.readJson('graph.json');
      if (raw !== undefined) layers = await this.readLayers();
      this.error = null;
    } catch (err) {
      // Keep showing the last good map while the agent is mid-write or wrote bad JSON.
      const file = (err as { mapFile?: string }).mapFile ?? 'graph.json';
      this.error = `${file} is not valid JSON (${(err as Error).message}). Showing the last version that loaded.`;
    }
    if (!this.error) {
      this.hasGraph = raw !== undefined;
      // A large map is kept in layers; put together, it reads like a map written as one file.
      const merged = M.mergeLayers(raw === undefined ? { nodes: [], edges: [] } : raw, layers);
      const result = M.normalizeGraph(merged.raw);
      this.graph = result.graph;
      this.where = merged.where;
      this.problems = raw === undefined ? [] : [...merged.problems, ...result.problems];
      await this.runs.prune(this.graph.run);
    }
    // In a terminal the canvas cannot see the agent finish; the inside arriving is the sign.
    if (this.drawing && !this.agents.busy && this.graph.nodes.some((n) => n.parent === this.drawing)) this.drawing = null;
    vscode.commands.executeCommand('setContext', 'vibecanvas.hasGraph', this.hasGraph);

    this.items = M.normalizeItems(await this.readJson('pending.json').catch(() => undefined));
    this.awaitingAgent = await this.exists(this.file('feedback.md'));
    if (!this.awaitingAgent && this.items.some((i) => i.state === 'sent')) {
      // The agent deleted feedback.md, which is how it says the requests are done.
      await this.saveItems(this.items.filter((i) => i.state !== 'sent'));
    }
    this.proposal = M.normalizeProposal(await this.readJson('proposal.json').catch(() => undefined), this.graph);
    this.layout = M.savedLayout(await this.readJson('layout.json').catch(() => undefined));
    this.checks = M.normalizeChecks(await this.readJson('checks.json').catch(() => undefined), this.graph);
    this.checksTime = await fsp.stat(this.file('checks.json')).then((s) => s.mtimeMs, () => 0);
    const trace = T.normalizeTrace(await this.readJson(T.TRACE_FILE).catch(() => undefined), this.graph);
    this.traceTime = await fsp.stat(this.file(T.TRACE_FILE)).then((s) => s.mtimeMs, () => 0);
    this.pictures = await this.findPictures(trace);
    this.trace = trace;

    if (look) {
      this.missed = false;
      await this.refreshDrift(false);
    } else this.missed = true;
    this.post();
  }

  /** Saves the list of what the user has asked for on the canvas. An empty list leaves no file behind. */
  private async saveItems(items: Item[]) {
    this.items = items;
    if (items.length) await this.writeJson('pending.json', { items });
    else await fsp.rm(this.file('pending.json'), { force: true });
  }

  /**
   * Which of an example's pictures the canvas may show. A picture counts only when it is an
   * ordinary file of a kind the canvas shows, small enough, and really inside the folder kept
   * for the example's pictures: a link that leads somewhere else is not followed.
   */
  private async findPictures(trace: M.Trace | null): Promise<Map<string, { abs: string; time: number }>> {
    const found = new Map<string, { abs: string; time: number }>();
    const home = await fsp.realpath(this.file(T.TRACE_DIR)).catch(() => null);
    // The folder itself must be a real folder of this project, not a link to somewhere else.
    const expected = await fsp.realpath(this.root).then((root) => path.join(root, path.relative(this.root, this.file(T.TRACE_DIR))), () => null);
    if (!home || home !== expected) return found;
    for (const rel of T.tracePictures(trace)) {
      const abs = this.resolveInRoot(rel);
      const real = abs && T.PICTURE.test(rel) ? await fsp.realpath(abs).catch(() => null) : null;
      if (!real || !T.PICTURE.test(real)) continue;
      const back = path.relative(home, real);
      if (!back || back.startsWith('..') || path.isAbsolute(back)) continue;
      const stat = await fsp.stat(real).catch(() => null);
      // The address handed to the canvas is the path as VS Code knows the project, which is what it
      // allows the canvas to load from; where the file really is has only been used to judge it.
      if (stat?.isFile() && stat.size > 0 && stat.size <= T.PICTURE_MAX_BYTES) found.set(rel, { abs: abs!, time: stat.mtimeMs });
    }
    return found;
  }

  /** The example as the canvas shows it: each picture that may be shown gets an address the canvas can load it from. */
  private shownTrace(): M.Trace | null {
    const trace = this.trace;
    const webview = this.panel?.webview;
    if (!trace) return null;
    return {
      ...trace,
      made: Math.round(this.traceTime),
      steps: trace.steps.map((step) => {
        const picture = step.shows?.image ? this.pictures.get(step.shows.image) : undefined;
        if (!step.shows || !picture || !webview) return step;
        // The time it was written is part of the address, so a picture that was made again is loaded again.
        const src = webview.asWebviewUri(vscode.Uri.file(picture.abs)).with({ query: 'v=' + Math.round(picture.time) }).toString();
        return { ...step, shows: { ...step.shows, src } };
      }),
    };
  }

  /** Resolves a project-relative path, refusing anything that points outside the project. */
  resolveInRoot(rel: string): string | null {
    const abs = path.resolve(this.root, rel);
    const back = path.relative(this.root, abs);
    if (back.startsWith('..') || path.isAbsolute(back)) return null;
    return abs;
  }

  /** The inside of each block that was drawn after the top level: one file per block. */
  private async readLayers(): Promise<M.LayerFile[]> {
    const dir = this.file(M.LAYER_DIR);
    const names = await fsp.readdir(dir).then((list) => list.filter((n) => n.toLowerCase().endsWith('.json')).sort(), () => [] as string[]);
    const layers: M.LayerFile[] = [];
    for (const name of names) {
      try {
        layers.push({ name, raw: JSON.parse(await fsp.readFile(path.join(dir, name), 'utf8')) });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw Object.assign(err as Error, { mapFile: `${M.LAYER_DIR}/${name}` });
      }
    }
    return layers;
  }

  /** When the map was last written: the newest of graph.json and the layers beside it. 0 when there is no map. */
  private async mapTime(): Promise<number> {
    const written = (file: string) => fsp.stat(file).then((s) => s.mtimeMs, () => 0);
    let latest = await written(this.file('graph.json'));
    if (!latest) return 0;
    const dir = this.file(M.LAYER_DIR);
    for (const name of await fsp.readdir(dir).catch(() => [] as string[])) {
      if (name.toLowerCase().endsWith('.json')) latest = Math.max(latest, await written(path.join(dir, name)));
    }
    return latest;
  }

  /** For a listed path the look through the project did not cover: a folder it skips, or an empty one. */
  private async latestMtime(abs: string, depth = 0, budget = { left: 800 }): Promise<number> {
    const st = await fsp.stat(abs);
    if (!st.isDirectory()) return st.mtimeMs;
    let latest = 0;
    if (depth > 6) return latest;
    for (const entry of await fsp.readdir(abs, { withFileTypes: true })) {
      if (budget.left-- <= 0) break;
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      try {
        latest = Math.max(latest, await this.latestMtime(path.join(abs, entry.name), depth + 1, budget));
      } catch {
        // A file that vanished mid-walk is not interesting here.
      }
    }
    return latest;
  }

  /**
   * Looks through the project once: every source file and when it was written, and every folder.
   * Hidden folders and folders of installed or built things are passed over, and links to folders are
   * not followed. The folders nearest the top come first, so that the code is found before heaps of
   * data deeper down; a folder is read a part at a time, however much is in it, and the look stops
   * after a set number of names, so that neither its memory nor its time can run away.
   */
  private async scan(): Promise<FileIndex> {
    const mtime = new Map<string, number>();
    const folders = new Set<string>(['']);
    const others: string[] = [];
    let capped = false;
    let read = 0;
    const queue: { abs: string; rel: string }[] = [{ abs: this.root, rel: '' }];
    const visit = async ({ abs, rel }: { abs: string; rel: string }) => {
      let dir: Dir;
      try {
        dir = await fsp.opendir(abs, { bufferSize: 256 });
      } catch {
        return;
      }
      const at = (name: string) => (rel ? `${rel}/${name}` : name);
      let batch: string[] = [];
      let other = false;
      const weigh = async () => {
        const names = batch;
        batch = [];
        await Promise.all(
          names.map(async (name) => {
            const st = await fsp.stat(path.join(abs, name)).catch(() => null);
            if (!st?.isFile()) return;
            if (mtime.size >= MAX_FILES) capped = true;
            else mtime.set(at(name), st.mtimeMs);
          })
        );
      };
      try {
        for await (const entry of dir) {
          if (capped || ++read > MAX_ENTRIES) {
            capped = true;
            break;
          }
          if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
          if (entry.isDirectory()) {
            folders.add(at(entry.name));
            if (rel.split('/').length < 40) queue.push({ abs: path.join(abs, entry.name), rel: at(entry.name) });
          } else if (M.isSource(entry.name)) {
            batch.push(entry.name);
            if (batch.length >= 64) await weigh();
          } else if (!other && entry.isFile()) {
            other = true;
            others.push(at(entry.name));
          }
        }
      } catch {
        // A folder that went away while it was read.
      }
      await weigh();
    };
    // A few folders at a time, the next ones as they are found.
    for (let i = 0; i < queue.length && !capped; ) {
      const some = queue.slice(i, i + 8);
      i += some.length;
      await Promise.all(some.map(visit));
    }
    return { mtime, folders, others, capped };
  }

  /** How far the map was in step with the code, for a map last written at `mapTime`: see `InStep`. */
  private inStep(mapTime: number): { upTo: number; files: Map<string, number> } {
    const kept = this.context.workspaceState.get<InStep>(IN_STEP);
    if (kept && kept.map === mapTime && typeof kept.upTo === 'number' && kept.files && typeof kept.files === 'object') {
      return { upTo: kept.upTo, files: new Map(Object.entries(kept.files).filter(([, time]) => typeof time === 'number')) };
    }
    return { upTo: mapTime, files: new Map() };
  }

  /**
   * Compares each block's files with the map: which are missing, which changed after the map
   * was last written, and which source files no block claims. Also works out where each block's
   * code lives and how much of it there is.
   */
  async refreshDrift(post = true) {
    const run = ++this.scanRun;
    const started = Date.now();
    const index = await this.scan();
    const mapTime = await this.mapTime();
    // A newer look at the project is already under way; its answer is the one to show.
    if (run !== this.scanRun) return;
    this.scanMs = Date.now() - started;
    const step = this.inStep(mapTime);
    /** True for a source file the map does not account for yet. */
    const late = (file: string, time: number) => !!mapTime && (time > step.upTo + DRIFT_SLACK_MS || step.files.get(file) === time);

    const inProject = (abs: string) => path.relative(this.root, abs).split(path.sep).join('/');
    // The map with every listed path in the one form the look through the project uses.
    const listed: Graph = {
      ...this.graph,
      nodes: this.graph.nodes.map((node) => ({
        ...node,
        files: node.files.flatMap((rel) => {
          const abs = this.resolveInRoot(rel);
          return abs ? [inProject(abs)] : [];
        }),
      })),
    };
    // When the source files that count for each listed path were last written, and which listed paths hold
    // one the map does not account for yet. A folder that one block lists may hold folders other blocks list:
    // those files count for the path that fits them most closely, so a change in one part does not mark the
    // part around it or beside it as changed too. Files that are not code, such as data and logs that the
    // program writes, change nothing on the map.
    const claimed = new Set(listed.nodes.flatMap((n) => n.files));
    const newest = new Map<string, number>();
    const behind = new Map<string, number>();
    const lateIn = new Set<string>();
    for (const [file, time] of index.mtime) {
      if (late(file, time)) behind.set(file, time);
      const claim = M.closestClaim(file, claimed);
      if (claim === undefined) continue;
      if (time > (newest.get(claim) ?? 0)) newest.set(claim, time);
      if (behind.has(file)) lateIn.add(claim);
    }
    /** When a listed path's own source files were last written: 0 when none are its own, null when it is not there. */
    const timeOf = async (abs: string): Promise<number | null> => {
      const rel = inProject(abs);
      const own = newest.get(rel);
      if (own !== undefined) return own;
      if (index.folders.has(rel)) return 0;
      return this.latestMtime(abs).catch(() => null);
    };

    const drift: Drift = {};
    for (const node of this.graph.nodes) {
      const changed: string[] = [];
      const missing: string[] = [];
      for (const rel of node.files) {
        const abs = this.resolveInRoot(rel);
        const seen = abs ? inProject(abs) : '';
        if (abs && lateIn.has(seen)) changed.push(rel);
        else if (abs && (newest.has(seen) || index.folders.has(seen))) continue;
        else {
          // A path the look did not cover: a file that is not code, or one in a folder that is passed over.
          const time = abs ? await this.latestMtime(abs).catch(() => null) : null;
          if (time === null) missing.push(rel);
          else if (mapTime && time > step.upTo + DRIFT_SLACK_MS) changed.push(rel);
        }
      }
      if (changed.length || missing.length) drift[node.id] = { changed, missing };
    }

    // A result from trying a block stops counting once that block's code has changed.
    const stale = new Map<M.BlockCheck, boolean>();
    for (const check of this.checks?.blocks ?? []) {
      const node = this.graph.nodes.find((n) => n.id === check.id);
      let latest = 0;
      for (const rel of node?.files ?? []) {
        const abs = this.resolveInRoot(rel);
        if (abs) latest = Math.max(latest, (await timeOf(abs)) ?? 0);
      }
      stale.set(check, latest > this.checksTime + DRIFT_SLACK_MS);
    }
    // An example is an old one once code it passes through has changed since it was made.
    const followed = this.trace;
    let outdated = false;
    for (const id of T.traceBlocks(followed)) {
      for (const rel of this.graph.nodes.find((n) => n.id === id)?.files ?? []) {
        const abs = this.resolveInRoot(rel);
        if (abs && ((await timeOf(abs)) ?? 0) > this.traceTime + DRIFT_SLACK_MS) outdated = true;
      }
    }

    const all = [...index.mtime.keys(), ...index.others];
    const found = M.places(listed, all);

    // The map is held against the code: each file it points to is read, and each quote looked up in it.
    const texts = new Map<string, string | null>();
    for (const file of P.proofFiles(listed)) {
      const abs = this.resolveInRoot(file);
      const size = abs ? await fsp.stat(abs).then((s) => (s.isFile() ? s.size : -1), () => -1) : -1;
      texts.set(file, abs && size >= 0 && size <= PROOF_MAX_BYTES ? await fsp.readFile(abs, 'utf8').catch(() => null) : null);
    }
    const proof = P.checkProof(listed, (file) => texts.get(file));

    // Everything above was worked out for the map as it was when this look began. If the map or
    // the files changed meanwhile, a newer look is on its way and this one is dropped whole.
    if (run !== this.scanRun) return;
    this.drift = drift;
    this.proof = proof;
    for (const [check, old] of stale) check.stale = old;
    if (followed && followed === this.trace) followed.stale = outdated;
    this.places = found.places;
    this.sources = [...index.mtime.keys()];
    this.sourceCount = this.sources.length;
    this.behind = behind;
    this.unmappedCount = this.hasGraph ? found.unclaimed.length : 0;
    this.unmapped = this.hasGraph ? found.unclaimed.slice(0, UNMAPPED_SHOWN) : [];
    this.watchLimit = index.capped ? this.sourceCount : 0;
    if (post) this.post();
  }

  snapshot(): CanvasState {
    return {
      type: 'state',
      hasGraph: this.hasGraph,
      graph: this.graph,
      problems: this.problems,
      error: this.error,
      items: this.items,
      layout: this.layout,
      drift: this.drift,
      unmapped: this.unmapped,
      unmappedCount: this.unmappedCount,
      places: this.places,
      // Only while the agent is at it: a task that was stopped, or a terminal that was closed, ends it.
      drawing: this.agent && (this.agents.busy || this.agents.has(this.agent)) ? this.drawing : null,
      ...(this.watchLimit ? { watchLimit: this.watchLimit } : {}),
      awaitingAgent: this.awaitingAgent,
      agents: this.agents.available,
      agent: this.agent,
      agentRunning: !!this.agent && (this.agents.has(this.agent) || this.agents.busy),
      background: this.background,
      activity: this.agents.activity,
      settings: this.settings,
      codexModels: this.agent === 'codex' ? this.agents.codexModels : null,
      sourceCount: this.sourceCount,
      proposal: this.proposal,
      checks: this.checks,
      proof: this.proof,
      trace: this.shownTrace(),
      // The block whose file the agent is on; failing that, the block whose inside it was asked to draw.
      workingOn:
        (this.agents.activity?.running && this.agents.activity.file ? M.blockOfFile(this.graph, this.agents.activity.file) : null) ??
        (this.agents.busy ? this.drawing : null),
      introduce: this.hasGraph && this.graph.nodes.length > 0 && !this.context.workspaceState.get<boolean>('vibecanvas.introduced'),
      lastChange: this.change && { title: this.change.title, files: this.change.files.length + this.change.apart.length, blocks: this.change.blocks, undone: this.change.undone },
      runs: this.runs.buttons(this.graph.run),
    };
  }

  // ---- undo --------------------------------------------------------------

  /** Records the project before the agent changes it. */
  private async beginChange(title: string) {
    const before = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'VibeCanvas: saving a restore point' },
      () => this.snaps.take()
    );
    // What was out of step with the map then is out of step again once Undo has put the project back.
    this.change = before ? { title, before, known: new Set(this.graph.nodes.map((n) => n.id)), behind: [...this.behind.keys()], files: [], apart: [], partial: false, blocks: [], undone: false } : null;
    this.drawnSince.clear();
  }

  /**
   * Notes how far the map is in step with the code: as of `upTo`, apart from `files`, which have not
   * been looked at since they were written. A file that changes after this counts as changed in any case.
   */
  private async keepInStep(upTo: number, files: Iterable<string>) {
    const map = await this.mapTime();
    const times: Record<string, number> = {};
    let n = 0;
    for (const file of files) {
      if (n >= BEHIND_KEPT) break;
      const abs = this.resolveInRoot(file);
      const time = abs ? await fsp.stat(abs).then((st) => st.mtimeMs, () => null) : null;
      if (time === null) continue;
      times[file] = time;
      n++;
    }
    await this.context.workspaceState.update(IN_STEP, map ? ({ map, upTo, files: times } satisfies InStep) : undefined);
  }

  /**
   * After a task in the background, what the map now accounts for. Update map and the first map have it
   * in step as of when they began. A build that finished accounts for what it changed. Anything else, and
   * any task that was stopped or failed, leaves the map as far behind as it was: a task that only wrote
   * the map, such as rewording it, did not look at the code that had changed before.
   */
  private async settle(task: Task | null) {
    if (!task) return;
    const done = this.agents.activity;
    const ok = !!done && !done.running && !done.error;
    const mapTime = await this.mapTime();
    if (!mapTime) return;
    if (ok && task.kind === 'sync') {
      await this.keepInStep(task.startedAt, []);
    } else {
      // What was out of step as the task began, and has not been touched since, still is.
      const step = this.inStep(task.mapTime);
      const was = (file: string, time: number) => time > step.upTo + DRIFT_SLACK_MS || step.files.get(file) === time;
      const { mtime } = await this.scan();
      const still = [...mtime].filter(([file, time]) => time <= task.startedAt && was(file, time)).map(([file]) => file);
      await this.keepInStep(ok && task.kind === 'build' ? Date.now() : step.upTo, still);
    }
    await this.refreshDrift();
  }

  /** Works out which files and blocks differ from the restore point. */
  private async refreshChange() {
    const change = this.change;
    if (!change || change.undone) return;
    const started = Date.now();
    const differs = await this.snaps.changedSince(change.before);
    // In a large project a look takes longer, so there are fewer of them.
    this.changeMs = Date.now() - started;
    if (!differs || this.change !== change || change.undone) return;
    const ofProject = (f: FileChange) => !f.path.startsWith(DIR + '/');
    change.files = differs.files.filter(ofProject);
    change.apart = differs.apart.filter(ofProject);
    change.partial = differs.partial;
    // Blocks that are new since then are the task's work, unless they were drawn on request afterwards.
    const blocks = new Set(this.graph.nodes.filter((n) => !change.known.has(n.id) && !this.drawnSince.has(this.where[n.id])).map((n) => n.id));
    // Each changed file marks the one block it belongs to: the one whose listed path fits it most closely.
    for (const f of [...change.files, ...change.apart]) {
      const owner = M.blockOfFile(this.graph, f.path);
      if (owner) blocks.add(owner);
    }
    change.blocks = [...blocks];
    this.post();
  }

  /** Puts the project back to before the agent's last task, or puts that task's work back. */
  async undoChange(confirmed = false) {
    const change = this.change;
    if (!change) return;
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working. Stop it on the canvas first.');
      return;
    }
    if (confirmed) return this.restoreChange();
    const act = change.undone ? 'Redo' : 'Undo';
    const n = change.files.length;
    const stays = whatUndoLeaves(change.apart, change.partial);
    if (!n && stays && !change.undone) {
      vscode.window.showInformationMessage(`VibeCanvas: there is nothing Undo can take back.${stays}`);
      return;
    }
    const picked = await vscode.window.showWarningMessage(
      `${act} “${change.title}”?`,
      {
        modal: true,
        detail: change.undone
          ? 'The files go back to how they were just before you pressed Undo.'
          : `${n === 1 ? '1 file goes' : `${n} files go`} back to how ${n === 1 ? 'it was' : 'they were'} before this change. Anything you edited yourself since then goes back too.${stays} You can redo it afterwards.`,
      },
      act
    );
    if (picked !== act) return;
    await this.restoreChange();
  }

  private async restoreChange() {
    const change = this.change!;
    // The inside of a block that was drawn on request since then is not that task's work, so it stays.
    const drawn = new Map<string, string>();
    for (const name of this.drawnSince) {
      const text = await fsp.readFile(this.file(name), 'utf8').catch(() => null);
      if (text !== null) drawn.set(name, text);
    }
    // What is out of step now is out of step again if the change is put back once more.
    const behind = [...this.behind.keys()];
    const result = await this.snaps.restore(change.before);
    if (!result) {
      vscode.window.showErrorMessage('VibeCanvas could not restore the files. Nothing was changed.');
      return;
    }
    // The project, the map with it, is as it was then: so is how far the map was in step.
    await this.keepInStep(Date.now(), change.behind);
    const putBack: string[] = [];
    for (const [name, text] of drawn) {
      if (await this.exists(this.file(name))) continue;
      await fsp.mkdir(path.dirname(this.file(name)), { recursive: true });
      await fsp.writeFile(this.file(name), text);
      putBack.push(name);
    }
    this.change = { ...change, before: result.replaced, behind, undone: !change.undone, files: result.files.filter((f) => !f.path.startsWith(DIR + '/')), apart: [], blocks: [] };
    await this.reload(true);
    // Unless the block itself went with the undo: then its inside has nothing left to belong to.
    const inUse = new Set(Object.values(this.where));
    const orphans = putBack.filter((name) => !inUse.has(name));
    for (const name of orphans) await fsp.rm(this.file(name), { force: true });
    if (orphans.length) await this.reload();
    await this.refreshChange();
  }

  /** The user's defaults, read from VS Code settings so they hold in every project. */
  get settings(): AgentSettings {
    const cfg = vscode.workspace.getConfiguration('vibecanvas');
    const oneOf = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
      const value = cfg.get<string>(key, fallback) as T;
      return allowed.includes(value) ? value : fallback;
    };
    const chosen = (agent: AgentId) => {
      const name = this.agents.chosenModel(agent);
      return name === null ? 'auto' : name || 'default';
    };
    return {
      agent: oneOf('agent', ['auto', 'claude', 'codex'] as const, 'auto'),
      model: chosen('claude'),
      effort: oneOf('effort', M.EFFORTS, 'auto'),
      runAgentIn: oneOf('runAgentIn', ['background', 'terminal'] as const, 'background'),
      letAgentTry: oneOf('letAgentTry', ['yes', 'no'] as const, 'yes'),
      bestModel: this.agents.modelSet('claude', 'best'),
      balancedModel: this.agents.modelSet('claude', 'balanced'),
      fastModel: this.agents.modelSet('claude', 'fast'),
      planModel: this.agents.modelSet('claude', 'plan'),
      codexModel: chosen('codex'),
      codexEffort: oneOf('codex.effort', M.CODEX_EFFORTS, 'auto'),
      codexBestModel: this.agents.modelSet('codex', 'best'),
      codexBalancedModel: this.agents.modelSet('codex', 'balanced'),
      codexFastModel: this.agents.modelSet('codex', 'fast'),
      codexPlanModel: this.agents.modelSet('codex', 'plan'),
    };
  }

  /**
   * With Codex at work and the canvas open, asks it which models it offers, so that they can be
   * picked from. The answer comes to the canvas by itself. An agent that is not used is asked nothing.
   */
  private askModels() {
    if (this.panel && this.agent === 'codex') void this.agents.askCodexModels();
  }

  /** True when a task goes to the background: unless the user prefers a terminal, or the agent can only be left to work in one. */
  private get background(): boolean {
    const id = this.agent;
    return !!id && this.agents.unwatched(id) && this.settings.runAgentIn !== 'terminal';
  }

  /** Saves one default from the canvas, after checking it is a value that setting can hold. */
  private async setSetting(key: SettingKey, value: string) {
    const allowed: Record<SettingKey, readonly string[] | RegExp> = {
      agent: ['auto', 'claude', 'codex'],
      // auto, default, or the name of a model.
      model: M.MODEL_NAME,
      effort: M.EFFORTS,
      runAgentIn: ['background', 'terminal'],
      letAgentTry: ['yes', 'no'],
      // Empty leaves complex tasks to the user's own Claude Code default, and planning to the best model.
      bestModel: OPTIONAL_MODEL,
      balancedModel: M.MODEL_NAME,
      fastModel: M.MODEL_NAME,
      planModel: OPTIONAL_MODEL,
      codexModel: M.MODEL_NAME,
      codexEffort: M.CODEX_EFFORTS,
      codexBestModel: OPTIONAL_MODEL,
      codexBalancedModel: M.MODEL_NAME,
      codexFastModel: M.MODEL_NAME,
      codexPlanModel: OPTIONAL_MODEL,
    };
    const rule = allowed[key];
    const text = typeof value === 'string' ? value.trim() : '';
    if (!rule || !(Array.isArray(rule) ? rule.includes(text) : (rule as RegExp).test(text))) {
      vscode.window.showWarningMessage(`VibeCanvas: "${text}" is not a valid value for that setting, so it was not saved.`);
      this.post();
      return;
    }
    // Codex's own stand together under its name; of Claude Code's, only which model does what.
    const name = key.startsWith('codex') ? `codex.${key[5].toLowerCase()}${key.slice(6)}` : key.endsWith('Model') ? `claude.${key}` : key;
    await vscode.workspace.getConfiguration('vibecanvas').update(name, text, vscode.ConfigurationTarget.Global);
    this.post();
  }

  /**
   * Picks the model tier for a task. On auto: keeping the map in step is routine work for the
   * balanced model, the first map of a project gets the best one, and anything in the user's
   * words is sized up by the fast model first. When that cannot tell, the best model is used.
   */
  private async route(task: AgentTask | 'feedback', text: string): Promise<Tier> {
    const id = this.agent;
    if (!id) return 'best';
    // A model the user picked does every task, with no sizing-up first.
    if (this.agents.chosenModel(id) !== null) return 'chosen';
    // A real example is asked for with one press and waited for, so it goes to the quicker model:
    // the map already says where each block's code is, and the example says which steps were run.
    // So do the ways to run it: they are found in what the project says about itself.
    if (task === 'sync' || task === 'plain' || task === 'check' || task === 'trace' || task === 'run') return 'balanced';
    if (task === 'map') return 'best';
    const verdict = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'VibeCanvas: sizing up the task' },
      () => this.agents.prepare(id).then(() => this.agents.classify(id, text))
    );
    const tier: Tier = verdict === 'simple' ? 'balanced' : 'best';
    const name = M.modelCalled(id, this.agents.model(id, tier), this.agents.codexModels) || 'your default model';
    vscode.window.setStatusBarMessage(
      verdict ? `VibeCanvas: ${verdict} task, using ${name}` : `VibeCanvas: could not size up the task, using ${name}`,
      8000
    );
    return tier;
  }

  /**
   * The model tier for planning: turning a sketch or a wish into a plan before anything is built.
   * Planning is short and writes no code, and a better plan saves a costlier build, so on auto it
   * always gets the strongest model the user has allowed: the planning model, or the best one.
   */
  private planTier(): Tier {
    const id = this.agent;
    if (!id) return 'best';
    return this.agents.chosenModel(id) !== null ? 'chosen' : this.agents.planTier(id);
  }

  /** The agent the canvas buttons use: the user's choice if it is installed, else the first one found. */
  get agent(): AgentId | null {
    const available = this.agents.available.map((a) => a.id);
    const chosen = this.settings.agent;
    return chosen !== 'auto' && available.includes(chosen) ? chosen : (available[0] ?? null);
  }

  private post() {
    this.panel?.webview.postMessage(this.snapshot());
    this.postChat();
  }

  /** How much of the chat the canvas has been sent. */
  private chatSent = -1;

  /**
   * Sends the chat to the canvas when it has changed. It travels apart from the state: the state
   * is what a shared copy is made from, and the chat is never to be part of one.
   */
  private postChat(again = false) {
    if (!this.panel || (!again && this.chatSent === this.agents.chatChanges)) return;
    this.chatSent = this.agents.chatChanges;
    this.panel.webview.postMessage(this.agents.chat);
  }

  // ---- panel -------------------------------------------------------------

  async open() {
    if (this.panel) this.panel.reveal();
    else {
      this.attach(
        vscode.window.createWebviewPanel('vibecanvas.canvas', 'Canvas', vscode.ViewColumn.Beside, {
          enableScripts: true,
          retainContextWhenHidden: true,
        })
      );
    }
    await this.ready;
  }

  attach(panel: vscode.WebviewPanel) {
    this.panel = panel;
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
    // Besides its own files the canvas may load one thing from the project: the pictures of a real example.
    panel.webview.options = { enableScripts: true, localResourceRoots: [dist, vscode.Uri.file(this.file(T.TRACE_DIR))] };
    panel.webview.html = this.html(panel.webview, dist);
    panel.webview.onDidReceiveMessage((msg: WebviewMessage) => {
      this.onMessage(msg).catch((err: Error) => {
        console.error('[vibecanvas]', err);
        vscode.window.showErrorMessage(`VibeCanvas: ${err.message}`);
      });
    });
    panel.onDidChangeViewState(() => {
      this.keepPane();
      void this.catchUp().catch((err) => console.error('[vibecanvas]', err));
    });
    panel.onDidDispose(() => {
      if (this.panel !== panel) return;
      this.panel = null;
      // With the canvas closed nothing is watched or looked through; it looks again when it is opened.
      this.codeWatcher?.dispose();
      this.codeWatcher = null;
      this.missed = true;
      this.releasePane();
    });
    this.watchCode();
    this.missed = true;
    this.keepPane();
  }

  private get followsFiles(): boolean {
    return vscode.workspace.getConfiguration('vibecanvas').get<boolean>('followOpenedFile', true);
  }

  /**
   * Keeps the canvas's pane for the canvas while the map is in front, so that a file opened from the
   * file list lands beside the map instead of on top of it. VS Code calls this locking the pane.
   */
  private keepPane() {
    this.paneWork = this.paneWork
      .then(async () => {
        if (!this.panel || this.closing) return;
        const groups = vscode.window.tabGroups;
        const mine = groups.all.find((g) => g.tabs.some(isCanvasTab));
        if (!mine) return;
        // An emptied pane is closed by VS Code, unless it is the only one or the user turned that off.
        const stays = mine.tabs.length > 1 || groups.all.length === 1 || !vscode.workspace.getConfiguration('workbench.editor').get<boolean>('closeEmptyGroups', true);
        if (this.pane) this.pane.stays = stays;
        // Only the pane that is in front, showing the canvas, can be kept or given back from here.
        if (!groups.activeTabGroup.isActive || groups.activeTabGroup !== mine || !isCanvasTab(mine.activeTab)) return;
        if (this.followsFiles) {
          if (this.pane?.column === mine.viewColumn) return;
          await vscode.commands.executeCommand('workbench.action.lockEditorGroup');
          this.pane = { column: mine.viewColumn, stays };
        } else if (this.pane) {
          this.pane = null;
          await vscode.commands.executeCommand('workbench.action.unlockEditorGroup');
        }
      })
      .catch((err) => console.error('[vibecanvas]', err));
    return this.paneWork;
  }

  /** Gives the pane back once the canvas is closed, so that files open in it again as they always did. */
  private releasePane() {
    this.paneWork = this.paneWork
      .then(async () => {
        const pane = this.pane;
        this.pane = null;
        if (!pane?.stays || this.closing) return;
        // VS Code takes a moment to take the closed tab out of its own picture of the panes.
        await new Promise((resolve) => setTimeout(resolve, 80));
        const groups = vscode.window.tabGroups;
        if (this.panel || !groups.all.some((g) => g.viewColumn === pane.column)) return;
        const front = groups.activeTabGroup.viewColumn;
        if (front === pane.column) {
          await vscode.commands.executeCommand('workbench.action.unlockEditorGroup');
        } else if (FOCUS_PANE[pane.column - 1] && FOCUS_PANE[front - 1]) {
          // The pane is not in front: go to it, give it back, and return to where the user was.
          await vscode.commands.executeCommand(FOCUS_PANE[pane.column - 1]);
          await vscode.commands.executeCommand('workbench.action.unlockEditorGroup');
          await vscode.commands.executeCommand(FOCUS_PANE[front - 1]);
          // Make sure the user really is back where they were.
          await new Promise((resolve) => setTimeout(resolve, 60));
          if (groups.activeTabGroup.viewColumn !== front) await vscode.commands.executeCommand(FOCUS_PANE[front - 1]);
        }
      })
      .catch((err) => console.error('[vibecanvas]', err));
    return this.paneWork;
  }

  /** A file opened in VS Code: the canvas is told which block it belongs to, and goes there. */
  private fileOpened(uri: vscode.Uri | undefined) {
    if (!uri || uri.scheme !== 'file' || !this.panel || !this.hasGraph || !this.followsFiles) return;
    if (this.ownOpen === uri.fsPath) return;
    const rel = path.relative(this.root, uri.fsPath).split(path.sep).join('/');
    if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return;
    const node = M.blockOfFile(this.graph, rel);
    // Nobody expects the files that tools keep for themselves on the map: there is nothing to say about them.
    if (!node && rel.split('/').some((part) => part.startsWith('.') || SKIP_DIRS.has(part))) return;
    this.lastOpened = { type: 'opened', file: rel, node };
    this.panel.webview.postMessage(this.lastOpened);
  }

  private html(webview: vscode.Webview, dist: vscode.Uri): string {
    const src = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(dist, name)).toString();
    const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
    const csp = [
      "default-src 'none'",
      // React Flow positions elements with inline styles.
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${src('webview.css')}" rel="stylesheet">
<title>Canvas</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${src('webview.js')}"></script>
</body>
</html>`;
  }

  async onMessage(msg: WebviewMessage) {
    switch (msg?.type) {
      case 'ready':
        await this.ready;
        await this.catchUp();
        this.post();
        this.postChat(true);
        this.askModels();
        break;
      case 'saveLayout':
        if (msg.layout && typeof msg.layout === 'object') {
          this.layout = msg.layout;
          // Nothing dragged, nothing kept: Tidy leaves no file behind.
          if (Object.keys(this.layout).length) await this.writeJson('layout.json', M.layoutToSave(this.layout));
          else await fsp.rm(this.file('layout.json'), { force: true });
        }
        break;
      case 'setItems':
        await this.saveItems(M.normalizeItems({ items: msg.items }));
        this.post();
        break;
      case 'openFile':
        await this.openFile(msg.path, msg.line);
        break;
      case 'send':
        await this.send(msg.via);
        break;
      case 'clearSent':
        await fsp.rm(this.file('feedback.md'), { force: true });
        await this.saveItems(this.items.filter((i) => i.state !== 'sent'));
        await this.reload();
        break;
      case 'propose':
        await this.propose(msg.text, false, msg.inside);
        break;
      case 'plan':
        await this.plan(msg.text, msg.inside);
        break;
      case 'proposalRevise':
        await this.propose(msg.text, true);
        break;
      case 'proposalAccept':
        await this.buildProposal();
        break;
      case 'proposalDiscard':
        await fsp.rm(this.file('proposal.json'), { force: true });
        // The plan goes; a sketch it was made from is the user's to change again.
        await this.keepItems(M.unplanSketch(this.items));
        await this.reload();
        break;
      case 'undoChange':
        await this.undoChange();
        break;
      case 'getAgent':
        await vscode.env.openExternal(vscode.Uri.parse(msg.agent === 'codex' ? 'https://developers.openai.com/codex/cli' : 'https://claude.com/claude-code'));
        break;
      case 'share':
        await this.share();
        break;
      case 'introduced':
        await this.context.workspaceState.update('vibecanvas.introduced', true);
        break;
      case 'runAgent':
        await this.runAgent(msg.task, msg.text);
        break;
      case 'run': {
        const r = this.runCommand(msg.name);
        if (!r) break;
        if (typeof msg.command === 'string') await this.runs.edit(r, msg.command);
        await this.runs.run(r, this.runs.buttons([r])[0].command);
        break;
      }
      case 'stopRun':
        if (this.runCommand(msg.name)) await this.runs.stop(msg.name);
        break;
      case 'editRun': {
        const r = this.runCommand(msg.name);
        if (r && typeof msg.command === 'string') await this.runs.edit(r, msg.command);
        break;
      }
      case 'resetRun': {
        const r = this.runCommand(msg.name);
        if (r) await this.runs.edit(r, r.command);
        break;
      }
      case 'openRun': {
        // Only an address the map gives for that button, and only one for web pages.
        const address = this.runCommand(msg.name)?.opens;
        if (address && /^https?:\/\//i.test(address)) await vscode.env.openExternal(vscode.Uri.parse(address));
        break;
      }
      case 'mapInside':
        await this.mapInside(msg.node);
        break;
      case 'follow':
        await this.follow(msg.node);
        break;
      case 'stopAgent':
        this.agents.stop();
        break;
      case 'continueInTerminal':
        this.agents.continueInTerminal();
        break;
      case 'dismissActivity':
        this.agents.dismiss();
        break;
      case 'newChat':
        this.agents.newChat();
        break;
      case 'openChat':
        if (Number.isSafeInteger(msg.chat)) this.agents.openChat(msg.chat);
        break;
      case 'deleteChat':
        if (Number.isSafeInteger(msg.chat)) await this.deleteChat(msg.chat);
        break;
      case 'setSetting':
        await this.setSetting(msg.key, msg.value);
        break;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${this.context.extension.id}`);
        break;
    }
  }

  /** Opens a file of the project beside the map. With `line`, counted from 1, that line is picked out and brought into view. */
  private async openFile(rel: string, line?: number) {
    const abs = typeof rel === 'string' ? this.resolveInRoot(rel) : null;
    if (!abs || !(await this.exists(abs))) {
      vscode.window.showWarningMessage(`VibeCanvas: ${rel} does not exist in this project.`);
      return;
    }
    const uri = vscode.Uri.file(abs);
    if ((await fsp.stat(abs)).isDirectory()) {
      await vscode.commands.executeCommand('revealInExplorer', uri);
      return;
    }
    const column = this.panel?.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
    // A file opened from a block's own list leaves the map where it is.
    this.ownOpen = abs;
    setTimeout(() => {
      if (this.ownOpen === abs) this.ownOpen = null;
    }, 800);
    const editor = await vscode.window.showTextDocument(uri, { viewColumn: column, preview: true });
    const at = typeof line === 'number' && Number.isFinite(line) ? Math.floor(line) - 1 : -1;
    if (at >= 0 && at < editor.document.lineCount) {
      // The whole line is picked out, so someone who does not read code still sees which one is meant.
      const range = editor.document.lineAt(at).range;
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    }
  }

  /**
   * Shows where a block's code lives in VS Code's file list: its folder, opened, or its one file.
   * This is what keeps the map and the project's folders side by side as the user moves around.
   */
  async follow(id: string) {
    if (!vscode.workspace.getConfiguration('vibecanvas').get<boolean>('showInFileList', true)) return;
    const place = typeof id === 'string' ? this.places[id] : undefined;
    const abs = place?.path ? this.resolveInRoot(place.path) : null;
    if (!place || !abs) return;
    // Opening a block right after picking it asks twice for the same place.
    if (this.shown.path === abs && Date.now() - this.shown.at < 1500) return;
    this.shown = { path: abs, at: Date.now() };
    // One at a time, and only the latest counts: a quick run of clicks ends on the last block.
    const turn = ++this.showTurn;
    this.showing = this.showing
      .then(() => (turn === this.showTurn ? this.showInFileList(abs) : undefined))
      .catch((err) => console.error('[vibecanvas]', err));
    await this.showing;
  }

  private async showInFileList(abs: string) {
    const folder = await fsp.stat(abs).then((s) => s.isDirectory(), () => null);
    if (folder === null) return;
    try {
      if (folder) {
        // Showing something inside a folder is what opens that folder in the list.
        const first = await this.firstEntry(abs);
        if (first) await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(first));
      }
      await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(abs));
    } finally {
      // The file list takes the keyboard when it shows something. Hand it straight back to the canvas,
      // so that nothing the user types next lands on a file.
      if (this.panel?.visible) this.panel.reveal(this.panel.viewColumn, false);
    }
  }

  /** The entry the file list shows first in a folder: folders before files, each by name. */
  private async firstEntry(dir: string): Promise<string | null> {
    const entries = (await fsp.readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[])).filter((e) => !e.name.startsWith('.'));
    const byName = (a: Dirent, b: Dirent) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    const first = entries.filter((e) => e.isDirectory()).sort(byName)[0] ?? entries.sort(byName)[0];
    return first ? path.join(dir, first.name) : null;
  }

  /**
   * What the canvas already knows is out of step, in a few lines the agent can start from: the very
   * files that changed, by the block each belongs to, so that it reads those and not the whole project.
   */
  private noticed(): string {
    const name = (id: string) => {
      const node = this.graph.nodes.find((n) => n.id === id);
      return node ? `"${node.label}" (id "${id}")` : `"${id}"`;
    };
    const some = (list: string[], total = list.length, most = 15) => list.slice(0, most).join(', ') + (total > most ? `, and ${total - most} more` : '');
    const lines: string[] = [];
    const changed = Object.keys(this.drift).filter((id) => this.drift[id].changed.length);
    if (changed.length) {
      const files = new Map<string, string[]>();
      for (const file of [...this.behind.keys()].sort()) {
        const owner = M.blockOfFile(this.graph, file);
        if (owner) files.set(owner, [...(files.get(owner) ?? []), file]);
      }
      lines.push('- Code changed since the map was last brought up to date:');
      for (const id of changed.slice(0, 15)) lines.push(`  - in ${name(id)}: ${some(files.get(id) ?? this.drift[id].changed, undefined, 8)}`);
      if (changed.length > 15) lines.push(`  - and in ${changed.length - 15} more blocks`);
    }
    const missing = Object.values(this.drift).flatMap((d) => d.missing);
    if (missing.length) lines.push(`- Listed on the map but no longer there: ${some(missing)}.`);
    if (this.unmappedCount) lines.push(`- Source files no block covers (${this.unmappedCount}): ${some(this.unmapped, this.unmappedCount)}.`);
    const unproven = P.proofNotice(this.graph, P.proofSummary(this.graph, this.proof, this.places));
    if (unproven) lines.push(unproven);
    return lines.join('\n');
  }

  /** Writes the user's requests to feedback.md and hands them to the agent, or copies a prompt for it. */
  private async send(via: 'clipboard' | 'agent') {
    if (!this.items.some((i) => i.state === 'draft')) return;
    if (via === 'agent' && this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
      return;
    }
    await this.prepare();
    const text = await this.writeFeedback();

    if (via === 'agent') {
      const tier = await this.route('feedback', text);
      // With no agent to give them to, the request is copied for another one.
      await this.handToAgent('Apply the requests from the canvas', agentGuide.prompts.feedback, tier, 'build', { builds: true, mapWork: 'build' });
      return;
    }
    await vscode.env.clipboard.writeText(agentGuide.prompts.feedback);
    vscode.window.showInformationMessage('VibeCanvas: prompt copied. Paste it into your coding agent.');
  }

  /**
   * Saves the map as one page that opens in any browser: the canvas itself, with the map written
   * into it. It carries the map and how its blocks did when tried, not the code.
   */
  async share(target?: string): Promise<string | null> {
    await this.ready;
    if (!this.hasGraph || !this.graph.nodes.length) return null;
    const name = (this.graph.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'map') + '-map.html';
    const file =
      target ??
      (await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(this.root, name)),
        filters: { 'Web page': ['html'] },
        title: 'Save a copy of the map to share',
      }))?.fsPath;
    if (!file) return null;
    const dist = path.join(this.context.extensionUri.fsPath, 'dist');
    const [css, js] = await Promise.all([fsp.readFile(path.join(dist, 'webview.css'), 'utf8'), fsp.readFile(path.join(dist, 'webview.js'), 'utf8')]);
    const when = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
    await fsp.writeFile(file, sharePage(sharedState(this.snapshot(), when), css, js));
    if (!target) {
      const choice = await vscode.window.showInformationMessage(
        `VibeCanvas: saved ${path.basename(file)}. Send that one file to anyone; it opens in a web browser and shows the map, not your code.`,
        'Open it',
        'Show the file'
      );
      if (choice === 'Open it') await vscode.env.openExternal(vscode.Uri.file(file));
      if (choice === 'Show the file') await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(file));
    }
    return file;
  }

  /** The run button of that name on the map as it stands: the canvas runs only what the map lists. */
  private runCommand(name: unknown): M.RunCommand | undefined {
    return typeof name === 'string' ? this.graph.run?.find((r) => r.name === name) : undefined;
  }

  /** Starts the chosen agent on a task, or types the task into its session if one is open. */
  async runAgent(task: AgentTask, text = '') {
    const words = text.trim();
    if (task === 'build' && !words) return;
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
      return;
    }
    await this.prepare();
    const tier = await this.route(task, words);
    const title = { map: 'Map this project', sync: 'Update the map', plain: 'Rewrite the map in plain words', check: 'Check that it works', trace: M.TRACE_STEP, run: this.graph.run?.length ? M.RUN_MAIN_STEP : M.RUN_STEP, build: words.split('\n')[0].slice(0, 90) }[task];
    // Setting up has just looked through the project, so its size and what is out of step are current.
    const prompt =
      task === 'build' ? agentGuide.prompts.build(words)
      : task === 'map' ? agentGuide.prompts.map({ files: this.sourceCount, overview: M.folderOverview(this.sources) })
      : task === 'sync' ? agentGuide.prompts.sync(this.noticed())
      : task === 'trace' ? agentGuide.prompts.trace(words)
      : agentGuide.prompts[task];
    // Trying the system needs commands, like a build task; the restore point shows if it changed anything after all.
    await this.handToAgent(title, prompt, tier, task === 'map' || task === 'sync' || task === 'plain' || task === 'run' ? 'map' : 'build', {
      ...(task === 'build' ? { builds: true, followUp: words, words, mapWork: 'build' as const } : {}),
      // Update map and the first map bring the whole map in step.
      ...(task === 'map' ? { mapWork: 'map' as const } : {}),
      ...(task === 'sync' ? { mapWork: 'sync' as const } : {}),
      // A real example may name its case; the chat then shows those words under what was asked for.
      ...(task === 'trace' && words ? { words, kind: title } : {}),
    });
  }

  /**
   * Has the agent draw the inside of one block that has not been opened yet. Everything else on
   * the map is left as it is, which is what lets a very large project be mapped a part at a time.
   */
  async mapInside(id: string) {
    if (typeof id !== 'string' || !this.agent) return;
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
      return;
    }
    await this.prepare();
    const node = this.graph.nodes.find((n) => n.id === id);
    if (!node) return;
    const files = node.files.map(M.claimPath).filter(Boolean);
    const prompt = agentGuide.prompts.inside({
      id,
      label: node.label,
      file: this.where[id] ?? 'graph.json',
      layer: M.layerFile(id),
      files,
      count: this.places[id]?.files ?? 0,
      overview: M.folderOverview(this.sources, files),
    });
    const tier = await this.route('map', '');
    this.drawing = id;
    // Each block is drawn in a conversation of its own: nothing read for another block is carried along.
    if (await this.handToAgent(`Draw what is inside “${node.label}”`, prompt, tier, 'map', { fresh: true })) this.drawnSince.add(M.layerFile(id));
    else this.drawing = null;
    this.post();
  }

  /** Asks the agent where something new would fit, or to change its suggestion. It writes no code. */
  async propose(text: string, revise: boolean, inside: string | null = null) {
    const words = text.trim();
    if (!words || !this.agent) return;
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
      return;
    }
    await this.prepare();
    if (!revise) {
      await fsp.rm(this.file('proposal.json'), { force: true });
      // This suggestion is about the words just typed, not about a sketch planned from earlier.
      await this.keepItems(M.unplanSketch(this.items));
      await this.reload();
    }
    const title = (revise ? 'Change the suggestion: ' : 'Suggest where it fits: ') + words.split('\n')[0].slice(0, 70);
    // The block the user had open is passed on as a hint for where they mean.
    const open = inside ? this.graph.nodes.find((n) => n.id === inside) : undefined;
    const where = open ? { id: open.id, label: open.label } : null;
    await this.handToAgent(title, revise && this.proposal ? agentGuide.prompts.revise(words) : agentGuide.prompts.propose(words, where), this.planTier(), 'map', {
      words,
      kind: revise ? 'Change the suggestion' : 'Suggest where it fits',
    });
  }

  /**
   * Has the agent turn what the user sketched on the canvas, what they typed, or both into a plan
   * drawn on the canvas. It writes no code and leaves the map alone. The sketch stays the user's:
   * the plan stands in for it while it is on show, and it comes back if the plan is dropped.
   */
  async plan(text: string, inside: string | null = null) {
    const words = typeof text === 'string' ? text.trim() : '';
    const sketch = M.sketchOf(this.items);
    if ((!words && !sketch) || !this.agent) return;
    // Words alone, about a system that already has a map, are a question of where the new part fits.
    if (!sketch && this.graph.nodes.length) return this.propose(words, false, inside);
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
      return;
    }
    await this.prepare();
    await fsp.rm(this.file('proposal.json'), { force: true });
    const drawn = sketch ? M.sketchText(this.graph, this.items) : '';
    await this.keepItems(M.planSketch(this.items));
    await this.reload();
    const title = sketch
      ? 'Plan from your sketch' + (words ? ': ' + words.split('\n')[0].slice(0, 60) : '')
      : 'Plan: ' + words.split('\n')[0].slice(0, 80);
    const prompt = agentGuide.prompts.plan({ ask: words, sketch: drawn, fresh: this.graph.nodes.length === 0 });
    await this.handToAgent(title, prompt, this.planTier(), 'map', words ? { words, kind: sketch ? 'Plan from your sketch' : 'Plan' } : {});
  }

  /**
   * Writes everything the user has asked for on the canvas to feedback.md, for the agent to act on,
   * and marks it as sent. Returns what was written.
   */
  private async writeFeedback(): Promise<string> {
    // Requests already waiting stay in the file, so one file always holds everything outstanding.
    // A sketch that is being planned from is not a request to build: its plan is.
    const all = this.items.filter((i) => i.state !== 'planned').map((i) => ({ ...i, state: 'draft' as const }));
    const text = M.feedbackMarkdown(this.graph, all);
    await fsp.mkdir(this.dir, { recursive: true });
    await fsp.writeFile(this.file('feedback.md'), text);
    await this.saveItems(this.items.map((i) => (i.state === 'planned' ? i : { ...i, state: 'sent' as const })));
    this.awaitingAgent = true;
    this.post();
    return text;
  }

  /** Saves the list of what the user has asked for on the canvas, when it changed. */
  private async keepItems(next: M.Item[]) {
    if (next.length === this.items.length && next.every((item, i) => item === this.items[i])) return;
    await this.saveItems(next);
  }

  /** Has the agent build the suggestion the user approved. */
  async buildProposal() {
    const proposal = this.proposal;
    if (!proposal) return;
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
      return;
    }
    await this.prepare();
    const ask = proposal.ask || proposal.title || proposal.nodes.map((n) => n.label).join(', ') || 'the suggestion';
    const tier = await this.route('build', `${ask}\n${proposal.summary}`);
    // The plan is what gets built now; the sketch it was made from has served its purpose.
    await this.keepItems(M.builtSketch(this.items));
    // Other changes the user marked on the canvas go along: "Build it" is the go-ahead for all of it.
    const more = this.items.some((i) => i.state === 'draft');
    if (more) await this.writeFeedback();
    await this.handToAgent(`Build: ${ask.split('\n')[0].slice(0, 80)}`, agentGuide.prompts.buildProposal + (more ? agentGuide.prompts.alongside : ''), tier, 'build', { builds: true, mapWork: 'build' });
  }

  /** Removes one chat, once the user has said so. */
  async deleteChat(chat: number, confirmed = false) {
    // Nothing is asked about a chat there is nothing of.
    if (!this.agents.knowsChat(chat)) return;
    if (this.agents.busy) {
      vscode.window.showWarningMessage('VibeCanvas: the agent is still working. Wait for it, or stop it on the canvas.');
      return;
    }
    if (!confirmed) {
      const picked = await vscode.window.showWarningMessage(
        'Delete this chat?',
        { modal: true, detail: 'What you asked in it and what the agent answered is removed from the canvas, and the agent no longer remembers it. Your other chats, your code and the map are not touched.' },
        'Delete'
      );
      if (picked !== 'Delete') return;
    }
    this.agents.deleteChat(chat);
  }

  /**
   * Gives a task to the chosen agent. It works in the background with its progress on the canvas,
   * unless the user prefers a terminal or already has one open for that model; then the task goes
   * there. `mapWork` says what the task does for the map, for when it ends: see `settle`. With no
   * agent on this computer the request is copied, for the user to give to another one.
   */
  private async handToAgent(
    title: string,
    prompt: string,
    tier: Tier,
    reach: 'map' | 'build',
    how: Omit<How, 'tryIt'> & { followUp?: string; mapWork?: 'map' | 'sync' | 'build' } = {}
  ): Promise<boolean> {
    const { followUp, mapWork, ...rest } = how;
    const id = this.agent;
    // Which model this comes down to, and how far its effort goes, may be for the agent to say first.
    if (id) await this.agents.prepare(id);
    if (id && reach === 'build' && !this.agents.busy) await this.beginChange(title);
    if (id && this.background && !this.agents.has(id, tier, rest.builds)) {
      if (this.agents.busy) {
        vscode.window.showWarningMessage('VibeCanvas: the agent is still working on the last task. Wait for it, or stop it on the canvas.');
        return true;
      }
      const task: Task = { kind: mapWork === 'map' || mapWork === 'sync' ? 'sync' : rest.builds ? 'build' : 'other', startedAt: Date.now(), mapTime: await this.mapTime() };
      if (this.agents.background(id, title, prompt, tier, reach, { ...rest, tryIt: this.settings.letAgentTry === 'yes' })) {
        this.task = task;
        return true;
      }
    }
    // Outside the canvas it does not see the task end, so an Update map that needed no change gives the map a new time instead.
    const told = mapWork === 'sync' ? prompt + agentGuide.prompts.looked : prompt;
    // An open terminal session has read the guide already: it gets the user's own words, with a word about the map.
    const open = !!id && this.agents.has(id, tier, rest.builds);
    if (id && (await this.agents.run(id, open && followUp ? agentGuide.prompts.more(followUp) : told, tier, rest.builds))) return true;
    await vscode.env.clipboard.writeText(told);
    vscode.window.showInformationMessage(
      'VibeCanvas found neither Claude Code nor Codex on this computer, so it copied the request. Paste it into your coding agent: the canvas shows what it writes. Or install one of the two, or set where it is in the VibeCanvas settings.'
    );
    this.post();
    return false;
  }

  /**
   * Writes what an agent reads for a task from the canvas: the guide, and the one for a real example. And
   * a list that keeps the canvas's working files out of git, unless the project has one there already.
   * Nothing is written outside .vibecanvas/: an agent that is not given a task from the canvas does not
   * hear of the map.
   */
  async prepare() {
    await this.ready;
    await this.settled;
    await fsp.mkdir(this.dir, { recursive: true });
    const write = async (name: string, text: string) => {
      if ((await fsp.readFile(this.file(name), 'utf8').catch(() => null)) !== text) await fsp.writeFile(this.file(name), text);
    };
    await write('AGENT_GUIDE.md', agentGuide.guide);
    await write(agentGuide.EXAMPLE_GUIDE, agentGuide.exampleGuide);
    await fsp.writeFile(this.file('.gitignore'), IGNORED, { flag: 'wx' }).catch(() => undefined);
    await this.reload(true);
  }

  async createExample() {
    if (await this.exists(this.file('graph.json'))) {
      vscode.window.showWarningMessage('VibeCanvas: this project already has a map; the example was not written.');
      return;
    }
    await this.writeJson('graph.json', example.graph);
    await this.open();
    await this.reload(true);
  }
}
