// Claude Code's program: how the canvas starts it, and what the lines it prints mean.
import { JUDGE, clip, inProject } from './program.ts';
import type { Doer, News, Program, Start } from './program.ts';

/** Turns one tool call from Claude Code's event stream into a line a person can follow. */
export function describeStep(root: string, name: string, input: Record<string, unknown>): string | null {
  const file = typeof input.file_path === 'string' ? inProject(root, input.file_path) : '';
  switch (name) {
    case 'Read':
      return `Read ${file}`;
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Wrote ${file || String(input.notebook_path ?? 'a file')}`;
    case 'Glob':
    case 'Grep':
      return `Searched for ${clip(String(input.pattern ?? ''), 60)}`;
    case 'Bash':
      return `Command: ${clip(String(input.command ?? ''), 80)}`;
    case 'Agent':
    case 'Task':
      return `Started a helper: ${clip(String(input.description ?? 'explore'), 60)}`;
    case 'TodoWrite':
      return null;
    default:
      return `Used ${name}`;
  }
}

/**
 * Claude Code's own sandbox: commands run without asking, but shut inside the project folder
 * (and the system's temporary folder), with no internet. A command cannot ask to leave it.
 */
const SANDBOX = JSON.stringify({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false } });

/**
 * What Claude Code is told about the model and the effort when a task or a session starts. Both
 * hold for that run only: neither is saved as the user's own default, and a conversation that is
 * carried on takes the effort of the new task.
 */
const doer = ({ model, effort }: Doer): string[] => [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];

function read(root: string, { tries }: Start, e: Record<string, any>): News {
  const news: News = {};
  if (typeof e.session_id === 'string') news.conversation = e.session_id;
  if (e.type === 'assistant') {
    const steps: string[] = [];
    for (const part of e.message?.content ?? []) {
      if (part?.type !== 'tool_use') continue;
      news.worked = true;
      const step = describeStep(root, String(part.name), part.input ?? {});
      if (step) steps.push(step);
      const touched = part.input?.file_path ?? part.input?.notebook_path;
      if (typeof touched === 'string') news.file = inProject(root, touched);
    }
    news.steps = steps;
  } else if (e.type === 'result') {
    news.reply = typeof e.result === 'string' ? e.result : '';
    // A task that ended without an answer gives its reasons in a list of their own.
    if (e.is_error) news.failed = news.reply || (Array.isArray(e.errors) ? e.errors.filter((r: unknown) => typeof r === 'string').join('\n') : '');
    const denied: Record<string, any>[] = Array.isArray(e.permission_denials) ? e.permission_denials : [];
    // In the sandbox a refused command is routine: the agent tries its work another way, so it is not reported as unfinished.
    news.denied = tries ? [] : denied.map((d) => clip(String(d?.tool_input?.command ?? d?.tool_name ?? 'an action'), 120));
  }
  return news;
}

export const claude: Program = {
  unwatched: true,
  /** It can edit files in the project without asking, which is what the user asked for by starting the task. Commands are refused unless it may try what it builds. */
  args(start) {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', ...doer(start)];
    if (start.resume) args.push('--resume', start.resume);
    if (start.reach === 'map') args.push('--tools', 'Read,Glob,Grep,Write,Edit');
    if (start.tries) args.push('--settings', SANDBOX);
    return args;
  },
  input: (words) => words,
  reader: (root, start) => (event) => read(root, start, event),
  explain(said) {
    // A Claude Code from before effort could be set refuses the option outright.
    if (/unknown option '?--effort/.test(said)) {
      return 'This version of Claude Code has no effort setting. Update Claude Code, or set Effort back to Default in the bar below the map.';
    }
    // A model it does not know, or one the user's plan does not include. Its own advice is to "run --model".
    const refused = /issue with the selected model \(([^)]{1,80})\)/.exec(said);
    if (refused) {
      return `Claude Code cannot use the model "${refused[1]}": there may be no model of that name, or your plan may not include it. Pick another model in the bar below the map.`;
    }
    return null;
  },
  complaint: (printed) => printed.trim(),
  cannotCarryOn(said) {
    // Claude Code keeps a conversation for some weeks; after that, or once its files are cleared, it is not there to be found.
    if (/No conversation found/i.test(said)) return 'gone';
    // One that has outgrown the model, or whose record the model will not take, fails the same way every time it is tried.
    if (/Prompt is too long|API Error: 400|invalid_request_error/i.test(said)) return 'broken';
    return null;
  },
  // The check the canvas sets up in the project runs at the end of each of its turns: see agentGuide.ts.
  mindsTheMap: true,
  session: (by, go) => [...doer(by), ...('resume' in go ? ['--resume', go.resume] : [go.prompt])],
  /** Outside the project and with no tools, so it can only answer. */
  judge: (model, task) => ({ args: ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--system-prompt', JUDGE, 'Task: ' + task], input: '' }),
};
