// What VibeCanvas takes out of a project again. Versions up to 0.2.6 put notes into it so that Claude
// Code and Codex kept the map up to date by themselves, at the user's cost, whatever they were asked;
// now an agent touches the map only when a task from the canvas asks it to. And on Linux an agent's
// sandbox can leave empty stand-in files and folders in the project when a task is stopped halfway.
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';

/** The marks around the section that was added to CLAUDE.md and AGENTS.md. */
const START = '<!-- vibecanvas:start -->';
const END = '<!-- vibecanvas:end -->';
/** The script in .vibecanvas/ that Claude Code was told to run at the end of each turn. */
export const HOOK_FILE = 'check-map.sh';
/**
 * What that script says from now on: nothing. A Claude Code session that was started before the note
 * was taken out still runs it at the end of each turn, and a script that is gone would be an error there.
 */
export const QUIET_HOOK = '#!/bin/sh\n# VibeCanvas no longer has Claude Code check the map. This file is removed by itself later on.\nexit 0\n';
/** How long the quiet script stays for sessions started before: longer than anyone keeps one open. */
const QUIET_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/** The text of an instructions file with the VibeCanvas section taken out. Null when there is none in it. */
export function withoutNote(text: string): string | null {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let out = text;
  let found = false;
  for (let start = out.indexOf(START); start !== -1; start = out.indexOf(START)) {
    const end = out.indexOf(END, start);
    if (end === -1) break;
    found = true;
    // The section was put after what was there, with an empty line between: both go with it.
    const before = out.slice(0, start).replace(/\s+$/, '');
    const after = out.slice(end + END.length).replace(/^\s+/, '');
    out = before && after ? before + eol + eol + after : before ? before + eol : after;
  }
  return found ? out : null;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * The text of a Claude Code settings file with the map check taken out, in the indentation the file
 * had. Empty when nothing is left in it. Null when there is no check in it, or it is not plain JSON.
 */
export function withoutHook(text: string): string | null {
  let settings: unknown;
  try {
    settings = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(settings) || !isObject(settings.hooks) || !Array.isArray(settings.hooks.Stop)) return null;
  const ours = (hook: unknown) => isObject(hook) && typeof hook.command === 'string' && hook.command.includes(`.vibecanvas/${HOOK_FILE}`);
  let found = false;
  const stop = settings.hooks.Stop.flatMap((group: unknown) => {
    if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.some(ours)) return [group];
    found = true;
    const rest = group.hooks.filter((hook: unknown) => !ours(hook));
    return rest.length ? [{ ...group, hooks: rest }] : [];
  });
  if (!found) return null;
  const hooks: Record<string, unknown> = { ...settings.hooks, Stop: stop };
  if (!stop.length) delete hooks.Stop;
  const next: Record<string, unknown> = { ...settings, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  if (!Object.keys(next).length) return '';
  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? 2;
  return JSON.stringify(next, null, indent) + (text.endsWith('\n') ? '\n' : '');
}

/**
 * Takes out of a project what versions up to 0.2.6 put into it: the section in CLAUDE.md and AGENTS.md,
 * and the check in Claude Code's settings. Everything else in those files stays as it was; a file that
 * held nothing else goes. Returns the files it changed.
 */
export async function retire(root: string): Promise<string[]> {
  const changed: string[] = [];
  /** Writes what is left of a file, or removes the file when nothing is. A link is written through: what it points to stays where it is. */
  const leave = async (name: string, rest: string) => {
    const file = path.join(root, name);
    try {
      if (rest || (await fsp.lstat(file)).isSymbolicLink()) await fsp.writeFile(file, rest);
      else await fsp.rm(file);
      changed.push(name);
    } catch {
      // A file that may not be written is left as it is.
    }
  };
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const text = await fsp.readFile(path.join(root, name), 'utf8').catch(() => null);
    const rest = text === null ? null : withoutNote(text);
    if (rest !== null) await leave(name, rest.trim() ? rest : '');
  }
  const settings = path.join('.claude', 'settings.json');
  const text = await fsp.readFile(path.join(root, settings), 'utf8').catch(() => null);
  const rest = text === null ? null : withoutHook(text);
  if (rest !== null) {
    await leave(settings, rest);
    // The folder goes too when nothing else is in it.
    if (!rest) await fsp.rmdir(path.join(root, '.claude')).catch(() => undefined);
  }
  // The script: quiet first, for a session that still runs it, and gone once no session can.
  const script = path.join(root, '.vibecanvas', HOOK_FILE);
  const st = await fsp.lstat(script).catch(() => null);
  if (st?.isFile()) {
    const said = await fsp.readFile(script, 'utf8').catch(() => null);
    if (said !== null && said !== QUIET_HOOK) await fsp.writeFile(script, QUIET_HOOK).catch(() => undefined);
    else if (said === QUIET_HOOK && Date.now() - st.mtimeMs > QUIET_FOR_MS) await fsp.rm(script, { force: true }).catch(() => undefined);
  }
  return changed;
}

// ---- what a sandbox leaves behind on Linux ----------------------------------

/**
 * On Linux, Claude Code's sandbox keeps a command from writing some files in the project, such as .bashrc,
 * .mcp.json and .vscode, by putting an empty read-only file where each one is missing, and Codex's keeps
 * .git, .codex, .agents and .aws by putting empty folders there. They are taken away when the command
 * ends; a run that is stopped in the middle of a command can leave them for good, and then a real file
 * or folder of that name cannot be made. These are the folders Codex uses.
 */
const CODEX_FOLDERS = ['.git', '.codex', '.agents', '.aws'];

/** What there was in the places a sandbox leaves things, before a task: the hidden names in the project folder, and what was in .claude. */
export interface Before {
  top: Set<string>;
  claude: Set<string> | null;
}

/** The names in a folder. A folder with a great many in it is read a part at a time; only the hidden ones are kept when `hidden` is set. */
async function names(dir: string, hidden: boolean): Promise<Set<string> | null> {
  const found = new Set<string>();
  try {
    for await (const entry of await fsp.opendir(dir, { bufferSize: 256 })) if (!hidden || entry.name.startsWith('.')) found.add(entry.name);
  } catch {
    return null;
  }
  return found;
}

/** Notes what is there before a task, so that what a sandbox leaves can be told from what the user has. */
export async function before(root: string): Promise<Before> {
  return { top: (await names(root, true)) ?? new Set(), claude: await names(path.join(root, '.claude'), false) };
}

/** True for an empty file that may not be written: what Claude Code's sandbox puts in a missing file's place. */
async function standIn(file: string): Promise<boolean> {
  const st = await fsp.lstat(file).catch(() => null);
  return !!st?.isFile() && st.size === 0 && (st.mode & 0o222) === 0;
}

/**
 * Takes away what a sandbox left in the project during a task that was stopped: empty read-only files
 * among the hidden names of the project folder and in .claude, and the empty folders Codex uses, that
 * were not there before. Only once nothing of the task is running any more. Returns what it took away.
 */
export async function sweep(root: string, was: Before): Promise<string[]> {
  const gone: string[] = [];
  for (const name of [...((await names(root, true)) ?? [])].filter((n) => !was.top.has(n))) {
    const abs = path.join(root, name);
    if (await standIn(abs)) {
      if (await fsp.rm(abs).then(() => true, () => false)) gone.push(name);
    } else if (CODEX_FOLDERS.includes(name) && (await fsp.rmdir(abs).then(() => true, () => false))) {
      // rmdir takes away only a folder with nothing in it.
      gone.push(name);
    }
  }
  const claude = path.join(root, '.claude');
  for (const name of [...((await names(claude, false)) ?? [])].filter((n) => !was.claude?.has(n))) {
    const abs = path.join(claude, name);
    if ((await standIn(abs)) && (await fsp.rm(abs).then(() => true, () => false))) gone.push(`.claude/${name}`);
  }
  // A .claude folder that only the sandbox made goes as well, once it is empty.
  if (!was.claude && !was.top.has('.claude') && (await fsp.rmdir(claude).then(() => true, () => false))) gone.push('.claude');
  return gone;
}

/** True once no process of this process group is left: a sandbox whose stand-ins are still in use must not lose them. */
export function groupGone(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ESRCH';
  }
}
