// Run before anything is published. It lists what would go out (the files git holds, and the files inside the
// packaged extension) and stops with an error when something that should stay private is among them.
//   node scripts/release-check.mjs [--quiet]      also run by `npm run package`
// Words that must never be published (a name, an address) can be listed one per line in
// .git/info/private-words, a file that never leaves this computer.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const quiet = process.argv.includes('--quiet');
const run = (file, args) => execFileSync(file, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const problems = [];

// Never published: an agent's settings and instructions for this folder, this folder's own map, logs, keys,
// build output, packages and the test pictures.
const PRIVATE_PATHS = [
  /^\.claude\//, /^CLAUDE\.md$/, /^AGENTS\.md$/, /^\.vibecanvas\//, /\.jsonl$/, /\.log$/, /(^|\/)\.env(\.|$)/,
  /\.(pem|key|p12|pfx)$/, /\.vsix$/, /\.map$/, /(^|\/)\.DS_Store$/, /^test\/screenshots\//, /(^|\/)node_modules\//, /^dist\//,
];
// The only files the packaged extension may hold, and the ones it cannot do without.
const PACKAGE = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md', 'dist/extension.cjs', 'dist/webview.js', 'dist/webview.css', 'media/icon.svg', 'media/icon.png'];
const NEEDED = ['package.json', 'README.md', 'dist/extension.cjs', 'dist/webview.js', 'dist/webview.css'];

// What must not appear inside any published file: this computer's user name and home folder, any other
// person's home folder, an email address, and the words listed in .git/info/private-words.
const user = os.userInfo().username;
const words = [os.homedir(), ...(user.length >= 5 ? [user] : [])];
const listed = path.join(root, '.git', 'info', 'private-words');
if (existsSync(listed)) words.push(...readFileSync(listed, 'utf8').split('\n').map((w) => w.trim()).filter((w) => w && !w.startsWith('#')));
const HOME = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EMAIL_OK = /@(example\.(com|org|net)|users\.noreply\.github\.com)$/i;
const HOME_OK = /^\/(Users|home)\/(you|me|name|user)\/$/;

/** Looks through one file for the things above. A picture or other binary file is searched for the words only. */
function look(file, where) {
  const bytes = readFileSync(path.join(root, file));
  const text = bytes.toString('latin1');
  const lower = text.toLowerCase();
  for (const word of words) if (lower.includes(word.toLowerCase())) problems.push(`${where}: ${file} contains a private word (${word.length} letters, starting "${word.slice(0, 2)}")`);
  if (bytes.includes(0)) return;
  for (const found of new Set(text.match(HOME) ?? [])) if (!HOME_OK.test(found)) problems.push(`${where}: ${file} names a home folder: ${found}`);
  for (const found of new Set(text.match(EMAIL) ?? [])) if (!EMAIL_OK.test(found)) problems.push(`${where}: ${file} holds an email address: ${found}`);
}

// 1. What git holds, which is what a push sends.
let tracked = [];
try {
  tracked = run('git', ['ls-files', '-z']).split('\0').filter(Boolean);
} catch {
  if (!quiet) console.log('Not a git repository: nothing here can be pushed.');
}
for (const file of tracked) {
  if (PRIVATE_PATHS.some((p) => p.test(file))) problems.push(`git: ${file} must not be published`);
  else if (existsSync(path.join(root, file))) look(file, 'git');
}

// 2. What the packaged extension would hold.
let packed = [];
try {
  packed = run(process.execPath, [path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce'), 'ls', '--no-dependencies']).split('\n').map((l) => l.trim()).filter(Boolean);
} catch (err) {
  problems.push(`package: the list of packaged files could not be read (${String(err.message).split('\n')[0]})`);
}
for (const file of packed) {
  if (!PACKAGE.includes(file)) problems.push(`package: ${file} is not on the list of files the package may hold`);
  else if (existsSync(path.join(root, file))) look(file, 'package');
}
for (const file of NEEDED) if (packed.length && !packed.includes(file)) problems.push(`package: ${file} is missing`);

if (!quiet) {
  console.log(`git holds ${tracked.length} files.`);
  console.log(`The package would hold ${packed.length} files:\n  ${packed.join('\n  ')}`);
}
if (problems.length) {
  console.error(`\nNOT SAFE TO PUBLISH: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('Release check passed: nothing private in what would be published.');
