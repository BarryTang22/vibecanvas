// Checks a project's map the way the canvas would: problems, depth, level sizes, files, wording.
// A map kept in layers is put together first. Usage: node check.mjs <projectDir>
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
const M = await import('../../src/shared/model.ts');
const { proofOf, readMap, survey, traceOf } = await import('./project.mjs');
const T = await import('../../src/shared/trace.ts');
const root = process.argv[2];
const map = readMap(path.join(root, '.vibecanvas/graph.json'));
if (!map) throw new Error('no .vibecanvas/graph.json in ' + root);
const { graph, problems, where, layers } = map;
const seen = survey(root, graph);
const by = new Map(graph.nodes.map((n) => [n.id, n]));
const depth = (n) => (n.parent ? 1 + depth(by.get(n.parent)) : 0);
const kids = new Map();
for (const n of graph.nodes) kids.set(n.parent || '', [...(kids.get(n.parent || '') || []), n]);
console.log(`title: ${graph.title}\nabout: ${graph.about}`);
console.log(`blocks ${graph.nodes.length}, connections ${graph.edges.length} (main ${graph.edges.filter((e) => e.main).length}), max depth ${Math.max(...graph.nodes.map(depth))}`);
console.log(`map files: graph.json${layers.map((l) => ', inside/' + l).join('')}`);
console.log('problems:', problems);
// The ways to run it: how many, and which ones stand on the map; the rest wait behind More.
console.log(graph.run ? `ways to run it: ${graph.run.length}; on the map: ${graph.run.filter((r) => r.main).map((r) => r.name).join(', ') || 'none marked main'}` : 'ways to run it: none written');
const show = (p, ind) => {
  for (const n of kids.get(p) || []) {
    const place = seen.places[n.id];
    const more = M.undrawn(n, (kids.get(n.id) || []).length, place?.files) ? (n.deeper ? ' MORE-INSIDE' : ' MORE-INSIDE(by size)') : '';
    const flagged = n.deeper && (kids.get(n.id) || []).length ? ' DEEPER-BUT-DRAWN' : '';
    console.log(`${ind}- [${n.status}] ${n.label} (${n.id}, ${n.kind}) ${M.count(place?.files ?? 0)} files in ${place?.path || '(nowhere)'}${more}${flagged}${n.story ? '' : ' NO-STORY'}${where[n.id] !== 'graph.json' && !p ? ' [' + where[n.id] + ']' : ''}`);
    show(n.id, ind + '  ');
  }
};
show('', '');
for (const [p, list] of kids) if (list.length > 8 || (list.length < 2 && p)) console.log(`level "${p || 'top'}" has ${list.length} blocks`);
const missing = graph.nodes.flatMap((n) => n.files.filter((f) => !existsSync(path.join(root, f))).map((f) => `${n.id}: ${f}`));
console.log('listed files that do not exist:', missing);
console.log(`source files ${seen.sources.length}, not covered by any block: ${seen.unclaimed.length}`, seen.unclaimed.slice(0, 15));
const parents = graph.nodes.filter((n) => (kids.get(n.id) || []).length && n.files.length);
console.log('blocks that are drawn inside but still list files themselves:', parents.map((n) => `${n.id}: ${n.files.join(', ')}`));
const claims = new Map();
for (const n of graph.nodes) if (!(kids.get(n.id) || []).length) for (const f of n.files.map(M.claimPath)) claims.set(f, [...(claims.get(f) || []), n.id]);
console.log('paths listed by more than one lowest-level block:', [...claims].filter(([, ids]) => ids.length > 1).map(([f, ids]) => `${f}: ${ids.join(', ')}`).slice(0, 10));
const empty = graph.nodes.filter((n) => !(kids.get(n.id) || []).length && n.files.length && !(seen.places[n.id]?.files));
console.log('blocks that list code but end up with no source files:', empty.map((n) => n.id));
const jargon = /\b(API|JSON|UI|DB|CLI|config|server|database|module|endpoint|backend|frontend|HTTP|SQL|ORM|token|schema|query|cache|payload|request|route|middleware|framework|template)\b/i;
const words = [];
for (const n of graph.nodes) for (const k of ['label', 'summary', 'story']) if (jargon.test(n[k] || '')) words.push(`${n.id}.${k}: ${n[k]}`);
for (const e of graph.edges) if (jargon.test(e.label || '')) words.push(`edge ${e.from}->${e.to}: ${e.label}`);
// What a line of code shows is told to the same reader as the rest of the map.
for (const part of [...graph.nodes, ...graph.edges]) for (const p of part.proof ?? []) if (jargon.test(p.note)) words.push(`${part.id ?? part.from + '->' + part.to} proof note: ${p.note}`);
console.log(`possible jargon (${words.length}):\n  ` + words.slice(0, 25).join('\n  '));
// Stories are read out one step at a time: more than two sentences is more than a step.
const sentences = (text) => (text || '').split(/[.!?]+(?:\s+|$)/).filter((part) => part.trim()).length;
const long = graph.nodes.filter((n) => sentences(n.story) > 2).map((n) => `${n.id} (${sentences(n.story)})`);
console.log(`stories longer than two sentences (${long.length} of ${graph.nodes.length}):`, long);
if (sentences(graph.about) > 2) console.log(`"about" runs to ${sentences(graph.about)} sentences`);
// The picture each level gives: its main row in reading order, and main connections that are not on it.
for (const p of ['', ...graph.nodes.filter((n) => (kids.get(n.id) || []).length).map((n) => n.id)]) {
  const view = M.levelView(graph, p || null);
  const { row } = M.autoLayout(view);
  const name = (id) => view.nodes.find((n) => n.id === id)?.label || view.stubs.find((st) => st.id === id)?.label || id;
  const onRow = (e) => Math.abs(row.indexOf(e.from) - row.indexOf(e.to)) === 1 && row.includes(e.from) && row.includes(e.to);
  const marked = view.edges.filter((e) => e.main);
  const off = marked.filter((e) => !onRow(e));
  console.log(`row of "${p ? by.get(p).label : 'top'}" (${view.nodes.length} blocks, ${view.edges.length} lines, ${marked.length} main): ${row.map(name).join(' → ') || '(none)'}`);
  if (off.length) console.log(`  main connections off the row: ${off.map((e) => `${name(e.from)} → ${name(e.to)}`).join('; ')}`);
}
// The map held against the code: how many blocks and connections point to a line that is there.
const held = proofOf(root, graph, seen.places);
const places = [...graph.nodes, ...graph.edges].flatMap((part) => part.proof ?? []);
const gapName = (g) => (g.block ? g.block : `${g.from}->${g.to}`);
console.log(`proof: ${held.summary.found} of ${held.summary.need} found in the code${held.summary.bare ? ' (the map points to no code at all)' : ''}; ${places.length} places quoted, ${places.filter((p) => !p.note).length} without a note`);
for (const g of held.summary.bare ? [] : held.summary.gaps) console.log(`  not found: ${gapName(g)}: ${g.why}${g.place ? ` ("${g.place.quote}" in ${g.place.file}:${g.place.line})` : ''}`);
const off = [];
for (const part of [...graph.nodes, ...graph.edges]) {
  const seenAt = part.id ? held.report.blocks[part.id] : held.report.edges[M.edgeKey(part.from, part.to)];
  (part.proof ?? []).forEach((p, i) => { if (seenAt?.[i]?.line && p.line && seenAt[i].line !== p.line) off.push(`${part.id ?? part.from + '->' + part.to}: says ${p.line}, is ${seenAt[i].line}`); });
}
console.log(`quotes found on another line than the map says (${off.length}):`, off.slice(0, 10));
const lone = graph.nodes.filter((n) => !(kids.get(n.id) || []).length && !graph.edges.some((e) => e.from === n.id || e.to === n.id));
console.log('blocks with no connections:', lone.map((n) => n.id));

// A real example, when the agent has made one: read as the canvas reads it, with what it could not show.
const followed = traceOf(root, graph);
if (followed) {
  if (!followed.trace) console.log('example: ' + followed.problem);
  else {
    const t = followed.trace;
    const written = Array.isArray(followed.raw?.steps) ? followed.raw.steps.length : 0;
    const ran = T.traceRan(t);
    console.log(`example: "${t.title}": ${t.steps.length} steps (${written - t.steps.length} of those written were dropped), ${ran.ran} of ${ran.of} seen running; ${followed.pictures.length} pictures shown, ${followed.refused.length} not`);
    const shows = (x) =>
      !x ? 'nothing'
      : x.image ? `picture ${x.image}${x.src ? '' : ' (NOT SHOWN)'}`
      : x.bars ? 'amounts ' + x.bars.map((b) => `${b.label}=${b.shown}`).join(', ')
      : x.rows ? `table of ${x.rows.length} rows${x.head ? ' under ' + x.head.join(' | ') : ''}: ${x.rows[0].join(' | ')}`
      : 'words: ' + x.text;
    t.steps.forEach((s, i) => console.log(`  ${i + 1}. [${s.at}] ${s.ran ? 'ran ' : 'read'}${s.problem ? ' FAILED (' + s.problem + ')' : ''} ${s.says} => ${shows(s.shows)}`));
    for (const r of followed.refused) console.log('  picture not shown: ' + r);
    const gaps = T.traceGaps(graph, t);
    console.log(`  goes where the map shows no way (${gaps.length}):`, gaps.map((g) => `${g.from}->${g.to}`));
    const hard = [t.title, ...t.steps.flatMap((s) => [s.says, s.problem])].filter((text) => jargon.test(text));
    console.log(`  possible jargon in its words (${hard.length}):`, hard);
    const stepsAt = new Set(t.steps.map((s) => s.at));
    const parents = new Set(graph.nodes.map((n) => n.parent).filter(Boolean));
    console.log('  steps at a block that has blocks inside it:', [...stepsAt].filter((id) => parents.has(id)));
  }
  const home = path.join(root, '.vibecanvas', T.TRACE_DIR);
  if (existsSync(home)) console.log('  in .vibecanvas/example/:', readdirSync(home).map((f) => `${f} (${statSync(path.join(home, f)).size} bytes)`).join(', '));
}

