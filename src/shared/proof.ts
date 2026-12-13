// Holds the map against the code: every block and connection points to a line, and each line is looked up.
// Pure logic, shared by the extension host, the webview and the tests. No DOM and no VS Code API in this file.
import { blockOfFile, edgeKey } from './model.ts';
import type { Graph, GraphNode, Place, PlaceCheck, ProofGap, ProofPlace, ProofReport, ProofSummary } from './model.ts';

/** A quoted piece of a line has to be at least this long, spacing aside, to tell one line from another. */
export const PROOF_MIN = 8;

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Looks for a quoted piece of code in a file's text. Spacing is evened out first, so indentation
 * and line breaks do not matter. Returns the line the piece starts on, counted from 1, taking the
 * one nearest to `near` when it is there more than once. 0 when it is not there.
 */
export function findQuote(content: string, quote: string, near = 0): number {
  const wanted = squeeze(quote);
  if (!wanted) return 0;
  // The file as one run of text, and where in it each line that has something on it starts.
  const parts: string[] = [];
  const starts: { at: number; line: number }[] = [];
  let length = 0;
  content.split(/\r?\n/).forEach((raw, i) => {
    const text = squeeze(raw);
    if (!text) return;
    if (parts.length) length += 1;
    starts.push({ at: length, line: i + 1 });
    parts.push(text);
    length += text.length;
  });
  const run = parts.join(' ');
  let best = 0;
  for (let at = run.indexOf(wanted); at !== -1; at = run.indexOf(wanted, at + 1)) {
    // The last line that starts at or before the match.
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid].at <= at) lo = mid;
      else hi = mid - 1;
    }
    const line = starts[lo].line;
    if (!best || Math.abs(line - near) < Math.abs(best - near)) best = line;
    // Matches come in the order of the file: past `near` they only get further from it.
    if (near <= 0 || line >= near) break;
  }
  return best;
}

/**
 * True for a block that should point to its code: it is past planning, lists code, and has no
 * blocks drawn inside it, since those carry the proof then. `held` is how many source files it
 * covers, when that is known: a block of pictures has no line to point to.
 */
export function needsProof(node: GraphNode, held?: number, inner = 0): boolean {
  return !node.requested && node.status !== 'planned' && node.files.length > 0 && inner === 0 && held !== 0;
}

/** Every file the map points to, each once: what has to be read to hold the map against the code. */
export function proofFiles(graph: Graph): string[] {
  const files = new Set<string>();
  for (const n of graph.nodes) for (const p of n.proof ?? []) files.add(p.file);
  for (const e of graph.edges) for (const p of e.proof ?? []) files.add(p.file);
  return [...files];
}

/**
 * Looks up every place the map points to. `read` gives a file's text, or null when the file is
 * not there or cannot be read. A block's place has to lie in the block's own code. A connection's
 * may lie anywhere in the project, since two blocks often meet in the code of a third.
 */
export function checkProof(graph: Graph, read: (file: string) => string | null | undefined): ProofReport {
  const report: ProofReport = { blocks: {}, edges: {} };
  const parent = new Map(graph.nodes.map((n) => [n.id, n.parent]));
  const owners = new Map<string, string | null>();
  /** True when the file belongs to this block or to a block inside it. */
  const owns = (id: string, file: string): boolean => {
    if (!owners.has(file)) owners.set(file, blockOfFile(graph, file));
    for (let at = owners.get(file) ?? null; at; at = parent.get(at) ?? null) if (at === id) return true;
    return false;
  };
  const look = (place: ProofPlace, owner?: string): PlaceCheck => {
    const text = read(place.file);
    if (text === null || text === undefined) return { line: 0, why: 'file' };
    if (owner !== undefined && !owns(owner, place.file)) return { line: 0, why: 'owner' };
    if (squeeze(place.quote).length < PROOF_MIN) return { line: 0, why: 'short' };
    const line = findQuote(text, place.quote, place.line);
    return line ? { line, why: '' } : { line: 0, why: 'quote' };
  };
  for (const n of graph.nodes) if (n.proof?.length && !n.requested) report.blocks[n.id] = n.proof.map((p) => look(p, n.id));
  for (const e of graph.edges) if (e.proof?.length && !e.requested) report.edges[edgeKey(e.from, e.to)] = e.proof.map((p) => look(p));
  return report;
}

/**
 * How the whole map stands against the code. A block should point to its code once it is past
 * planning, has code, and nothing is drawn inside it; a connection once both its ends are built
 * and one of them has code. Whatever points somewhere is counted too, and is found only when
 * every place of it was.
 * `places` says how many source files each block covers, when that is known.
 */
export function proofSummary(graph: Graph, report: ProofReport, places?: Record<string, Place>): ProofSummary {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const inner = new Map<string, number>();
  for (const n of graph.nodes) if (n.parent) inner.set(n.parent, (inner.get(n.parent) ?? 0) + 1);
  const needs = (n: GraphNode) => needsProof(n, places ? (places[n.id]?.files ?? 0) : undefined, inner.get(n.id));
  // A block has code when it, or a block inside it, should point to some or does.
  const coded = new Set<string>();
  for (const n of graph.nodes) {
    if (!needs(n) && !n.proof?.length) continue;
    for (let at: GraphNode | undefined = n; at; at = at.parent ? byId.get(at.parent) : undefined) coded.add(at.id);
  }
  const summary: ProofSummary = { need: 0, found: 0, bare: true, gaps: [] };
  const weigh = (given: ProofPlace[] | undefined, seen: PlaceCheck[] | undefined, wanted: boolean, who: Pick<ProofGap, 'block' | 'from' | 'to'>) => {
    if (!given?.length) {
      if (!wanted) return;
      summary.need++;
      summary.gaps.push({ ...who, why: 'none' });
      return;
    }
    summary.bare = false;
    // Not looked up yet: the map was rewritten a moment ago and the look through the code is still under way.
    if (!seen) return;
    summary.need++;
    const lost = given.findIndex((_, i) => !seen[i] || seen[i].why !== '');
    if (lost === -1) summary.found++;
    else summary.gaps.push({ ...who, why: seen[lost]?.why || 'quote', place: given[lost] });
  };
  for (const n of graph.nodes) if (!n.requested) weigh(n.proof, report.blocks[n.id], needs(n), { block: n.id });
  for (const e of graph.edges) {
    if (e.requested) continue;
    const wanted = byId.get(e.from)?.status === 'built' && byId.get(e.to)?.status === 'built' && (coded.has(e.from) || coded.has(e.to));
    weigh(e.proof, report.edges[edgeKey(e.from, e.to)], wanted, { from: e.from, to: e.to });
  }
  return summary;
}

/** Why a block or a connection was not found in the code, as one everyday sentence. */
export function proofReason(why: ProofGap['why']): string {
  switch (why) {
    case 'none':
      return 'The map does not say where this is in the code.';
    case 'file':
      return 'The map points to a file that is not there.';
    case 'owner':
      return 'The map points into the code of another block.';
    case 'short':
      return 'The map points to too little of a line to be sure of it.';
    default:
      return 'The line the map points to is not in the code.';
  }
}

/**
 * What to say on each block that was not found in the code, and on the blocks around it, so the
 * user can see on the map where to look. Nothing for a map that never pointed to the code.
 */
export function proofAlerts(graph: Graph, summary: ProofSummary): Record<string, string> {
  const alerts: Record<string, string> = {};
  if (summary.bare) return alerts;
  const parent = new Map(graph.nodes.map((n) => [n.id, n.parent]));
  for (const gap of summary.gaps) {
    if (!gap.block) continue;
    alerts[gap.block] = proofReason(gap.why);
    for (let at = parent.get(gap.block) ?? null; at; at = parent.get(at) ?? null) alerts[at] ??= 'A block inside it was not found in the code.';
  }
  return alerts;
}

/** What the canvas could not find in the code, in a line the agent can start from. Empty when nothing is owed. */
export function proofNotice(graph: Graph, summary: ProofSummary): string {
  const section = 'the guide\'s section "Proof: point each part at its code"';
  if (summary.bare) {
    return summary.need ? `- No block or connection points to its code yet. Give each one that has code its "proof", as ${section} says.` : '';
  }
  if (!summary.gaps.length) return '';
  const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;
  const say = (gap: ProofGap) => {
    const who = gap.block ? `block "${label(gap.block)}" (id "${gap.block}")` : `connection ${gap.from} → ${gap.to}`;
    const place = gap.place;
    if (!place || gap.why === 'none') return `${who}: no proof given`;
    const quote = squeeze(place.quote);
    if (gap.why === 'file') return `${who}: ${place.file} is not there`;
    if (gap.why === 'owner') return `${who}: ${place.file} is not one of its own files`;
    if (gap.why === 'short') return `${who}: the quote "${quote}" is shorter than ${PROOF_MIN} characters`;
    return `${who}: the quote "${quote}" is not in ${place.file}`;
  };
  const more = summary.gaps.length - 15;
  return `- Proof the canvas could not find (${section} says what it takes): ${summary.gaps.slice(0, 15).map(say).join('; ')}${more > 0 ? `; and ${more} more` : ''}.`;
}
