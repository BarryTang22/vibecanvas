// A real example followed through the system: one input, and what each block makes of it.
// The canvas calls it "a real example"; the code calls it a trace, because "example" already
// names the sample map a new user can try. Pure logic: reading what the agent wrote, and turning
// it into a walk across the map.
// No DOM and no VS Code API, so the extension host, the canvas and the tests share it.
import type { Trace, TraceStep, Exhibit, Graph, LevelView, TourStep } from './model.ts';

/** The file the agent writes an example to, and the folder beside it for its pictures. */
export const TRACE_FILE = 'example.json';
export const TRACE_DIR = 'example';
/** The kinds of picture the canvas will show. Drawings that can carry a program (SVG) are not among them. */
export const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
/** Larger pictures are not shown. */
export const PICTURE_MAX_BYTES = 4_000_000;

const STEPS_MAX = 24;
const TITLE_MAX = 120;
const SAYS_MAX = 320;
const TEXT_MAX = 600;
const CELL_MAX = 80;
const ROWS_MAX = 8;
const COLS_MAX = 4;
const BARS_MAX = 8;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text);

/** A number as a person would read it: at most three figures that matter. */
export function plainNumber(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (Number.isInteger(n) && Math.abs(n) < 1e6) return String(n);
  return String(Number(n.toPrecision(3)));
}

/** A picture's path inside the project, or '' when it is not a kind the canvas shows or points outside. */
function picturePath(v: unknown): string {
  const path = str(v).replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  if (!path || path.startsWith('/') || /^[a-z]+:/i.test(path) || path.split('/').includes('..')) return '';
  return PICTURE.test(path) ? path : '';
}

/** Reads what one block gave out, keeping only what the canvas can show and only as much as fits a caption. */
function exhibit(v: unknown): Exhibit | null {
  if (typeof v === 'string' || typeof v === 'number') return str(v) ? { text: clip(str(v), TEXT_MAX) } : null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const input = v as Record<string, unknown>;
  const out: Exhibit = {};
  const image = picturePath(input.image);
  if (image) out.image = image;
  if (Array.isArray(input.bars)) {
    const bars: NonNullable<Exhibit['bars']> = [];
    for (const b of input.bars as unknown[]) {
      // Written as { label, value, shown } or, shorter, as [label, value].
      const [label, value, shown] = Array.isArray(b) ? [b[0], b[1], b[2]] : b && typeof b === 'object' ? [(b as Record<string, unknown>).label, (b as Record<string, unknown>).value, (b as Record<string, unknown>).shown] : [];
      const n = typeof value === 'number' ? value : Number(str(value));
      if (!str(label) || !Number.isFinite(n) || str(value) === '') continue;
      bars.push({ label: clip(str(label), CELL_MAX), value: n, shown: clip(str(shown), 24) || plainNumber(n) });
      if (bars.length === BARS_MAX) break;
    }
    if (bars.length) out.bars = bars;
  }
  // A table is written as rows beside head; an agent may also nest the two under "rows" or "table".
  const nested = [input.rows, input.table].find((t) => t && typeof t === 'object' && !Array.isArray(t)) as Record<string, unknown> | undefined;
  const table = nested ? { rows: nested.rows, head: nested.head ?? input.head } : { rows: input.rows, head: input.head };
  if (Array.isArray(table.rows)) {
    const rows: string[][] = [];
    for (const r of table.rows as unknown[]) {
      const cells = (Array.isArray(r) ? r : [r]).slice(0, COLS_MAX).map((c) => clip(str(c), CELL_MAX));
      if (cells.some(Boolean)) rows.push(cells);
      if (rows.length === ROWS_MAX) break;
    }
    if (rows.length) out.rows = rows;
    const head = Array.isArray(table.head) ? (table.head as unknown[]).slice(0, COLS_MAX).map((c) => clip(str(c), CELL_MAX)) : [];
    if (rows.length && head.some(Boolean)) out.head = head;
  }
  const text = str(input.text);
  if (text) out.text = clip(text, TEXT_MAX);
  return out.image || out.bars || out.rows || out.text ? out : null;
}

/**
 * Reads the agent's example, keeping only the steps that happen in a block of the map as it
 * stands. Null when nothing of it can be shown.
 */
export function normalizeTrace(raw: unknown, graph: Graph): Trace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const known = new Set(graph.nodes.filter((n) => !n.requested).map((n) => n.id));
  const steps: TraceStep[] = [];
  for (const s of Array.isArray(input.steps) ? (input.steps as Record<string, unknown>[]) : []) {
    const at = str(s?.at);
    if (!s || !known.has(at)) continue;
    const problem = clip(str(s.problem), SAYS_MAX);
    steps.push({ at, says: clip(str(s.says), SAYS_MAX), shows: exhibit(s.shows), ran: s.ran === true, problem });
    if (steps.length === STEPS_MAX) break;
  }
  if (!steps.length) return null;
  return { title: clip(str(input.title), TITLE_MAX) || 'One example', steps };
}

/** How wide each column of a small table may be so that the whole fits in `room`: a column that
 *  needs little takes what it needs, and the long ones share what is left between them. */
export function shareRoom(needs: number[], room: number): number[] {
  const widths = needs.map(() => 0);
  let left = Math.max(0, room);
  needs
    .map((need, i) => ({ need, i }))
    .sort((a, b) => a.need - b.need)
    .forEach(({ need, i }, k) => {
      widths[i] = Math.min(need, left / (needs.length - k));
      left -= widths[i];
    });
  return widths;
}

/** Every picture an example shows, each once, as paths inside the project. */
export function tracePictures(example: Trace | null): string[] {
  return [...new Set((example?.steps ?? []).flatMap((s) => (s.shows?.image ? [s.shows.image] : [])))];
}

/** Every block an example passes through, each once. */
export function traceBlocks(example: Trace | null): string[] {
  return [...new Set((example?.steps ?? []).map((s) => s.at))];
}

/** How much of an example was really run: the steps seen coming out of the code, of all its steps. */
export function traceRan(example: Trace): { ran: number; of: number } {
  return { ran: example.steps.filter((s) => s.ran).length, of: example.steps.length };
}

/** In one sentence: how far the values of an example can be trusted. */
export function traceTrust(example: Trace): string {
  const { ran, of } = traceRan(example);
  if (ran === of) return 'Each step shows what really came out when the code was run.';
  if (ran === 0) return 'Worked out by reading the code. Nothing was run, so take what is shown as an illustration.';
  return `${ran} of ${of} steps show what really came out when the code was run. The others were worked out by reading the code, and say so.`;
}

/**
 * Tells whether the map shows a way for a case to get from one block to another: a connection
 * between them in either direction, or a path along the arrows however many blocks it passes. A
 * case in a block is also in every block around it, and a case that reaches a block with blocks
 * inside can be in any of them. An example may leave out blocks that only pass the case on, so
 * a path counts. A block that serves one on the way (its connection leads into that block) counts
 * too: the case goes to it and comes back. Only somewhere the map gives no way of reaching is
 * called a gap.
 */
function ways(graph: Graph): (a: string, b: string) => boolean {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const kids = new Map<string, string[]>();
  for (const n of graph.nodes) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id]);
  /** A block and every block around it. */
  const line = (id: string): Set<string> => {
    const out = new Set<string>();
    for (let at = byId.get(id); at && !out.has(at.id); at = at.parent ? byId.get(at.parent) : undefined) out.add(at.id);
    return out;
  };
  /** Every block whose connections a case in this block can leave by: itself, those around it, those inside it. */
  const leaves = (id: string): Set<string> => {
    const out = line(id);
    const inner = [...(kids.get(id) ?? [])];
    while (inner.length) {
      const kid = inner.pop()!;
      if (out.has(kid)) continue;
      out.add(kid);
      inner.push(...(kids.get(kid) ?? []));
    }
    return out;
  };
  const edges = graph.edges.filter((e) => !e.requested);
  /** True when being at `at` means having arrived at `goal`: the block itself, one around it, or one inside it. */
  const arrived = (at: string, goal: string) => line(goal).has(at) || line(at).has(goal);
  return (a, b) => {
    if (arrived(a, b)) return true;
    // Straight back along a connection: what was asked for comes back to the block that asked.
    const from = leaves(b);
    const served = edges.filter((e) => from.has(e.from)).map((e) => e.to);
    /** True when a case at `at` is at the goal, or at a block the goal serves. */
    const there = (at: string) => arrived(at, b) || served.some((to) => arrived(to, at));
    if (served.some((to) => arrived(to, a))) return true;
    const seen = new Set<string>([a]);
    const todo = [a];
    while (todo.length) {
      const out = leaves(todo.pop()!);
      for (const e of edges) {
        if (!out.has(e.from) || seen.has(e.to)) continue;
        if (there(e.to)) return true;
        seen.add(e.to);
        todo.push(e.to);
      }
    }
    return false;
  };
}

/**
 * The walk of an example across one level of the map. Each of its steps lights the block it
 * happens in, or the block around that one when the inner block is not drawn here, and arrives
 * along the connection from the step before when the level draws one. A step that happens outside
 * the level is told on the pill that stands for it, but only next to a step that happens here;
 * the rest of what happens elsewhere is left out.
 */
export function traceTour(view: LevelView, graph: Graph, trace: Trace): TourStep[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const drawn = new Map(view.nodes.filter((n) => !n.expanded && !n.requested).map((n) => [n.id, n.label]));
  /** A block with every block around it, innermost first. */
  const line = (id: string): string[] => {
    const out: string[] = [];
    for (let at = byId.get(id); at && !out.includes(at.id); at = at.parent ? byId.get(at.parent) : undefined) out.push(at.id);
    return out;
  };
  const labelOf = (id: string) => byId.get(id)?.label ?? id;
  const here = trace.steps.map((s) => line(s.at).find((id) => drawn.has(id)) ?? null);
  const pill = (id: string, side: 'in' | 'out') => {
    const around = line(id);
    const fits = (view.stubs ?? []).filter((s) => around.includes(s.target));
    return fits.find((s) => s.side === side) ?? fits[0] ?? null;
  };
  const edges = view.edges.filter((e) => !e.requested && !e.removing);
  const joined = ways(graph);
  const inside = view.level ? labelOf(view.level) : '';
  const steps: TourStep[] = [{ node: '', label: inside ? `A real example, inside “${inside}”` : 'A real example', summary: trace.title, edge: null, carries: '', from: '' }];
  /** The step told just before this one, when it was the step just before in the example too. */
  let before: { node: string; picture: string } | null = null;
  trace.steps.forEach((step, i) => {
    const label = labelOf(step.at);
    const beside = here[i] ? null : here[i + 1] ? pill(step.at, 'in') : here[i - 1] ? pill(step.at, 'out') : null;
    const node = here[i] ?? beside?.id ?? null;
    if (!node) {
      // Somewhere this level does not show.
      before = null;
      return;
    }
    // Whether the map shows a way here is asked of the whole map, about the step before in the example.
    const last = i > 0 ? trace.steps[i - 1].at : null;
    const gap = last !== null && !joined(last, step.at);
    const moved = !!before && before.node !== node;
    // Along the arrow where there is one; against it where the level only draws the other direction.
    const via = moved && !gap ? edges.find((e) => (e.from === before!.node && e.to === node) || (e.to === before!.node && e.from === node)) : undefined;
    const drawnAs = drawn.get(node) ?? beside?.label ?? '';
    steps.push({
      node,
      label,
      summary: step.says,
      edge: via?.id ?? null,
      carries: '',
      from: '',
      ...(moved ? { fromId: before!.node } : {}),
      shown: {
        block: step.at,
        inside: node !== step.at && drawnAs !== label ? drawnAs : '',
        exhibit: step.shows,
        ran: step.ran,
        problem: step.problem,
        gap: gap ? labelOf(last!) : '',
        carried: via ? before!.picture : '',
        // A line is drawn from its first block to its second, whichever way the example goes.
        back: !!via && via.from !== before!.node,
      },
    });
    before = { node, picture: step.shows?.src ?? '' };
  });
  return steps.length > 1 ? steps : [];
}

/** How many steps of a walk go where the map shows no way. */
export function walkGaps(steps: TourStep[]): number {
  return steps.filter((s) => s.shown?.gap).length;
}

/** Each place where an example goes from one block to another that the map shows no way to, anywhere on the map. */
export function traceGaps(graph: Graph, example: Trace): { from: string; to: string }[] {
  const joined = ways(graph);
  const gaps: { from: string; to: string }[] = [];
  for (let i = 1; i < example.steps.length; i++) {
    const a = example.steps[i - 1].at;
    const b = example.steps[i].at;
    if (!joined(a, b) && !gaps.some((g) => g.from === a && g.to === b)) gaps.push({ from: a, to: b });
  }
  return gaps;
}
