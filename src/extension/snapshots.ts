// The restore point behind Undo: a copy of the project from just before the agent's last task. It must
// never cost the user their disk, so there is one at a time, it only holds so much, looking at what has
// changed since copies nothing, and it goes when the window closes.
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SKIP_DIRS, isSource } from '../shared/model.ts';

/** Never part of a restore point: large, rebuilt from elsewhere, or somebody's own bookkeeping. */
const EXCLUDE = [
  'node_modules/',
  '.venv/',
  'venv/',
  '__pycache__/',
  // What tools keep by them to be quicker the next time.
  ...['.cache/', '.next/', '.nuxt/', '.svelte-kit/', '.parcel-cache/', '.turbo/', '.gradle/', '.terraform/', '.tox/', '.mypy_cache/', '.pytest_cache/', '.ruff_cache/'],
  // The project's history as other tools keep it. Git passes over its own by itself.
  ...['.hg/', '.svn/', '.jj/'],
  '.DS_Store',
  '.vibecanvas/pending.json',
  '.vibecanvas/feedback.md',
  '.vibecanvas/layout.json',
];

/**
 * Where the map is kept. Undo puts it back with the code, also in a project that has git ignore
 * .vibecanvas/: it would otherwise go on showing what Undo has taken away. Git is asked for these
 * by name, so it does not follow a link out of the project here either.
 */
const MAP_PATHS = ['.vibecanvas/graph.json', '.vibecanvas/proposal.json', '.vibecanvas/inside'];

/** True for a file of the map, as git names it. */
function isMapFile(file: string): boolean {
  return file === '.vibecanvas/graph.json' || file === '.vibecanvas/proposal.json' || /^\.vibecanvas\/inside\/[^/]+\.json$/.test(file);
}

/**
 * Files are kept byte for byte, whatever the project has git do to them on their way in. Besides
 * changing line ends, that can be handing large files to a store of their own (Git LFS), which
 * would grow beside this one and never be emptied.
 */
const ATTRIBUTES = '* -text -ident -filter !eol !working-tree-encoding\n';

/** The user's own git settings must not have git run programs here, or tidy up by itself: that can take gigabytes of memory. */
const SETTINGS = [
  'core.hooksPath=/dev/null',
  'core.autocrlf=false',
  'core.quotepath=false',
  'core.fsmonitor=false',
  'core.splitIndex=false',
  // Anything larger would go into a file that cleaning up leaves be.
  'core.bigFileThreshold=512m',
  'gc.auto=0',
  'maintenance.auto=false',
].flatMap((setting) => ['-c', setting]);

const MB = 1024 * 1024;

/** What one restore point may hold. A project is kept whole up to here; `choose` says what goes first beyond it. */
export interface Limits {
  /** The largest file, in bytes. */
  file: number;
  /** All files together, in bytes. */
  bytes: number;
  /** And in number. */
  files: number;
  /** How long making one may take, in milliseconds. What is not copied by then is left out, and goes in with the next one. */
  ms: number;
}
export const LIMITS: Limits = { file: 20 * MB, bytes: 200 * MB, files: 20_000, ms: 30_000 };

export interface FileChange {
  path: string;
  /** added, modified or deleted since the snapshot. */
  how: 'A' | 'M' | 'D';
}

/** How the project differs from a restore point. */
export interface Changes {
  /** What can be taken back. */
  files: FileChange[];
  /** Single files that changed as well, but that no copy is kept of: Undo leaves them as they are, and cannot bring back one that was deleted. */
  apart: FileChange[];
  /** True when there were whole sets of files there was no room for. Undo leaves those alone too, and nobody looked at them. */
  partial: boolean;
}

/** What a restore point does not hold although it was there. Undo removes what is new, so it has to know. */
interface Left {
  /** Whole sets of files, by the name `pileOf` gives them. */
  piles: Set<string>;
  /** Single files, with what each looked like then. */
  files: Map<string, string>;
  /** And the opposite: files that are known not to have been there, because Undo was about to bring them back. Redo takes them away again. */
  gone: Set<string>;
}

/** Files that go in together or not at all. */
interface Unit {
  files: { file: string; bytes: number }[];
  bytes: number;
}

/** Up to 0.2.5 the store was here, one for each project, and nothing was ever taken out of it. */
const OLD_STORE = 'snapshots';
/** Now each window has one of its own in here, named after the computer and the process, so another window can tell whether it is still in use. */
const STORES = 'undo';
const HOST = os.hostname().replace(/[^\w.]+/g, '_');
/** A store whose window cannot be asked after is taken for abandoned when nothing has happened in it for this long. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;

/**
 * Files go in by folder and kind, so that a folder full of pictures is in or out as a whole and the
 * notes beside them are kept all the same. The name is made from the file's path alone: that is how
 * a file that turns up later is known to belong to a set nobody looked at. It starts with how much
 * the files matter: code and the map first, then the rest, then what tools installed or built.
 */
function pileOf(file: string): string {
  const cut = file.lastIndexOf('/') + 1;
  const folder = file.slice(0, cut);
  const rank = folder.split('/').some((part) => SKIP_DIRS.has(part)) ? 2 : isSource(file) || folder.startsWith('.vibecanvas/') ? 0 : 1;
  // Endings that are no more than a number or a code would make a set of every file.
  const kind = /\.[a-z]+\d?$/i.exec(file.slice(cut))?.[0].toLowerCase() ?? (file.includes('.', cut) ? '.' : '');
  return `${rank}${folder}*${kind}`;
}
const rankOf = (pile: string) => Number(pile[0]);
const isLeft = (left: Left, file: string) => left.files.has(file) || left.piles.has(pileOf(file));
const stampOf = (st: fs.Stats) => `${st.size} ${st.mtimeMs}`;
const namesIn = (out: string) => out.split('\0').filter(Boolean);
const lines = (files: Iterable<string>) => [...files].map((file) => file + '\0').join('');

/**
 * A copy of the project taken before the agent changes it, so the change can be undone.
 *
 * It lives in a git store of its own, outside the project: the project's own git history, if it
 * has one, is never read or written. The project's .gitignore files are honoured. A restore point
 * is named after its content, and only the last one made can be gone back to: the room the one
 * before it took is free again once the new one is there.
 */
export class Snapshots {
  private readonly root: string;
  /** What VS Code gives this extension to keep things for this project in. */
  private readonly storage: string | null;
  /** This window's own store in there. */
  readonly store: string | null;
  private readonly limits: Limits;
  private git: string | null | undefined;
  private ready: Promise<boolean> | null = null;
  private last: Promise<unknown> = Promise.resolve();
  private child: ChildProcess | null = null;
  private closed = false;
  /** True while files of the project are being put back. */
  private restoring = false;
  /** Of each restore point that can still be gone back to, what it does not hold. */
  private readonly left = new Map<string, Left>();

  constructor(root: string, storage: string | null, limits: Limits = LIMITS) {
    this.root = root;
    this.storage = storage;
    this.store = storage && path.join(storage, STORES, `${HOST}-${process.pid}`);
    this.limits = limits;
  }

  // ---- git ----

  private async locate(): Promise<string | null> {
    if (this.git !== undefined) return this.git;
    const found = ['/opt/homebrew/bin/git', '/usr/local/bin/git'].find((p) => fs.existsSync(p));
    if (found) return (this.git = found);
    if (process.platform === 'darwin') {
      // Without the developer tools, macOS answers `git` with an install dialog. Do not cause one.
      const tools = await new Promise<boolean>((resolve) => execFile('/usr/bin/xcode-select', ['-p'], (err) => resolve(!err)));
      return (this.git = tools ? '/usr/bin/git' : null);
    }
    return (this.git = await new Promise<string | null>((resolve) => execFile('git', ['--version'], (err) => resolve(err ? null : 'git'))));
  }

  /**
   * What git is told by its surroundings. VS Code can have been started by git itself, as its
   * editor, and then passes on which repository that was: nothing here may land in that one.
   */
  private env(): NodeJS.ProcessEnv {
    return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name) || /^GIT_EXEC_PATH$/i.test(name)));
  }

  private words(args: string[]): string[] {
    return ['--git-dir', this.store!, '--work-tree', this.root, ...SETTINGS, ...args];
  }

  private run(args: string[], input = '', timeout = 60_000): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('The window is closing.'));
      const child = execFile(this.git!, this.words(args), { cwd: this.root, env: this.env(), timeout, maxBuffer: 16 * MB }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
      this.child = child;
      // Git may stop before it has read everything; how it ended is reported above.
      child.stdin?.on('error', () => {});
      child.stdin?.end(input);
    });
  }

  /**
   * Has git name files of the project, and hands each on as it comes: there can be far too many to
   * hold. It fails when the list was cut short, which must never pass for a whole one: a file
   * nobody has noted would look new to Undo, and Undo removes what is new.
   */
  private list(which: string[], end: number, each: (file: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('The window is closing.'));
      const child = spawn(this.git!, this.words(['ls-files', '-z', ...which]), { cwd: this.root, env: this.env(), timeout: Math.max(1, end - Date.now()), stdio: ['ignore', 'pipe', 'ignore'] });
      this.child = child;
      let rest = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        const names = (rest + chunk).split('\0');
        rest = names.pop()!;
        // A folder in the list is a repository of its own inside the project: that one is left alone.
        for (const name of names) if (!name.endsWith('/')) each(name);
      });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('The files of the project could not be listed.'))));
    });
  }

  private prepare(): Promise<boolean> {
    return (this.ready ??= (async () => {
      if (this.closed || !this.store || !(await this.locate())) return false;
      // An earlier process may have had the same number, and not have cleared up after itself.
      await removeFolder(this.store);
      await fsp.mkdir(this.store, { recursive: true });
      await new Promise<void>((resolve, reject) =>
        execFile(this.git!, ['init', '--bare', '-q', '--template=', this.store!], { env: this.env() }, (err) => (err ? reject(err) : resolve()))
      );
      await fsp.mkdir(path.join(this.store, 'info'), { recursive: true });
      await fsp.writeFile(path.join(this.store, 'info', 'exclude'), EXCLUDE.join('\n') + '\n');
      await fsp.writeFile(path.join(this.store, 'info', 'attributes'), ATTRIBUTES);
      return true;
    })());
  }

  /** Throws the store away. The next restore point starts with an empty one. */
  private async reset() {
    this.left.clear();
    this.ready = null;
    if (this.store) await removeFolder(this.store);
  }

  /**
   * One thing at a time. Looking for changes and taking or restoring a snapshot all use the store,
   * and two of them at once stop each other: the second would fail, and an Undo with it.
   */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work, work);
    this.last = mine.catch(() => undefined);
    return mine;
  }

  // ---- what goes in ----

  private async look(file: string): Promise<fs.Stats | null> {
    return fsp.lstat(path.join(this.root, file)).catch(() => null);
  }

  /** True when a folder on the way to this file is a link by now. Its path then leads to a file somewhere else. */
  private async beyondLink(file: string): Promise<boolean> {
    for (let i = file.indexOf('/'); i > 0; i = file.indexOf('/', i + 1)) {
      if ((await this.look(file.slice(0, i)))?.isSymbolicLink()) return true;
    }
    return false;
  }

  /** What there is to know about a file that can be copied. One that is too large, or that may not be read, is noted as left out. */
  private async weigh(file: string, left: Left): Promise<fs.Stats | null> {
    const st = await this.look(file);
    if (!st || st.isDirectory()) return null;
    const readable = async () => st.isSymbolicLink() || fsp.access(path.join(this.root, file), fs.constants.R_OK).then(() => true, () => false);
    if (st.size <= this.limits.file && (await readable())) return st;
    left.files.set(file, stampOf(st));
    return null;
  }

  /**
   * Of the files `named` names, the ones there is room for. Everything, as a rule. Where that is
   * too much, the code goes first and then set after set, the smallest first: what is left out is
   * then the project's heaps of data, which an agent seldom touches.
   */
  private async choose(named: (each: (file: string) => void) => Promise<void>): Promise<{ units: Unit[]; left: Left }> {
    const left: Left = { piles: new Set(), files: new Map(), gone: new Set() };
    let names: string[] | null = [];
    const counts = new Map<string, number>();
    await named((file) => {
      const pile = pileOf(file);
      counts.set(pile, (counts.get(pile) ?? 0) + 1);
      if (names && names.push(file) > this.limits.files) names = null;
    });
    if (!names) {
      // Too many to hold on to even their names. Which sets go in is settled by how many files each has, and only those are named again.
      let room = this.limits.files;
      const inside = new Set<string>();
      for (const [pile, count] of [...counts].sort(([a, m], [b, n]) => rankOf(a) - rankOf(b) || m - n)) {
        if (count > room) continue;
        inside.add(pile);
        room -= count;
      }
      const again: string[] = [];
      await named((file) => {
        const pile = pileOf(file);
        if (inside.has(pile)) again.push(file);
        else left.piles.add(pile);
      });
      names = again;
    }

    const code: Unit[] = [];
    const piles = new Map<string, Unit>();
    await inGroups(names, 64, async (file) => {
      const st = await this.weigh(file, left);
      if (!st) return;
      const pile = pileOf(file);
      const one = { file, bytes: st.size };
      if (rankOf(pile) === 0) return void code.push({ files: [one], bytes: one.bytes });
      const unit = piles.get(pile);
      if (unit) {
        unit.files.push(one);
        unit.bytes += one.bytes;
      } else piles.set(pile, { files: [one], bytes: one.bytes });
    });

    let room = this.limits.bytes;
    const units: Unit[] = [];
    const fits = (unit: Unit) => {
      if (unit.bytes > room) return false;
      room -= unit.bytes;
      units.push(unit);
      return true;
    };
    for (const unit of code.sort((a, b) => a.bytes - b.bytes)) if (!fits(unit)) await this.leave(left, unit.files.map(({ file }) => file));
    for (const [pile, unit] of [...piles].sort(([a, m], [b, n]) => rankOf(a) - rankOf(b) || m.bytes - n.bytes)) if (!fits(unit)) left.piles.add(pile);
    return { units, left };
  }

  /** Notes of single files that they are not part of the restore point. */
  private async leave(left: Left, files: string[]) {
    await inGroups(files, 64, async (file) => {
      const st = await this.look(file);
      if (st) left.files.set(file, stampOf(st));
    });
  }

  /** A git that was stopped in the middle can leave its mark that the store is in use. Nothing else uses it, so the mark means nothing. */
  private async unlock() {
    await fsp.rm(path.join(this.store!, 'index.lock'), { force: true });
  }

  /** Copies files into the store, and returns the ones that could not be: one that nobody may read, or all that were left when the time was up. */
  private async copy(files: string[], end: number, trouble = { left: 20 }): Promise<string[]> {
    const time = end - Date.now();
    if (time <= 0) return files;
    try {
      await this.run(['update-index', '-z', '--add', '--remove', '--replace', '--stdin'], lines(files), time);
      return [];
    } catch {
      await this.unlock();
      if (Date.now() >= end) return files;
      // One bad file stops all that came with it: it is found by halves. More than a few, and it is not the files that are bad.
      if (files.length === 1) {
        if (!trouble.left--) throw new Error('The files of the project could not be copied.');
        return files;
      }
      const half = files.length >> 1;
      return [...(await this.copy(files.slice(0, half), end, trouble)), ...(await this.copy(files.slice(half), end, trouble))];
    }
  }

  /**
   * Copies the project as it is now and returns the name of that copy. It stops copying at `end`.
   * On the way back to an earlier one, `back` says what has to be in it, or nothing could bring it
   * back again, and what that one left alone, which stays left alone.
   */
  private async record(end: number, back?: { must: Set<string>; leave: Left }): Promise<string> {
    if (!(await this.prepare())) throw new Error('There is no git.');
    await this.unlock();
    const held = new Set<string>();
    await this.list(['--cached'], end, (file) => held.add(file));
    // Git says which of them are gone: a folder may stand in a file's place, or a link in that of the folder it was in.
    const gone = new Set(namesIn(await this.run(['diff-files', '-z', '--name-only', '--diff-filter=D'], '', Math.max(1, end - Date.now()))));
    const map = await this.mapFiles(['--cached', '--others'], end);
    const { units, left } = await this.choose(async (each) => {
      const take = (file: string) => {
        if (!gone.has(file) && !(back && (back.must.has(file) || isLeft(back.leave, file)))) each(file);
      };
      await this.list(['--cached', '--others', '--exclude-standard'], end, (file) => {
        if (!map.has(file)) take(file);
      });
      for (const file of map) take(file);
    });

    const copied = new Set<string>();
    if (back) {
      for (const pile of back.leave.piles) left.piles.add(pile);
      for (const [file, stamp] of back.leave.files) left.files.set(file, stamp);
      const must: string[] = [];
      await inGroups([...back.must].filter((file) => !gone.has(file)), 64, async (file) => {
        if (!held.has(file) && (await this.beyondLink(file))) return;
        if (await this.weigh(file, left)) must.push(file);
      });
      for (let i = 0; i < must.length; i += 1000) {
        const some = must.slice(i, i + 1000);
        if ((await this.copy(some, end)).length) throw new Error('Not everything could be copied.');
        for (const file of some) copied.add(file);
      }
    }
    // A few at a time: what is in by the time it has to stop is kept, and need not be copied again for the next one.
    const all = units.flatMap((unit) => unit.files);
    for (let i = 0; i < all.length; ) {
      const some: string[] = [];
      for (let bytes = 0; i < all.length && some.length < 1000 && bytes < 32 * MB; i++) {
        some.push(all[i].file);
        bytes += all[i].bytes;
      }
      const missed = new Set(await this.copy(some, end));
      for (const file of some) if (!missed.has(file)) copied.add(file);
      await this.leave(left, [...missed]);
    }
    if (all.length && !copied.size) throw new Error('Nothing could be copied.');

    // Files that are gone, or that there is no room for any more.
    const out = [...held].filter((file) => !copied.has(file));
    if (out.length) await this.run(['update-index', '-z', '--force-remove', '--stdin'], lines(out));
    const name = (await this.run(['write-tree'])).trim();
    this.left.set(name, left);
    return name;
  }

  // ---- the restore point ----

  /**
   * Records the project as it is now, in place of the restore point before it. Returns a name for
   * it, or null when none could be made.
   */
  take(): Promise<string | null> {
    return this.inTurn(async () => {
      const started = Date.now();
      for (let tries = 1; ; tries++) {
        const name = await this.record(started + this.limits.ms).catch(() => null);
        if (name) {
          await this.keepOnly(name);
          return name;
        }
        // Half a copy is no use to anyone, and takes up room.
        await this.reset();
        // Something may have happened to the store, and a new one will do. What took long would only take long again.
        if (tries === 2 || this.closed || Date.now() - started > 5000) return null;
      }
    });
  }

  /** Lets go of everything in the store that this restore point does not need: the ones before it, and what a copy that was cut short left behind. */
  private async keepOnly(name: string) {
    for (const other of [...this.left.keys()]) if (other !== name) this.left.delete(other);
    await this.run(['prune', '--expire=now', name]).catch(() => undefined);
  }

  /** How the project differs now from a restore point. This only looks: whatever goes on in the project, the store stays as it is. */
  changedSince(snapshot: string): Promise<Changes | null> {
    return this.inTurn(async () => {
      const left = this.left.get(snapshot);
      if (!left) return null;
      try {
        const files: FileChange[] = [];
        const apart: FileChange[] = [];
        for (const change of parse(await this.run(['diff', '--no-ext-diff', '--no-renames', '--name-status', '-z', snapshot]))) {
          const st = change.how === 'D' ? null : await this.look(change.path);
          (st && st.size > this.limits.file ? apart : files).push(change);
        }
        const known = new Set(files.map((f) => f.path));
        const map = await this.mapFiles(['--others'], Date.now() + 60_000);
        const added = await this.choose(async (each) => {
          const take = (file: string) => {
            if (!isLeft(left, file) && !known.has(file)) each(file);
          };
          await this.list(['--others', '--exclude-standard'], Date.now() + 60_000, (file) => {
            if (!map.has(file)) take(file);
          });
          for (const file of map) take(file);
        });
        for (const unit of added.units) for (const { file } of unit.files) files.push({ path: file, how: 'A' });
        for (const file of added.left.files.keys()) apart.push({ path: file, how: 'A' });
        await inGroups([...left.files], 64, async ([file, stamp]) => {
          const st = await this.look(file);
          if (!st) apart.push({ path: file, how: 'D' });
          else if (stampOf(st) !== stamp) apart.push({ path: file, how: 'M' });
        });
        return { files, apart, partial: left.piles.size + added.left.piles.size > 0 };
      } catch {
        return null;
      }
    });
  }

  /**
   * Puts the project back to a restore point. The state it replaces is recorded first, and its name
   * returned, so the change can be put back the same way. Only what is recorded is touched: a file
   * that no copy could be kept of stays as it is. Null when it could not begin. When it broke off
   * on the way, the error says so in words for the user, and it can be done again.
   */
  restore(snapshot: string): Promise<{ replaced: string; files: FileChange[] } | null> {
    return this.inTurn(async () => {
      const left = this.left.get(snapshot);
      if (!left) return null;
      try {
        const must = new Set([...namesIn(await this.run(['ls-tree', '-r', '-z', '--name-only', snapshot])), ...left.gone]);
        const replaced = await this.record(Date.now() + 120_000, { must, leave: left });
        const now = this.left.get(replaced)!;
        const differ = parse(await this.run(['diff-tree', '-r', '--no-renames', '--name-status', '-z', snapshot, replaced]));
        const gone = differ.filter((f) => f.how !== 'A' && !now.files.has(f.path));
        for (const f of gone) if (f.how === 'D') now.gone.add(f.path);
        const added = differ.filter((f) => f.how === 'A' && (left.gone.has(f.path) || !isLeft(left, f.path)));
        // A file that git ignored then, such as one with passwords, was not noted as being there. When the rules have
        // changed since, it only looks new, and is not for Undo to remove. So the rules go back first, from the top
        // folder down, each judged by the ones above it: they too can be in a folder that was ignored.
        // The map is the exception: a part of it that is new is the task's, ignored or not.
        const toRemove = async (files: FileChange[]) => {
          const ignored = await this.ignored(files.map((f) => f.path));
          return files.filter((f) => left.gone.has(f.path) || isMapFile(f.path) || !ignored.has(f.path));
        };
        const depth = (f: FileChange) => (path.posix.basename(f.path) === '.gitignore' ? f.path.split('/').length : 0);
        const back: FileChange[] = [];
        const removed: FileChange[] = [];
        this.restoring = true;
        for (const level of [...new Set([...gone, ...added].map(depth))].sort((m, n) => m - n)) {
          if (!level) continue;
          removed.push(...(await this.remove(await toRemove(added.filter((f) => depth(f) === level)))));
          back.push(...(await this.bringBack(snapshot, gone.filter((f) => depth(f) === level))));
        }
        removed.push(...(await this.remove(await toRemove(added.filter((f) => !depth(f))))));
        // Among them any rules that had to wait until what took the place of their folder was out of the way.
        back.push(...(await this.bringBack(snapshot, gone.filter((f) => !back.includes(f)))));
        await this.keepOnly(replaced);
        return { replaced, files: [...back, ...removed] };
      } catch {
        if (this.restoring) throw new Error('Not every file could be put back. Check that there is room on your disk, then press the same button again.');
        return null;
      } finally {
        this.restoring = false;
      }
    });
  }

  /** Puts files back as the restore point has them, and returns the ones it did. */
  private async bringBack(snapshot: string, files: FileChange[]): Promise<FileChange[]> {
    const back: FileChange[] = [];
    for (const f of files) if (await this.clear(f.path)) back.push(f);
    // In batches, so a long list of files never exceeds what a command line may hold.
    for (let i = 0; i < back.length; i += 200) {
      await this.run(['--literal-pathspecs', 'checkout', '-q', snapshot, '--', ...back.slice(i, i + 200).map((f) => f.path)]);
    }
    return back;
  }

  /**
   * True when a file can be put here. Git would make way for it whatever is there: a whole folder
   * that has taken its place since, or a file or a link that stands where its folder was. Anything
   * new has been removed by now, so what is still there is something Undo is to leave alone.
   */
  private async clear(file: string): Promise<boolean> {
    if (await this.beyondLink(file)) return false;
    const abs = path.join(this.root, file);
    try {
      if (!(await fsp.lstat(abs)).isDirectory()) return true;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code !== 'ENOTDIR';
    }
    await removeEmpty(abs);
    return !fs.existsSync(abs);
  }

  /** Removes files, and returns them. */
  private async remove(files: FileChange[]): Promise<FileChange[]> {
    for (const f of files) {
      const abs = path.resolve(this.root, f.path);
      if (path.relative(this.root, abs).startsWith('..')) continue;
      // A folder is back in the place of what was a file or a link: there is nothing left to remove.
      if ((await this.look(f.path))?.isDirectory()) continue;
      await fsp.rm(abs, { force: true });
    }
    return files;
  }

  /** The files of the map that git names with these options, whether the project has git ignore them or not. */
  private async mapFiles(which: string[], end: number): Promise<Set<string>> {
    const map = new Set<string>();
    await this.list([...which, '--', ...MAP_PATHS], end, (file) => {
      if (isMapFile(file)) map.add(file);
    });
    return map;
  }

  /** Of these files, the ones the project tells git to ignore as its rules stand now. */
  private async ignored(files: string[]): Promise<Set<string>> {
    if (!files.length) return new Set();
    // "./" in front, so that a name that starts with a colon is not taken for a way of matching names.
    const out = await this.run(['check-ignore', '-z', '--no-index', '--stdin'], lines(files.map((file) => './' + file))).catch((err: { code?: unknown }) => {
      // That is how it says: none of them.
      if (err.code === 1) return '';
      throw err;
    });
    return new Set(namesIn(out).map((file) => file.slice(2)));
  }

  // ---- giving the room back ----

  /** The window is closing. After that nobody can press Undo any more, so nothing is kept for it. */
  async close() {
    if (this.closed) return;
    // An Undo that is under way is let finish: files put back by half are no use to anyone.
    if (this.restoring) await this.last;
    this.closed = true;
    this.child?.kill();
    await this.last;
    if (!this.store) return;
    await fsp.rm(this.store, { recursive: true, force: true }).catch(() => undefined);
    await fsp.rmdir(path.dirname(this.store)).catch(() => undefined);
  }

  /**
   * Frees what earlier windows took and did not give back, in this project and in every other one
   * VS Code has had open on this computer: one that did not close in good order, and all that
   * versions up to 0.2.5 put away without ever clearing it. None of it can be gone back to.
   */
  async tidy() {
    if (!this.storage) return;
    const own = path.basename(this.storage);
    const projects = path.dirname(path.dirname(this.storage));
    for (const project of await fsp.readdir(projects).catch(() => [] as string[])) {
      const storage = path.join(projects, project, own);
      const old = path.join(storage, OLD_STORE);
      // In this project no other window can be using it. Elsewhere one that still runs the old version may be.
      if (storage === this.storage || (await abandoned(old))) await removeFolder(old);
      for (const window of await fsp.readdir(path.join(storage, STORES)).catch(() => [] as string[])) {
        const store = path.join(storage, STORES, window);
        if (store === this.store) continue;
        const pid = window.startsWith(HOST + '-') ? Number(window.slice(HOST.length + 1)) : 0;
        if (pid ? !running(pid) : await abandoned(store)) await removeFolder(store);
      }
    }
  }
}

/** True while there is a process of this number on this computer. */
function running(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (err) {
    // There is one, but it belongs to somebody else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** True for a store in which nothing has happened for a good while. */
async function abandoned(store: string): Promise<boolean> {
  const used = await Promise.all(['', 'index', 'HEAD'].map((name) => fsp.stat(path.join(store, name)).then((st) => st.mtimeMs, () => 0)));
  return Date.now() - Math.max(...used) > ABANDONED_MS;
}

/** Removes a folder a few files at a time: there may be a great many, and other extensions wait in the same queue for theirs. */
async function removeFolder(folder: string) {
  const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  for (const entry of entries) if (entry.isDirectory()) await removeFolder(path.join(folder, entry.name));
  await inGroups(entries.filter((entry) => !entry.isDirectory()), 16, (entry) => fsp.rm(path.join(folder, entry.name), { force: true }).catch(() => undefined));
  await fsp.rmdir(folder).catch(() => undefined);
}

/** Removes a folder with nothing in it but folders with nothing in them. */
async function removeEmpty(folder: string) {
  for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
    if (entry.isDirectory()) await removeEmpty(path.join(folder, entry.name));
  }
  await fsp.rmdir(folder).catch(() => undefined);
}

async function inGroups<T>(all: T[], size: number, each: (one: T) => Promise<unknown>) {
  for (let i = 0; i < all.length; i += size) await Promise.all(all.slice(i, i + size).map(each));
}

function parse(out: string): FileChange[] {
  const parts = out.split('\0');
  const files: FileChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const how = parts[i][0];
    files.push({ path: parts[i + 1], how: how === 'A' || how === 'D' ? how : 'M' });
  }
  return files;
}
