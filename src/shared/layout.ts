// Where the parts of one level go, and how the lines between them run.
//
// The main flow is laid out as one straight row, read left to right. Everything else hangs just
// above or below the part of the row it belongs to, so the eye meets the story first and the
// helpers second. Pure geometry: nothing in this file knows what a block means.
import type { Box, Point, Route } from './model.ts';

/** Room between neighbours on a row: enough for a short label on the line between them. */
export const GAP_X = 128;
/** Room between the main row and what hangs above and below it. */
export const GAP_ROW = 64;
/** Room between neighbours that hang side by side. */
const GAP_HUNG = 40;
/** Room kept around the small links to things outside the level. */
const GAP_ASIDE = 44;
/** Room between groups that have nothing to do with each other. */
const GAP_GROUP = 72;
/** How far a hung part may sit from the spot it wants before that counts against an arrangement. */
const NEAR = 130;
/** How far a line that goes around something keeps from it. */
const CLEAR = 26;
/** How near a corner a line may leave the top or bottom of a part. */
const CORNER = 20;

export interface Part {
  id: string;
  w: number;
  h: number;
  /** How far below its top edge the part's own main line runs: half its height for a block. */
  base: number;
  /** A place where a person meets the system. The story likes to start there. */
  start?: boolean;
  /** A link to something outside the level that is off the main flow. It is kept at the edge of the picture. */
  aside?: 'in' | 'out';
  /** Stands for something outside the level. Between equally long ways, the row prefers the level's own parts. */
  outside?: boolean;
}

export interface Link {
  from: string;
  to: string;
  main: boolean;
  /** True when it also runs back the other way. */
  both: boolean;
  /** How far from the left edge of each end the line really attaches, when that is not its middle: an opened block is joined at the part inside it. */
  fromAt?: number;
  toAt?: number;
}

/** One connected group of parts: the ones on its row, in reading order, and the ones hung off that row. */
export interface Group {
  row: string[];
  hung: string[];
}
export interface Sorted {
  groups: Group[];
  /** Parts with no connection at this level. */
  loose: string[];
  asides: string[];
}

export interface Laid {
  /** The top left corner of each part, measured from the top left corner of the whole arrangement. */
  at: Map<string, Point>;
  w: number;
  h: number;
  /** How far below the top the main row's line runs. */
  base: number;
  /** Where each part is relative to its row: 0 on it, negative above, positive below. */
  band: Map<string, number>;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The parts to put on the row, in the order they are read: the longest way through the main flow.
 * A two-way connection can be followed either way. Between equally long ways, the one with most of
 * the level's own parts on it wins, then the one that starts and ends where the caller asks, then
 * one that starts where nothing feeds in, then one that starts where a person meets the system,
 * then the one that follows most connections the way they were written.
 */
export function mainPath(parts: Part[], links: Link[], first: ReadonlySet<string> = new Set(), last: ReadonlySet<string> = new Set()): string[] {
  const flow = links.some((l) => l.main) ? links.filter((l) => l.main) : links;
  const order = new Map(parts.map((p, i) => [p.id, i]));
  const starts = new Set(parts.filter((p) => p.start).map((p) => p.id));
  const outside = new Set(parts.filter((p) => p.outside).map((p) => p.id));
  const next = new Map<string, { to: string; along: number }[]>();
  const fed = new Set<string>();
  const step = (a: string, b: string, along: number) => {
    if (!next.has(a)) next.set(a, []);
    next.get(a)!.push({ to: b, along });
  };
  for (const l of flow) {
    if (!order.has(l.from) || !order.has(l.to) || l.from === l.to) continue;
    step(l.from, l.to, 1);
    fed.add(l.to);
    if (l.both) step(l.to, l.from, 0);
  }
  const rank = (id: string) => [fed.has(id) ? 0 : 1, starts.has(id) ? 1 : 0, -order.get(id)!];
  const better = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  };
  const from = [...next.keys()].sort((a, b) => (better(rank(a), rank(b)) ? -1 : better(rank(b), rank(a)) ? 1 : 0));

  let best: string[] = [];
  let bestScore: number[] = [];
  // Every way through is tried while the level is small; a very tangled one settles for the best found in time.
  let budget = 60000;
  const path: string[] = [];
  const on = new Set<string>();
  let along = 0;
  let own = 0;
  const walk = (id: string) => {
    path.push(id);
    on.add(id);
    if (!outside.has(id)) own++;
    if (path.length >= best.length) {
      const score = [path.length, own, (first.has(path[0]) ? 1 : 0) + (last.has(id) ? 1 : 0), ...rank(path[0]).slice(0, 2), along, -order.get(path[0])!];
      if (!best.length || better(score, bestScore)) {
        best = [...path];
        bestScore = score;
      }
    }
    for (const n of next.get(id) ?? []) {
      if (on.has(n.to) || budget-- <= 0) continue;
      along += n.along;
      walk(n.to);
      along -= n.along;
    }
    path.pop();
    on.delete(id);
    if (!outside.has(id)) own--;
  };
  for (const id of from) walk(id);
  return best;
}

/** Sorts the parts of a level into connected groups, each with its row, before anything is measured. */
export function sortParts(parts: Part[], links: Link[], first: ReadonlySet<string> = new Set(), last: ReadonlySet<string> = new Set()): Sorted {
  const seen = parts.filter((p) => !p.aside);
  const known = new Set(seen.map((p) => p.id));
  const inner = links.filter((l) => known.has(l.from) && known.has(l.to) && l.from !== l.to);
  // Parts that are connected, directly or through others, are arranged together.
  const head = new Map(seen.map((p) => [p.id, p.id]));
  const find = (id: string): string => {
    let cur = id;
    while (head.get(cur) !== cur) cur = head.get(cur)!;
    return cur;
  };
  for (const l of inner) head.set(find(l.from), find(l.to));
  const members = new Map<string, Part[]>();
  for (const p of seen) {
    const h = find(p.id);
    if (!members.has(h)) members.set(h, []);
    members.get(h)!.push(p);
  }
  const groups: (Group & { main: boolean })[] = [];
  const loose: string[] = [];
  for (const list of members.values()) {
    if (list.length === 1) {
      loose.push(list[0].id);
      continue;
    }
    const ids = new Set(list.map((p) => p.id));
    const own = inner.filter((l) => ids.has(l.from));
    const row = mainPath(list, own, first, last);
    groups.push({ row, hung: list.filter((p) => !row.includes(p.id)).map((p) => p.id), main: own.some((l) => l.main) });
  }
  // The group that carries the main flow comes first, then the longer stories; otherwise the order of the map holds.
  groups.sort((a, b) => Number(b.main) - Number(a.main) || b.row.length - a.row.length);
  return { groups: groups.map(({ row, hung }) => ({ row, hung })), loose, asides: parts.filter((p) => p.aside).map((p) => p.id) };
}

/**
 * Sets parts along a line, each as near as it can be to where it wants to be, in the order given,
 * without overlapping and without passing the left end.
 */
function pack(wants: number[], widths: number[], gap: number, left: number): number[] {
  // With the room each part needs taken out, "do not overlap" becomes "keep the order", which is
  // solved by pooling neighbours that would otherwise cross and giving each pool its average.
  const off: number[] = [];
  for (let i = 0; i < wants.length; i++) off.push(i ? off[i - 1] + (widths[i - 1] + widths[i]) / 2 + gap : 0);
  const pools: { sum: number; n: number }[] = [];
  for (let i = 0; i < wants.length; i++) {
    pools.push({ sum: wants[i] - off[i], n: 1 });
    while (pools.length > 1 && pools[pools.length - 2].sum / pools[pools.length - 2].n > pools[pools.length - 1].sum / pools[pools.length - 1].n) {
      const b = pools.pop()!;
      pools[pools.length - 1].sum += b.sum;
      pools[pools.length - 1].n += b.n;
    }
  }
  const floor = wants.length ? left + widths[0] / 2 : 0;
  const out: number[] = [];
  for (const p of pools) for (let k = 0; k < p.n; k++) out.push(Math.max(floor, p.sum / p.n) + off[out.length]);
  return out;
}

/** Lays out one connected group: its row on the line y = 0, starting at x = 0, and the rest hung above and below. */
function hang(group: Group, part: Map<string, Part>, links: Link[], order: Map<string, number>) {
  const at = new Map<string, Point>();
  const band = new Map<string, number>();
  const mid = new Map<string, number>();
  let x = 0;
  let up = 0;
  let down = 0;
  for (const id of group.row) {
    const p = part.get(id)!;
    at.set(id, { x, y: -p.base });
    band.set(id, 0);
    mid.set(id, x + p.w / 2);
    up = Math.max(up, p.base);
    down = Math.max(down, p.h - p.base);
    x += p.w + GAP_X;
  }
  let right = x - GAP_X;
  let top = -up;
  let bottom = down;

  const onRow = new Set(group.row);
  const mine = new Set([...group.row, ...group.hung]);
  const own = links.filter((l) => mine.has(l.from) && mine.has(l.to) && l.from !== l.to);
  const beside = (id: string) => own.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : []));
  // Where along a part a connection attaches, measured from the part's middle.
  const off = (l: Link, id: string) => ((l.from === id ? l.fromAt : l.toAt) ?? part.get(id)!.w / 2) - part.get(id)!.w / 2;
  /** Where on the row a connection between the row and a hung part attaches. */
  const reach = (l: Link) => (onRow.has(l.from) ? mid.get(l.from)! + off(l, l.from) : mid.get(l.to)! + off(l, l.to));

  // Each hung part wants to sit level with what it is connected to on the row. One that touches the
  // row only through another hung part follows that part, and sits right beside it.
  const want = new Map<string, number>();
  const leader = new Map<string, string>();
  const followers: string[] = [];
  for (const id of group.hung) {
    const anchors = own.filter((l) => (l.from === id && onRow.has(l.to)) || (l.to === id && onRow.has(l.from)));
    if (anchors.length) want.set(id, mean(anchors.map((l) => reach(l) - off(l, id))));
  }
  const settled = new Set(want.keys());
  for (let waiting = group.hung.filter((id) => !settled.has(id)); waiting.length; waiting = waiting.filter((id) => !settled.has(id))) {
    const round = waiting.flatMap((id) => {
      const lead = beside(id).find((n) => settled.has(n));
      return lead ? [[id, lead]] : [];
    });
    if (!round.length) break;
    for (const [id, lead] of round) {
      leader.set(id, lead);
      followers.push(id);
      settled.add(id);
    }
  }
  const hung = group.hung.filter((id) => settled.has(id));
  const free = hung.filter((id) => !leader.has(id));
  // What is still to be chosen: for a free part, above (-1) or below (1) the row; for a follower,
  // before (-1) or after (1) the part it follows.
  const choices = [...free, ...followers];
  const sideOf = (pick: Map<string, number>, id: string): number | undefined => {
    let cur = id;
    while (leader.has(cur)) cur = leader.get(cur)!;
    return pick.get(cur);
  };
  const lay = (ids: string[], pick: Map<string, number>) => {
    const line = ids.filter((id) => !leader.has(id)).sort((a, b) => want.get(a)! - want.get(b)! || order.get(a)! - order.get(b)!);
    const wish = new Map(line.map((id) => [id, want.get(id)!]));
    for (const id of followers) {
      const lead = leader.get(id)!;
      const turn = pick.get(id);
      if (!wish.has(lead) || turn === undefined) continue;
      line.splice(line.indexOf(lead) + (turn < 0 ? 0 : 1), 0, id);
      wish.set(id, wish.get(lead)! + turn * (part.get(lead)!.w / 2 + GAP_HUNG + part.get(id)!.w / 2));
    }
    const xs = pack(line.map((id) => wish.get(id)!), line.map((id) => part.get(id)!.w), GAP_HUNG, 0);
    return { xs: new Map(line.map((id, i) => [id, xs[i]])), wish };
  };

  // The choices are made together, to keep every part close to what it belongs to with as few lines
  // crossing as can be. Below is preferred, so that the story stays the first thing read; when one
  // side has to give, what feeds the row goes above it and what the row feeds goes below.
  const rowLinks = own.filter((l) => onRow.has(l.from) !== onRow.has(l.to));
  const hungLinks = own.filter((l) => !onRow.has(l.from) && !onRow.has(l.to));
  const lean = new Map<string, number>();
  for (const id of free) {
    const gives = rowLinks.some((l) => !l.both && l.from === id);
    const takes = rowLinks.some((l) => !l.both && l.to === id);
    lean.set(id, gives && !takes ? -1 : takes && !gives ? 1 : 0);
  }
  for (const id of followers) lean.set(id, own.some((l) => l.from === id && l.to === leader.get(id)) ? -1 : 1);
  const cost = (pick: Map<string, number>) => {
    let total = 0;
    for (const s of [-1, 1]) {
      const { xs, wish } = lay(hung.filter((id) => sideOf(pick, id) === s), pick);
      for (const [id, x] of xs) if (!leader.has(id)) total += Math.max(0, Math.abs(x - wish.get(id)!) - NEAR);
      const ends = rowLinks.flatMap((l) => (xs.has(l.from) ? [[xs.get(l.from)! + off(l, l.from), reach(l)]] : xs.has(l.to) ? [[xs.get(l.to)! + off(l, l.to), reach(l)]] : []));
      for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) if ((ends[i][0] - ends[j][0]) * (ends[i][1] - ends[j][1]) < 0) total += 30;
    }
    for (const id of choices) {
      const chosen = pick.get(id);
      if (chosen === undefined) continue;
      if (!leader.has(id) && chosen < 0) total += 24;
      if (lean.get(id) && lean.get(id) !== chosen) total += 6;
    }
    for (const l of hungLinks) {
      const a = sideOf(pick, l.from);
      const b = sideOf(pick, l.to);
      if (a !== undefined && b !== undefined && a !== b) total += 120;
    }
    return total;
  };
  let pick = new Map<string, number>();
  if (choices.length <= 10) {
    let least = Infinity;
    for (let mask = 0; mask < 1 << choices.length; mask++) {
      const tried = new Map(choices.map((id, i) => [id, mask & (1 << i) ? -1 : 1]));
      const c = cost(tried);
      if (c < least) {
        least = c;
        pick = tried;
      }
    }
  } else {
    // Too many to try every way: each in turn takes what suits it best so far.
    for (const id of choices) {
      const one = cost(new Map(pick).set(id, 1));
      const other = cost(new Map(pick).set(id, -1));
      pick.set(id, other < one ? -1 : 1);
    }
  }
  for (const s of [-1, 1]) {
    const ids = hung.filter((id) => sideOf(pick, id) === s);
    if (!ids.length) continue;
    const { xs } = lay(ids, pick);
    const tall = Math.max(...ids.map((id) => part.get(id)!.h));
    for (const id of ids) {
      const p = part.get(id)!;
      at.set(id, { x: xs.get(id)! - p.w / 2, y: s < 0 ? -up - GAP_ROW - p.h : down + GAP_ROW });
      band.set(id, s);
      right = Math.max(right, xs.get(id)! + p.w / 2);
    }
    if (s < 0) top = -up - GAP_ROW - tall;
    else bottom = down + GAP_ROW + tall;
  }
  return { at, band, top, bottom, right };
}

/** Gives every part its place, once the size of each is known. */
export function place(sorted: Sorted, parts: Part[], links: Link[]): Laid {
  const part = new Map(parts.map((p) => [p.id, p]));
  const order = new Map(parts.map((p, i) => [p.id, i]));
  const at = new Map<string, Point>();
  const band = new Map<string, number>();
  let y = 0;
  let base: number | null = null;
  let right = 0;
  for (const g of sorted.groups) {
    const laid = hang(g, part, links, order);
    for (const [id, p] of laid.at) at.set(id, { x: p.x, y: p.y - laid.top + y });
    for (const [id, b] of laid.band) band.set(id, b);
    base ??= y - laid.top;
    y += laid.bottom - laid.top + GAP_GROUP;
    right = Math.max(right, laid.right);
  }
  // Parts with no connection at this level are set out underneath, in rows of at most four that are
  // as even as they can be: four side by side, five as three and two, seven as four and three.
  if (sorted.loose.length) {
    const count = sorted.loose.length;
    const rows = Math.ceil(count / 4);
    const rowOf = (i: number) => Math.floor((i * rows) / count);
    let x = 0;
    let tall = 0;
    sorted.loose.forEach((id, i) => {
      const p = part.get(id)!;
      if (i && rowOf(i) !== rowOf(i - 1)) {
        x = 0;
        y += tall + GAP_HUNG;
        tall = 0;
      }
      at.set(id, { x, y });
      band.set(id, 0);
      base ??= y + p.base;
      right = Math.max(right, x + p.w);
      x += p.w + GAP_HUNG + 16;
      tall = Math.max(tall, p.h);
    });
    y += tall + GAP_GROUP;
  }
  let top = 0;
  let bottom = Math.max(0, y - GAP_GROUP);

  // Links to the outside that are off the main flow: what comes in along the top, what goes out along the bottom.
  for (const side of ['in', 'out'] as const) {
    const ids = sorted.asides.filter((id) => part.get(id)?.aside === side);
    if (!ids.length) continue;
    const want = new Map(
      ids.map((id) => {
        const near = links.flatMap((l) => (l.from === id ? [{ n: l.to, x: l.toAt }] : l.to === id ? [{ n: l.from, x: l.fromAt }] : [])).filter(({ n }) => at.has(n) && !part.get(n)?.aside);
        return [id, near.length ? mean(near.map(({ n, x }) => at.get(n)!.x + (x ?? part.get(n)!.w / 2))) : 0];
      })
    );
    ids.sort((a, b) => want.get(a)! - want.get(b)! || order.get(a)! - order.get(b)!);
    const xs = pack(ids.map((id) => want.get(id)!), ids.map((id) => part.get(id)!.w), 24, 0);
    const tall = Math.max(...ids.map((id) => part.get(id)!.h));
    const rowY = side === 'in' ? top - GAP_ASIDE - tall : bottom + GAP_ASIDE;
    ids.forEach((id, i) => {
      const p = part.get(id)!;
      at.set(id, { x: xs[i] - p.w / 2, y: side === 'in' ? rowY + tall - p.h : rowY });
      band.set(id, side === 'in' ? -2 : 2);
      right = Math.max(right, xs[i] + p.w / 2);
    });
    if (side === 'in') top = rowY;
    else bottom = rowY + tall;
  }
  const out = new Map<string, Point>();
  for (const [id, p] of at) out.set(id, { x: Math.round(p.x), y: Math.round(p.y - top) });
  return { at: out, w: Math.round(right), h: Math.round(bottom - top), base: Math.round((base ?? 0) - top), band };
}

/** A part as it stands on the page, with the height its own main line runs at. */
export interface Spot extends Box {
  line: number;
}
export interface Wire {
  id: string;
  from: string;
  to: string;
  main: boolean;
  /** Which way round to go when something on the same row is in the way. */
  prefer?: 'over' | 'under';
}

type Side = 'left' | 'right' | 'top' | 'bottom';
/** The kind of course a line takes between two parts, before its exact ends are settled. */
interface Course {
  /** flat: side to side. bridge: up, across and down again. drop: from the bottom of one to the top of the other. around: a drop that sidesteps what is in the way. */
  kind: 'flat' | 'bridge' | 'drop' | 'around';
  sides: [Side, Side];
  /** Where along its side each end would like to be. */
  wish: [number, number];
  /** bridge: the height it runs across at. */
  lane: number;
  /** around: the straight stretches it runs along, in the order travelled, each down a clear column. */
  runs: { x: number; from: number; to: number }[];
}
const plain = { lane: 0, runs: [] };

const bezier = (t: number, a: number, b: number, c: number, d: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

/** True when a line dropping from (x1, y1) to (x2, y2) in a gentle S passes through the box. */
function crossed(o: Box, x1: number, y1: number, x2: number, y2: number): boolean {
  const k = (y2 - y1) / 2;
  for (let i = 1; i < 40; i++) {
    const t = i / 40;
    const x = bezier(t, x1, x1, x2, x2);
    const y = bezier(t, y1, y1 + k, y2 - k, y2);
    if (x > o.x - 6 && x < o.x + o.w + 6 && y > o.y - 6 && y < o.y + o.h + 6) return true;
  }
  return false;
}

/** Decides how a line gets from one part to another without running through anything solid. */
function course(a: Spot, b: Spot, solid: Box[], prefer: 'over' | 'under' = 'over'): Course {
  const level = a.y < b.y + b.h && b.y < a.y + a.h;
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));

  // Side by side: straight across, or over the top of whatever stands between them.
  if (gapX > 0 && (level || gapY < 40)) {
    const ltr = b.x > a.x;
    const [x1, x2] = ltr ? [a.x + a.w, b.x] : [b.x + b.w, a.x];
    const lo = Math.min(a.line, b.line) - 10;
    const hi = Math.max(a.line, b.line) + 10;
    const between = solid.filter((o) => o.x < x2 && o.x + o.w > x1 && o.y < hi && o.y + o.h > lo);
    const facing: [Side, Side] = ltr ? ['right', 'left'] : ['left', 'right'];
    if (!between.length) return { kind: 'flat', sides: facing, wish: [a.line, b.line], ...plain };
    const blocking = (y: number) => solid.filter((o) => o.x < x2 && o.x + o.w > x1 && o.y - 8 < y && o.y + o.h + 8 > y);
    let over = Math.min(...between.map((o) => o.y)) - CLEAR;
    for (let i = 0, hit = blocking(over); i < 8 && hit.length; i++, hit = blocking(over)) over = Math.min(...hit.map((o) => o.y)) - CLEAR;
    let under = Math.max(...between.map((o) => o.y + o.h)) + CLEAR;
    for (let i = 0, hit = blocking(under); i < 8 && hit.length; i++, hit = blocking(under)) under = Math.max(...hit.map((o) => o.y + o.h)) + CLEAR;
    const far = (y: number) => Math.abs(y - (a.line + b.line) / 2);
    // The preferred way round is given up only when it is much the longer one.
    const goOver = prefer === 'over' ? far(over) <= far(under) + 90 : far(over) + 90 < far(under);
    const lane = goOver ? over : under;
    // An end tall enough to be level with the crossing is joined on its side; otherwise the line climbs out of its top.
    const inset = CORNER + 8;
    const ends = [a, b].map((s, i): [Side, number] => {
      if (lane > s.y + 10 && lane < s.y + s.h - 10) return [facing[i], lane];
      const towards = (i === 0) === ltr;
      return [goOver ? 'top' : 'bottom', towards ? s.x + s.w - inset : s.x + inset];
    });
    return { kind: 'bridge', sides: [ends[0][0], ends[1][0]], wish: [ends[0][1], ends[1][1]], lane, runs: [] };
  }
  if (gapY <= 0) return { kind: 'flat', sides: b.x > a.x ? ['right', 'left'] : ['left', 'right'], wish: [a.line, b.line], ...plain };

  // One above the other: from the bottom of the upper one to the top of the lower one.
  const down = b.y >= a.y + a.h;
  const [t, u] = down ? [a, b] : [b, a];
  const y1 = t.y + t.h;
  const y2 = u.y;
  const inOrder = <T>(upper: T, lower: T): [T, T] => (down ? [upper, lower] : [lower, upper]);
  const sides = inOrder<Side>('bottom', 'top');
  const lo = Math.max(t.x, u.x) + CORNER;
  const hi = Math.min(t.x + t.w, u.x + u.w) - CORNER;
  let xt: number;
  let xu: number;
  if (lo <= hi) xt = xu = (lo + hi) / 2;
  else if (u.x + u.w / 2 > t.x + t.w / 2) [xt, xu] = [t.x + t.w - CORNER, u.x + CORNER];
  else [xt, xu] = [t.x + CORNER, u.x + u.w - CORNER];
  if (!solid.some((o) => crossed(o, xt, y1, xu, y2))) return { kind: 'drop', sides, wish: inOrder(xt, xu), ...plain };

  // Something stands in the way. What stands between the two heights is taken band by band, from the
  // top: through each band the line runs straight down a clear column, and in the clear space between
  // one band and the next it moves across to the next column.
  const inWay = solid.filter((o) => o.y < y2 - 2 && o.y + o.h > y1 + 2).sort((p, q) => p.y - q.y);
  if (!inWay.length) return { kind: 'drop', sides, wish: inOrder(xt, xu), ...plain };
  const bands: { top: number; bottom: number; things: Box[] }[] = [];
  for (const o of inWay) {
    const prev = bands[bands.length - 1];
    if (prev && o.y - 10 <= prev.bottom + 12) {
      prev.bottom = Math.max(prev.bottom, o.y + o.h + 10);
      prev.things.push(o);
    } else {
      bands.push({ top: o.y - 10, bottom: o.y + o.h + 10, things: [o] });
    }
  }
  const tRange: [number, number] = [t.x + CORNER, t.x + t.w - CORNER];
  const uRange: [number, number] = [u.x + CORNER, u.x + u.w - CORNER];
  let cur = xt;
  const runs = bands.map((band, k) => {
    const taken = band.things.map((o) => [o.x - 14, o.x + o.w + 14]).sort((p, q) => p[0] - q[0]);
    let clear: [number, number][] = [];
    let edge = -Infinity;
    for (const [from, to] of taken) {
      if (from > edge) clear.push([edge, from]);
      edge = Math.max(edge, to);
    }
    clear.push([edge, Infinity]);
    // A band that reaches the height of one of the ends leaves no room to move across there: the line
    // has to pass it in a column that end can be reached from directly.
    const within = (range: [number, number]) => {
      const fit = clear.map(([from, to]): [number, number] => [Math.max(from, range[0]), Math.min(to, range[1])]).filter(([from, to]) => from <= to);
      if (fit.length) clear = fit;
    };
    if (k === 0 && band.top < y1 + 12) within(tRange);
    if (k === bands.length - 1 && band.bottom > y2 - 12) within(uRange);
    const reach = (x: number) => Math.abs(x - cur) + Math.abs(x - xu);
    const x = clear.flatMap(([from, to]) => [clamp(cur, from, to), clamp(xu, from, to)]).sort((p, q) => reach(p) - reach(q))[0];
    cur = x;
    return { x: Math.round(x), from: Math.max(band.top, y1), to: Math.min(band.bottom, y2) };
  });
  const wish = inOrder(clamp(runs[0].x, ...tRange), clamp(runs[runs.length - 1].x, ...uRange));
  return { kind: 'around', sides, wish, lane: 0, runs: down ? runs : runs.reverse().map((r) => ({ x: r.x, from: r.to, to: r.from })) };
}

const n = (v: number) => Math.round(v * 10) / 10;

/** The drawn line for a course whose two ends are settled. */
function draw(c: Course, p: Point, q: Point): Route {
  const half = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const ends = [p, q];
  if (c.kind === 'flat') {
    if (Math.abs(p.y - q.y) < 1) return { path: `M ${n(p.x)} ${n(p.y)} L ${n(q.x)} ${n(q.y)}`, points: ends, label: half };
    const reach = Math.max(24, Math.abs(q.x - p.x) / 2) * (q.x < p.x ? -1 : 1);
    return { path: `M ${n(p.x)} ${n(p.y)} C ${n(p.x + reach)} ${n(p.y)}, ${n(q.x - reach)} ${n(q.y)}, ${n(q.x)} ${n(q.y)}`, points: ends, label: half };
  }
  if (c.kind === 'bridge') {
    const dir = q.x < p.x ? -1 : 1;
    const r = Math.min(40, Math.abs(q.x - p.x) / 2);
    const upright = (side: Side) => side === 'top' || side === 'bottom';
    // An end on the top or bottom of its part climbs to the crossing in a round corner; one on a side is level with it already.
    const leave = upright(c.sides[0]) ? ` Q ${n(p.x)} ${n(c.lane)}, ${n(p.x + dir * r)} ${n(c.lane)}` : '';
    const arrive = upright(c.sides[1]) ? ` L ${n(q.x - dir * r)} ${n(c.lane)} Q ${n(q.x)} ${n(c.lane)}, ${n(q.x)} ${n(q.y)}` : ` L ${n(q.x)} ${n(q.y)}`;
    return { path: `M ${n(p.x)} ${n(p.y)}${leave}${arrive}`, points: ends, label: { x: half.x, y: c.lane } };
  }
  if (c.kind === 'drop') {
    if (Math.abs(p.x - q.x) < 1) return { path: `M ${n(p.x)} ${n(p.y)} L ${n(q.x)} ${n(q.y)}`, points: ends, label: half };
    const k = (q.y - p.y) / 2;
    return { path: `M ${n(p.x)} ${n(p.y)} C ${n(p.x)} ${n(p.y + k)}, ${n(q.x)} ${n(q.y - k)}, ${n(q.x)} ${n(q.y)}`, points: ends, label: half };
  }
  // Across to each column in the clear space before it, then straight along it.
  const across = (from: Point, to: Point) => {
    if (Math.abs(from.x - to.x) < 1 || Math.abs(from.y - to.y) < 1) return ` L ${n(to.x)} ${n(to.y)}`;
    const k = (to.y - from.y) / 2;
    return ` C ${n(from.x)} ${n(from.y + k)}, ${n(to.x)} ${n(to.y - k)}, ${n(to.x)} ${n(to.y)}`;
  };
  let path = `M ${n(p.x)} ${n(p.y)}`;
  let at = p;
  for (const r of c.runs) {
    path += across(at, { x: r.x, y: r.from }) + ` L ${n(r.x)} ${n(r.to)}`;
    at = { x: r.x, y: r.to };
  }
  const longest = [...c.runs].sort((r, t) => Math.abs(t.to - t.from) - Math.abs(r.to - r.from))[0];
  return { path: path + across(at, q), points: ends, label: longest ? { x: longest.x, y: (longest.from + longest.to) / 2 } : half };
}

const port = (s: Box, side: Side, along: number): Point =>
  side === 'left' ? { x: s.x, y: along } : side === 'right' ? { x: s.x + s.w, y: along } : side === 'top' ? { x: along, y: s.y } : { x: along, y: s.y + s.h };

/** The line between two boxes wherever they are, for a block that has been dragged out of the arrangement. */
export function routeBetween(a: Box, b: Box, others: Box[]): Route {
  const c = course({ ...a, line: a.y + a.h / 2 }, { ...b, line: b.y + b.h / 2 }, others);
  return draw(c, port(a, c.sides[0], c.wish[0]), port(b, c.sides[1], c.wish[1]));
}

/**
 * Routes every connection of an arrangement. `solid` is everything a line must not run through and
 * `around` names what holds each part, which its own lines may of course cross. Lines that share a
 * side of a part are spread along it, so that no two start from the same point.
 */
export function routeWires(spots: ReadonlyMap<string, Spot>, wires: Wire[], solid: (Box & { id: string })[], around: (id: string) => string[] = () => []): Record<string, Route> {
  const drawn = wires.filter((w) => spots.has(w.from) && spots.has(w.to) && w.from !== w.to);
  const courses = drawn.map((w) => {
    const skip = new Set([w.from, w.to, ...around(w.from), ...around(w.to)]);
    return course(spots.get(w.from)!, spots.get(w.to)!, solid.filter((o) => !skip.has(o.id)), w.prefer);
  });

  interface Ask { wire: number; end: 0 | 1; wish: number; other: number; keeps: boolean; pinned: boolean }
  const asks = new Map<string, Ask[]>();
  drawn.forEach((w, i) => {
    const c = courses[i];
    const ids = [w.from, w.to];
    for (const end of [0, 1] as const) {
      const key = ids[end] + '\n' + c.sides[end];
      const there = spots.get(ids[1 - end])!;
      const upright = c.sides[end] === 'top' || c.sides[end] === 'bottom';
      if (!asks.has(key)) asks.set(key, []);
      asks.get(key)!.push({ wire: i, end, wish: c.wish[end], other: upright ? there.x + there.w / 2 : there.line, keeps: w.main && c.kind === 'flat', pinned: c.kind === 'bridge' && !upright });
    }
  });
  const ends: Point[][] = drawn.map(() => []);
  for (const [key, list] of asks) {
    const [id, side] = key.split('\n') as [string, Side];
    const s = spots.get(id)!;
    const along = new Map<Ask, number>();
    if (side === 'top' || side === 'bottom') {
      list.sort((p, q) => p.wish - q.wish || p.other - q.other);
      const room = s.w - 24;
      const gap = Math.min(14, list.length > 1 ? room / (list.length - 1) : room);
      const xs = pack(list.map((p) => p.wish), list.map(() => 0), gap, s.x + 12);
      const over = Math.max(0, xs[xs.length - 1] - (s.x + s.w - 12));
      list.forEach((p, i) => along.set(p, Math.max(s.x + 12, xs[i] - over)));
    } else {
      // The line of the main row keeps the middle, so that the row stays straight; the others go above and below it.
      // A line that crosses over to this side arrives level with its crossing.
      for (const p of list) if (p.pinned) along.set(p, p.wish);
      const spread = list.filter((p) => !p.pinned);
      const step = Math.min(13, (s.h - 20) / Math.max(1, spread.length));
      const keeper = spread.find((p) => p.keeps);
      const rest = spread.filter((p) => p !== keeper).sort((p, q) => p.other - q.other);
      if (keeper) {
        along.set(keeper, s.line);
        const above = rest.filter((p) => p.other < s.line - 1).reverse();
        const below = rest.filter((p) => p.other >= s.line - 1);
        above.forEach((p, i) => along.set(p, s.line - (i + 1) * step));
        below.forEach((p, i) => along.set(p, s.line + (i + 1) * step));
      } else {
        rest.forEach((p, i) => along.set(p, s.line + (i - (rest.length - 1) / 2) * step));
      }
      for (const [p, v] of along) along.set(p, clamp(v, s.y + 8, s.y + s.h - 8));
    }
    for (const [p, v] of along) ends[p.wire][p.end] = port(s, side, Math.round(v));
  }
  const routes: Record<string, Route> = {};
  drawn.forEach((w, i) => (routes[w.id] = draw(courses[i], ends[i][0], ends[i][1])));
  return routes;
}
