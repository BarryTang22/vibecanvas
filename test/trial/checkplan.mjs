// Reads the plan a trial wrote (.vibecanvas/proposal.json) and holds it against the sketch it was made from
// (.vibecanvas/pending.json) and against what the canvas accepts. Prints only; changes nothing.
// Usage: node checkplan.mjs <projectDir>
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const M = await import(REPO + '/src/shared/model.ts');
const { readMap } = await import(REPO + '/test/trial/project.mjs');
const root = process.argv[2];
const dir = path.join(root, '.vibecanvas');
const map = readMap(path.join(dir, 'graph.json'));
const graph = map?.graph ?? M.normalizeGraph({ nodes: [], edges: [] }).graph;
const file = path.join(dir, 'proposal.json');
if (!existsSync(file)) { console.log('NO PLAN WRITTEN'); process.exit(0); }
let raw;
try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { console.log('PLAN IS NOT VALID JSON: ' + err.message); process.exit(0); }
const items = M.normalizeItems(existsSync(path.join(dir, 'pending.json')) ? JSON.parse(readFileSync(path.join(dir, 'pending.json'), 'utf8')) : undefined);
const sketch = M.sketchOf(items);
const sentences = (t) => (String(t || '').match(/[.!?](\s|$)/g) || []).length;
console.log('title:  ', JSON.stringify(raw.title));
console.log('about:  ', JSON.stringify(raw.about), `(${sentences(raw.about)} sentences)`);
console.log('ask:    ', JSON.stringify(raw.ask));
console.log('summary:', JSON.stringify(raw.summary), `(${sentences(raw.summary)} sentences, ${String(raw.summary || '').split(/\s+/).filter(Boolean).length} words; the helper is asked for 45 at most)`);
console.log('\nBLOCKS (' + (raw.nodes || []).length + '):');
for (const n of raw.nodes || []) console.log(`  ${n.id}  "${n.label}"  kind=${n.kind}  parent=${n.parent ?? null}  story(${sentences(n.story)}s)=${JSON.stringify(n.story)}\n      summary=${JSON.stringify(n.summary)}`);
console.log('\nCONNECTIONS (' + (raw.edges || []).length + '):');
for (const e of raw.edges || []) console.log(`  ${e.from} -> ${e.to}${e.main === true ? '  (MAIN)' : ''}  "${e.label}"`);
const kept = M.normalizeProposal(raw, graph);
console.log('\nAS THE CANVAS TAKES IT:', kept ? `${kept.nodes.length} of ${(raw.nodes || []).length} blocks, ${kept.edges.length} of ${(raw.edges || []).length} connections` : 'REFUSED (nothing usable)');
if (kept) {
  const lost = (raw.nodes || []).filter((n) => !kept.nodes.some((k) => k.id === n.id)).map((n) => n.id);
  const lostE = (raw.edges || []).filter((e) => !kept.edges.some((k) => k.from === e.from && k.to === e.to)).map((e) => `${e.from}->${e.to}`);
  if (lost.length) console.log('  blocks the canvas dropped:', lost.join(', '));
  if (lostE.length) console.log('  connections the canvas dropped:', lostE.join(', '));
  const existing = new Set(graph.nodes.map((n) => n.id));
  console.log('  blocks that repeat an existing id:', (raw.nodes || []).filter((n) => existing.has(n.id)).map((n) => n.id).join(', ') || 'none');
  console.log('  stories over two sentences:', kept.nodes.filter((n) => sentences(n.story) > 2).map((n) => n.id).join(', ') || 'none');
  console.log('  blocks with no story:', kept.nodes.filter((n) => !n.story).map((n) => n.id).join(', ') || 'none');
  console.log('  connections with no words:', kept.edges.filter((e) => !e.label).map((e) => `${e.from}->${e.to}`).join(', ') || 'none');
  console.log('  main connections:', kept.edges.filter((e) => e.main).map((e) => `${e.from}->${e.to}`).join(', ') || 'NONE');
  const view = M.levelView(graph, null, M.shownItems(M.planSketch(items), kept));
  const row = M.autoLayout(view).row;
  console.log('  top-level row as drawn:', row.map((id) => view.nodes.find((n) => n.id === id)?.label ?? id).join(' → ') || '(none)');
}
if (sketch) {
  console.log('\nAGAINST THE SKETCH:');
  const nodes = raw.nodes || [];
  const byTemp = new Map();
  const isNamed = (b) => b.label && b.label !== 'New block';
  for (const b of sketch.blocks.filter(isNamed)) {
    const same = nodes.find((n) => n.label === b.label);
    const near = same || nodes.find((n) => n.label.toLowerCase() === b.label.toLowerCase());
    byTemp.set(b.tempId, near || null);
    const where = near ? `parent=${near.parent ?? null} (drawn ${b.parent ?? 'at the top level'})${(near.parent ?? null) === (b.parent ?? null) ? '' : '  MOVED'}` : '';
    console.log(`  drawn "${b.label}": ${same ? 'kept under that name' : near ? 'kept, name re-cased: ' + near.label : 'NOT FOUND under that name'} ${where}`);
  }
  // A block drawn without a name can only be matched by where it was put: the one new block there that no drawn name accounts for.
  for (const b of sketch.blocks.filter((b) => !isNamed(b))) {
    const free = nodes.filter((n) => ![...byTemp.values()].includes(n) && (n.parent ?? null) === (b.parent ?? null));
    byTemp.set(b.tempId, free.length === 1 ? free[0] : null);
    console.log(`  drawn with no name${b.summary ? ` ("${b.summary}")` : ''}: ${free.length === 1 ? `now "${free[0].label}", where it was put` : `needs a look: ${free.length} new blocks could be it`}`);
  }
  for (const l of sketch.links) {
    const end = (id) => byTemp.has(id) ? byTemp.get(id)?.id : id;
    const [a, b] = [end(l.from), end(l.to)];
    const found = a && b && (raw.edges || []).find((e) => e.from === a && e.to === b);
    const back = a && b && (raw.edges || []).find((e) => e.from === b && e.to === a);
    console.log(`  drawn ${l.from} -> ${l.to}: ${found ? `kept ("${found.label}"${found.main === true ? ', main' : ''})` : back ? 'TURNED ROUND' : 'not in the plan as drawn' + (a && b ? '' : ' (an end could not be matched by name)')}`);
  }
  const extra = nodes.filter((n) => ![...byTemp.values()].includes(n));
  console.log(`  blocks the helper added (${extra.length}): ${extra.map((n) => `"${n.label}"${n.parent ? ' in ' + n.parent : ''}`).join(', ') || 'none'}`);
  for (const n of extra) console.log(`    named in the summary: "${n.label}" ${String(raw.summary || '').toLowerCase().includes(n.label.toLowerCase()) ? 'yes' : 'NO'}`);
}
