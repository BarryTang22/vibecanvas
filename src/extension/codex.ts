// Codex's program: how the canvas starts it, and what the lines it prints mean.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EFFORT_LABEL } from '../shared/model.ts';
import type { CodexEffort } from '../shared/model.ts';
import { JUDGE, clip, inProject } from './program.ts';
import type { Doer, News, Program } from './program.ts';
import { inWords, unwrap } from './shell.ts';

const set = (...values: string[]) => values.flatMap((value) => ['--config', value]);

/** The model and the effort, for that run only: the user's own Codex settings are not changed. */
const doer = ({ model, effort }: Doer): string[] => [...(model ? ['--model', model] : []), ...(effort ? set(`model_reasoning_effort=${effort}`) : [])];

/**
 * What holds for every run nobody is watching, whatever the user has allowed Codex elsewhere. It
 * never asks, so it must not get out of its sandbox either: exceptions the user once granted for
 * good (the rules) would let a command out, and the extra tools they gave it (its apps, plugins
 * and tool servers, such as a browser) work outside the sandbox altogether. `found` names those servers.
 */
const alone = (found: string[]): string[] => [
  '--skip-git-repo-check',
  '--ignore-rules',
  ...['--disable', 'apps', '--disable', 'plugins'],
  ...set('approval_policy=never', 'web_search=disabled'),
  // All in one table, where a name is quoted: it may have dots in it, which would be read as a path.
  ...(found.length ? set(`mcp_servers={${found.map((name) => `${JSON.stringify(name)}={enabled=false}`).join(',')}}`) : []),
];

/**
 * True for a Codex from before 0.169, or one that does not say which it is. Those make a folder
 * trusted for good, in the user's own settings and without asking, because a task was done in it in
 * the background; and then they start the tools that the folder itself brings.
 */
function tooOld(said: string): boolean {
  const [, major, minor] = /(\d+)\.(\d+)/.exec(said) ?? [];
  return !(Number(major) > 0 || Number(minor) >= 169);
}
const UPDATE = 'This version of Codex cannot work in the background. Update Codex, or have it work in a terminal: open the Model list in the bar below the map, then More settings.';

/** Codex reads files with commands, so commands cannot be kept from it: where a task is not to run the project, it is told so. */
const NO_TRYING =
  'For this task, do not run the project: none of its own programs, its checks or its build, and nothing that installs anything. Use commands only to read and to search, and say at the end what is left untried.';

/** A message as a person reads it. Codex passes some on the way its service sent them: as data, with the words inside. */
function worded(message: unknown): string {
  if (typeof message !== 'string') return '';
  try {
    const { detail, error, message: inner } = JSON.parse(message) ?? {};
    const words = [detail, error?.message, inner].find((w) => typeof w === 'string');
    if (words) return words;
  } catch {
    // Plain words already.
  }
  return message;
}

/** The steps one command comes to: what it reads and searches, or the command itself. */
function ofCommand(root: string, command: string): News {
  const line = unwrap(command);
  const said = inWords(line, root, (file) => inProject(root, file));
  if (said) return { worked: true, ...said };
  const [first, ...more] = line.trim().split('\n');
  return { worked: true, steps: [`Command: ${clip(more.length ? first + ' …' : first, 80)}`] };
}

/** Reads the events of one task. It remembers what it has told already: Codex says of most things that they begin and again that they are done. */
function reading(root: string): (event: Record<string, any>) => News | null {
  const told = new Set<string>();
  /** The last thing it said, and the last it said as its answer: which of its messages are the answer is not marked by every model. */
  let last = '';
  let answer = '';
  const ofItem = (item: Record<string, any>, done: boolean): News | null => {
    switch (item.type) {
      case 'agent_message':
        if (!done || typeof item.text !== 'string') return null;
        last = item.text;
        if (item.phase !== 'commentary') answer = item.text;
        return null;
      case 'command_execution':
        if (told.has(item.id)) return null;
        told.add(item.id);
        return ofCommand(root, String(item.command ?? ''));
      case 'file_change': {
        const changes: { path: string; kind: string }[] = (Array.isArray(item.changes) ? item.changes : [])
          .filter((c: any) => typeof c?.path === 'string')
          .map((c: any) => ({ path: inProject(root, c.path), kind: String(c.kind) }));
        const file = changes.at(-1)?.path;
        if (!done) return { worked: true, ...(file ? { file } : {}) };
        return item.status === 'failed' ? null : { worked: true, steps: changes.map((c) => `${c.kind === 'delete' ? 'Removed' : 'Wrote'} ${c.path}`), ...(file ? { file } : {}) };
      }
      case 'collab_tool_call':
        return { worked: true, ...(item.tool === 'spawn_agent' && !done ? { steps: ['Started a helper'] } : {}) };
      case 'mcp_tool_call':
        return done ? null : { worked: true, steps: [`Used ${clip(String(item.tool ?? 'a tool'), 60)}`] };
      default:
        // What it thinks, what it plans to do, and warnings that change nothing.
        return null;
    }
  };
  return (e) => {
    switch (e.type) {
      case 'thread.started':
        return typeof e.thread_id === 'string' ? { conversation: e.thread_id } : null;
      case 'item.started':
      case 'item.completed':
        return e.item && typeof e.item === 'object' ? ofItem(e.item, e.type === 'item.completed') : null;
      case 'turn.completed':
        return { reply: answer || last };
      case 'turn.failed':
        return { failed: worded(e.error?.message) };
      case 'error':
        // It tries again by itself, for as long as it takes: that is not the end of the task. Anything else is.
        return /^reconnecting/i.test(worded(e.message)) ? { steps: ['Waiting for the internet: Codex cannot reach its service'] } : { failed: worded(e.message) };
      default:
        return null;
    }
  };
}

export const codex: Program = {
  // It works with commands, and on Windows the canvas has no way to keep those inside the folder.
  unwatched: process.platform !== 'win32',
  /**
   * First whether it is new enough, then the names of the extra tools that the user or the project
   * has given it. There is no way to leave those out all at once, so each is left out by name. A
   * task is not started while any of this is not known.
   */
  async look(file, cwd) {
    const ask = async (...words: string[]): Promise<string> => {
      try {
        return (await promisify(execFile)(file, words, { cwd, timeout: 10000, maxBuffer: 8 * 1024 * 1024 })).stdout;
      } catch (err) {
        const said = codex.complaint(String((err as { stderr?: unknown }).stderr ?? ''));
        throw new Error(codex.explain(said) ?? `Codex could not be started in the background. ${clip(said, 400) || clip((err as Error).message.split('\n')[0], 200)}`);
      }
    };
    if (tooOld(await ask('--version'))) throw new Error(UPDATE);
    const tools = await ask('mcp', 'list', '--json', '--disable', 'apps', '--disable', 'plugins');
    try {
      const names: unknown[] = JSON.parse(tools).map((tool: { name?: unknown }) => tool.name);
      if (names.every((name) => typeof name === 'string')) return names;
    } catch {
      // Not the list it is asked for.
    }
    throw new Error('Codex could not be started in the background: it did not say which tools it has.');
  },
  /** Shut inside the project folder and the system's temporary folder, with no internet, whatever the user's own settings are. */
  args: (start) => [
    'exec',
    '--json',
    ...alone(start.found),
    '--sandbox',
    'workspace-write',
    ...set('sandbox_workspace_write.network_access=false', 'sandbox_workspace_write.writable_roots=[]'),
    ...doer(start),
    ...(start.resume ? ['resume', start.resume] : []),
    '-',
  ],
  input: (words, start) => (start.tries ? words : `${words}\n\n${NO_TRYING}`),
  reader: (root) => reading(root),
  explain(said) {
    if (/not logged in|codex login|401 unauthorized|refresh token/i.test(said)) {
      return 'Codex is not signed in. Open a terminal, type codex and sign in there once; then ask again here.';
    }
    const model = /The '([^']{1,80})' model is not supported|model '([^']{1,80})' (?:does not exist|was not found|not found)/i.exec(said);
    if (model) {
      return `Codex cannot use the model "${model[1] ?? model[2]}": there may be no model of that name, or your plan may not include it. Pick another model in the bar below the map.`;
    }
    const effort = /Unsupported value: '(\w+)' is not supported with/i.exec(said);
    if (effort) {
      return `This model does not go as far as the effort "${EFFORT_LABEL[effort[1] as CodexEffort] ?? effort[1]}". Pick a lower one in the bar below the map.`;
    }
    // Only one Codex at a time may have a conversation open.
    if (/already has an active writer/i.test(said)) {
      return 'Codex still has this conversation open in a terminal or another window. Close it there, then ask again; or start a new chat.';
    }
    if (/unexpected argument '-|unrecognized subcommand|unknown feature flag|unknown variant/i.test(said)) return UPDATE;
    return null;
  },
  complaint(printed) {
    // Its own log, and what it says while it waits for the task.
    const lines = printed.split('\n').filter((line) => !/^\d{4}-\d\d-\d\dT\S+\s+(?:ERROR|WARN|INFO|DEBUG|TRACE)\b|^Reading (?:prompt|additional input) from stdin/.test(line));
    // A warning is not why it stopped, where it says why.
    const why = lines.filter((line) => !/^warning: /i.test(line)).join('\n').trim();
    return (why || lines.join('\n').trim()).replace(/^error: /i, '');
  },
  cannotCarryOn(said) {
    if (/no rollout found|(?:thread|session|conversation) not found|session \S+ is archived/i.test(said)) return 'gone';
    // One that has outgrown the model, or that was held with another account, fails the same way every time.
    if (/ran out of room in the model's context window|context_length_exceeded|encrypted[ _]content/i.test(said)) return 'broken';
    return null;
  },
  // It relies on being asked: AGENTS.md says to keep the map in step, and the canvas looks at the end of each task.
  mindsTheMap: false,
  /**
   * Codex keeps with a conversation what may be done in it, and one from the background may never ask
   * for more. So that is said anew as it is carried on: free inside the project folder, as it was,
   * and for anything beyond that it asks. It does without the server that Codex's windows share:
   * that one would hold on to the conversation after its terminal is closed.
   */
  session: (by, go) =>
    'resume' in go
      ? ['resume', '--no-daemon', ...set('approval_policy=on-request'), '--sandbox', 'workspace-write', ...doer(by), go.resume]
      : [...doer(by), go.prompt],
  /** In the temporary folder, where it may only read, and without the notice the user may have Codex give when it is done. */
  judge: (model, task, found) => ({
    args: ['exec', '--ephemeral', ...alone(found), '--sandbox', 'read-only', ...set('notify=[]'), ...doer({ model, effort: 'low' }), '-'],
    input: `${JUDGE}\n\nTask: ${task}`,
  }),
};
