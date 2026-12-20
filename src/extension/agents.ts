// Finds the coding agents installed on this machine and gives them tasks: in the background, with the
// progress on the canvas and the answers in the chat, or in a VS Code terminal.
import * as vscode from 'vscode';
import * as path from 'node:path';
import * as os from 'node:os';
import { promises as fsp, constants as fsc, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { AGENT_LABEL, CODEX_EFFORTS, EFFORTS, MODEL_NAME, codexModelNamed, effortFor, modelName, readCodexModels } from '../shared/model.ts';
import type { Activity, AgentId, AgentInfo, CodexEffort, CodexModel } from '../shared/model.ts';
import * as C from '../shared/chat.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import { clip } from './program.ts';
import type { Doer, News, Program, Reach } from './program.ts';
import * as leftovers from './leftovers.ts';

interface AgentSpec extends AgentInfo {
  bin: string;
  setting: string;
}

export const AGENTS: readonly AgentSpec[] = [
  { id: 'claude', label: AGENT_LABEL.claude, bin: 'claude', setting: 'claudePath' },
  { id: 'codex', label: AGENT_LABEL.codex, bin: 'codex', setting: 'codexPath' },
];
/** How each is started, and how what it prints is read. */
const PROGRAMS: Record<AgentId, Program> = { claude, codex };

async function executable(file: string): Promise<boolean> {
  try {
    await fsp.access(file, fsc.X_OK);
    return (await fsp.stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Asks the user's login shell, which knows about PATH entries VS Code may not have inherited. */
function askShell(bin: string): Promise<string | null> {
  const shell = process.env.SHELL;
  if (!shell || process.platform === 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(shell, ['-ilc', `command -v ${bin}`], { timeout: 4000 }, (err, stdout) => {
      const line = err ? '' : stdout.trim().split('\n').pop()!.trim();
      resolve(path.isAbsolute(line) ? line : null);
    });
  });
}

async function locate(agent: AgentSpec): Promise<string | null> {
  const configured = vscode.workspace.getConfiguration('vibecanvas').get<string>(agent.setting, '').trim();
  if (configured) return (await executable(configured)) ? configured : null;

  const home = os.homedir();
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter(Boolean);
  const names = process.platform === 'win32' ? [agent.bin + '.exe', agent.bin + '.cmd'] : [agent.bin];
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (await executable(file)) return file;
    }
  }
  const fromShell = await askShell(agent.bin);
  return fromShell && (await executable(fromShell)) ? fromShell : null;
}

/**
 * The models Codex offers: the list its own picker shows, with the levels of effort each has. This
 * asks the program, not a model, so nothing of the user's plan is used. Empty when it cannot say.
 */
async function listCodexModels(file: string, cwd: string): Promise<CodexModel[]> {
  try {
    // On Windows the program can be a small script, which only the system's own shell can start.
    const script = /\.cmd$/i.test(file);
    // The list is about a million letters long: it holds everything Codex tells each model about itself.
    const { stdout } = await promisify(execFile)(script ? `"${file}"` : file, ['debug', 'models'], { cwd, shell: script, timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
    return readCodexModels(JSON.parse(stdout));
  } catch {
    // A Codex from before it could be asked, or one that does not start. What is wrong with it is seen in its terminal.
    return [];
  }
}

/** Follow-up prompts are typed into the agent's input box, where a newline would submit early. */
export const oneLine = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();

/** plan is the tier of the planning model, used only when the user has named one; otherwise planning runs in the best tier. */
/** chosen is the one model the user picked for every task, in place of matching tasks to models. */
export type Tier = 'best' | 'balanced' | 'fast' | 'plan' | 'chosen';
/** The model of each tier while the user has named no other. For Codex these are families: the newest model of that kind. */
const TIERS: Record<AgentId, Record<Exclude<Tier, 'chosen'>, string>> = {
  claude: { best: 'opus', balanced: 'sonnet', fast: 'haiku', plan: '' },
  codex: { best: 'astra', balanced: 'sol', fast: 'luna', plan: '' },
};

/**
 * What a terminal is kept under. Tasks for the same agent and model share one. A session that goes on
 * for hours by itself is for building only, so it has one apart from the rest.
 */
const seat = (agent: AgentId, { model, effort }: Doer): string => `${agent}:${model}${effort === 'persistent' ? ':' + effort : ''}`;

/** The step that says a task had to leave its conversation behind. */
const NEW_CONVERSATION = 'Started a new conversation: the earlier one could not be carried on';

/** How a background task is to be run. */
export interface How {
  /** A build task may run commands inside the agent's sandbox, to try what it built. */
  tryIt?: boolean;
  /** The task builds something. Only such a task may go on for hours by itself, where the user picked that. */
  builds?: boolean;
  /** The task stands by itself: a conversation of its own, and no part in the chat. */
  fresh?: boolean;
  /** What the user typed, when they typed anything, and what they asked to be done with it. */
  words?: string;
  kind?: string;
}

/** A background task while it is under way. */
interface Job {
  /** What its conversation is kept under: the agent and the model that do it. */
  holder: string;
  /** True when it stands by itself, outside the chat. */
  apart: boolean;
  /** The conversation it is held in, once the agent has named it: from then on that conversation knows of the task. */
  conversation: string;
  /** True from the moment the user stops it: a task that was stopped is not started again. */
  halted: boolean;
  /** The program at work; null while it is being got ready. */
  child: ChildProcess | null;
  /** The number of its process group, once it has been started: what it started runs in that group too. */
  group: number;
}

/** How one run of a program ended. */
interface Ended {
  /** What went wrong, when it did not end by itself with nothing to report. */
  problem: string;
  /** Everything it printed that was not an event. */
  printed: string;
}

/**
 * Runs a program to its end. What it prints is handed on an event at a time, and `onRead` is called
 * after each batch of them. Whatever is no event is kept, for when it ends badly.
 */
function follow(child: ChildProcess, input: string, onEvent: (event: Record<string, any>) => void, onRead: () => void): Promise<Ended & { code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve) => {
    let pending = '';
    let stderr = '';
    /** What it printed that was not one of its events: a program that gives up at once may say why in plain words. */
    let stray = '';
    let over = false;
    const end = (problem: string, code: number | null = null, signal: NodeJS.Signals | null = null) => {
      if (over) return;
      over = true;
      resolve({ problem, printed: [stderr, stray].map((s) => s.trim()).filter(Boolean).join('\n'), code, signal });
    };
    // A program that stops before it has read its task closes the pipe; how it ended is reported below.
    child.stdin!.on('error', () => {});
    child.stdin!.end(input);
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      if (over) return;
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        try {
          onEvent(JSON.parse(line));
        } catch {
          // Not an event line: nothing to show for it, unless the task ends badly with nothing else said.
          stray = (stray + line + '\n').slice(-2000);
        }
      }
      onRead();
    });
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
    child.on('error', (err) => end(err.message));
    // 'exit' rather than 'close': a helper process the agent left behind can hold the output open.
    child.on('exit', (code, signal) => setTimeout(() => end('', code, signal), 50));
  });
}

export class AgentRunner implements vscode.Disposable {
  /** The background task that is running or last finished. */
  activity: Activity | null = null;
  /** The same while it is under way: what is at work on it. */
  private job: Job | null = null;
  /** True once the window is closing: what is written at that moment is the last word, and no earlier write may land after it. */
  private closed = false;
  /**
   * The chat with the agent, as it is kept for this project from one session to the next: every
   * request and its answer, and the agent's own conversation for each model, so that a later task
   * for that model carries on where the last one stopped.
   */
  private kept: C.Kept = C.emptyKept();
  /** Goes up whenever what the canvas shows of the chat has changed, so that it is sent again only then. */
  chatChanges = 0;
  /** The file the chat is kept in; null keeps it for this session only. */
  private readonly store: string | null;
  /** The write of that file that is under way. */
  saved: Promise<void> = Promise.resolve();
  /** The conversation of the background task that ran last, and who held it, for carrying it on in a terminal. */
  private last: { agent: AgentId; model: string; effort: string; conversation: string } | null = null;

  private found = new Map<AgentId, string>();
  /** Open sessions, one terminal per agent and model. */
  private sessions = new Map<string, vscode.Terminal>();
  private readonly sub: vscode.Disposable;
  private readonly root: string;
  private readonly changed: () => void;

  constructor(root: string, changed: () => void, store: string | null = null) {
    this.root = root;
    this.changed = changed;
    this.store = store;
    this.sub = vscode.window.onDidCloseTerminal((t) => {
      for (const [key, terminal] of this.sessions) {
        if (terminal === t) this.sessions.delete(key);
      }
      this.changed();
    });
  }

  dispose() {
    this.sub.dispose();
    const job = this.job;
    const cut = this.activity;
    this.stop();
    // A task cut short by the window closing is kept as what it was: asked for, and not finished.
    if (job && cut?.running) {
      this.job = null;
      cut.running = false;
      cut.tookMs = Date.now() - (cut.startedAt ?? Date.now());
      // Only the map was still being seen to when there is an answer already: that answer stands.
      if (!cut.reply) cut.error = 'Stopped: the window was closed before it finished.';
      delete cut.file;
      this.closed = true;
      this.record(cut, job);
      this.save(true);
    }
  }

  // ---- the chat ----

  /** Reads the chat kept from earlier sessions. */
  async load() {
    if (!this.store) return;
    try {
      this.kept = C.readKept(JSON.parse(await fsp.readFile(this.store, 'utf8')));
    } catch {
      // Nothing kept yet, or a file that cannot be read: the chat starts empty.
      return;
    }
    this.chatChanges++;
  }

  /** What the canvas shows of the chats: the one under way in full, and of the others enough to choose one. */
  get chat(): C.ChatState {
    const chat = this.kept.chat;
    return { type: 'chat', turns: this.kept.turns.filter((t) => t.chat === chat), fresh: C.isNew(this.kept), chat, chats: C.chatsOf(this.kept) };
  }

  /** From here on the agent starts with nothing remembered. The chat that was under way stays, to be read and to be picked again. */
  newChat() {
    if (this.job || !C.newChat(this.kept)) return;
    this.leaveChat();
  }

  /** Goes back to a chat that is kept: what is asked next carries it on. */
  openChat(chat: number) {
    if (this.job || !C.openChat(this.kept, chat)) return;
    this.leaveChat();
  }

  /** True when there is something of this chat to remove. */
  knowsChat(chat: number): boolean {
    return C.hasChat(this.kept, chat);
  }

  /** Removes one chat: what was asked and answered in it, and what the agent remembers of it. */
  deleteChat(chat: number) {
    if (this.job) return;
    const current = chat === this.kept.chat;
    if (!C.dropChat(this.kept, chat)) return;
    if (current) this.leaveChat();
    else this.chatChanged();
  }

  /**
   * The chat under way is another one from here on. The last answer belongs to the chat that was
   * left, so its card goes with it. A terminal the agent is open in holds that chat's
   * conversation: it is left open, for the user to finish what they were doing there, and the
   * canvas no longer types into it.
   */
  private leaveChat() {
    this.activity = null;
    this.last = null;
    this.sessions.clear();
    this.chatChanged();
  }

  private chatChanged() {
    this.chatChanges++;
    this.save();
    this.changed();
  }

  /**
   * Writes the chat to its file. One write at a time, each through a file of its own, so that a
   * reader never finds half of one. `now` writes it before returning, for when the window is closing.
   */
  private save(now = false) {
    const file = this.store;
    if (!file) return;
    const text = JSON.stringify(C.keptToSave(this.kept));
    if (now) {
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        // An earlier write that is about to be moved into place has nothing left to move: this one is the last word.
        rmSync(file + '.new', { force: true });
        writeFileSync(file, text);
      } catch {
        // The chat is then kept for this session only.
      }
      return;
    }
    this.saved = this.saved
      .then(async () => {
        if (this.closed) return;
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file + '.new', text);
        // The window closed meanwhile and wrote the chat as it stood then: that is the newer of the two.
        if (this.closed) return;
        await fsp.rename(file + '.new', file);
      })
      .catch(() => {});
  }

  /** Adds a task that has come to its end to the chat, and notes that its model's conversation now knows of it. */
  private record(a: Activity, { holder, apart, conversation }: Job) {
    const turn = C.addTurn(this.kept, {
      at: a.startedAt ?? Date.now(),
      title: a.title,
      ...(a.words ? { words: a.words } : {}),
      ...(a.kind ? { kind: a.kind } : {}),
      ...(a.agent === 'claude' ? {} : { agent: a.agent }),
      model: a.model,
      ...(a.effort ? { effort: a.effort } : {}),
      reply: a.reply,
      error: a.error,
      steps: a.steps,
      denied: a.denied,
      ...(a.tookMs !== undefined ? { tookMs: a.tookMs } : {}),
      ...(apart ? { apart: true } : {}),
    });
    const held = apart || !conversation ? undefined : this.kept.held.get(holder);
    if (held) held.seen = turn.id;
    this.chatChanges++;
    this.save();
  }

  get busy(): boolean {
    return !!this.job;
  }

  /**
   * Has the agent do a task in the background and reports its progress through `activity`. It can
   * edit files in the project without asking, which is what the user asked for by starting the
   * task. With `tryIt` a build task may also run commands inside the agent's own sandbox, so it can
   * try what it built.
   *
   * The task carries on the conversation its model already has with the agent, and is told first
   * what was said in the chat without it: each model has a conversation of its own, so a request
   * that went to one is unknown to the other until then. A `fresh` task starts a conversation of
   * its own and leaves the chat alone: for work that stands by itself, such as drawing the inside
   * of one block of a large project, where carrying every earlier reading along would only make
   * each task slower and dearer.
   */
  background(agent: AgentId, title: string, prompt: string, tier: Tier, reach: Reach, how: How = {}): boolean {
    const file = this.found.get(agent);
    if (!file || this.job) return false;
    const program = PROGRAMS[agent];
    const { tryIt = false, builds = false, fresh = false } = how;
    const { model, effort } = this.doer(agent, tier, builds);
    const holder = C.holder(agent, model);
    // The sandbox does not exist on Windows; there the task stays as it was, without commands.
    const tries = reach !== 'map' && tryIt && process.platform !== 'win32';
    const startedAt = Date.now();

    const activity: Activity = {
      agent,
      title,
      ...(how.words ? { words: how.words } : {}),
      ...(how.kind ? { kind: how.kind } : {}),
      model,
      ...(effort ? { effort } : {}),
      running: true,
      steps: [],
      reply: '',
      error: '',
      denied: [],
      canContinue: false,
      startedAt,
    };
    const job: Job = { holder, apart: fresh, conversation: '', halted: false, child: null, group: 0 };
    this.activity = activity;
    this.job = job;
    // On Linux an agent's sandbox can leave stand-in files behind when it is stopped in the middle of a command, so what is there now is noted.
    const was = process.platform === 'linux' ? leftovers.before(this.root) : null;
    const step = (text: string) => {
      if (activity.steps[activity.steps.length - 1] !== text) activity.steps = [...activity.steps.slice(-39), text];
    };
    /** True once the window has closed on this task: it has been kept as it stood, and nothing more is heard of it. */
    const gone = () => this.job !== job;

    /**
     * Runs the program once, to its end. `upTo` is the last request of the chat its conversation
     * knows of from then on. What the agent did is shown as it happens; `hear` gets the rest of its news.
     */
    const run = async (words: string, go: { resume?: string; upTo: number; effort: string }, hear: (news: News) => void): Promise<Ended> => {
      const { upTo, ...by } = go;
      const found = (await program.look?.(file, this.root)) ?? [];
      if (job.halted || gone()) return { problem: 'Stopped.', printed: '' };
      const start = { model, reach, tries, found, ...by };
      const read = program.reader(this.root, start);
      // Its own process group, so stopping it also stops anything it started.
      const child = spawn(file, program.args(start), { cwd: this.root, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
      job.child = child;
      if (child.pid) job.group = child.pid;
      const { problem, printed, code, signal } = await follow(child, program.input(words, start), (event) => {
        if (gone()) return;
        const news = read(event);
        if (news) {
          // The name goes back to the agent as a command-line argument, so it must look like one of its own.
          if (news.conversation && C.CONVERSATION_ID.test(news.conversation)) {
            const known = this.kept.held.get(holder);
            if (!fresh && (known?.id !== news.conversation || known.seen < upTo)) {
              this.kept.held.set(holder, { id: news.conversation, seen: upTo });
              // Saved at once: a window that closes in the middle of the task still knows where the conversation is.
              this.save();
            }
            job.conversation = news.conversation;
            this.last = { agent, model, effort, conversation: news.conversation };
            activity.canContinue = true;
          }
          for (const text of news.steps ?? []) step(text);
          if (news.file) activity.file = news.file;
          hear(news);
        }
      }, () => !gone() && this.changed());
      if (job.child === child) job.child = null;
      if (problem) return { problem: `Could not start ${AGENT_LABEL[agent]}: ${problem}`, printed };
      if (job.halted || signal) return { problem: 'Stopped.', printed };
      return { problem: code ? program.explain(printed) ?? (clip(program.complaint(printed), 400) || `${AGENT_LABEL[agent]} exited with code ${code}.`) : '', printed };
    };

    /** The task itself. False when it came to nothing: an error, or an end with no answer, before the agent had done anything. */
    const attempt = async (held: C.Held | undefined): Promise<{ done: boolean; said: string }> => {
      // What was said in the chat without that conversation: all of it, when the task starts a conversation of its own.
      const told = fresh ? [] : C.missed(this.kept, held?.seen ?? 0);
      /** What the agent itself said had gone wrong, before it was put into other words. */
      let said = '';
      /** True once the agent has used a tool: from then on the task is under way. */
      let worked = false;
      job.conversation = '';
      const go = { resume: held?.id, upTo: told.length ? told[told.length - 1].id : (held?.seen ?? 0), effort };
      const { problem, printed } = await run(C.retell(told) + prompt, go, (news) => {
        if (news.worked) worked = true;
        if (news.denied) activity.denied = news.denied;
        if (news.reply !== undefined) {
          // It came to an answer after all, whatever went wrong on the way.
          activity.reply = news.reply;
          activity.error = '';
        }
        if (news.failed !== undefined) {
          said = news.failed;
          activity.error = program.explain(said) ?? (clip(said, 2000) || 'The agent stopped with an error.');
        }
      });
      const nothing = (!!activity.error || (!!problem && !activity.reply)) && !worked && !job.halted;
      if (problem && !activity.reply && !activity.error) activity.error = problem;
      return { done: !nothing, said: `${said}\n${printed}` };
    };

    const work = async () => {
      const held = fresh ? undefined : this.kept.held.get(holder);
      const first = await attempt(held);
      const why = held && !first.done && !gone() ? program.cannotCarryOn(first.said) : null;
      if (held && why) {
        // The conversation must not stand in the way of the task: it starts once more in a new one,
        // told in short what was said so far. Whatever else went wrong is shown to the user as it is.
        this.kept.held.delete(holder);
        Object.assign(activity, { reply: '', error: '', denied: [], canContinue: false });
        step(NEW_CONVERSATION);
        this.changed();
        const { done } = await attempt(undefined);
        if (!done && !gone()) {
          // It came to nothing without the conversation too: the fault was not the conversation's, which is kept.
          // (One that was gone stays gone, and the next task starts another, told everything again.)
          if (why === 'broken') this.kept.held.set(holder, held);
          else this.kept.held.delete(holder);
          activity.steps = activity.steps.filter((s) => s !== NEW_CONVERSATION);
          job.conversation = '';
        }
      }
    };

    work()
      .catch((err: Error) => {
        // What has to be known of the program before a task could not be found out: the task was not started.
        if (!activity.reply && !activity.error) activity.error = job.halted ? 'Stopped.' : err.message;
      })
      .then(() => {
        // A task that was stopped may have been in the middle of a command: what its sandbox left is cleared away.
        if (was && job.halted && job.group) void this.sweep(job.group, was);
        if (gone()) return;
        this.job = null;
        activity.running = false;
        activity.tookMs = Date.now() - startedAt;
        delete activity.file;
        this.record(activity, job);
        this.changed();
      });
    this.changed();
    return true;
  }

  /**
   * Takes away what a stopped task's sandbox left in the project, once nothing of that task is running:
   * a sandbox that is still at work needs its stand-ins. One that does not end within half a minute is left be.
   */
  private async sweep(group: number, was: Promise<leftovers.Before>) {
    for (let waited = 0; !leftovers.groupGone(group); waited += 250) {
      if (waited >= 30_000) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await leftovers.sweep(this.root, await was).catch(() => undefined);
  }

  stop() {
    const job = this.job;
    if (!job) return;
    job.halted = true;
    const child = job.child;
    if (!child?.pid) return;
    const end = (signal: NodeJS.Signals) => {
      try {
        if (process.platform === 'win32') child.kill();
        else process.kill(-child.pid!, signal);
      } catch {
        child.kill(signal);
      }
    };
    end('SIGTERM');
    // One that does not take the hint is ended all the same.
    setTimeout(() => job.child === child && this.job === job && end('SIGKILL'), 5000).unref();
  }

  dismiss() {
    if (!this.job) this.activity = null;
    this.changed();
  }

  /** Opens the background conversation in a terminal, where the agent can ask for permissions. */
  continueInTerminal(): boolean {
    // The conversation carries on with the agent and the model that held it, whatever has been chosen since.
    const last = this.last;
    const file = last && this.found.get(last.agent);
    if (!last || !file || this.job) return false;
    const key = seat(last.agent, last);
    this.sessions.get(key)?.dispose();
    this.sessions.set(key, this.terminal(last.agent, file, last, { resume: last.conversation }));
    // The chat says where the conversation went: what is said in the terminal is not seen from here.
    const turn = this.kept.turns.find((t) => t.at === this.activity?.startedAt);
    if (turn && !turn.moved) {
      turn.moved = true;
      this.chatChanges++;
      this.save();
    }
    this.activity = null;
    this.changed();
    return true;
  }

  /** Opens a terminal with the agent as its own process, so there is never a shell underneath for later text to land in. */
  private terminal(agent: AgentId, file: string, { model, effort }: Doer, go: { resume: string } | { prompt: string }): vscode.Terminal {
    const said = [model, effort].filter(Boolean);
    const terminal = vscode.window.createTerminal({
      name: `VibeCanvas: ${AGENT_LABEL[agent]}${said.length ? ` (${said.join(', ')})` : ''}`,
      cwd: this.root,
      shellPath: file,
      shellArgs: PROGRAMS[agent].session({ model, effort }, go),
      isTransient: true,
    });
    // Focus goes to the terminal: a folder the agent has not seen before starts with its trust question.
    terminal.show(false);
    return terminal;
  }

  async detect() {
    const found = new Map<AgentId, string>();
    for (const agent of AGENTS) {
      const file = await locate(agent);
      if (file) found.set(agent.id, file);
    }
    // Another Codex, or none: what the last one offered no longer says anything.
    if (found.get('codex') !== this.found.get('codex')) this.codexModels = null;
    this.found = found;
  }

  /** Sees to it that what a task's model and effort are worked out from is known: for Codex, which models it offers. */
  async prepare(agent: AgentId) {
    // It may have failed to say so once; then it is asked again.
    if (agent === 'codex' && !this.codexModels?.length) await this.askCodexModels();
  }

  /** The models Codex says it offers: null until it has said, empty when it cannot say. */
  codexModels: CodexModel[] | null = null;
  /** The question that is being put to Codex, and to which program. */
  private question: { file: string; answered: Promise<void> } | null = null;

  /** Asks Codex which models it offers, and tells the canvas when the answer is a new one. */
  askCodexModels(): Promise<void> {
    const file = this.found.get('codex');
    if (!file) return Promise.resolve();
    if (this.question?.file === file) return this.question.answered;
    const question: { file: string; answered: Promise<void> } = {
      file,
      answered: listCodexModels(file, this.root).then((models) => {
        if (this.question === question) this.question = null;
        if (this.found.get('codex') !== file) return;
        // A question that goes unanswered once does not take away the list that is there.
        if (!models.length && this.codexModels) return;
        if (JSON.stringify(models) === JSON.stringify(this.codexModels)) return;
        this.codexModels = models;
        this.changed();
      }),
    };
    this.question = question;
    return question.answered;
  }

  get available(): AgentInfo[] {
    return AGENTS.filter((a) => this.found.has(a.id)).map(({ id, label }) => ({ id, label }));
  }

  /** A setting of ours, as text. */
  private setting(name: string, fallback: string): string {
    return (vscode.workspace.getConfiguration('vibecanvas').get<string>(name, fallback) ?? '').trim();
  }

  /** The model the user has set for a tier, by the name it was given; empty leaves it as the agent itself is set. */
  modelSet(agent: AgentId, tier: Exclude<Tier, 'chosen'>): string {
    const value = this.setting(`${agent}.${tier}Model`, TIERS[agent][tier]);
    // The value becomes a command-line argument, so it must look like a model name and nothing else.
    if (!MODEL_NAME.test(value)) return '';
    return agent === 'claude' ? modelName(value) : value;
  }

  /** The model name to start the agent with for a task of this tier; empty means the user's own default. */
  model(agent: AgentId, tier: Tier): string {
    if (tier === 'chosen') return this.chosenModel(agent) ?? '';
    const named = this.modelSet(agent, tier);
    if (tier === 'plan' && !named) return this.model(agent, 'best');
    // Claude Code knows its families by name. For Codex the canvas looks up which model is the newest of one.
    return agent === 'claude' ? named : codexModelNamed(this.codexModels, named);
  }

  /**
   * The one model the user picked for every task: its name, or empty for the agent's own setting.
   * Null while tasks are matched to models automatically.
   */
  chosenModel(agent: AgentId): string | null {
    const value = this.setting(agent === 'claude' ? 'model' : 'codex.model', 'auto');
    if (value === 'default') return '';
    if (value === 'auto' || !MODEL_NAME.test(value)) return null;
    // A family is read as its newest model here too. Any other name is the user's own: it is passed on as it is.
    if (agent === 'codex') return codexModelNamed(this.codexModels, value) || value;
    // Before models could be picked by name, the choice was one of three levels; a setting saved then still holds.
    return value === 'best' || value === 'balanced' || value === 'fast' ? this.model('claude', value) : modelName(value);
  }

  /**
   * The effort to start the agent with on this model; empty leaves it as the agent itself is set.
   * For Codex it goes as far as the model does. Persistent has it go on by itself for hours: that
   * is for building, and anything else, done when it is done, gets the most there is below it.
   */
  effort(agent: AgentId, model: string, builds = false): string {
    const value = this.setting(agent === 'claude' ? 'effort' : 'codex.effort', 'auto');
    if (agent === 'claude') return value !== 'auto' && (EFFORTS as readonly string[]).includes(value) ? value : '';
    const picked = (CODEX_EFFORTS as readonly string[]).includes(value) ? (value as CodexEffort) : 'auto';
    const effort = effortFor(this.codexModels, model, picked === 'persistent' && !builds ? 'max' : picked);
    return effort === 'auto' ? '' : effort;
  }

  /**
   * Where planning runs. With no planning model named it shares the best tier, so the build that
   * follows a plan carries on in the conversation that made it.
   */
  planTier(agent: AgentId): Tier {
    const named = this.modelSet(agent, 'plan');
    return named && named !== this.modelSet(agent, 'best') ? 'plan' : 'best';
  }

  /** False where the agent cannot be kept inside the project folder with nobody watching: it then always works in a terminal, where it asks. */
  unwatched(agent: AgentId): boolean {
    return PROGRAMS[agent].unwatched;
  }

  /** True when this agent has a session open: the one such a task would go to, or any. */
  has(id: AgentId, tier?: Tier, builds = false): boolean {
    if (tier) return this.sessions.has(seat(id, this.doer(id, tier, builds)));
    return [...this.sessions.keys()].some((key) => key.startsWith(id + ':'));
  }

  /** The model and the effort that a task of this tier comes down to. */
  private doer(id: AgentId, tier: Tier, builds: boolean): Doer {
    const model = this.model(id, tier);
    return { model, effort: this.effort(id, model, builds) };
  }

  /**
   * Asks the fast model whether a task is simple or complex. It runs outside the project and may
   * touch nothing, so it can only answer. Returns null when it cannot tell, or not soon enough.
   */
  async classify(agent: AgentId, task: string): Promise<'simple' | 'complex' | null> {
    const file = this.found.get(agent);
    const model = this.model(agent, 'fast');
    const program = PROGRAMS[agent];
    if (!file || !model || !program.unwatched) return null;
    try {
      const { args, input } = program.judge(model, task.slice(0, 4000), (await program.look?.(file, os.tmpdir())) ?? []);
      // Claude Code keeps no record of the question: it is no conversation of the user's. (One that does not know the setting passes it over.)
      const env = { ...process.env, CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1' };
      const asked = promisify(execFile)(file, args, { cwd: os.tmpdir(), timeout: 12000, env });
      asked.child.stdin?.on('error', () => {});
      asked.child.stdin?.end(input);
      const word = (await asked).stdout.trim().toLowerCase();
      return word === 'simple' || word === 'complex' ? word : null;
    } catch {
      return null;
    }
  }

  /**
   * Gives the agent a task. The first task for a model starts the agent as the terminal's own
   * process, so there is never a shell underneath for later text to land in; later tasks are
   * typed into that session. The model and the effort are only ever chosen when a session starts:
   * switching either inside a running Claude Code session would change the user's default for all
   * their sessions. The agent asks for permissions in the terminal exactly as it normally does.
   */
  async run(id: AgentId, prompt: string, tier: Tier = 'best', builds = false): Promise<boolean> {
    if (!this.found.has(id)) await this.detect();
    // How far a model's effort goes is for Codex to say: a task that comes before it has said waits for the answer.
    await this.prepare(id);
    const doer = this.doer(id, tier, builds);
    const key = seat(id, doer);
    const open = this.sessions.get(key);
    if (open) {
      open.show(true);
      open.sendText(oneLine(prompt), false);
      // Sent separately so the agent's input box treats it as Enter, not as part of a paste.
      setTimeout(() => open.sendText('\r', false), 400);
      return true;
    }
    const file = this.found.get(id);
    if (!file) return false;
    this.sessions.set(key, this.terminal(id, file, doer, { prompt }));
    this.changed();
    return true;
  }
}
