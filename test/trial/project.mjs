// Reads a project the way the canvas does: its map with every layer put together, and its files.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const M = await import(REPO + '/src/shared/model.ts');
const P = await import(REPO + '/src/shared/proof.ts');
const T = await import(REPO + '/src/shared/trace.ts');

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

/**
 * The map held against the code, as the canvas does it: every place the map points to is looked up
 * in its file. `places` says how many source files each block covers. Files outside the project are not read.
 */
export function proofOf(root, graph, places) {
  const read = (file) => {
    const abs = path.resolve(root, file);
    const back = path.relative(root, abs);
    if (back.startsWith('..') || path.isAbsolute(back)) return null;
    const st = statSync(abs, { throwIfNoEntry: false });
    return st?.isFile() && st.size <= 2_000_000 ? readFileSync(abs, 'utf8') : null;
  };
  const report = P.checkProof(graph, read);
  return { report, summary: P.proofSummary(graph, report, places) };
}

/** What the canvas works out from the files: where each block lives, and what no block covers. */
export function survey(root, graph) {
  const files = listFiles(root);
  const sources = files.filter(M.isSource);
  const listed = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, files: n.files.map(M.claimPath) })) };
  return { files, sources, ...M.places(listed, files) };
}

/**
 * A real example as the canvas would show it: the agent's example.json read the way the canvas
 * reads it, and each of its pictures judged the way the canvas judges it. A picture that may be
 * shown gets an address a browser can load; the others are listed with the reason.
 */
export function traceOf(root, graph) {
  const file = path.join(root, '.vibecanvas', T.TRACE_FILE);
  if (!existsSync(file)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return { trace: null, raw: null, problem: `example.json is not valid JSON (${err.message})`, pictures: [], refused: [] };
  }
  const trace = T.normalizeTrace(raw, graph);
  if (!trace) return { trace: null, raw, problem: 'example.json has no step in a block of the map', pictures: [], refused: [] };
  const home = path.join(root, '.vibecanvas', T.TRACE_DIR);
  const shown = new Map();
  const refused = [];
  for (const rel of T.tracePictures(trace)) {
    const abs = path.resolve(root, rel);
    if (!existsSync(abs)) { refused.push(`${rel}: not there`); continue; }
    const real = realpathSync(abs);
    const back = existsSync(home) ? path.relative(realpathSync(home), real) : '..';
    const st = statSync(real);
    if (back.startsWith('..') || path.isAbsolute(back)) refused.push(`${rel}: outside .vibecanvas/${T.TRACE_DIR}/`);
    else if (!st.isFile() || !T.PICTURE.test(real)) refused.push(`${rel}: not a picture the canvas shows`);
    else if (!st.size || st.size > T.PICTURE_MAX_BYTES) refused.push(`${rel}: ${st.size ? 'larger than 4 MB' : 'empty'}`);
    else shown.set(rel, { src: pathToFileURL(real).href, bytes: st.size });
  }
  const steps = trace.steps.map((s) => (s.shows?.image && shown.has(s.shows.image) ? { ...s, shows: { ...s.shows, src: shown.get(s.shows.image).src } } : s));
  return { trace: { ...trace, steps }, raw, problem: '', pictures: [...shown].map(([rel, p]) => ({ rel, ...p })), refused };
}
