// Pure graph logic shared by the extension host, the webview and the tests.
// No DOM and no VS Code API in this file.
import * as L from './layout.ts';

export type Status = 'planned' | 'building' | 'built';
export const STATUSES: Status[] = ['planned', 'building', 'built'];

export const NODE_W = 208;
export const NODE_H = 72;
export const STUB_W = 150;
export const STUB_H = 36;
/** Room inside the frame of an opened block: around what is inside it, and above for its title. */
export const FRAME_PAD = 16;
export const FRAME_HEAD = 44;

/** File endings the canvas counts as source code. */
export const SOURCE_EXT: ReadonlySet<string> = new Set(
  (
    'py ipynb js jsx ts tsx mjs cjs go rs java kt kts swift c cc cpp h hpp cs fs vb rb php scala groovy sql sh ps1 r m mm ' +
    'vue svelte astro html css scss sass less dart lua ex exs erl hs clj elm ml nim zig jl pl tcl gd sol tf proto graphql'
  ).split(' ')
);
/** Folders the canvas does not look into: what tools install, build or bring in from elsewhere. Hidden folders are passed over too. */
export const SKIP_DIRS: ReadonlySet<string> = new Set(
  'node_modules __pycache__ venv dist build target out vendor Pods bower_components site-packages coverage'.split(' ')
);
/** A project with more source files than this is mapped in layers: the top level first, the inside of a block when it is opened. */
export const BIG_PROJECT = 120;
/** A block with nothing drawn inside it that covers more source files than this can be opened further. */
export const DEEP_FILES = 12;
/** The folder, next to graph.json, that holds one file for the inside of each block drawn later. */
export const LAYER_DIR = 'inside';

/** A block or a connection points to at most this many places in the code. */
export const PROOF_PLACES = 3;
/** A place in the code that a block or a connection points to, so the map can be held against the code. */
export interface ProofPlace {
  /** The file, from the project root. */
  file: string;
  /** The line the agent read it on. The canvas finds the quote itself, so this only says where to look first. 0 when not given. */
  line: number;
  /** A short piece of that line, exactly as it stands in the file. */
  quote: string;
  /** What the line shows, in everyday words. */
  note: string;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: string;
  summary: string;
  /** What happens here, told in everyday words as one step of the story. Empty when the map has none. */
  story: string;
  status: Status;
  parent: string | null;
  inputs: string[];
  outputs: string[];
  files: string[];
  /** Where the code shows what this block does. Left out when the map names no place. */
  proof?: ProofPlace[];
  /** True when the block covers more than one block should and its inside has not been drawn yet. */
  deeper?: boolean;
  /** Set on blocks the user has asked for that the agent has not built yet. */
  requested?: boolean;
  requestState?: 'draft' | 'sent' | 'planned';
  requestId?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  label: string;
  /** True for the few connections that carry the system's main flow. */
  main?: boolean;
  /** Where in the code the two blocks meet. Left out when the map names no place. */
  proof?: ProofPlace[];
  requested?: boolean;
  requestId?: string;
}

export interface Graph {
  title: string;
  /** What the whole system does and for whom, in everyday words. Empty when the map has none. */
  about: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** The ways to run the project, shown as buttons above the map. Absent when the map does not say; empty when there is nothing to run. */
  run?: RunCommand[];
}

/** One way to run the project: a button above the map that runs one command in a terminal. */
export interface RunCommand {
  /** What pressing it does, in a few everyday words, such as "Start the website". */
  name: string;
  /** One line, as typed in a terminal in the project folder, or in `folder`. */
  command: string;
  /** One everyday sentence on what happens when it runs. Empty when the map has none. */
  about: string;
  /** Set on the way the user runs the project every time: it stands on the map, the others wait in a list behind More. */
  main?: boolean;
  /** The block where the run starts, lit while the button is pointed at. */
  at?: string;
  /** The folder inside the project the command runs in, when it is not the project folder. */
  folder?: string;
  /** For a program that shows pages: the address to open in a browser while it runs. */
  opens?: string;
}

/** idle: not run, or stopped. done: ran to the end without a problem. failed: ended with one. */
export type RunState = 'idle' | 'running' | 'done' | 'failed';

/** A run button as the canvas shows it. `command` is what it runs: the user's change to the command, when they made one. */
export interface RunButton extends RunCommand {
  /** The command as the map has it. */
  original: string;
  state: RunState;
  /** The number a run that failed ended with, when it gave one. */
  code?: number;
}

interface ItemBase {
  id: string;
  /**
   * draft: made on the canvas, not handed over yet. sent: written to feedback.md for the agent to
   * build. planned: part of a sketch the agent was asked to plan from; while its plan is on show
   * the plan stands in for it.
   */
  state: 'draft' | 'sent' | 'planned';
}
export interface PromptItem extends ItemBase { type: 'prompt'; node: string; text: string }
export interface RemoveNodeItem extends ItemBase { type: 'removeNode'; node: string }
export interface AddNodeItem extends ItemBase {
  type: 'addNode';
  tempId: string;
  label: string;
  summary: string;
  parent: string | null;
  /** Set on a block of the agent's plan, which already says what kind of part it is and tells its story. */
  kind?: string;
  story?: string;
}
export interface EdgeItem extends ItemBase {
  type: 'addEdge' | 'removeEdge';
  from: string;
  to: string;
  label: string;
  /** Set on a connection of the agent's plan that lies on its main path. */
  main?: boolean;
}
export interface NoteItem extends ItemBase { type: 'note'; text: string }
/** One change the user has asked the agent for from the canvas. */
export type Item = PromptItem | RemoveNodeItem | AddNodeItem | EdgeItem | NoteItem;

export interface FileDrift {
  changed: string[];
  missing: string[];
}
export type Drift = Record<string, FileDrift>;

export interface ViewNode extends GraphNode {
  childCount: number;
  removing: boolean;
  prompts: number;
  /** Files of this block or any block inside it that changed after the map was written. */
  changed: string[];
  missing: string[];
  /** True when the block is opened in place: it is drawn as a frame around the blocks inside it. */
  expanded: boolean;
  /** The opened block this one is drawn inside, or null when it sits directly on the level. */
  inside: string | null;
}

/** Something a connection reaches outside the level being shown. */
export interface Stub {
  id: string;
  target: string;
  label: string;
  side: 'in' | 'out';
}

export interface EdgeMember {
  from: string;
  to: string;
  label: string;
  main: boolean;
  requested: boolean;
  requestId: string | null;
  removing: boolean;
}

export interface ViewEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  members: EdgeMember[];
  requested: boolean;
  removing: boolean;
  /** True when this connection is part of the system's main flow; the rest are supporting connections. */
  main: boolean;
  /** True when data also flows back from `to` to `from`; the two are drawn as one two-way line. */
  both: boolean;
  /** What flows back, when `both` is set. */
  backLabel: string;
}

/** The drawn course of a connection, as worked out by the layout. */
export interface Route {
  /** The line itself, ready to draw. */
  path: string;
  /** Where it leaves its first block and where it reaches its last. */
  points: Point[];
  /** Where its label goes: a spot on the line that is clear of the blocks. */
  label: Point;
}
export interface Arrangement {
  pos: Layout;
  /** The frame of each block that is opened in place. */
  frames: Record<string, Box>;
  /** Routes for the connections whose two ends are where the layout put them. */
  routes: Record<string, Route>;
  /** The blocks on the main row of the level, in the order they are read. */
  row: string[];
}

export interface LevelView {
  level: string | null;
  nodes: ViewNode[];
  stubs: Stub[];
  edges: ViewEdge[];
  crumbs: GraphNode[];
}

export interface Point {
  x: number;
  y: number;
}
export type Layout = Record<string, Point>;
export interface Box extends Point {
  w: number;
  h: number;
}

export interface GraphIndex {
  byId: Map<string, GraphNode>;
  children: Map<string, GraphNode[]>;
}

/** Where a block's code lives in the project, and how much of it there is. */
export interface Place {
  /** The folder or file that holds the block's code, from the project root. Empty when it has none. */
  path: string;
  /** True when `path` is a folder. */
  folder: boolean;
  /** How many source files the block covers, counting the blocks inside it. */
  files: number;
}

/** One file from the folder of layers: the inside of a single block. */
export interface LayerFile {
  /** The file's name within that folder, such as "models.json". */
  name: string;
  raw: unknown;
}

/** Everything the extension sends the webview. */
export interface CanvasState {
  type: 'state';
  hasGraph: boolean;
  graph: Graph;
  problems: string[];
  error: string | null;
  items: Item[];
  layout: Layout;
  drift: Drift;
  /** Source files no block covers. Only the first of them when there are very many; `unmappedCount` has the total. */
  unmapped: string[];
  unmappedCount?: number;
  /** Where each block's code lives and how many source files it covers. */
  places?: Record<string, Place>;
  /** The block whose inside the agent is drawing right now, or null. */
  drawing?: string | null;
  /** Set when the project has more files than the canvas looks through: how many source files it counted before it stopped. */
  watchLimit?: number;
  awaitingAgent: boolean;
  /** Coding agents found on this machine. */
  agents: AgentInfo[];
  /** The agent the buttons use, or null when none was found. */
  agent: AgentId | null;
  /** True while that agent's session is open in the VibeCanvas terminal. */
  agentRunning: boolean;
  /** True when a task goes to the background, with its progress on the canvas; false when it goes to a terminal. */
  background: boolean;
  /** The user's saved defaults, as the bar below the map and the settings panel show them. */
  settings: AgentSettings;
  /** The task the agent is doing in the background, or the last one it finished. */
  activity: Activity | null;
  /** The models Codex says it offers, while it is the agent: null until it has said, empty when it cannot say. */
  codexModels?: CodexModel[] | null;
  /** How many source files the project already has. */
  sourceCount: number;
  /** What the agent's last task changed, when it can be undone. */
  lastChange: LastChange | null;
  /** The agent's suggestion for something the user asked to add, waiting for their answer. */
  proposal: Proposal | null;
  /** What the agent found when it last tried the system, or null when it has not been tried. */
  checks: Checks | null;
  /** What the canvas found when it looked up every place the map points to in the code. */
  proof?: ProofReport;
  /** One real case followed through the system, as the agent last wrote it down, or null when there is none. */
  trace?: Trace | null;
  /** Set on a copy saved with Share: when it was saved. Such a copy can be looked at but not changed. */
  shared?: string;
  /** The block whose code the agent is reading or writing right now, or null. */
  workingOn?: string | null;
  /** True until this project's map has been walked through once, so the first sight of it explains itself. */
  introduce?: boolean;
  /** The ways to run the project, as buttons above the map, with how each one's last run went. */
  runs?: RunButton[];
}


export type CheckResult = 'works' | 'broken' | 'untried';
/** What the agent found when it tried one block. */
export interface BlockCheck {
  id: string;
  result: CheckResult;
  /** One everyday sentence: what was tried, what went wrong, or why it could not be tried. */
  note: string;
  /** True when the block's code changed after it was tried, so the result no longer counts. */
  stale?: boolean;
}
/** Sent to the canvas when a file is opened in VS Code, so the map can go to the block that file belongs to. */
export interface FileOpened {
  type: 'opened';
  /** The file, as a path inside the project. */
  file: string;
  /** The block it belongs to: the one whose listed path fits it most closely. Null when no block covers it. */
  node: string | null;
}
/** What one block gave out for the example: a picture, a few bars, a small table or a few words. */
export interface Exhibit {
  /** A picture the agent saved: its path in the project. */
  image?: string;
  /** Where the canvas can load that picture from. Set by the canvas itself, never read from the agent's file. */
  src?: string;
  /** A handful of named amounts, such as how sure it is of each answer. */
  bars?: { label: string; value: number; shown: string }[];
  /** A small table, with the names of its columns when the agent gave them. */
  rows?: string[][];
  head?: string[];
  text?: string;
}
/** One step of a real example: what happened to it in one block. */
export interface TraceStep {
  /** The block it happens in. */
  at: string;
  /** One everyday sentence on what happens to this example here. */
  says: string;
  shows: Exhibit | null;
  /** True when the agent saw this come out of the running code; false when it worked it out by reading. */
  ran: boolean;
  /** What went wrong here when the code was run, if anything did. */
  problem: string;
}
/** One real case followed through the system: what goes in, and what each block makes of it. */
export interface Trace {
  /** What the example is, in a few everyday words: "A photo of a tabby cat at the door". */
  title: string;
  steps: TraceStep[];
  /** Set by the canvas when code the example passes through changed after it was made. */
  stale?: boolean;
  /** Set by the canvas: when the example was written down, so that one made again counts as new even if it reads the same. */
  made?: number;
}
/** The agent's report after trying the system and comparing the map with the code. */
export interface Checks {
  summary: string;
  blocks: BlockCheck[];
  /** Connections on the map that the agent could not find in the code. */
  doubts: { from: string; to: string; note: string }[];
}
/**
 * Why a place the map points to does not count. file: the file is not there. quote: the quoted
 * piece is not in it. owner: the file belongs to another block. short: the quote is too short to
 * tell one line from another. Empty when the place was found.
 */
export type ProofWhy = '' | 'file' | 'quote' | 'owner' | 'short';
/** What the canvas found at one place the map points to. */
export interface PlaceCheck {
  /** The line the quote was found on, counted from 1. 0 when it was not found. */
  line: number;
  why: ProofWhy;
}
/** Every place the map points to, looked up in the code: by block id, and by connection (see edgeKey). */
export interface ProofReport {
  blocks: Record<string, PlaceCheck[]>;
  edges: Record<string, PlaceCheck[]>;
}
/** A block or a connection that the canvas could not find in the code. */
export interface ProofGap {
  /** The block, or the two ends of the connection. */
  block?: string;
  from?: string;
  to?: string;
  /** none: the map names no place for it at all. */
  why: 'none' | Exclude<ProofWhy, ''>;
  /** The place that was not found, when the map names one. */
  place?: ProofPlace;
}
/** How the whole map stands when it is held against the code. */
export interface ProofSummary {
  /** How many blocks and connections should point to the code, or do. */
  need: number;
  /** How many of them were found there, every place of theirs. */
  found: number;
  /** True when nothing on the map points to the code: a map from before this was asked for, not one that fails it. */
  bare: boolean;
  gaps: ProofGap[];
}

/** How a block did, counting the blocks inside it. */
export interface CheckMark {
  result: 'works' | 'broken';
  note: string;
  /** The block itself or the blocks inside it that did not work. */
  broken: string[];
}

/** How the agent suggests fitting something new into the system, before any code is written. */
export interface Proposal {
  /** What the user asked for, in their words. */
  ask: string;
  /** Where it fits and why, in everyday words. */
  summary: string;
  /** For the plan of a whole new system: its name, and what it does for whom. */
  title?: string;
  about?: string;
  nodes: { id: string; label: string; kind: string; summary: string; story: string; parent: string | null }[];
  /** `main` marks the plan's main path, so it is drawn as the row the eye follows. */
  edges: { from: string; to: string; label: string; main?: boolean }[];
}

export interface LastChange {
  /** What was asked, in a few words. */
  title: string;
  /** How many files differ from before the task. */
  files: number;
  /** The blocks those files belong to, and blocks that are new. */
  blocks: string[];
  /** True after the change was undone; it can then be put back. */
  undone: boolean;
}

export type AgentId = 'claude' | 'codex';
/** What each agent is called. */
export const AGENT_LABEL: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex' };
export interface AgentInfo {
  id: AgentId;
  label: string;
}
/** map: draw an existing project. sync: bring the map back in step. build: a task in the user's words. */
export interface AgentSettings {
  /** auto uses the first agent found on the machine. */
  agent: 'auto' | AgentId;
  model: ModelChoice;
  /** How hard Claude Code thinks about each task. auto leaves it as Claude Code itself is set. */
  effort: Effort;
  runAgentIn: 'background' | 'terminal';
  /** yes lets the agent run the project's own programs in the background, shut inside the project folder with no internet. */
  letAgentTry: 'yes' | 'no';
  /** Claude Code model names per tier; an empty best model means the user's own Claude Code default. */
  bestModel: string;
  balancedModel: string;
  fastModel: string;
  /** The model that plans: turns a sketch or a wish into a plan before anything is built. Empty means the best model. */
  planModel: string;
  /** The same six for Codex. A model named by its family, such as astra, is the newest of that kind Codex offers. */
  codexModel: ModelChoice;
  codexEffort: CodexEffort;
  codexBestModel: string;
  codexBalancedModel: string;
  codexFastModel: string;
  codexPlanModel: string;
}
export type SettingKey = keyof AgentSettings;
/** Which settings hold the choices for each agent: its model and effort, and which model does what while tasks are matched to models. */
export const AGENT_SETTINGS = {
  claude: { model: 'model', effort: 'effort', best: 'bestModel', plan: 'planModel', balanced: 'balancedModel', fast: 'fastModel' },
  codex: { model: 'codexModel', effort: 'codexEffort', best: 'codexBestModel', plan: 'codexPlanModel', balanced: 'codexBalancedModel', fast: 'codexFastModel' },
} as const satisfies Record<AgentId, Record<string, SettingKey>>;

export interface Activity {
  /** The agent doing it. */
  agent: AgentId;
  /** What was asked, in a few words. */
  title: string;
  /** What the user typed, when they typed anything: the chat at the side shows the whole of it. */
  words?: string;
  /** What they asked to be done with those words, when it is not simply "do this": a plan, a suggestion. */
  kind?: string;
  /** The model doing it, or empty for the user's default. */
  model: string;
  /** The effort it was started with, when the user set one. */
  effort?: string;
  running: boolean;
  /** What the agent has done so far, oldest first. */
  steps: string[];
  /** The agent's closing message. */
  reply: string;
  error: string;
  /** Commands the agent wanted to run but may not run in the background. */
  denied: string[];
  /** True when the conversation can be carried on in a terminal. */
  canContinue: boolean;
  /** When the task started, so the card can show how long it has been going. */
  startedAt?: number;
  /** How long the task took, once it has finished. */
  tookMs?: number;
  /** The file the agent last read or wrote, from the project root, while the task is running. */
  file?: string;
}

/**
 * auto matches each task to a model. default leaves the model as the agent itself is set. Any
 * other value is the name of the model that does every task.
 */
export type ModelChoice = string;
/** The models the canvas offers by name. Claude Code reads each as the latest model of that family. */
export const MODELS: readonly { id: string; label: string; hint: string }[] = [
  { id: 'fable', label: 'Fable', hint: 'most capable' },
  { id: 'opus', label: 'Opus', hint: 'strong' },
  { id: 'sonnet', label: 'Sonnet', hint: 'balanced' },
  { id: 'haiku', label: 'Haiku', hint: 'fastest' },
];
/** What a model name may look like. It becomes a command-line argument, so it must be a name and nothing else. */
export const MODEL_NAME = /^[A-Za-z0-9][\w.:\[\]-]*$/;
/** True when a word is one slip of the fingers away from another: two neighbouring letters changed over, one letter missing, or one too many. */
function oneSlip(typed: string, meant: string): boolean {
  if (typed.length === meant.length) {
    const at = [...typed].findIndex((letter, i) => letter !== meant[i]);
    return at >= 0 && typed[at] === meant[at + 1] && typed[at + 1] === meant[at] && typed.slice(at + 2) === meant.slice(at + 2);
  }
  const [short, long] = typed.length < meant.length ? [typed, meant] : [meant, typed];
  if (long.length - short.length !== 1) return false;
  const at = [...short].findIndex((letter, i) => letter !== long[i]);
  return at < 0 || short.slice(at) === long.slice(at + 1);
}
/**
 * A model's name as Claude Code should be given it. A family name typed with a slip in it, such
 * as "fabel" or "Sonet", is read as that family: no model is called that, so what was meant is
 * not in doubt, and Claude Code would only refuse it. Any other name is passed on as it is.
 */
export function modelName(name: string): string {
  const typed = name.trim();
  // Only a bare word can be a family name: a full model name has digits and dashes in it.
  if (!/^[A-Za-z]+$/.test(typed)) return typed;
  const word = typed.toLowerCase();
  if (MODELS.some((m) => m.id === word)) return word;
  const meant = MODELS.filter((m) => oneSlip(word, m.id));
  return meant.length === 1 ? meant[0].id : typed;
}
/** A model's name as the canvas shows it: the family name for the ones it offers, otherwise as it was typed. */
export function modelLabel(name: string): string {
  return MODELS.find((m) => m.id === name.toLowerCase())?.label ?? name;
}
/** How hard the agent thinks about a task, from least to most. auto leaves it as Claude Code itself is set. */
export const EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
/**
 * The same for Codex, which has two levels more: ultra, where helpers share the work, and
 * persistent, where it goes on by itself for hours. Which of them there are depends on the model.
 */
export const CODEX_EFFORTS = [...EFFORTS, 'ultra', 'persistent'] as const;
export type CodexEffort = (typeof CODEX_EFFORTS)[number];
export const EFFORT_LABEL: Record<CodexEffort, string> = { auto: 'Default', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent' };

/** One model Codex offers, as Codex itself describes it. */
export interface CodexModel {
  /** The name Codex is started with, such as gpt-6.2-sol. */
  id: string;
  label: string;
  /** Which kind of model it is, whatever its version: "sol" for gpt-6.2-sol. Empty when its name does not say. */
  family: string;
  /** What it is good for, in Codex's own words. */
  hint: string;
  /** The levels of effort it has, from least to most. */
  efforts: CodexEffort[];
  /** True when there is a newer one of its kind. */
  older: boolean;
}
/** Which kind of model a name stands for, and which version of it: "gpt-6.2-sol" is version 6.2 of "gpt sol", of the family "sol". Null when the name does not say. */
function versionOf(id: string): { kind: string; family: string; version: number[] } | null {
  const said = /^([a-z]+)-(\d+(?:\.\d+)*)(?:-(.+))?$/i.exec(id);
  return said && { kind: `${said[1]} ${said[3] ?? ''}`, family: (said[3] ?? '').toLowerCase(), version: said[2].split('.').map(Number) };
}
function newer(a: number[], b: number[]): boolean {
  const at = a.findIndex((n, i) => n !== (b[i] ?? 0));
  return at >= 0 && a[at] > (b[at] ?? 0);
}
/** What Codex says a model is good for, short enough to stand beside its name: "Our most capable model." becomes "most capable model". */
function inShort(description: string): string {
  const said = description.split(/(?<=[.!?])\s/)[0].replace(/[.!]+$/, '').replace(/^(?:our|the|an?)\s+/i, '');
  return /^[A-Z][a-z]/.test(said) ? said[0].toLowerCase() + said.slice(1) : said;
}
/**
 * The models Codex offers, read from the list it prints when it is asked for them: those its own
 * picker shows, in its order. It keeps the old ones beside the new, more than anyone wants to
 * choose from, so one with a newer version, or with a follow-up Codex itself names, is marked.
 */
export function readCodexModels(raw: unknown): CodexModel[] {
  const list = raw && typeof raw === 'object' ? (raw as { models?: unknown }).models : null;
  if (!Array.isArray(list)) return [];
  const offered = new Map<string, Record<string, unknown>>();
  for (const m of list) {
    // The name becomes a command-line argument, so it must be a name and nothing else.
    if (m && typeof m === 'object' && m.visibility === 'list' && MODEL_NAME.test(str(m.slug)) && !offered.has(str(m.slug))) offered.set(str(m.slug), m);
  }
  const versions = [...offered.keys()].map(versionOf);
  return [...offered]
    .sort(([, a], [, b]) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .map(([id, m]) => {
      const own = versionOf(id);
      const levels = (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []).map((l: unknown) => str((l as { effort?: unknown } | null)?.effort));
      return {
        id,
        label: str(m.display_name) || id,
        family: own?.family ?? '',
        hint: inShort(str(m.description)),
        // Only levels the canvas knows, in the canvas's own order.
        efforts: CODEX_EFFORTS.filter((level) => level !== 'auto' && levels.includes(level)),
        older: !!m.upgrade || (!!own && versions.some((v) => v?.kind === own.kind && newer(v.version, own.version))),
      };
    });
}
/**
 * The Codex model a setting names. A full name is that model. A family, such as "astra", is the
 * newest model of that kind Codex offers, so the choice still holds when a new one comes out.
 * Empty, which leaves the model as Codex itself is set, when Codex offers none of that kind.
 */
export function codexModelNamed(models: CodexModel[] | null | undefined, name: string): string {
  // Only a bare word can be a family: a full name has digits or dashes in it.
  if (!/^[A-Za-z]+$/.test(name)) return name;
  const word = name.toLowerCase();
  const kin = (models ?? []).filter((m) => m.family === word);
  return kin.reduce<CodexModel | null>((best, m) => (best && !newer(versionOf(m.id)!.version, versionOf(best.id)!.version) ? best : m), null)?.id ?? '';
}
/** The Codex models that do the work as things are set: the one that is picked or, on automatic, those that tasks are matched to. */
export function codexAtWork(models: CodexModel[] | null | undefined, s: Pick<AgentSettings, 'codexModel' | 'codexBestModel' | 'codexPlanModel' | 'codexBalancedModel'>): string[] {
  if (s.codexModel !== 'auto') return [s.codexModel];
  return [...new Set([s.codexBestModel, s.codexPlanModel, s.codexBalancedModel].map((name) => codexModelNamed(models, name)).filter(Boolean))];
}
/**
 * The levels of effort there are to pick from: those of the models that do the work, as far as any
 * of them goes. While Codex picks the model itself, or the one named is not on its list, those
 * that every model has.
 */
export function codexEfforts(models: CodexModel[] | null | undefined, names: string | string[]): CodexEffort[] {
  const picked = (models ?? []).filter((m) => (typeof names === 'string' ? m.id === names : names.includes(m.id)));
  if (picked.length) return CODEX_EFFORTS.filter((level) => picked.some((m) => m.efforts.includes(level)));
  const known = (models ?? []).filter((m) => m.efforts.length);
  return known.length ? known[0].efforts.filter((level) => known.every((m) => m.efforts.includes(level))) : ['low', 'medium', 'high'];
}
/**
 * The effort a task is started with: the one that was picked or, for a model that does not go
 * that far, the most it has below that. Codex itself does not look: it passes on any word it is
 * given, also a level the model does not have.
 */
export function effortFor(models: CodexModel[] | null | undefined, names: string | string[], picked: CodexEffort): CodexEffort {
  const most = CODEX_EFFORTS.indexOf(picked);
  return codexEfforts(models, names).filter((level) => CODEX_EFFORTS.indexOf(level) <= most).at(-1) ?? 'auto';
}
/** A model as the canvas calls it: by its family for Claude Code, as Codex itself calls it for Codex. Empty for one that is left to the agent's own setting. */
export function modelCalled(agent: AgentId, name: string, models?: CodexModel[] | null): string {
  if (agent === 'claude') return name && modelLabel(name);
  const id = codexModelNamed(models, name);
  return models?.find((m) => m.id === id)?.label ?? id;
}
/** In one sentence, which model does what while tasks are matched to models automatically. */
export function modelPlan(agent: AgentId, s: AgentSettings, models?: CodexModel[] | null): string {
  const set = AGENT_SETTINGS[agent];
  // A level with no model named is left to whatever the user set in the agent itself.
  const called = (name: string) => modelCalled(agent, name, models) || `your ${AGENT_LABEL[agent]} default`;
  const hard = called(s[set.best]);
  const plans = s[set.plan] ? called(s[set.plan]) : hard;
  const rest = called(s[set.balanced]);
  const said =
    plans === hard
      ? hard === rest
        ? `${hard} does every task.`
        : `${hard} plans, draws the map and builds what is hard; ${rest} does the rest.`
      : hard === rest
        ? `${plans} plans; ${rest} does the rest.`
        : `${plans} plans; ${hard} draws the map and builds what is hard; ${rest} does the rest.`;
  return said.replace(/^your/, 'Your');
}
/** plain asks the agent to reword the map for someone who does not program. */
/** check tries the system and marks each block as working or not; it does not change code. */
/** trace follows one real example through the system and writes down what each block makes of it; it does not change code either. */
/** run writes the ways to run the project into the map, for the buttons above it; it changes nothing else. */
export type AgentTask = 'map' | 'sync' | 'build' | 'plain' | 'check' | 'trace' | 'run';

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'saveLayout'; layout: Layout }
  | { type: 'setItems'; items: Item[] }
  /** Opens a file beside the map; with `line`, at that line, counted from 1. */
  | { type: 'openFile'; path: string; line?: number }
  | { type: 'send'; via: 'clipboard' | 'agent' }
  | { type: 'runAgent'; task: AgentTask; text?: string }
  /** Asks the agent to draw the inside of one block that has not been opened yet. */
  | { type: 'mapInside'; node: string }
  /** The user opened or picked this block: show where its code lives in the file list. */
  | { type: 'follow'; node: string }
  | { type: 'setSetting'; key: SettingKey; value: string }
  | { type: 'openSettings' }
  | { type: 'stopAgent' }
  | { type: 'continueInTerminal' }
  | { type: 'dismissActivity' }
  /** The next request starts a chat of its own: the agent begins it with nothing remembered. */
  | { type: 'newChat' }
  /** Goes back to a chat that is kept: what is asked next carries it on. */
  | { type: 'openChat'; chat: number }
  /** Removes one chat, after asking. */
  | { type: 'deleteChat'; chat: number }
  | { type: 'clearSent' }
  | { type: 'createExample' }
  | { type: 'undoChange' }
  | { type: 'propose'; text: string; inside: string | null }
  /** Asks the agent to turn the sketch on the canvas, the words typed, or both into a plan. It writes no code. */
  | { type: 'plan'; text: string; inside: string | null }
  | { type: 'proposalRevise'; text: string }
  | { type: 'proposalAccept' }
  | { type: 'proposalDiscard' }
  | { type: 'share' }
  | { type: 'introduced' }
  | { type: 'getAgent'; agent: AgentId }
  /** Runs the command of one run button; with `command`, the user's own change to it, which is kept for next time. */
  | { type: 'run'; name: string; command?: string }
  | { type: 'stopRun'; name: string }
  /** Keeps the user's change to a run button's command without running it. */
  | { type: 'editRun'; name: string; command: string }
  /** Puts a run button's command back to what the map says. */
  | { type: 'resetRun'; name: string }
  /** Opens the address a running program shows its pages at. */
  | { type: 'openRun'; name: string };

const ARROW = '→';
export const edgeKey = (from: string, to: string): string => from + ARROW + to;

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function strList(v: unknown): string[] {
  if (typeof v === 'string') v = [v];
  if (!Array.isArray(v)) return [];
  return v.map(str).filter(Boolean);
}

/** The places in the code a block or a connection points to, as far as they can be looked up: each names a file. */
function proofList(v: unknown): ProofPlace[] {
  const list: unknown[] = Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : [];
  const places: ProofPlace[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const file = claimPath(str(p.file));
    if (!file) continue;
    const line = Math.floor(Number(p.line));
    places.push({ file, line: line > 0 && Number.isFinite(line) ? line : 0, quote: str(p.quote) || str(p.text), note: str(p.note) });
    if (places.length === PROOF_PLACES) break;
  }
  return places;
}

/** Turns whatever the agent wrote into a well-formed graph and lists what was wrong with it. */
export function normalizeGraph(raw: unknown): { graph: Graph; problems: string[] } {
  const problems: string[] = [];
  const graph: Graph = { title: 'Untitled system', about: '', nodes: [], edges: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push('graph.json must be a JSON object with "nodes" and "edges".');
    return { graph, problems };
  }
  const input = raw as Record<string, unknown>;
  if (str(input.title)) graph.title = str(input.title);
  graph.about = str(input.about);

  const byId = new Map<string, GraphNode>();
  for (const n of Array.isArray(input.nodes) ? (input.nodes as Record<string, unknown>[]) : []) {
    if (!n || typeof n.id !== 'string' || !n.id.trim()) {
      problems.push('A block has no "id" and was skipped.');
      continue;
    }
    const id = n.id.trim();
    if (byId.has(id)) {
      problems.push(`Two blocks share the id "${id}"; the second was skipped.`);
      continue;
    }
    const known = STATUSES.includes(n.status as Status);
    if (n.status !== undefined && !known) {
      problems.push(`Block "${id}" has the unknown status "${String(n.status)}"; shown as planned.`);
    }
    const node: GraphNode = {
      id,
      label: str(n.label) || id,
      kind: str(n.kind),
      summary: str(n.summary),
      story: str(n.story),
      status: known ? (n.status as Status) : 'planned',
      parent: str(n.parent) || null,
      inputs: strList(n.inputs),
      outputs: strList(n.outputs),
      files: strList(n.files),
      ...(n.deeper === true ? { deeper: true } : {}),
    };
    const proof = proofList(n.proof);
    if (proof.length) node.proof = proof;
    byId.set(id, node);
    graph.nodes.push(node);
  }

  for (const node of graph.nodes) {
    if (node.parent && !byId.has(node.parent)) {
      problems.push(`Block "${node.id}" names a missing parent "${node.parent}"; shown at the top level.`);
      node.parent = null;
    }
  }
  for (const node of graph.nodes) {
    const seen = new Set([node.id]);
    let p = node.parent;
    while (p) {
      if (seen.has(p)) {
        problems.push(`Block "${node.id}" is inside itself through its parents; shown at the top level.`);
        node.parent = null;
        break;
      }
      seen.add(p);
      p = byId.get(p)!.parent;
    }
  }

  const seenEdges = new Set<string>();
  for (const e of Array.isArray(input.edges) ? (input.edges as Record<string, unknown>[]) : []) {
    const from = e ? str(e.from) : '';
    const to = e ? str(e.to) : '';
    if (!from || !to) {
      problems.push('A connection is missing "from" or "to" and was skipped.');
      continue;
    }
    if (!byId.has(from) || !byId.has(to)) {
      problems.push(`The connection ${from} ${ARROW} ${to} names a block that does not exist and was skipped.`);
      continue;
    }
    if (from === to || seenEdges.has(edgeKey(from, to))) continue;
    seenEdges.add(edgeKey(from, to));
    const proof = proofList(e.proof);
    graph.edges.push({ from, to, label: str(e.label), ...(e.main === true ? { main: true } : {}), ...(proof.length ? { proof } : {}) });
  }
  if (input.run !== undefined && input.run !== null) graph.run = runList(input.run, byId, problems);
  return { graph, problems };
}

// ---- ways to run it ----------------------------------------------------------

/** The most ways to run it a map keeps: a few, so the list behind More reads at a glance. */
export const RUN_MAX = 6;
/** The most of them that stand on the map as buttons: the ones marked main. The others wait in the list. */
export const RUN_MAIN_MAX = 3;
/** The longest command a run button takes, from the map or typed by the user: longer is no command anyone types. */
export const RUN_LENGTH = 2000;
/** The step offered for a map of code that does not say yet how the project is run. */
export const RUN_STEP = 'Add ways to run it';
/** The step offered for a map that lists ways to run it but marks none as the main one, so none stands on the map. */
export const RUN_MAIN_STEP = 'Pick the main way to run it';

/**
 * The ways to run the project as the map lists them. One that could not be run as written is
 * left out, and the problems say why: no name or command, more than one line, a name used twice,
 * or a folder outside the project. Past the first few marked main, the others go to the list.
 */
function runList(raw: unknown, blocks: ReadonlyMap<string, GraphNode>, problems: string[]): RunCommand[] {
  if (!Array.isArray(raw)) {
    problems.push('"run" must be a list of run buttons; it was left out.');
    return [];
  }
  const out: RunCommand[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const entry = r && typeof r === 'object' ? r : {};
    const name = str(entry.name).replace(/\s+/g, ' ');
    const command = typeof entry.command === 'string' ? entry.command.replace(/\t/g, ' ').trim() : '';
    if (!name || !command) {
      problems.push('A run button has no "name" or no "command" and was left out.');
      continue;
    }
    if (/[\r\n]/.test(command)) {
      problems.push(`The run button "${name}" is more than one line and was left out.`);
      continue;
    }
    if (/[\u0000-\u001f\u007f]/.test(command) || command.length > RUN_LENGTH) {
      problems.push(`The run button "${name}" has a command that cannot be typed as it is and was left out.`);
      continue;
    }
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) {
      problems.push(`Two run buttons are called "${name}"; the second was left out.`);
      continue;
    }
    const folder = str(entry.folder).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    if (folder.startsWith('/') || /^[A-Za-z]:/.test(folder) || folder.split('/').includes('..')) {
      problems.push(`The run button "${name}" runs in a folder outside the project and was left out.`);
      continue;
    }
    if (out.length === RUN_MAX) {
      problems.push(`Only the first ${RUN_MAX} run buttons are shown.`);
      break;
    }
    const at = str(entry.at);
    if (at && !blocks.has(at)) problems.push(`The run button "${name}" names a block "${at}" that is not on the map.`);
    const opens = str(entry.opens);
    const web = /^https?:\/\/[^\s"'<>\\]+$/i.test(opens) ? opens : '';
    if (opens && !web) problems.push(`The run button "${name}" opens "${opens}", which is not a web address.`);
    const main = entry.main === true && out.filter((o) => o.main).length < RUN_MAIN_MAX;
    if (entry.main === true && !main) problems.push(`Only ${RUN_MAIN_MAX} run buttons stand on the map; "${name}" waits in the list behind More.`);
    out.push({
      name,
      command,
      about: str(entry.about),
      ...(main ? { main: true } : {}),
      ...(at && blocks.has(at) ? { at } : {}),
      ...(folder && folder !== '.' ? { folder } : {}),
      ...(web ? { opens: web } : {}),
    });
  }
  return out;
}

/**
 * What the agent is asked when a run button ended with a problem: which button, the command it
 * ran and how it ended, so the agent can run it itself and see what goes wrong.
 */
export function runFixRequest(b: RunButton): string {
  const where = b.folder ? ` in the folder ${b.folder}` : '';
  const changed = b.command !== b.original ? ` (the user changed it from ${b.original})` : '';
  const how = b.code !== undefined ? `stopped with exit code ${b.code}` : 'stopped with a problem';
  return `Fix “${b.name}”. It runs ${b.command}${where}${changed}, and that ${how}. Run it yourself to see what goes wrong, and fix the project so the button works.`;
}

export function normalizeItems(raw: unknown): Item[] {
  const items: Item[] = [];
  const holder = raw as { items?: unknown } | null | undefined;
  const list = holder && Array.isArray(holder.items) ? (holder.items as Record<string, unknown>[]) : [];
  for (const it of list) {
    if (!it || typeof it !== 'object' || typeof it.id !== 'string') continue;
    const base = { id: it.id, state: it.state === 'sent' ? ('sent' as const) : it.state === 'planned' ? ('planned' as const) : ('draft' as const) };
    if (it.type === 'prompt' && str(it.node) && str(it.text)) {
      items.push({ ...base, type: 'prompt', node: str(it.node), text: str(it.text) });
    } else if (it.type === 'removeNode' && str(it.node)) {
      items.push({ ...base, type: 'removeNode', node: str(it.node) });
    } else if (it.type === 'addNode' && str(it.tempId)) {
      items.push({
        ...base,
        type: 'addNode',
        tempId: str(it.tempId),
        label: str(it.label) || 'New block',
        summary: str(it.summary),
        parent: str(it.parent) || null,
      });
    } else if ((it.type === 'addEdge' || it.type === 'removeEdge') && str(it.from) && str(it.to)) {
      items.push({ ...base, type: it.type, from: str(it.from), to: str(it.to), label: str(it.label) });
    } else if (it.type === 'note' && str(it.text)) {
      items.push({ ...base, type: 'note', text: str(it.text) });
    }
  }
  return items;
}

export function indexGraph(graph: Graph): GraphIndex {
  const byId = new Map<string, GraphNode>();
  const children = new Map<string, GraphNode[]>();
  for (const n of graph.nodes) byId.set(n.id, n);
  for (const n of graph.nodes) {
    const key = n.parent || '';
    if (!children.has(key)) children.set(key, []);
    children.get(key)!.push(n);
  }
  return { byId, children };
}

// ---- a map kept in layers ----------------------------------------------------

/** The file, next to graph.json, that holds the inside of one block. */
export function layerFile(id: string): string {
  return `${LAYER_DIR}/${id.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '') || 'block'}.json`;
}

/**
 * Puts a map that is kept in layers back together: graph.json holds the top, and each file in
 * the folder of layers holds the inside of one block. The result is read like a map written as
 * one file. `where` says which file each block is written in.
 */
export function mergeLayers(top: unknown, layers: LayerFile[]): { raw: unknown; problems: string[]; where: Record<string, string> } {
  const problems: string[] = [];
  const where: Record<string, string> = {};
  if (!top || typeof top !== 'object' || Array.isArray(top)) return { raw: top, problems, where };
  const base = top as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  const idOf = (n: Record<string, unknown>) => (n && typeof n.id === 'string' ? n.id.trim() : '');
  const nodes = [...list(base.nodes)];
  const edges = [...list(base.edges)];
  for (const n of nodes) if (idOf(n)) where[idOf(n)] ??= 'graph.json';

  let kept: { file: string; of: string; nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] }[] = [];
  for (const layer of layers) {
    const file = `${LAYER_DIR}/${layer.name}`;
    const raw = layer.raw as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push(`${file} is not a map of blocks and was left out.`);
      continue;
    }
    kept.push({ file, of: str(raw.of) || layer.name.replace(/\.json$/i, ''), nodes: list(raw.nodes), edges: list(raw.edges) });
  }
  // A layer whose block is gone is left out, and so is anything drawn inside what it held.
  for (;;) {
    const ids = new Set([...Object.keys(where), ...kept.flatMap((l) => l.nodes.map(idOf))]);
    const orphan = kept.find((l) => !ids.has(l.of));
    if (!orphan) break;
    problems.push(`${orphan.file} draws the inside of "${orphan.of}", which is not on the map, so it was left out.`);
    kept = kept.filter((l) => l !== orphan);
  }
  for (const layer of kept) {
    for (const n of layer.nodes) {
      const inner = n && typeof n === 'object' ? { ...n, parent: str(n.parent) || layer.of } : n;
      nodes.push(inner);
      if (idOf(n)) where[idOf(n)] ??= layer.file;
    }
    edges.push(...layer.edges);
  }
  return { raw: { ...base, nodes, edges }, problems, where };
}

// ---- where the code is -------------------------------------------------------

export function isSource(file: string): boolean {
  const name = file.slice(file.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  // A name that starts with a dot is a hidden settings file, not a part of the system; a squeezed
  // copy made for shipping (app.min.js) is not something anyone wrote.
  return dot > 0 && !name.startsWith('.') && !/\.min\.[^.]+$/i.test(name) && SOURCE_EXT.has(name.slice(dot + 1).toLowerCase());
}

/** A path as a block lists it, in the one form the canvas compares: no "./" in front, no "/" behind. */
export function claimPath(listed: string): string {
  const path = listed.replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  return path === '.' ? '' : path;
}

/** The listed path that fits a file most closely: the file itself, else the nearest folder around it, else the whole project. */
export function closestClaim(file: string, listed: { has(path: string): boolean }): string | undefined {
  if (listed.has(file)) return file;
  for (let i = file.lastIndexOf('/'); i > 0; i = file.lastIndexOf('/', i - 1)) {
    const dir = file.slice(0, i);
    if (listed.has(dir)) return dir;
  }
  return listed.has('') ? '' : undefined;
}

/**
 * The one place that stands for a block in the file list. The folder its listed paths share, when
 * the block fills that folder; failing that the one path that holds most of its code; failing that
 * the folder they share after all. `heldBy` is how many source files each listed path gives the
 * block, `under` how many there are below each folder, `total` how many the block covers.
 */
function home(
  claims: string[],
  dirs: ReadonlySet<string>,
  heldBy: ReadonlyMap<string, number>,
  under: ReadonlyMap<string, number>,
  total: number
): { path: string; folder: boolean } {
  const listed = [...new Set(claims)];
  if (!listed.length) return { path: '', folder: false };
  const one = (c: string) => ({ path: c, folder: dirs.has(c) });
  if (listed.length === 1) return one(listed[0]);
  const folderOf = (c: string) => (dirs.has(c) ? c : c.includes('/') ? c.slice(0, c.lastIndexOf('/')) : '');
  let common = folderOf(listed[0]).split('/').filter(Boolean);
  for (const c of listed) {
    const parts = folderOf(c).split('/').filter(Boolean);
    let i = 0;
    while (i < common.length && i < parts.length && common[i] === parts[i]) i++;
    common = common.slice(0, i);
  }
  const shared = common.join('/');
  if (shared && total > 0 && under.get(shared) === total) return { path: shared, folder: true };
  // The first listed wins a tie, so paths with nothing in common are stood for by the first.
  let most = listed[0];
  for (const c of listed) if ((heldBy.get(c) || 0) > (heldBy.get(most) || 0)) most = c;
  if ((heldBy.get(most) || 0) * 2 > total) return one(most);
  return shared ? { path: shared, folder: true } : one(most);
}

/**
 * Gives every source file to the one block whose listed path fits it most closely, then says for
 * each block how many source files it covers and which folder holds its code. `files` is every
 * file in the project, from the project root. Source files no block covers come back as `unclaimed`.
 */
export function places(graph: Graph, files: string[]): { places: Record<string, Place>; unclaimed: string[] } {
  const index = indexGraph(graph);
  const leaf = (id: string) => !(index.children.get(id) || []).length;
  // Every folder that holds a file, so a listed folder can be told from a listed file.
  const dirs = new Set<string>(['']);
  for (const f of files) {
    for (let i = f.lastIndexOf('/'); i > 0; i = f.lastIndexOf('/', i - 1)) {
      const dir = f.slice(0, i);
      if (dirs.has(dir)) break;
      dirs.add(dir);
    }
  }

  // When two blocks list the same path, the one with nothing inside it has it.
  const owner = new Map<string, string>();
  for (const n of graph.nodes) {
    for (const f of n.files) {
      const claim = claimPath(f);
      const had = owner.get(claim);
      if (had === undefined || (!leaf(had) && leaf(n.id))) owner.set(claim, n.id);
    }
  }
  const own = new Map<string, number>();
  // How many source files each listed path brings its block, and how many lie below each folder.
  const heldBy = new Map<string, number>();
  const under = new Map<string, number>();
  const unclaimed: string[] = [];
  for (const f of files) {
    if (!isSource(f)) continue;
    // The closest listed path: the file itself, then each folder around it, then the whole project.
    let claim = owner.has(f) ? f : undefined;
    for (let i = f.lastIndexOf('/'); ; i = i > 0 ? f.lastIndexOf('/', i - 1) : -1) {
      const dir = i > 0 ? f.slice(0, i) : '';
      under.set(dir, (under.get(dir) || 0) + 1);
      if (claim === undefined && owner.has(dir)) claim = dir;
      if (i <= 0) break;
    }
    if (claim === undefined) {
      unclaimed.push(f);
      continue;
    }
    const who = owner.get(claim)!;
    own.set(who, (own.get(who) || 0) + 1);
    heldBy.set(claim, (heldBy.get(claim) || 0) + 1);
  }

  const out: Record<string, Place> = {};
  const visit = (n: GraphNode): { files: number; claims: string[] } => {
    let total = own.get(n.id) || 0;
    const claims = n.files.map(claimPath);
    for (const child of index.children.get(n.id) || []) {
      const inner = visit(child);
      total += inner.files;
      claims.push(...inner.claims);
    }
    out[n.id] = { ...home(claims, dirs, heldBy, under, total), files: total };
    return { files: total, claims };
  };
  for (const n of index.children.get('') || []) visit(n);
  return { places: out, unclaimed: unclaimed.sort() };
}

/**
 * Where the source files are, for an agent planning a map of something too large to read: each
 * folder with the number of source files in it, the fullest first, three levels down from each
 * starting folder, and how many of them lie directly in a folder that also has folders inside.
 * `roots` are the folders to start from; the project itself by default.
 */
export function folderOverview(sources: string[], roots: string[] = ['']): string {
  const held = new Map<string, number>();
  const kids = new Map<string, Set<string>>();
  for (const f of sources) {
    let child = '';
    for (let i = f.lastIndexOf('/'); ; i = i > 0 ? f.lastIndexOf('/', i - 1) : -1) {
      const dir = i > 0 ? f.slice(0, i) : '';
      held.set(dir, (held.get(dir) || 0) + 1);
      if (child) {
        if (!kids.has(dir)) kids.set(dir, new Set());
        kids.get(dir)!.add(child);
      }
      if (i <= 0) break;
      child = dir;
    }
  }
  const SHOWN = [12, 8];
  const lines: string[] = [];
  const say = (start: string, depth: number) => {
    // A folder that holds nothing but one other folder is named together with it.
    let dir = start;
    for (;;) {
      const only = [...(kids.get(dir) || [])];
      if (only.length !== 1 || held.get(only[0]) !== held.get(dir)) break;
      dir = only[0];
    }
    const inner = [...(kids.get(dir) || [])].sort((a, b) => held.get(b)! - held.get(a)! || a.localeCompare(b));
    const many = inner.length > (SHOWN[depth] ?? 0) && inner.length > 1 ? `, in ${inner.length} folders` : '';
    // Files that lie loose beside the folders are easy to overlook, and are often the heart of the thing.
    const loose = (held.get(dir) || 0) - inner.reduce((sum, k) => sum + held.get(k)!, 0);
    const here = inner.length && loose > 0 ? ` (${loose} directly here)` : '';
    lines.push(`${'  '.repeat(depth)}${dir || '.'}/  ${held.get(dir) || 0}${here}${many}`);
    const shown = SHOWN[depth];
    if (!shown) return;
    for (const k of inner.slice(0, shown)) say(k, depth + 1);
    if (inner.length > shown) lines.push(`${'  '.repeat(depth + 1)}… and ${inner.length - shown} more folders`);
  };
  for (const root of [...new Set(roots.map(claimPath))]) if (held.has(root)) say(root, 0);
  return lines.join('\n');
}

/** True for a block that can be opened further: it covers a lot, and nothing is drawn inside it yet. */
export function undrawn(node: Pick<GraphNode, 'deeper' | 'requested'>, childCount: number, files = 0): boolean {
  return !node.requested && childCount === 0 && (node.deeper === true || files > DEEP_FILES);
}

/** A number of things the way a person writes it: 3,036. */
export function count(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The graph plus the blocks and connections the user has asked for but the agent has not built yet. */
export function withRequests(graph: Graph, items: Item[]): Graph {
  const nodes = graph.nodes.map((n) => ({ ...n }));
  const ids = new Set(nodes.map((n) => n.id));
  for (const it of items) {
    if (it.type !== 'addNode' || ids.has(it.tempId)) continue;
    ids.add(it.tempId);
    nodes.push({
      id: it.tempId,
      label: it.label,
      kind: it.kind ?? '',
      summary: it.summary,
      story: it.story ?? '',
      status: 'planned',
      parent: it.parent && ids.has(it.parent) ? it.parent : null,
      inputs: [],
      outputs: [],
      files: [],
      requested: true,
      requestState: it.state,
      requestId: it.id,
    });
  }
  const edges = graph.edges.map((e) => ({ ...e }));
  const have = new Set(edges.map((e) => edgeKey(e.from, e.to)));
  for (const it of items) {
    if (it.type !== 'addEdge' || !ids.has(it.from) || !ids.has(it.to)) continue;
    if (have.has(edgeKey(it.from, it.to))) continue;
    have.add(edgeKey(it.from, it.to));
    edges.push({ from: it.from, to: it.to, label: it.label, requested: true, requestId: it.id, ...(it.main ? { main: true } : {}) });
  }
  return { title: graph.title, about: graph.about, nodes, edges };
}

/**
 * A sketch: blocks the user drew by hand and has not had built, with the connections drawn
 * alongside them. Null when no new block is waiting; a connection by itself is a plain request.
 */
export interface Sketch {
  blocks: AddNodeItem[];
  links: EdgeItem[];
}
export function sketchOf(items: Item[]): Sketch | null {
  const blocks = items.filter((i): i is AddNodeItem => i.type === 'addNode' && i.state !== 'sent');
  if (!blocks.length) return null;
  return { blocks, links: items.filter((i): i is EdgeItem => i.type === 'addEdge' && i.state !== 'sent') };
}

/** Marks the sketch as handed to the agent to plan from. Anything planned earlier goes back to being a draft. */
export function planSketch(items: Item[]): Item[] {
  const sketch = sketchOf(items);
  const mine = new Set(sketch ? [...sketch.blocks, ...sketch.links].map((i) => i.id) : []);
  return items.map((i) => (mine.has(i.id) ? { ...i, state: 'planned' as const } : i.state === 'planned' ? { ...i, state: 'draft' as const } : i));
}

/** The plan was dropped: the sketch it was made from is the user's to change again. */
export function unplanSketch(items: Item[]): Item[] {
  return items.map((i) => (i.state === 'planned' ? { ...i, state: 'draft' as const } : i));
}

/** The plan is being built: the sketch it was made from has served its purpose. */
export function builtSketch(items: Item[]): Item[] {
  return items.filter((i) => i.state !== 'planned');
}

/** What the canvas draws as asked for: while the agent's plan is on show, it stands in for the sketch it was made from. */
export function shownItems(items: Item[], proposal: Proposal | null): Item[] {
  if (!proposal) return items;
  return [...items.filter((i) => i.state !== 'planned'), ...proposalItems(proposal)];
}

/**
 * The sketch in words, for the agent that turns it into a plan: each block the user drew, where
 * they put it and anything they wrote on it, then the connections they drew. Other changes waiting
 * on the canvas are listed after it, so the plan does not trip over them.
 */
export function sketchText(graph: Graph, items: Item[]): string {
  const sketch = sketchOf(items);
  if (!sketch) return '';
  const index = indexGraph(graph);
  const number = new Map(sketch.blocks.map((b, i) => [b.tempId, i + 1]));
  const drawn = new Map(sketch.blocks.map((b) => [b.tempId, b]));
  const name = (id: string): string => {
    const mine = drawn.get(id);
    if (mine) return `block ${number.get(id)} "${mine.label}"`;
    const there = index.byId.get(id);
    return there ? `"${there.label}" (existing block, id "${id}")` : `"${id}"`;
  };
  const lines = ['Blocks the user drew (new, nothing built):'];
  for (const b of sketch.blocks) {
    const where = b.parent ? `inside ${name(b.parent)}` : 'at the top level';
    const unnamed = b.label === 'New block' ? ' (they gave it no name)' : '';
    lines.push(`${number.get(b.tempId)}. "${b.label}"${unnamed}, ${where}${b.summary ? `. They wrote: ${b.summary.replace(/\s*\n\s*/g, ' ')}` : ''}`);
  }
  if (sketch.links.length) {
    lines.push('', 'Connections the user drew:');
    for (const l of sketch.links) lines.push(`- ${name(l.from)} ${ARROW} ${name(l.to)}${l.label ? `, carrying: ${l.label}` : ''}`);
  } else {
    lines.push('', 'The user drew no connections between them.');
  }
  const rest: string[] = [];
  for (const it of items) {
    if (it.state === 'sent') continue;
    if (it.type === 'prompt') rest.push(`- Change ${name(it.node)}: ${it.text.replace(/\s*\n\s*/g, ' ')}`);
    else if (it.type === 'removeNode') rest.push(`- Remove ${name(it.node)}`);
    else if (it.type === 'removeEdge') rest.push(`- Disconnect ${name(it.from)} ${ARROW} ${name(it.to)}`);
    else if (it.type === 'note') rest.push(`- ${it.text.replace(/\s*\n\s*/g, ' ')}`);
  }
  if (rest.length) lines.push('', 'Other changes the user has marked on the canvas. They will be made together with this plan when it is built, so take them into account, but do not put them in the plan:', ...rest);
  return lines.join('\n');
}

function pathTo(index: GraphIndex, levelId: string | null): GraphNode[] {
  const chain: GraphNode[] = [];
  let id = levelId;
  while (id && index.byId.has(id)) {
    chain.unshift(index.byId.get(id)!);
    id = index.byId.get(id)!.parent;
  }
  return chain;
}

function descendantIds(index: GraphIndex, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    for (const child of index.children.get(stack.pop()!) || []) {
      out.push(child.id);
      stack.push(child.id);
    }
  }
  return out;
}

/**
 * What one level of the canvas shows: the blocks directly inside `levelId` (null = top level),
 * connections lifted to those blocks, and stubs for anything a connection reaches beyond the level.
 */
export function levelView(
  graph: Graph,
  levelId: string | null,
  items: Item[] = [],
  drift: Drift = {},
  expanded: ReadonlySet<string> = new Set()
): LevelView {
  const full = withRequests(graph, items);
  const index = indexGraph(full);
  const level = levelId && index.byId.has(levelId) ? levelId : null;

  const levelChain = new Set(pathTo(index, level).map((n) => n.id));
  const removing = new Set(items.flatMap((i) => (i.type === 'removeNode' ? [i.node] : [])));
  const removedEdges = new Set(items.flatMap((i) => (i.type === 'removeEdge' ? [edgeKey(i.from, i.to)] : [])));
  const promptCount = new Map<string, number>();
  for (const it of items) {
    if (it.type === 'prompt') promptCount.set(it.node, (promptCount.get(it.node) || 0) + 1);
  }

  const describe = (n: GraphNode, inside: string | null): ViewNode => {
    const family = [n.id, ...descendantIds(index, n.id)];
    const changed: string[] = [];
    const missing: string[] = [];
    let prompts = 0;
    for (const id of family) {
      prompts += promptCount.get(id) || 0;
      const d = drift[id];
      if (!d) continue;
      changed.push(...(d.changed || []));
      missing.push(...(d.missing || []));
    }
    return {
      ...n,
      childCount: (index.children.get(n.id) || []).length,
      removing: removing.has(n.id),
      prompts,
      changed,
      missing,
      expanded: expanded.has(n.id) && (index.children.get(n.id) || []).length > 0,
      inside,
    };
  };
  // A block opened in place brings the blocks inside it into the view, and so on down.
  const nodes: ViewNode[] = [];
  const collect = (parent: string | null, inside: string | null) => {
    for (const child of index.children.get(parent || '') || []) {
      const node = describe(child, inside);
      nodes.push(node);
      if (node.expanded) collect(child.id, child.id);
    }
  };
  collect(level, null);
  const visible = new Set(nodes.map((n) => n.id));

  function resolve(id: string): { kind: 'node' | 'stub'; id: string } | null {
    if (levelChain.has(id)) return null; // the level itself or one of its ancestors
    let cur = index.byId.get(id);
    let top = cur!;
    while (cur) {
      if (visible.has(cur.id)) return { kind: 'node', id: cur.id };
      if (!levelChain.has(cur.id)) top = cur;
      cur = cur.parent ? index.byId.get(cur.parent) : undefined;
    }
    return { kind: 'stub', id: top.id };
  }

  const insideOf = new Map(nodes.map((n) => [n.id, n.inside]));
  const within = (id: string, frame: string): boolean => {
    for (let cur = insideOf.get(id); cur; cur = insideOf.get(cur)) if (cur === frame) return true;
    return false;
  };

  const stubs = new Map<string, Stub>();
  const lifted = new Map<string, { id: string; from: string; to: string; members: EdgeMember[] }>();
  for (const e of full.edges) {
    const a = resolve(e.from);
    const b = resolve(e.to);
    if (!a || !b || a.id === b.id) continue;
    if (a.kind !== 'node' && b.kind !== 'node') continue;
    // A connection between an opened block and something inside it has nowhere to be drawn.
    if (a.kind === 'node' && b.kind === 'node' && (within(a.id, b.id) || within(b.id, a.id))) continue;
    const ends: [typeof a, 'in' | 'out'][] = [[a, 'in'], [b, 'out']];
    for (const [end, side] of ends) {
      if (end.kind !== 'stub') continue;
      const key = side + ':' + end.id;
      if (!stubs.has(key)) stubs.set(key, { id: key, target: end.id, label: index.byId.get(end.id)!.label, side });
    }
    const fromId = a.kind === 'stub' ? 'in:' + a.id : a.id;
    const toId = b.kind === 'stub' ? 'out:' + b.id : b.id;
    const key = edgeKey(fromId, toId);
    if (!lifted.has(key)) lifted.set(key, { id: key, from: fromId, to: toId, members: [] });
    lifted.get(key)!.members.push({
      from: e.from,
      to: e.to,
      label: e.label,
      main: e.main === true,
      requested: !!e.requested,
      requestId: e.requestId || null,
      removing: removedEdges.has(edgeKey(e.from, e.to)),
    });
  }

  const summary = (members: EdgeMember[]) => {
    const labels = [...new Set(members.map((m) => m.label).filter(Boolean))];
    return labels.slice(0, 2).join(', ') + (labels.length > 2 ? ` +${labels.length - 2}` : '');
  };
  const single: ViewEdge[] = [...lifted.values()].map((e) => ({
    ...e,
    label: summary(e.members),
    requested: e.members.every((m) => m.requested),
    removing: e.members.every((m) => m.removing),
    main: e.members.some((m) => m.main),
    both: false,
    backLabel: '',
  }));
  // A map that marks no connection as main gets its main flow worked out from its shape.
  if (!full.edges.some((e) => e.main)) {
    const spine = longestPaths(single.filter((e) => !e.requested));
    for (const e of single) e.main = spine.has(e.id);
  }

  // Two settled connections running opposite ways between the same blocks become one two-way line.
  const edges: ViewEdge[] = [];
  const settled = (e: ViewEdge) => !e.requested && !e.removing && e.members.every((m) => !m.requested && !m.removing);
  for (const e of single) {
    const forward = edges.find((x) => x.from === e.to && x.to === e.from);
    if (forward && !forward.both && settled(forward) && settled(e)) {
      forward.both = true;
      forward.main = forward.main || e.main;
      forward.backLabel = e.label;
      forward.members = [...forward.members, ...e.members];
    } else {
      edges.push(e);
    }
  }

  return { level, nodes, stubs: [...stubs.values()], edges, crumbs: pathTo(index, level) };
}

/** Left-to-right layered layout of the blocks at one level. */
/**
 * The connections that lie on a longest path through the level: a fair guess at the main flow
 * when the map does not say. Loops are ignored where they close.
 */
export function longestPaths(edges: Pick<ViewEdge, 'id' | 'from' | 'to'>[]): Set<string> {
  const out = new Map<string, typeof edges>();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    if (!out.has(e.to)) out.set(e.to, []);
    out.get(e.from)!.push(e);
  }
  // Depth-first walk: an edge back into the path being walked closes a loop and is left out.
  const state = new Map<string, 'open' | 'done'>();
  const kept: typeof edges = [];
  const order: string[] = [];
  const walk = (id: string) => {
    state.set(id, 'open');
    for (const e of out.get(id)!) {
      if (state.get(e.to) === 'open') continue;
      kept.push(e);
      if (!state.has(e.to)) walk(e.to);
    }
    state.set(id, 'done');
    order.push(id);
  };
  for (const id of out.keys()) if (!state.has(id)) walk(id);

  // `order` lists every block after the blocks it leads to.
  const down = new Map<string, number>();
  for (const id of order) {
    down.set(id, Math.max(0, ...kept.filter((e) => e.from === id).map((e) => 1 + down.get(e.to)!)));
  }
  const up = new Map<string, number>();
  for (const id of [...order].reverse()) {
    up.set(id, Math.max(0, ...kept.filter((e) => e.to === id).map((e) => 1 + up.get(e.from)!)));
  }
  const length = (e: (typeof edges)[number]) => up.get(e.from)! + 1 + down.get(e.to)!;
  const longest = Math.max(0, ...kept.map(length));
  return new Set(kept.filter((e) => length(e) === longest).map((e) => e.id));
}

const MAX_LABEL = 30;
/** The longest label that fits in the gap between two columns of blocks. */
export const GAP_LABEL = 16;
const shorten = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text);

/** The label lines of a connection. A two-way line gets one line per direction, with an arrow each. */
export function edgeLabelLines(e: Pick<ViewEdge, 'label' | 'both' | 'backLabel'>, pointsRight: boolean, max = MAX_LABEL): string[] {
  if (!e.both) return e.label ? [shorten(e.label, max)] : [];
  const [there, back] = pointsRight ? ['→', '←'] : ['←', '→'];
  return [e.label && `${there} ${shorten(e.label, max)}`, e.backLabel && `${back} ${shorten(e.backLabel, max)}`].filter(Boolean);
}

/**
 * Lays out the blocks of a level, the links to things outside it, and the connections.
 *
 * The main flow becomes one straight row, read left to right, and every other block hangs above or
 * below the part of that row it belongs to. A block opened in place is laid out the same way inside
 * its frame, and the frame then takes the block's place, lined up so that the main flow runs
 * straight through it.
 */
export function autoLayout(view: Pick<LevelView, 'nodes' | 'edges'> & { stubs?: Stub[] }): Arrangement {
  const stubs = view.stubs ?? [];
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const stubIds = new Set(stubs.map((s) => s.id));
  // What holds each thing, outermost first, ending with the thing itself.
  const chain = (id: string): string[] => {
    const out = [id];
    for (let cur = byId.get(id)?.inside; cur && byId.has(cur) && !out.includes(cur); cur = byId.get(cur)?.inside) out.unshift(cur);
    return out;
  };
  const drawn = view.edges.filter((e) => (byId.has(e.from) || stubIds.has(e.from)) && (byId.has(e.to) || stubIds.has(e.to)));

  // Each connection belongs to the innermost frame that holds both its ends. There it joins the two
  // things that hold those ends, which may be frames themselves.
  const TOP = '';
  const links = new Map<string, Map<string, L.Link & { ends: [string[][], string[][]] }>>();
  const reaching: { layer: string; from: string[]; to: string[] }[] = [];
  for (const e of drawn) {
    const from = chain(e.from);
    const to = chain(e.to);
    let i = 0;
    while (i < from.length && i < to.length && from[i] === to[i]) i++;
    if (i >= from.length || i >= to.length) continue;
    const layer = i ? from[i - 1] : TOP;
    if (!links.has(layer)) links.set(layer, new Map());
    const key = edgeKey(from[i], to[i]);
    const known = links.get(layer)!.get(key) ?? { from: from[i], to: to[i], main: false, both: false, ends: [[], []] as [string[][], string[][]] };
    known.main ||= e.main;
    known.both ||= e.both;
    known.ends[0].push(from.slice(i + 1));
    known.ends[1].push(to.slice(i + 1));
    links.get(layer)!.set(key, known);
    if (e.main && (from.length > i + 1 || to.length > i + 1)) reaching.push({ layer, from: from.slice(i), to: to.slice(i) });
  }
  const mainStubs = new Set(drawn.filter((e) => e.main).flatMap((e) => [e.from, e.to]));

  interface Plan { laid: L.Laid; parts: L.Part[]; inner: Map<string, Plan>; row: string[] }
  // Inside a frame, the part the main flow comes in by goes first and the part it leaves by goes last.
  const first = new Map<string, Set<string>>();
  const last = new Map<string, Set<string>>();
  const note = (side: Map<string, Set<string>>, path: string[]) => {
    for (let k = 1; k < path.length; k++) {
      if (!side.has(path[k - 1])) side.set(path[k - 1], new Set());
      side.get(path[k - 1])!.add(path[k]);
    }
  };
  /** How far from the left edge of a frame the middle of something inside it lies. */
  const xIn = (p: Plan, path: string[]): number => {
    const at = p.laid.at.get(path[0]);
    const part = p.parts.find((q) => q.id === path[0]);
    if (!at || !part) return 0;
    const deeper = p.inner.get(path[0]);
    return FRAME_PAD + at.x + (deeper && path.length > 1 ? xIn(deeper, path.slice(1)) : part.w / 2);
  };
  const plan = (layer: string): Plan => {
    const own = view.nodes.filter((n) => (n.inside || TOP) === layer);
    const parts: L.Part[] = own.map((n) => ({ id: n.id, w: NODE_W, h: NODE_H, base: NODE_H / 2, start: ['ui', 'input'].includes((n.kind || '').toLowerCase()) }));
    if (layer === TOP) for (const s of stubs) parts.push({ id: s.id, w: STUB_W, h: STUB_H, base: STUB_H / 2, outside: true, aside: mainStubs.has(s.id) ? undefined : s.side });
    const mine = [...(links.get(layer)?.values() ?? [])];
    const sorted = L.sortParts(parts, mine, first.get(layer), last.get(layer));
    const place = new Map(sorted.groups.flatMap((g, at) => g.row.map((id, i) => [id, { at, i }] as const)));
    for (const r of reaching) {
      if (r.layer !== layer) continue;
      const a = place.get(r.from[0]);
      const b = place.get(r.to[0]);
      if (!a || !b || a.at !== b.at) continue;
      note(a.i < b.i ? last : first, r.from);
      note(a.i < b.i ? first : last, r.to);
    }
    const inner = new Map<string, Plan>();
    for (const n of own) {
      if (!n.expanded) continue;
      const p = plan(n.id);
      if (!p.parts.length) continue;
      inner.set(n.id, p);
      Object.assign(parts.find((q) => q.id === n.id)!, { w: p.laid.w + 2 * FRAME_PAD, h: p.laid.h + FRAME_HEAD + FRAME_PAD, base: FRAME_HEAD + p.laid.base });
    }
    // A connection to something inside an opened block attaches there, not at the middle of the frame.
    const reach = (id: string, paths: string[][]) => {
      const within = inner.get(id);
      const deep = paths.filter((path) => path.length);
      return within && deep.length ? deep.reduce((sum, path) => sum + xIn(within, path), 0) / deep.length : undefined;
    };
    for (const l of mine) Object.assign(l, { fromAt: reach(l.from, l.ends[0]), toAt: reach(l.to, l.ends[1]) });
    return { laid: L.place(sorted, parts, mine), parts, inner, row: sorted.groups[0]?.row ?? [] };
  };
  const top = plan(TOP);

  const pos: Layout = {};
  const frames: Record<string, Box> = {};
  const spots = new Map<string, L.Spot>();
  const band = new Map<string, number>();
  const put = (p: Plan, ox: number, oy: number) => {
    for (const part of p.parts) {
      const at = p.laid.at.get(part.id);
      if (!at) continue;
      const box = { x: ox + at.x, y: oy + at.y, w: part.w, h: part.h };
      spots.set(part.id, { ...box, line: box.y + part.base });
      band.set(part.id, p.laid.band.get(part.id) ?? 0);
      const within = p.inner.get(part.id);
      if (within) {
        frames[part.id] = box;
        put(within, box.x + FRAME_PAD, box.y + FRAME_HEAD);
      } else {
        pos[part.id] = { x: box.x, y: box.y };
      }
    }
  };
  put(top, 0, 0);

  // A line keeps clear of every block and of every frame it has no business in. Links to the outside
  // that are kept out of sight are not walked around.
  const hidden = new Set(stubs.filter((s) => !mainStubs.has(s.id)).map((s) => s.id));
  const solid = [...spots].filter(([id]) => !hidden.has(id)).map(([id, s]) => ({ id, x: s.x, y: s.y, w: s.w, h: s.h }));
  const layerOf = (id: string) => byId.get(id)?.inside || TOP;
  const wires: L.Wire[] = drawn.map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    main: e.main,
    prefer: layerOf(e.from) === layerOf(e.to) && (band.get(e.from) ?? 0) > 0 && (band.get(e.to) ?? 0) > 0 ? 'under' : 'over',
  }));
  const routes = L.routeWires(spots, wires, solid, (id) => chain(id).slice(0, -1));
  return { pos, frames, routes, row: top.row };
}

/**
 * Where everything at a level goes: the automatic layout, overridden by positions the user
 * dragged, with requested blocks fitted around it. A connection keeps its laid-out route only
 * while both its ends are where the layout put them.
 */
export function arrange(view: LevelView, saved: Layout): Arrangement {
  // With a block opened in place everything is laid out afresh: dragged positions were chosen for
  // the closed blocks and would no longer fit. They come back when the blocks are closed again.
  if (view.nodes.some((n) => n.expanded)) return autoLayout(view);

  // Blocks and connections the user has only asked for do not rearrange what is already there.
  // A level that holds nothing but a sketch has nothing to keep still: Tidy sets the sketch itself out.
  const sketchOnly = view.nodes.length > 0 && view.nodes.every((n) => n.requested);
  const auto = sketchOnly
    ? autoLayout(view)
    : autoLayout({
        nodes: view.nodes.filter((n) => !n.requested),
        stubs: view.stubs,
        edges: view.edges.filter((e) => !e.requested),
      });
  const pos: Layout = {};
  const moved = new Set<string>();
  for (const n of view.nodes) {
    const kept = saved[n.id];
    const p = kept || auto.pos[n.id];
    if (!p) continue;
    pos[n.id] = p;
    if (kept && auto.pos[n.id] && (kept.x !== auto.pos[n.id].x || kept.y !== auto.pos[n.id].y)) moved.add(n.id);
  }
  for (const s of view.stubs) pos[s.id] = auto.pos[s.id];

  const placed = Object.values(pos);
  let spareX = placed.length ? Math.min(...placed.map((p) => p.x)) : 0;
  const spareY = placed.length ? Math.max(...placed.map((p) => p.y)) + NODE_H + 60 : 0;
  for (const n of view.nodes) {
    if (pos[n.id]) continue;
    pos[n.id] = { x: spareX, y: spareY };
    spareX += NODE_W + 40;
  }

  const routes: Record<string, Route> = {};
  for (const e of view.edges) {
    const route = auto.routes[e.id];
    if (route && !moved.has(e.from) && !moved.has(e.to)) routes[e.id] = route;
  }
  return { pos, frames: {}, routes, row: auto.row };
}

export function positions(view: LevelView, saved: Layout): Layout {
  return arrange(view, saved).pos;
}

/**
 * Which way of arranging the blocks the saved positions belong to. A block the user dragged was
 * placed by eye among blocks that stood somewhere else under an older arrangement, so positions
 * saved under one are let go: the map tidies itself once, and can be arranged by hand again.
 */
export const ARRANGEMENT = 2;

/** The dragged positions as they are kept in layout.json. */
export function layoutToSave(layout: Layout): { arrangement: number; positions: Layout } {
  return { arrangement: ARRANGEMENT, positions: layout };
}

/** Reads layout.json, keeping only positions that were dragged under the present arrangement. */
export function savedLayout(raw: unknown): Layout {
  const file = raw as { arrangement?: unknown; positions?: unknown } | null;
  if (!file || typeof file !== 'object' || file.arrangement !== ARRANGEMENT || !file.positions || typeof file.positions !== 'object') return {};
  const out: Layout = {};
  for (const [id, p] of Object.entries(file.positions as Record<string, Partial<Point> | null>)) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out[id] = { x: p.x!, y: p.y! };
  }
  return out;
}

/**
 * The line for a connection between two boxes wherever they are: side to side when they stand
 * next to each other, top to bottom when one is above the other, and around whatever is in the way.
 * Used for a block the user has dragged out of the arrangement.
 */
export function routeEdge(a: Box, b: Box, others: Box[]): Route {
  return L.routeBetween(a, b, others);
}

/** The message the agent reads. Only draft items are included. */
export function feedbackMarkdown(graph: Graph, items: Item[]): string {
  const drafts = items.filter((i) => i.state !== 'sent');
  const index = indexGraph(withRequests(graph, items));
  const name = (id: string) => {
    const n = index.byId.get(id);
    return n ? `\`${id}\` (${n.label})` : `\`${id}\``;
  };
  const filesOf = (id: string) => {
    const n = index.byId.get(id);
    return n && n.files.length ? ` Files: ${n.files.map((f) => '`' + f + '`').join(', ')}.` : '';
  };
  const quote = (text: string) => text.split('\n').map((l) => '  > ' + l).join('\n');

  const lines = [
    '# Canvas feedback',
    '',
    'The user reviewed the architecture canvas and asked for the changes below.',
    'Apply each one to the code, update `.vibecanvas/graph.json` so it matches the code again,',
    'then delete this file. Block ids are the `id` values in `graph.json`.',
    'Delete it even if there is a change you could not make or need to ask about, and say which and why',
    'in your closing message: until the file is gone the canvas shows every request as still waiting.',
    '',
  ];
  const changes: string[] = [];
  for (const it of drafts) {
    if (it.type === 'prompt') {
      changes.push(`- **Change block ${name(it.node)}.**${filesOf(it.node)}\n${quote(it.text)}`);
    } else if (it.type === 'removeNode') {
      changes.push(`- **Remove block ${name(it.node)}**, the blocks inside it and the code behind it.${filesOf(it.node)}`);
    } else if (it.type === 'addNode') {
      const where = it.parent ? `inside ${name(it.parent)}` : 'at the top level';
      let line = `- **Add a block "${it.label}"** ${where}. The canvas refers to it as \`${it.tempId}\` until you give it a real id.`;
      if (it.summary) line += '\n' + quote(it.summary);
      changes.push(line);
    } else if (it.type === 'addEdge') {
      const what = it.label ? ` carrying: ${it.label}` : '';
      changes.push(`- **Connect** ${name(it.from)} ${ARROW} ${name(it.to)}${what}.`);
    } else if (it.type === 'removeEdge') {
      changes.push(`- **Disconnect** ${name(it.from)} ${ARROW} ${name(it.to)}.`);
    }
  }
  if (changes.length) lines.push('## Changes', '', ...changes, '');
  const notes = drafts.flatMap((i) => (i.type === 'note' ? [i.text] : []));
  if (notes.length) lines.push('## Notes', '', ...notes, '');
  return lines.join('\n');
}

/** One stop in a walk through the flow: a block, and the connection that leads to it. */
export interface TourStep {
  /** The block or outside pill this step is about. */
  node: string;
  label: string;
  summary: string;
  /** The connection the flow arrives by, or null for a place where it starts. */
  edge: string | null;
  /** What arrives along that connection, and the name of where it comes from. */
  carries: string;
  from: string;
  /** The block that connection comes from, when it should stay lit. */
  fromId?: string;
  /** Set on a step of a real example: what this block gave out, and how far that can be trusted. */
  shown?: TraceShown;
}
/** What a step of a real example adds to the walk-through. */
export interface TraceShown {
  /** The lowest-level block the step happens in, which may sit inside the one that is lit. */
  block: string;
  /** The name of the lit block, when the step happens in a block inside it. */
  inside: string;
  exhibit: Exhibit | null;
  ran: boolean;
  problem: string;
  /** The block the example came from, when the map shows no way from there to here. */
  gap: string;
  /** The picture that travels in along the connection: what the step before gave out. */
  carried: string;
  /** True when the example travels against the arrow of its connection. */
  back: boolean;
}

/**
 * The order in which to tell the story of a level: along its main flow, each block after the
 * ones that feed it. Maps with no main flow marked are walked along every connection.
 */
export function tour(view: LevelView, intro?: { label: string; text: string }): TourStep[] {
  const names = new Map<string, { label: string; summary: string }>();
  for (const n of view.nodes) if (!n.expanded && !n.requested) names.set(n.id, { label: n.label, summary: n.story || n.summary });
  for (const s of view.stubs ?? []) names.set(s.id, { label: s.label, summary: s.side === 'in' ? 'Comes in from outside this block.' : 'Goes on outside this block.' });
  const usable = view.edges.filter((e) => !e.requested && !e.removing && names.has(e.from) && names.has(e.to));
  const edges = usable.some((e) => e.main) ? usable.filter((e) => e.main) : usable;
  const order = [...names.keys()].filter((id) => edges.some((e) => e.from === id || e.to === id));

  // A two-way connection can be followed in either direction.
  const links = edges.flatMap((e) => (e.both ? [e, { ...e, from: e.to, to: e.from, label: e.backLabel }] : [e]));
  const starts = new Set(view.nodes.filter((n) => ['ui', 'input'].includes((n.kind || '').toLowerCase())).map((n) => n.id));
  const waiting = new Map(order.map((id) => [id, edges.filter((e) => e.to === id).length]));
  const done = new Set<string>();
  const steps: TourStep[] = [];
  // The story opens with what the whole thing is for, before any one part of it.
  if (intro?.text && order.length) steps.push({ node: '', label: intro.label, summary: intro.text, edge: null, carries: '', from: '' });
  let last: string | null = null;
  while (done.size < order.length) {
    const ready = order.filter((id) => !done.has(id) && waiting.get(id) === 0);
    // Carry on from the block just told where possible, so the story does not jump about.
    // In a loop nothing is ever ready first: carry on along the loop, or start where a person meets the system.
    const left = order.filter((id) => !done.has(id));
    const follows = (id: string) => links.some((e) => e.from === last && e.to === id);
    const next: string = ready.find(follows) ?? ready[0] ?? left.find(follows) ?? left.find((id) => starts.has(id)) ?? left[0];
    const arriving = links.filter((e) => e.to === next && done.has(e.from));
    const via = arriving.find((e) => e.from === last) ?? arriving[0] ?? null;
    steps.push({
      node: next,
      label: names.get(next)!.label,
      summary: names.get(next)!.summary,
      edge: via?.id ?? null,
      carries: via?.label ?? '',
      from: via ? names.get(via.from)!.label : '',
    });
    done.add(next);
    for (const e of edges) if (e.from === next) waiting.set(e.to, Math.max(0, waiting.get(e.to)! - 1));
    last = next;
  }
  return steps;
}

/** Reads the agent's proposal, keeping only what can be drawn on the map as it stands. */
export function normalizeProposal(raw: unknown, graph: Graph): Proposal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const existing = new Set(graph.nodes.map((n) => n.id));
  const nodes: Proposal['nodes'] = [];
  for (const n of Array.isArray(input.nodes) ? (input.nodes as Record<string, unknown>[]) : []) {
    const id = n && typeof n.id === 'string' ? n.id.trim() : '';
    if (!id || existing.has(id) || nodes.some((m) => m.id === id)) continue;
    nodes.push({ id, label: str(n.label) || id, kind: str(n.kind), summary: str(n.summary), story: str(n.story), parent: str(n.parent) || null });
  }
  const all = new Set([...existing, ...nodes.map((n) => n.id)]);
  for (const n of nodes) if (n.parent && (!all.has(n.parent) || n.parent === n.id)) n.parent = null;
  const edges: Proposal['edges'] = [];
  for (const e of Array.isArray(input.edges) ? (input.edges as Record<string, unknown>[]) : []) {
    const from = str(e?.from);
    const to = str(e?.to);
    if (!all.has(from) || !all.has(to) || from === to) continue;
    if (graph.edges.some((g) => g.from === from && g.to === to) || edges.some((g) => g.from === from && g.to === to)) continue;
    edges.push({ from, to, label: str(e.label), ...(e.main === true ? { main: true } : {}) });
  }
  const summary = str(input.summary);
  if (!nodes.length && !edges.length && !summary) return null;
  const title = str(input.title);
  const about = str(input.about);
  return { ask: str(input.ask), summary, ...(title ? { title } : {}), ...(about ? { about } : {}), nodes, edges };
}

/** Reads the agent's report of trying the system, keeping only what refers to the map as it stands. */
export function normalizeChecks(raw: unknown, graph: Graph): Checks | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const ids = new Set(graph.nodes.map((n) => n.id));
  const blocks: BlockCheck[] = [];
  for (const b of Array.isArray(input.blocks) ? (input.blocks as Record<string, unknown>[]) : []) {
    const id = str(b?.id);
    const result = str(b?.result);
    if (!ids.has(id) || blocks.some((x) => x.id === id)) continue;
    blocks.push({ id, result: result === 'works' || result === 'broken' ? result : 'untried', note: str(b.note) });
  }
  const doubts: Checks['doubts'] = [];
  for (const d of Array.isArray(input.connections) ? (input.connections as Record<string, unknown>[]) : []) {
    const from = str(d?.from);
    const to = str(d?.to);
    if (!graph.edges.some((e) => e.from === from && e.to === to) || doubts.some((x) => x.from === from && x.to === to)) continue;
    doubts.push({ from, to, note: str(d.note) });
  }
  const summary = str(input.summary);
  if (!blocks.length && !doubts.length && !summary) return null;
  return { summary, blocks, doubts };
}

/**
 * How each block did when it was tried. A block with blocks inside it works only when every part
 * inside it was tried and works, and is broken as soon as one part inside is. Results that went
 * stale are left out, so a block whose code changed since goes back to having no mark.
 */
export function checkMarks(graph: Graph, checks: Checks | null): Record<string, CheckMark> {
  const marks: Record<string, CheckMark> = {};
  if (!checks) return marks;
  const own = new Map(checks.blocks.filter((b) => !b.stale && b.result !== 'untried').map((b) => [b.id, b]));
  const children = new Map<string, string[]>();
  for (const n of graph.nodes) if (n.parent) children.set(n.parent, [...(children.get(n.parent) || []), n.id]);
  const visit = (id: string, seen: Set<string>): { broken: string[]; allWork: boolean } => {
    if (seen.has(id)) return { broken: [], allWork: false };
    seen.add(id);
    const mine = own.get(id);
    const inner = (children.get(id) || []).map((c) => visit(c, seen));
    const broken = [...(mine?.result === 'broken' ? [id] : []), ...inner.flatMap((m) => m.broken)];
    const allWork = !broken.length && (inner.length ? inner.every((m) => m.allWork) : mine?.result === 'works');
    if (broken.length) marks[id] = { result: 'broken', note: mine?.result === 'broken' ? mine.note : '', broken };
    else if (allWork) marks[id] = { result: 'works', note: mine?.note ?? '', broken };
    return { broken, allWork };
  };
  for (const n of graph.nodes) if (!n.parent) visit(n.id, new Set());
  return marks;
}

/** The lowest-level block that claims a file: the one whose listed path fits it most closely. */
export function blockOfFile(graph: Graph, file: string): string | null {
  const rel = file.replace(/^\.\//, '');
  const parents = new Set(graph.nodes.map((n) => n.parent));
  let best: { id: string; fit: number; leaf: boolean } | null = null;
  for (const n of graph.nodes) {
    for (const f of n.files) {
      const claim = f.replace(/^\.\//, '').replace(/\/$/, '');
      if (rel !== claim && !rel.startsWith(claim + '/')) continue;
      const leaf = !parents.has(n.id);
      if (!best || claim.length > best.fit || (claim.length === best.fit && leaf && !best.leaf)) best = { id: n.id, fit: claim.length, leaf };
    }
  }
  return best?.id ?? null;
}

/** Where the last check left every part that exists: seen working, seen failing, or not confirmed either way. */
export interface CheckSummary {
  works: string[];
  broken: string[];
  /** Parts nobody has seen work: they could not be tried, changed since, or were never tried. */
  unconfirmed: { id: string; why: string }[];
}

/** Sorts the lowest-level blocks that are past planning by how they did when last tried. Null when nothing was ever tried. */
export function checkSummary(graph: Graph, checks: Checks | null): CheckSummary | null {
  if (!checks?.blocks.length) return null;
  const parents = new Set(graph.nodes.map((n) => n.parent));
  const own = new Map(checks.blocks.map((b) => [b.id, b]));
  const out: CheckSummary = { works: [], broken: [], unconfirmed: [] };
  for (const n of graph.nodes) {
    if (parents.has(n.id)) continue;
    const c = own.get(n.id);
    if (!c && n.status === 'planned') continue;
    if (c && !c.stale && c.result === 'works') out.works.push(n.id);
    else if (c && !c.stale && c.result === 'broken') out.broken.push(n.id);
    else out.unconfirmed.push({ id: n.id, why: !c ? 'Not tried yet.' : c.stale ? 'Changed since it was last tried.' : c.note || 'Could not be tried.' });
  }
  return out;
}

/** The words sent to the agent to repair a block that did not work when it was tried. */
export function fixRequest(label: string, note: string, inner: string[] = []): string {
  return inner.length
    ? `Fix the parts inside "${label}" that did not work when tried: ${inner.join(', ')}.`
    : `Fix the part called "${label}". When it was tried: ${note || 'it did not work.'}`;
}

/** What the canvas calls having the agent point every block and connection at its code. */
export const PROOF_STEP = 'Link the map to the code';

/** What the canvas calls having the agent follow one real case through the system. */
export const TRACE_STEP = 'Show a real example';

/** Something the canvas offers to do next, so the user is never left wondering what to ask. */
export interface NextStep {
  label: string;
  task: AgentTask;
  text?: string;
  /** Set when the step is to draw the inside of this block, rather than a task in words. */
  inside?: string;
}

/**
 * What would move the project on from where it stands, most pressing first: repair what was
 * seen to fail, hold a map against the code that never was, have it say how the project is run,
 * look inside the largest part that is not drawn yet, try what has not been tried, build what is
 * only planned, watch one real case go through. At most three, so they read at a glance. A map
 * that lags behind the code is not among them: Update map, above the map, stands out by itself
 * then, and a map that is behind is no reason for anything else.
 */
export function nextSteps(
  graph: Graph,
  checks: Checks | null,
  marks: Record<string, CheckMark>,
  stale: boolean,
  where: Record<string, Place> = {},
  /** The level on screen, when there is one: only a block the user can see there is offered for looking inside. */
  here?: string | null,
  /** True for a map whose blocks have code but which does not point to any of it yet. */
  unproven = false,
  /** False when no real example has been followed through the system yet, so one can be offered. */
  traced = true
): NextStep[] {
  const steps: NextStep[] = [];
  const parents = new Set(graph.nodes.map((n) => n.parent).filter(Boolean));
  const leaves = graph.nodes.filter((n) => !parents.has(n.id));
  for (const n of leaves) {
    const mark = marks[n.id];
    if (mark?.broken.includes(n.id)) steps.push({ label: `Fix “${n.label}”`, task: 'build', text: fixRequest(n.label, mark.note) });
  }
  // Updating the map also has it point to the code and say how the project is run, so while it is behind neither is
  // offered: Update map stands out above the map then.
  if (!stale && unproven) steps.push({ label: PROOF_STEP, task: 'sync' });
  // Only for a map of code that is there: an example, or a plan not built yet, has nothing to run.
  // A list that marks none as the main one has them all behind More, and none on the map.
  else if (!stale && Object.values(where).some((p) => p.files > 0)) {
    if (!graph.run) steps.push({ label: RUN_STEP, task: 'run' });
    else if (graph.run.length && !graph.run.some((r) => r.main)) steps.push({ label: RUN_MAIN_STEP, task: 'run' });
  }
  const closed = leaves.filter((n) => undrawn(n, 0, where[n.id]?.files));
  const largest = closed
    .filter((n) => here === undefined || (n.parent ?? null) === here)
    .sort((a, b) => (where[b.id]?.files ?? 0) - (where[a.id]?.files ?? 0))[0];
  if (largest) steps.push({ label: `Look inside “${largest.label}”`, task: 'map', inside: largest.id });
  const tried = new Map((checks?.blocks ?? []).filter((b) => !b.stale).map((b) => [b.id, b]));
  // Trying each part says little while most of the map is still big parts nobody has looked inside.
  const coarse = closed.length * 2 >= leaves.length && closed.length > 0;
  if (!coarse && leaves.some((n) => n.status !== 'planned' && !tried.has(n.id))) steps.push({ label: 'Check that it works', task: 'check' });
  const planned = leaves.find((n) => n.status === 'planned');
  if (planned) steps.push({ label: `Build “${planned.label}”`, task: 'build', text: `Build the part called "${planned.label}".${planned.summary ? ' ' + planned.summary : ''}` });
  // Watching one real case go through moves nothing on by itself, so it is offered last, where there is room:
  // once the map is drawn and in step, and at least two parts of it exist for the case to travel between.
  if (!traced && !stale && !coarse && leaves.filter((n) => n.status !== 'planned').length > 1) steps.push({ label: TRACE_STEP, task: 'trace' });
  return steps.slice(0, 3);
}

/** The step that closes the very first walk-through: what the user can do from here. */
export const INTRO_STEP: TourStep = {
  node: '',
  label: 'That is the whole picture',
  summary:
    'Click any block to read more about it. To change something, type it in the bar below. Add block shows where a new part would fit before it is built, and Undo takes the last change back.',
  edge: null,
  carries: '',
  from: '',
};

/** How long something took, the way a person would say it. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

/** The proposal as requests, so the canvas draws it the way it draws what the user asks for. */
export function proposalItems(p: Proposal): Item[] {
  return [
    ...p.nodes.map((n): Item => ({ id: 'p:n:' + n.id, type: 'addNode', tempId: n.id, label: n.label, summary: n.summary, parent: n.parent, state: 'draft', kind: n.kind, story: n.story })),
    ...p.edges.map((e): Item => ({ id: 'p:e:' + edgeKey(e.from, e.to), type: 'addEdge', from: e.from, to: e.to, label: e.label, state: 'draft', ...(e.main ? { main: true } : {}) })),
  ];
}

/** True for a block or connection that comes from the agent's plan rather than from the user's own hand. */
export const fromPlan = (requestId: string | null | undefined): boolean => !!requestId && requestId.startsWith('p:');

/**
 * The level to show a plan from: the one where most of its new blocks can be seen, as blocks or as the
 * pills that stand for blocks on another level. The inside of a block of the plan itself is never where
 * the telling starts.
 */
export function proposalLevel(graph: Graph, p: Proposal): string | null {
  const fresh = new Set(p.nodes.map((n) => n.id));
  const levels = [...new Set(p.nodes.filter((n) => !n.parent || !fresh.has(n.parent)).map((n) => n.parent ?? null))];
  if (levels.length < 2) return levels[0] ?? null;
  const items = proposalItems(p);
  let best = levels[0];
  let most = -1;
  for (const level of levels) {
    const view = levelView(graph, level, items);
    const seen = new Set([...view.nodes.map((n) => n.id), ...(view.stubs ?? []).map((s) => s.target)]);
    const count = p.nodes.filter((n) => seen.has(n.id)).length;
    if (count > most) [best, most] = [level, count];
  }
  return best;
}

/**
 * The order in which to show a proposal: what it is about, then each new block along the way the
 * plan flows, with how it is fed. For a new part among existing ones it also tells what it would
 * feed, which is what "where it fits" means. A new block that sits on another level is told from
 * here when a connection of the plan reaches it, and named at the end when none does, so that no
 * block of the plan goes untold. `inside` is given when the level being shown is itself a block of
 * the plan: the story then opens with that block instead of with the whole plan, and tells only
 * what is in it. `nameOf` gives the name of a block that is not on this level.
 */
export function proposalTour(view: LevelView, p: Proposal, inside?: { label: string; text: string }, nameOf?: (id: string) => string): TourStep[] {
  const fresh = new Map(p.nodes.map((n) => [n.id, n]));
  const stubs = view.stubs ?? [];
  const label = (id: string) => view.nodes.find((n) => n.id === id)?.label ?? stubs.find((s) => s.id === id)?.label ?? id;
  /** The block of the plan that something on this level shows: the block itself, or the pill that stands for it when it sits elsewhere. */
  const planId = (id: string): string | null => {
    if (fresh.has(id)) return id;
    const target = stubs.find((s) => s.id === id)?.target;
    return target && fresh.has(target) ? target : null;
  };
  const suggested = view.edges.filter((e) => e.requested);
  const steps: TourStep[] = [];
  if (inside) {
    if (inside.text) steps.push({ node: '', label: inside.label, summary: inside.text, edge: null, carries: '', from: '' });
  } else if (p.summary) {
    steps.push({ node: '', label: p.title || 'The suggestion', summary: p.summary, edge: null, carries: '', from: '' });
  }
  // What is told here: the new blocks drawn on this level and, unless this is the inside of a block of
  // the plan, the new blocks on other levels that a connection of the plan reaches from here.
  const here: { id: string; plan: string; label: string }[] = view.nodes.filter((n) => fresh.has(n.id) && !n.expanded).map((n) => ({ id: n.id, plan: n.id, label: n.label }));
  if (!inside) {
    for (const s of stubs) {
      const plan = planId(s.id);
      if (!plan || here.some((h) => h.plan === plan)) continue;
      // A block outside can have two pills; the one a new connection arrives at shows it best.
      const both = stubs.filter((x) => x.target === plan);
      const shown = both.find((x) => suggested.some((e) => e.to === x.id)) ?? both[0];
      here.push({ id: shown.id, plan, label: shown.label });
    }
  }
  const told = (id: string) => {
    const plan = planId(id);
    return plan && here.some((h) => h.plan === plan) ? plan : null;
  };
  // Among blocks that already exist a new one is announced as new; a plan of nothing but new blocks needs no such word.
  const among = view.nodes.some((n) => !fresh.has(n.id)) || stubs.some((s) => !planId(s.id));
  // New blocks are told in the order the plan flows: each after the new blocks that feed it, along the main path where one is marked.
  const between = suggested.filter((e) => told(e.from) && told(e.to));
  const flow = between.some((e) => e.main) ? between.filter((e) => e.main) : between;
  const waiting = new Map(here.map((h) => [h.plan, flow.filter((e) => told(e.to) === h.plan).length]));
  const done = new Set<string>();
  const edgesTold = new Set<string>();
  let last: string | null = null;
  while (done.size < here.length) {
    const left = here.filter((h) => !done.has(h.plan));
    const ready = left.filter((h) => waiting.get(h.plan) === 0);
    const follows = (h: { plan: string }) => flow.some((e) => told(e.from) === last && told(e.to) === h.plan);
    const h = ready.find(follows) ?? ready[0] ?? left.find(follows) ?? left[0];
    const node = fresh.get(h.plan)!;
    // What feeds it: parts that already exist, and new blocks already told.
    const incoming = suggested.filter((e) => planId(e.to) === h.plan && (!planId(e.from) || done.has(planId(e.from)!)));
    const via = incoming.find((e) => planId(e.from) === last) ?? incoming[0];
    steps.push({
      node: h.id,
      label: among ? `New: ${h.label}` : h.label,
      summary: node.story || node.summary,
      edge: via?.id ?? null,
      carries: via?.label ?? '',
      from: via ? label(via.from) : '',
      fromId: via?.from,
    });
    for (const e of incoming) {
      edgesTold.add(e.id);
      // One arrival is told with the block; another is worth a step only when it ties the new part to what exists.
      if (e === via || planId(e.from)) continue;
      steps.push({ node: h.id, label: `New: ${h.label}`, summary: `It would also get ${e.label || 'something'} from “${label(e.from)}”.`, edge: e.id, carries: '', from: '', fromId: e.from });
    }
    for (const e of suggested.filter((e) => planId(e.from) === h.plan && !planId(e.to))) {
      edgesTold.add(e.id);
      steps.push({ node: e.to, label: label(e.to), summary: `“${label(e.to)}” would then get ${e.label || 'what it produces'} from the new part.`, edge: e.id, carries: '', from: '', fromId: e.from });
    }
    done.add(h.plan);
    for (const e of flow) if (told(e.from) === h.plan && waiting.has(told(e.to)!)) waiting.set(told(e.to)!, Math.max(0, waiting.get(told(e.to)!)! - 1));
    last = h.plan;
  }
  // Connections suggested between parts that already exist.
  for (const e of suggested) {
    if (edgesTold.has(e.id) || planId(e.from) || planId(e.to)) continue;
    steps.push({ node: e.to, label: 'A new connection', summary: `“${label(e.from)}” would send ${e.label || 'something'} to “${label(e.to)}”.`, edge: e.id, carries: '', from: '', fromId: e.from });
  }
  // New blocks that cannot be seen from this level are named at the end. Blocks inside a block of the
  // plan are not among them: they are told when that block is looked into.
  if (!inside) {
    const elsewhere = p.nodes.filter((n) => !done.has(n.id) && !(n.parent && fresh.has(n.parent)) && !view.nodes.some((v) => v.id === n.id));
    if (elsewhere.length) {
      const list = elsewhere.map((n) => `“${n.label}” ${n.parent ? `inside “${nameOf?.(n.parent) ?? label(n.parent)}”` : 'at the top level'}`);
      const all = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
      steps.push({ node: '', label: 'Also new', summary: `The plan also adds ${all}.`, edge: null, carries: '', from: '' });
    }
  }
  return steps;
}
