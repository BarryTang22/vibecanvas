import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

/** Never part of a snapshot: large, rebuilt from elsewhere, or the canvas's own bookkeeping. */
const EXCLUDE = [
  'node_modules/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '.DS_Store',
  '.vibecanvas/pending.json',
  '.vibecanvas/feedback.md',
  '.vibecanvas/layout.json',
];

export interface FileChange {
  path: string;
  /** added, modified or deleted since the snapshot. */
  how: 'A' | 'M' | 'D';
}

/**
 * Copies of the project taken before the agent changes it, so a change can be undone.
 *
 * They live in a git store of their own, outside the project: the project's own git history,
 * if it has one, is never read or written. The project's .gitignore files are honoured.
 */
export class Snapshots {
  private readonly root: string;
  private readonly store: string | null;
  private git: string | null | undefined;
  private ready: Promise<boolean> | null = null;
  private last: Promise<unknown> = Promise.resolve();

  constructor(root: string, store: string | null) {
    this.root = root;
    this.store = store;
  }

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

  private run(args: string[], timeout = 60_000): Promise<string> {
    const base = [
      '--git-dir', this.store!,
      '--work-tree', this.root,
      '-c', 'user.name=VibeCanvas',
      '-c', 'user.email=vibecanvas@localhost',
      '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.autocrlf=false',
      '-c', 'core.quotepath=false',
      '-c', 'advice.addEmbeddedRepo=false',
    ];
    return new Promise((resolve, reject) => {
      execFile(this.git!, [...base, ...args], { cwd: this.root, timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
        err ? reject(err) : resolve(stdout)
      );
    });
  }

  private prepare(): Promise<boolean> {
    return (this.ready ??= (async () => {
      if (!this.store || !(await this.locate())) return false;
      try {
        if (!fs.existsSync(path.join(this.store, 'HEAD'))) {
          await fsp.mkdir(this.store, { recursive: true });
          await new Promise<void>((resolve, reject) =>
            execFile(this.git!, ['init', '--bare', '-q', this.store!], (err) => (err ? reject(err) : resolve()))
          );
        }
        await fsp.mkdir(path.join(this.store, 'info'), { recursive: true });
        await fsp.writeFile(path.join(this.store, 'info', 'exclude'), EXCLUDE.join('\n') + '\n');
        return true;
      } catch {
        return false;
      }
    })());
  }

  /**
   * One thing at a time. Looking for changes and taking or restoring a snapshot all write to the
   * store, and two of them at once stop each other: the second would fail, and an Undo with it.
   */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work, work);
    this.last = mine.catch(() => undefined);
    return mine;
  }

  /** Records the project as it is now. Returns a name for the snapshot, or null when none could be taken. */
  take(label: string): Promise<string | null> {
    return this.inTurn(() => this.takeNow(label));
  }

  private async takeNow(label: string): Promise<string | null> {
    if (!(await this.prepare())) return null;
    try {
      await this.run(['add', '-A']);
      await this.run(['commit', '-q', '--allow-empty', '-m', label.slice(0, 200) || 'snapshot']);
      return (await this.run(['rev-parse', 'HEAD'])).trim();
    } catch {
      return null;
    }
  }

  /** The files that differ now from a snapshot. */
  changedSince(snapshot: string): Promise<FileChange[] | null> {
    return this.inTurn(async () => {
      if (!(await this.prepare())) return null;
      try {
        await this.run(['add', '-A']);
        return parse(await this.run(['diff', '--cached', '--name-status', '--no-renames', '-z', snapshot]));
      } catch {
        return null;
      }
    });
  }

  /**
   * Puts the project back to a snapshot. The state it replaces is recorded first, and its name
   * returned, so the change can be put back the same way.
   */
  restore(snapshot: string): Promise<{ replaced: string; files: FileChange[] } | null> {
    return this.inTurn(async () => {
      const replaced = await this.takeNow('before going back');
      if (!replaced) return null;
      try {
        const files = parse(await this.run(['diff', '--name-status', '--no-renames', '-z', snapshot, replaced]));
        const back = files.filter((f) => f.how !== 'A').map((f) => f.path);
        // In batches, so a long list of files never exceeds what a command line may hold.
        for (let i = 0; i < back.length; i += 200) await this.run(['checkout', '-q', snapshot, '--', ...back.slice(i, i + 200)]);
        for (const f of files.filter((f) => f.how === 'A')) {
          const abs = path.resolve(this.root, f.path);
          if (path.relative(this.root, abs).startsWith('..')) continue;
          await fsp.rm(abs, { force: true });
        }
        return { replaced, files };
      } catch {
        return null;
      }
    });
  }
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
