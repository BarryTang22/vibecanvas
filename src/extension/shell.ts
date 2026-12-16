// Says in plain words what a command line does, as far as it only looks around: which files it reads,
// what it searches for. Codex does both with commands, where Claude Code has tools of its own for them.
import * as path from 'node:path';
import { clip } from './program.ts';

/** One plain command: its words, whether it is fed by the one before it, and the file its output goes to. */
export interface Command {
  words: string[];
  fed: boolean;
  into: string;
}

/**
 * Takes a command line apart the way a shell does. Null when it does more than run plain commands
 * one after the other or into each other: what it comes to can then not be said from its words.
 */
export function takeApart(line: string): Command[] | null {
  const out: Command[] = [];
  let words: string[] = [];
  /** The word being read; null between words. An empty one counts: it may have been written as ''. */
  let word: string | null = null;
  let fed = false;
  let into = '';
  /** Where the next word goes when it is the name of a file to write to or to read from. */
  let aim: 'into' | 'from' | null = null;
  const flush = () => {
    if (word === null) return;
    if (aim === 'into') into = word === '/dev/null' ? into : word;
    else words.push(word);
    word = null;
    aim = null;
  };
  const end = (feeds: boolean) => {
    flush();
    if (words.length || into) out.push({ words, fed, into });
    words = [];
    into = '';
    fed = feeds;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const next = line[i + 1];
    if (c === "'") {
      const close = line.indexOf("'", i + 1);
      if (close < 0) return null;
      word = (word ?? '') + line.slice(i + 1, close);
      i = close;
    } else if (c === '"') {
      word ??= '';
      for (i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === '`' || (line[i] === '$' && line[i + 1] === '(')) return null;
        if (line[i] === '\\' && '"\\$`'.includes(line[i + 1] ?? '')) i++;
        word += line[i];
      }
      if (i >= line.length) return null;
    } else if (c === '\\') {
      // Before the end of a line it only says that the command goes on.
      if (next !== '\n') word = (word ?? '') + (next ?? '');
      i++;
    } else if (c === '\n' || c === ';') {
      end(false);
    } else if (/\s/.test(c)) {
      flush();
    } else if (c === '#' && word === null) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++;
    } else if (c === '|') {
      if (next === '|') i++;
      end(next !== '|');
    } else if (c === '&' && next === '&') {
      i++;
      end(false);
    } else if (c === '>' || (c === '&' && next === '>')) {
      // A number right before it says which of its outputs is meant.
      if (word !== null && /^\d$/.test(word)) word = null;
      flush();
      if (c === '&') i++;
      if (line[i + 1] === '>' || line[i + 1] === '|') i++;
      if (line[i + 1] === '(') return null;
      if (line[i + 1] === '&') {
        i++;
        while (/[\d-]/.test(line[i + 1] ?? '')) i++;
      } else aim = 'into';
    } else if (c === '<') {
      if (next === '<' || next === '(' || next === '&') return null;
      flush();
      aim = 'from';
    } else if (c === '&' || c === '(' || c === ')' || c === '`' || (c === '$' && next === '(')) {
      return null;
    } else {
      word = (word ?? '') + c;
    }
  }
  end(false);
  return out;
}

/** The line a shell was started on: what stands after `zsh -lc`. Any other command is that line itself. */
export function unwrap(command: string): string {
  const only = takeApart(command);
  const words = only?.length === 1 ? only[0].words : [];
  return words.length === 3 && /^(?:.*\/)?(?:ba|z|da|k)?sh$/.test(words[0]) && /^-[a-z]*c$/.test(words[1]) ? words[2] : command;
}

/** Programs that show what is in a file, with the options of each that are followed by a value of their own. */
const READERS: Record<string, string[]> = {
  cat: [], head: ['-n', '-c'], tail: ['-n', '-c'], nl: ['-b', '-v', '-w', '-s', '-i', '-n'], wc: [], less: [], more: [], file: [], stat: ['-f', '-c'],
  bat: ['-r', '--line-range', '-l', '--language', '--style', '--theme'], sed: ['-e', '-f', '--expression', '--file'], jq: [],
};
const CONTEXT = ['-e', '-f', '-m', '-A', '-B', '-C', '--regexp', '--file', '--max-count', '--after-context', '--before-context', '--context'];
/** Programs that look for something in the files. */
const SEARCHERS: Record<string, string[]> = {
  grep: CONTEXT, egrep: CONTEXT, fgrep: CONTEXT,
  rg: [...CONTEXT, '-g', '-t', '-T', '-r', '-M', '-d', '-j', '--glob', '--iglob', '--type', '--type-not', '--max-depth', '--max-columns', '--sort', '--replace', '--threads'],
  ag: ['-G', '-m', '-A', '-B', '-C', '--depth'],
};
/** Programs that show what there is in a folder. */
const LISTERS: Record<string, string[]> = { ls: [], tree: ['-L', '-I', '-P'], du: ['-d'] };
/** Commands that say nothing worth telling next to one that does. */
const QUIET = new Set(['cd', 'pwd', 'echo', 'printf', 'true', ':', 'test', '[', 'which', 'type', 'date']);
/** What is at the end of a pipe only to sort, count or cut what comes out of it. */
const FILTERS = new Set([...Object.keys(READERS), ...Object.keys(SEARCHERS), 'sort', 'uniq', 'cut', 'awk', 'tr', 'column']);

/** The words of a command that are no option and no option's value, and the options with theirs. */
function sortOut(words: string[], valued: string[]): { plain: string[]; options: Map<string, string> } {
  const plain: string[] = [];
  const options = new Map<string, string>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--') return { plain: [...plain, ...words.slice(i + 1)], options };
    if (!/^-./.test(w)) {
      plain.push(w);
      continue;
    }
    // Short options may be run together, and the last of them may be the one with a value: -nA 3.
    const last = /^-[A-Za-z]{2,}$/.test(w) ? '-' + w.at(-1) : w;
    const taker = [w, last].find((option) => valued.includes(option));
    const [, name, value] = taker ? ['', taker, words[++i] ?? ''] : /^([^=]+)=?(.*)$/s.exec(w)!;
    // Of an option that is given more than once, the first says most.
    if (!options.has(name)) options.set(name, value);
  }
  return { plain, options };
}

type Act = { reads: string[] } | { seeks: string } | { lists: string } | { writes: string } | 'nothing';

/** What one command does. Null when it does anything but look around, or write down what it found. */
function actOf({ words: all, fed, into }: Command): Act | null {
  // A setting in front of a command is for that command only: LC_ALL=C grep …
  const words = all.slice(Math.max(0, all.findIndex((w) => !/^\w+=/.test(w))));
  const git = words[0] === 'git' && (words[1] === 'grep' || words[1] === 'ls-files');
  const name = git ? (words[1] === 'grep' ? 'grep' : 'ls') : path.posix.basename(words[0] ?? '');
  const rest = words.slice(git ? 2 : 1);
  // Changing files in place is no reading, whatever program does it.
  if (name === 'sed' && rest.some((w) => /^(?:-[a-zA-Z]*i|--in-place)/.test(w))) return null;
  if (fed) return !FILTERS.has(name) ? null : into ? { writes: into } : 'nothing';
  if (QUIET.has(name)) return into ? { writes: into } : 'nothing';
  if (Object.hasOwn(READERS, name)) {
    const { plain, options } = sortOut(rest, READERS[name]);
    // What comes first for these is what to do with the file, unless an option said it already.
    const told = (name === 'sed' && !['-e', '-f', '--expression', '--file'].some((o) => options.has(o))) || name === 'jq';
    const files = (told ? plain.slice(1) : plain).filter((f) => f && f !== '-');
    if (into) return { writes: into };
    return files.length ? { reads: files } : null;
  }
  if (into) return null;
  if (Object.hasOwn(SEARCHERS, name)) {
    const { plain, options } = sortOut(rest, SEARCHERS[name]);
    if (name === 'rg' && options.has('--files')) return options.has('-g') || options.has('--glob') ? { seeks: options.get('-g') ?? options.get('--glob')! } : { lists: plain[0] ?? '' };
    const what = options.get('-e') ?? options.get('--regexp') ?? plain[0];
    return what ? { seeks: what } : null;
  }
  if (Object.hasOwn(LISTERS, name)) return { lists: sortOut(rest, LISTERS[name]).plain[0] ?? '' };
  if (name === 'find') {
    if (rest.some((w) => /^-(?:exec|execdir|ok|okdir|delete|fprint|fprintf|fls)$/.test(w))) return null;
    const at = rest.findIndex((w) => /^-i?(?:name|path|regex)$/.test(w));
    return at >= 0 && rest[at + 1] ? { seeks: rest[at + 1] } : { lists: /^[-(!]/.test(rest[0] ?? '-') ? '' : rest[0] };
  }
  return null;
}

/** A name that stands for several files says nothing about which one is meant. */
const single = (file: string) => !/[*?[\]{}]/.test(file);

/**
 * What a command line does, a step for each thing it reads, searches or writes, and the last file
 * it touches. Null when it does anything else: then the command itself is all there is to show.
 * `place` turns a path, made whole from the folder the command runs in, into what the user knows it as.
 */
export function inWords(line: string, root: string, place: (file: string) => string): { steps: string[]; file?: string } | null {
  // The usual way to write a whole file from a command: everything up to a closing word goes into it.
  const whole = /^\s*(cat\s*>\s*[^\n]+?)\s*<<-?\s*(['"]?)(\w+)\2\s*\n(?:[\s\S]*\n)?\3\s*$/.exec(line);
  const commands = takeApart(whole ? whole[1] : line);
  if (!commands?.length) return null;
  let folder = root;
  const named = (file: string) => place(path.resolve(folder, file));
  const steps: string[] = [];
  let files: string[] = [];
  let file: string | undefined;
  const readSoFar = () => {
    if (files.length) steps.push('Read ' + clip([...new Set(files)].join(', '), 100));
    files = [];
  };
  for (const command of commands) {
    const act = actOf(command);
    if (!act) return null;
    if (act === 'nothing') {
      if (command.words[0] === 'cd' && command.words[1]) folder = path.resolve(folder, command.words[1]);
      continue;
    }
    if ('reads' in act) {
      files.push(...act.reads.map(named));
      file = act.reads.filter(single).map(named).at(-1) ?? file;
      continue;
    }
    readSoFar();
    if ('seeks' in act) steps.push(`Searched for ${clip(act.seeks, 60)}`);
    else if ('writes' in act) steps.push(`Wrote ${(file = named(act.writes))}`);
    else {
      const where = named(act.lists || '.');
      steps.push(`Looked through ${where === root ? 'the project' : where}`);
    }
  }
  readSoFar();
  return steps.length ? { steps, ...(file ? { file } : {}) } : null;
}
