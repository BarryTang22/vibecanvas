// Writes feedback.md and pending.json the way the canvas does when requests are sent.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const M = await import('../../src/shared/model.ts');
const [root, itemsJson] = process.argv.slice(2);
const dir = path.join(root, '.vibecanvas');
const graph = M.normalizeGraph(JSON.parse(readFileSync(path.join(dir, 'graph.json'), 'utf8'))).graph;
const items = JSON.parse(itemsJson);
writeFileSync(path.join(dir, 'feedback.md'), M.feedbackMarkdown(graph, items.map((i) => ({ ...i, state: 'draft' }))));
writeFileSync(path.join(dir, 'pending.json'), JSON.stringify({ items: items.map((i) => ({ ...i, state: 'sent' })) }, null, 2));
console.log(readFileSync(path.join(dir, 'feedback.md'), 'utf8'));
