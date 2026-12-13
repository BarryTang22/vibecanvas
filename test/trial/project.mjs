// Reads a project the way the canvas does: its map with every layer put together, and its files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const M = await import(REPO + '/src/shared/model.ts');

const SKIP = M.SKIP_DIRS;

/** Every file in the project, by its path from the root, passing over what the canvas passes over. */
export function listFiles(root) {
  const files = [];
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(abs, entry.name), next);
      else if (statSync(path.join(abs, entry.name), { throwIfNoEntry: false })?.isFile()) files.push(next);
    }
  };
  walk(root, '');
  return files;
}

/** The map from a graph.json and the layers in the folder beside it. Null when there is no map. */
export function readMap(graphFile) {
  if (!existsSync(graphFile)) return null;
  const dir = path.join(path.dirname(graphFile), M.LAYER_DIR);
  const layers = existsSync(dir)
    ? readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.json')).sort().map((name) => ({ name, raw: JSON.parse(readFileSync(path.join(dir, name), 'utf8')) }))
    : [];
  const merged = M.mergeLayers(JSON.parse(readFileSync(graphFile, 'utf8')), layers);
  const { graph, problems } = M.normalizeGraph(merged.raw);
  return { graph, problems: [...merged.problems, ...problems], where: merged.where, layers: layers.map((l) => l.name) };
}

/** What the canvas works out from the files: where each block lives, and what no block covers. */
export function survey(root, graph) {
  const files = listFiles(root);
  const sources = files.filter(M.isSource);
  const listed = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, files: n.files.map(M.claimPath) })) };
  return { files, sources, ...M.places(listed, files) };
}
