/**
 * What the agent wrote, read into a small tree the canvas can lay out as headings, paragraphs,
 * lists and tables. An agent writes its answers in Markdown: plain text with marks in it, such
 * as "## " before a heading and "**" around words that matter. Shown as typed, those marks are
 * noise to someone who does not program.
 *
 * Nothing here makes HTML. A tag the agent writes comes out as the letters it is made of, and a
 * link is followed only where linkTarget says it leads somewhere safe.
 */

/** A run of words inside a paragraph, a heading or the cell of a table. */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong' | 'em' | 'strike'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'break' };

export interface ProseItem {
  blocks: Block[];
  /** Set for an item of a to-do list: whether it is ticked. */
  checked?: boolean;
}

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: ProseItem[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'table'; head: Inline[][]; align: Align[]; rows: Inline[][][] }
  | { type: 'rule' };

// ---- words inside a line ----

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const ENTITIES = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' '], ['ndash', '–'], ['mdash', '—'],
  ['hellip', '…'], ['rarr', '→'], ['larr', '←'], ['times', '×'], ['middot', '·'], ['bull', '•'], ['copy', '©'],
]);

/** A run of "*", "_" or "~" that may start or end emphasis, with how many of its marks are still unused. */
interface Run {
  kind: 'run';
  mark: string;
  left: number;
  length: number;
  opens: boolean;
  closes: boolean;
}
type Piece = { kind: 'text'; text: string } | { kind: 'node'; node: Inline } | Run;

/** Where the run of exactly `n` backticks that ends a piece of code starts, or -1. */
function closingTicks(source: string, from: number, n: number): number {
  let i = from;
  while (i < source.length) {
    if (source[i] !== '`') {
      i++;
      continue;
    }
    let run = 1;
    while (source[i + run] === '`') run++;
    if (run === n) return i;
    i += run;
  }
  return -1;
}

/** Reads "[words](address)" starting at its opening bracket. */
function linkAt(source: string, at: number): { text: string; href: string; end: number } | null {
  let depth = 0;
  let close = at;
  for (; close < source.length; close++) {
    const c = source[close];
    if (c === '\\') close++;
    else if (c === '`') {
      let n = 1;
      while (source[close + n] === '`') n++;
      const end = closingTicks(source, close + n, n);
      close = end < 0 ? close + n - 1 : end + n - 1;
    } else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) break;
  }
  if (close >= source.length || source[close + 1] !== '(') return null;
  const gap = (from: number) => {
    let i = from;
    while (source[i] === ' ' || source[i] === '\n') i++;
    return i;
  };
  let i = gap(close + 2);
  let href: string;
  if (source[i] === '<') {
    const end = source.indexOf('>', i);
    if (end < 0 || source.slice(i, end).includes('\n')) return null;
    href = source.slice(i + 1, end);
    i = end + 1;
  } else {
    const start = i;
    let open = 0;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === '\\') i++;
      else if (c === ' ' || c === '\n') break;
      else if (c === '(') open++;
      else if (c === ')') {
        if (!open) break;
        open--;
      }
    }
    href = source.slice(start, i).replace(/\\([!-/:-@[-`{-~])/g, '$1');
  }
  i = gap(i);
  // A title in quotes may follow the address. It is read past and not shown.
  const quote = source[i];
  if (quote === '"' || quote === "'" || quote === '(') {
    const ends = quote === '(' ? ')' : quote;
    let end = i + 1;
    while (end < source.length && source[end] !== ends) end += source[end] === '\\' ? 2 : 1;
    if (end >= source.length) return null;
    i = gap(end + 1);
  }
  if (source[i] !== ')') return null;
  return { text: source.slice(at + 1, close), href, end: i + 1 };
}

/** An address written out in the text, without the marks that only end the sentence around it. */
function bareAddress(source: string, at: number): string | null {
  const found = /^https?:\/\/[^\s<>`]+/.exec(source.slice(at, at + 2048));
  if (!found) return null;
  let url = found[0];
  const count = (c: string) => url.split(c).length - 1;
  for (;;) {
    const last = url[url.length - 1];
    if (/[?!.,:;*_~'"]/.test(last) || (last === ')' && count(')') > count('('))) url = url.slice(0, -1);
    else break;
  }
  return /^https?:\/\/[^/]/.test(url) ? url : null;
}

/** A link inside a link's own words is only its words. */
const unlinked = (nodes: Inline[]): Inline[] =>
  nodes.flatMap((n): Inline[] => (n.type === 'link' ? unlinked(n.children) : n.type === 'strong' || n.type === 'em' || n.type === 'strike' ? [{ ...n, children: unlinked(n.children) }] : [n]));

/** Turns what is left of the pieces into the finished run of words: unused marks are the characters they are. */
function settle(pieces: Piece[]): Inline[] {
  const out: Inline[] = [];
  let open: { type: 'text'; text: string } | null = null;
  const say = (text: string) => {
    if (open) open.text += text;
    else out.push((open = { type: 'text', text }));
  };
  for (const piece of pieces) {
    if (piece.kind === 'text') say(piece.text);
    else if (piece.kind === 'run') {
      if (piece.left) say(piece.mark.repeat(piece.left));
    } else {
      out.push(piece.node);
      open = null;
    }
  }
  return out;
}

/** Pairs the marks of emphasis the way Markdown does: each run that can close looks back for the nearest one that can open. */
function pair(pieces: Piece[]): Inline[] {
  let at = 0;
  while (at < pieces.length) {
    const closer = pieces[at];
    if (closer.kind !== 'run' || !closer.closes || !closer.left) {
      at++;
      continue;
    }
    let found = -1;
    for (let k = at - 1; k >= 0; k--) {
      const opener = pieces[k];
      if (opener.kind !== 'run' || opener.mark !== closer.mark || !opener.opens || !opener.left) continue;
      // A run that could both open and close does not pair across a total that is a multiple of three.
      const either = opener.closes || closer.opens;
      if (either && (opener.length + closer.length) % 3 === 0 && (opener.length % 3 !== 0 || closer.length % 3 !== 0)) continue;
      found = k;
      break;
    }
    if (found < 0) {
      at++;
      continue;
    }
    const opener = pieces[found] as Run;
    const strong = opener.left >= 2 && closer.left >= 2;
    const used = strong ? 2 : 1;
    const node: Inline = { type: closer.mark === '~' ? 'strike' : strong ? 'strong' : 'em', children: settle(pieces.slice(found + 1, at)) };
    opener.left -= used;
    closer.left -= used;
    pieces.splice(found + 1, at - found - 1, { kind: 'node', node });
    at = found + 2;
    if (!opener.left) {
      pieces.splice(found, 1);
      at--;
    }
    // A run with marks left over stays where it is: it may close something further back as well.
    if (!closer.left) pieces.splice(at, 1);
  }
  return settle(pieces);
}

/** Reads the marks inside one paragraph, heading or cell. A line break in the text stays a line break. */
export function parseInline(source: string, depth = 0): Inline[] {
  const pieces: Piece[] = [];
  let text = '';
  const add = (node?: Inline) => {
    if (text) pieces.push({ kind: 'text', text });
    text = '';
    if (node) pieces.push({ kind: 'node', node });
  };
  const newLine = () => {
    text = text.replace(/[ \t]+$/, '');
    add({ type: 'break' });
  };
  // Lengths of backtick runs known to have no partner further on, so that each is looked for once.
  const unclosed = new Set<number>();
  const mayLink = source.includes('](');
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      const next = source[i + 1];
      if (next === '\n') {
        newLine();
        i += 2;
      } else if (next !== undefined && ASCII_PUNCTUATION.test(next)) {
        text += next;
        i += 2;
      } else {
        text += c;
        i++;
      }
      continue;
    }
    if (c === '\n') {
      newLine();
      i++;
      while (source[i] === ' ' || source[i] === '\t') i++;
      continue;
    }
    if (c === '`') {
      let n = 1;
      while (source[i + n] === '`') n++;
      const end = unclosed.has(n) ? -1 : closingTicks(source, i + n, n);
      if (end < 0) {
        unclosed.add(n);
        text += source.slice(i, i + n);
        i += n;
        continue;
      }
      let code = source.slice(i + n, end).replace(/\n/g, ' ');
      if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
      add({ type: 'code', text: code });
      i = end + n;
      continue;
    }
    if (mayLink && (c === '[' || (c === '!' && source[i + 1] === '['))) {
      const picture = c === '!';
      const link = linkAt(source, picture ? i + 1 : i);
      if (link) {
        // A picture is not fetched: it is shown as a link, under the words that describe it.
        const words: Inline[] = picture || depth > 3 ? [{ type: 'text', text: link.text }] : unlinked(parseInline(link.text, depth + 1));
        add({ type: 'link', href: link.href, children: words.some((w) => w.type !== 'text' || w.text) ? words : [{ type: 'text', text: link.href }] });
        i = link.end;
        continue;
      }
    }
    if (c === '<') {
      const rest = source.slice(i, i + 2048);
      const address = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(rest);
      if (address) {
        add({ type: 'link', href: address[1], children: [{ type: 'text', text: address[1].replace(/^mailto:/i, '') }] });
        i += address[0].length;
        continue;
      }
      const br = /^<br\s*\/?>/i.exec(rest);
      if (br) {
        newLine();
        i += br[0].length;
        continue;
      }
    }
    if (c === '&') {
      const entity = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/.exec(source.slice(i, i + 12));
      if (entity) {
        const code = entity[1] ? Number(entity[1]) : entity[2] ? parseInt(entity[2], 16) : -1;
        const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
        const char = code >= 0 ? (valid ? String.fromCodePoint(code) : '�') : ENTITIES.get(entity[3]);
        if (char !== undefined) {
          text += char;
          i += entity[0].length;
          continue;
        }
      }
    }
    if (c === 'h' && (source.startsWith('https://', i) || source.startsWith('http://', i)) && (i === 0 || /[\s(*_~"']/.test(source[i - 1]))) {
      const url = bareAddress(source, i);
      if (url) {
        add({ type: 'link', href: url, children: [{ type: 'text', text: url }] });
        i += url.length;
        continue;
      }
    }
    if (c === '*' || c === '_' || c === '~') {
      let n = 1;
      while (source[i + n] === c) n++;
      // Struck-through words are written between pairs of tildes; one tilde alone means "about".
      if (c === '~' && n !== 2) {
        text += source.slice(i, i + n);
        i += n;
        continue;
      }
      const before = i > 0 ? source[i - 1] : ' ';
      const after = i + n < source.length ? source[i + n] : ' ';
      const spaceBefore = /\s/.test(before);
      const spaceAfter = /\s/.test(after);
      const markBefore = PUNCTUATION.test(before);
      const markAfter = PUNCTUATION.test(after);
      const left = !spaceAfter && (!markAfter || spaceBefore || markBefore);
      const right = !spaceBefore && (!markBefore || spaceAfter || markAfter);
      add();
      // An underscore inside a word is part of the word, as in a file's name.
      pieces.push({ kind: 'run', mark: c, left: n, length: n, opens: c === '_' ? left && (!right || markBefore) : left, closes: c === '_' ? right && (!left || markAfter) : right });
      i += n;
      continue;
    }
    text += c;
    i++;
  }
  add();
  return pair(pieces);
}

// ---- lines that start something ----

const BLANK = /^\s*$/;
const RULE = /^ *(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^ *>[ ]?(.*)$/;
const UNDERLINE = /^ *(=+|-+)[ \t]*$/;
const DIVIDER = /^ *\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** Lists inside lists inside lists: past this depth the text is kept as the plain lines it is. */
const DEEPEST = 8;

const indent = (line: string) => line.length - line.trimStart().length;

function headingAt(line: string): { level: number; text: string } | null {
  const found = /^ *(#{1,6})(?:[ \t]+|$)(.*)$/.exec(line);
  if (!found) return null;
  return { level: found[1].length, text: found[2].replace(/(?:^|[ \t]+)#+[ \t]*$/, '').trim() };
}

interface Fence {
  indent: number;
  mark: string;
  size: number;
  lang: string;
}
function fenceAt(line: string): Fence | null {
  const found = /^( *)(`{3,}|~{3,})(.*)$/.exec(line);
  // Three backticks with more backticks after them on the line are a piece of code inside a sentence.
  if (!found || (found[2][0] === '`' && found[3].includes('`'))) return null;
  return { indent: found[1].length, mark: found[2][0], size: found[2].length, lang: found[3].trim().split(/\s+/)[0] };
}
const closesFence = (line: string, fence: Fence) => {
  const marks = line.trim();
  return marks.length >= fence.size && marks === fence.mark.repeat(marks.length);
};

/** The mark that starts an item of a list, and where the item's own words begin. */
interface Marker {
  ordered: boolean;
  /** The bullet, or what follows the number. Another one starts another list. */
  sign: string;
  start: number;
  indent: number;
  offset: number;
  rest: string;
}
function markerAt(line: string): Marker | null {
  const found = /^( *)(?:([-*+])|(\d{1,9})([.)]))( +|$)(.*)$/.exec(line);
  if (!found) return null;
  const width = found[1].length + (found[2] ? 1 : found[3].length + 1);
  const gap = found[5].length;
  const empty = !found[6];
  // More than four spaces after the mark belong to the words: those start one space after it.
  const offset = width + (empty || gap > 4 ? 1 : gap);
  return {
    ordered: !found[2],
    sign: found[2] ?? found[4],
    start: found[3] ? Number(found[3]) : 1,
    indent: found[1].length,
    offset,
    rest: empty ? '' : ' '.repeat(gap > 4 ? gap - 1 : 0) + found[6],
  };
}

/** True for a line that ends the paragraph or the item before it, whatever its indentation. */
const startsOther = (line: string) => !!fenceAt(line) || !!headingAt(line) || RULE.test(line) || QUOTE.test(line);

/** The cells of one row of a table. A bar that is part of a cell's words is written "\|". */
function cells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const out: string[] = [];
  let cell = '';
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\' && row[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (row[i] === '|') {
      out.push(cell.trim());
      cell = '';
    } else cell += row[i];
  }
  out.push(cell.trim());
  return out;
}

/** A table starts with a row of headings and, under it, a row of dashes with as many cells. */
function tableStarts(lines: string[], at: number): boolean {
  const head = lines[at];
  const divider = lines[at + 1];
  if (divider === undefined || !head.includes('|') || !DIVIDER.test(divider)) return false;
  return cells(head).length === cells(divider).length;
}

function tableAt(lines: string[], at: number): { block: Block; next: number } {
  const head = cells(lines[at]);
  const align = cells(lines[at + 1]).map((c): Align => (c.length > 1 && c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
  const rows: Inline[][][] = [];
  let i = at + 2;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (BLANK.test(line) || fenceAt(line) || headingAt(line) || QUOTE.test(line)) break;
    if (!line.includes('|') && (markerAt(line) || RULE.test(line))) break;
    const row = cells(line);
    // Every row has the cells the headings have: missing ones are empty, extra ones are dropped.
    rows.push(head.map((_, k) => parseInline(row[k] ?? '')));
  }
  return { block: { type: 'table', head: head.map((c) => parseInline(c)), align, rows }, next: i };
}

function listAt(lines: string[], at: number, first: Marker, depth: number): { block: Block; next: number } {
  const items: ProseItem[] = [];
  let i = at;
  let marker: Marker | null = first;
  while (marker) {
    const { offset, indent: own } = marker;
    /** The line as it reads inside this item, or null when it is written outside it. */
    const inside = (line: string): string | null => {
      const at = indent(line);
      if (at >= offset) return line.slice(offset);
      // A list written a little further in than this item's mark is taken as a list inside it,
      // which is what was meant, though strictly it should start under the item's first word.
      return at > own && markerAt(line) && !RULE.test(line) ? line.slice(at) : null;
    };
    const content = [marker.rest];
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (BLANK.test(line)) {
        let j = i;
        while (j < lines.length && BLANK.test(lines[j])) j++;
        // Blank lines stay inside an item only when what follows them is written further in, under its words.
        if (j === lines.length || inside(lines[j]) === null) break;
        for (; i < j; i++) content.push('');
        continue;
      }
      const within = inside(line);
      if (within !== null) {
        content.push(within);
        i++;
        continue;
      }
      // Written further out: the next item, something new, or the rest of a sentence that was not indented.
      if (markerAt(line) || startsOther(line) || BLANK.test(content[content.length - 1])) break;
      content.push(line.trim());
      i++;
    }
    const task = /^\[([ xX])\][ \t]+/.exec(content[0]);
    if (task) content[0] = content[0].slice(task[0].length);
    items.push({ blocks: parseBlocks(content, depth + 1), ...(task ? { checked: task[1] !== ' ' } : {}) });
    let j = i;
    while (j < lines.length && BLANK.test(lines[j])) j++;
    const next = j < lines.length && !RULE.test(lines[j]) ? markerAt(lines[j]) : null;
    marker = next && next.ordered === first.ordered && next.sign === first.sign ? next : null;
    if (marker) i = j;
  }
  return { block: { type: 'list', ordered: first.ordered, start: first.start, items }, next: i };
}

function parseBlocks(lines: string[], depth: number): Block[] {
  if (depth > DEEPEST) {
    const kept = lines.map((line) => line.trim()).filter(Boolean);
    const children = kept.flatMap((text, i): Inline[] => (i ? [{ type: 'break' }, { type: 'text', text }] : [{ type: 'text', text }]));
    return kept.length ? [{ type: 'paragraph', children }] : [];
  }
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (BLANK.test(line)) {
      i++;
      continue;
    }
    const fence = fenceAt(line);
    if (fence) {
      const body: string[] = [];
      // A piece of code that is never closed runs to the end, as it does when an answer was cut short.
      for (i++; i < lines.length && !closesFence(lines[i], fence); i++) body.push(lines[i].slice(Math.min(indent(lines[i]), fence.indent)));
      i++;
      out.push({ type: 'code', lang: fence.lang, text: body.join('\n') });
      continue;
    }
    const heading = headingAt(line);
    if (heading) {
      out.push({ type: 'heading', level: heading.level, children: parseInline(heading.text) });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push({ type: 'rule' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      for (let quoted = QUOTE.exec(lines[i]); quoted; quoted = ++i < lines.length ? QUOTE.exec(lines[i]) : null) inner.push(quoted[1]);
      out.push({ type: 'quote', blocks: parseBlocks(inner, depth + 1) });
      continue;
    }
    if (tableStarts(lines, i)) {
      const table = tableAt(lines, i);
      out.push(table.block);
      i = table.next;
      continue;
    }
    const marker = markerAt(line);
    if (marker) {
      const list = listAt(lines, i, marker, depth);
      out.push(list.block);
      i = list.next;
      continue;
    }
    // Anything else is a paragraph, up to a blank line or to a line that starts something else.
    const words = [line.trim()];
    let level = 0;
    for (i++; i < lines.length; i++) {
      const next = lines[i];
      if (BLANK.test(next)) break;
      // A line of "=" or "-" straight under words makes a heading of them.
      const under = UNDERLINE.exec(next);
      if (under) {
        level = under[1][0] === '=' ? 1 : 2;
        i++;
        break;
      }
      if (startsOther(next) || tableStarts(lines, i)) break;
      // A list may follow a sentence without a blank line between, unless it is numbered from somewhere other than 1.
      const item = markerAt(next);
      if (item && item.rest && (!item.ordered || item.start === 1)) break;
      words.push(next.trim());
    }
    const children = parseInline(words.join('\n'));
    out.push(level ? { type: 'heading', level, children } : { type: 'paragraph', children });
  }
  return out;
}

/** Reads a whole answer. */
export function parseProse(text: string): Block[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^[ \t]+/, (lead) => lead.replace(/\t/g, '    ')));
  return parseBlocks(lines, 0);
}

// ---- the same answer as plain words ----

const wordsOf = (nodes: Inline[]): string => nodes.map((n) => (n.type === 'text' || n.type === 'code' ? n.text : n.type === 'break' ? '\n' : wordsOf(n.children))).join('');

/**
 * An answer as plain lines, without its marks: what the small card shows of it, cut to a few
 * lines, before it is opened where there is room to lay it out.
 */
export function proseText(blocks: Block[]): string {
  const lines = (list: Block[], lead: string): string[] =>
    list.flatMap((b): string[] => {
      switch (b.type) {
        case 'heading':
        case 'paragraph':
          return wordsOf(b.children).split('\n').map((line) => lead + line);
        case 'list':
          return b.items.flatMap((item, i) => {
            const inner = lines(item.blocks, lead + '  ');
            if (!inner.length) return [];
            const mark = item.checked !== undefined ? (item.checked ? '☑ ' : '☐ ') : b.ordered ? `${b.start + i}. ` : '• ';
            inner[0] = lead + mark + inner[0].slice(lead.length + 2);
            return inner;
          });
        case 'code':
          return b.text ? b.text.split('\n').map((line) => lead + line) : [];
        case 'quote':
          return lines(b.blocks, lead);
        case 'table':
          return [b.head, ...b.rows].map((row) => lead + row.map(wordsOf).join(' · '));
        case 'rule':
          return [];
      }
    });
  return lines(blocks, '').join('\n');
}

// ---- where a link may lead ----

export type LinkTarget = { kind: 'web'; url: string } | { kind: 'file'; path: string; line?: number };

/**
 * Where a link in an answer leads, or null when it is not followed. A web or mail address opens
 * outside VS Code. A path inside the project opens that file. Nothing else is a link: not an
 * address of another kind ("javascript:", "command:", "file:" and the like), and not a path
 * that starts at the disk's root or climbs out of the project's folder.
 */
export function linkTarget(href: string): LinkTarget | null {
  const target = href.trim();
  if (/^(?:https?:\/\/[^\s/]|mailto:[^\s])\S*$/i.test(target)) return { kind: 'web', url: target };
  const found = /^(?:\.\/)?((?:[\w@.()[\]+%-]+\/)*[\w@.()[\]+%-]+?)(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)?$/.exec(target);
  if (!found) return null;
  let path = found[1];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not an encoded path; it is taken as written.
  }
  if (path.startsWith('/') || path.includes('\\') || path.split('/').some((part) => part === '..' || part === '.' || !part.trim())) return null;
  const line = Number(found[2] ?? found[3] ?? 0);
  return { kind: 'file', path, ...(line > 0 ? { line } : {}) };
}
