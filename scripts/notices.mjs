// Writes THIRD-PARTY-NOTICES.md: the licence of every library whose code ends up inside the packaged
// extension. Which libraries those are is read from the build itself (the source maps in dist/), so this
// runs after a build; `npm run package` does both.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MARK = 'node_modules/';
/** A library that ships no licence file of its own, and the library from the same project whose file covers it. */
const COVERED_BY = { 'react-compiler-runtime': 'react' };
const licenceIn = (dir) => readdirSync(dir).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));

/** Every library that has a file in the build, with the folder it was read from. */
const folders = new Map();
for (const map of ['dist/extension.cjs.map', 'dist/webview.js.map', 'dist/webview.css.map']) {
  const file = path.join(root, map);
  for (const source of JSON.parse(readFileSync(file, 'utf8')).sources) {
    const at = source.lastIndexOf(MARK);
    if (at < 0) continue;
    const rest = source.slice(at + MARK.length).split('/');
    const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
    folders.set(name, path.resolve(path.dirname(file), source.slice(0, at + MARK.length) + name));
  }
}

const sections = [...folders].sort(([a], [b]) => a.localeCompare(b)).map(([name, dir]) => {
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const from = licenceIn(dir) ? dir : folders.get(COVERED_BY[name]);
  const licence = from && licenceIn(from);
  if (!licence) throw new Error(`${name} ships no licence file: say in COVERED_BY which library's file covers it before a release`);
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const home = pkg.homepage || (repo ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
  const text = readFileSync(path.join(from, licence), 'utf8').trim();
  return `## ${name} ${pkg.version}\n\nLicence: ${pkg.license}${home ? `  \n${home}` : ''}\n\n\`\`\`text\n${text}\n\`\`\`\n`;
});

const page = `# Third-party notices

The packaged extension contains code from the ${sections.length} libraries below. Each is used under its own
licence, reproduced here in full. This file is written by \`scripts/notices.mjs\` from the build; do not
edit it by hand.

${sections.join('\n')}`;
writeFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), page);
console.log(`THIRD-PARTY-NOTICES.md: ${sections.length} libraries (${[...folders.keys()].sort().join(', ')})`);
