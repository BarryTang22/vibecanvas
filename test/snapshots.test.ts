// The restore point behind Undo, with the real git in folders made for the purpose. Two things
// matter: it never takes more room than it says, and Undo never costs anyone a file.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { LIMITS, Snapshots } from '../src/extension/snapshots.ts';
import type { Changes, Limits } from '../src/extension/snapshots.ts';

const KB = 1024;
const base = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'vibecanvas-undo-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));

type Files = Record<string, string | Buffer>;
let made = 0;

/** A project with these files in it, and the restore points of a window that has it open. */
function open(files: Files, limits: Partial<Limits> = {}) {
  const home = path.join(base, `p${++made}`);
  const root = path.join(home, 'project');
  const storage = path.join(home, 'storage', 'a1b2c3', 'somebody.vibecanvas');
  fs.mkdirSync(root, { recursive: true });
  write(root, files);
  return { root, storage, home, snaps: new Snapshots(root, storage, { ...LIMITS, ...limits }) };
}

function write(root: string, files: Files) {
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
}

/** Every file in a folder with a mark of its content; links with where they lead. */
function look(root: string, at = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(path.join(root, at), { withFileTypes: true })) {
    const rel = at + entry.name;
    const abs = path.join(root, rel);
    if (entry.isDirectory()) Object.assign(out, look(root, rel + '/'));
    else if (entry.isSymbolicLink()) out[rel] = '-> ' + fs.readlinkSync(abs);
    else out[rel] = createHash('sha1').update(fs.readFileSync(abs)).digest('hex').slice(0, 10) + (fs.statSync(abs).mode & 0o100 ? ' runs' : '');
  }
  return out;
}

/** How much a folder holds, in bytes. */
function size(folder: string): number {
  if (!fs.existsSync(folder)) return 0;
  return fs.readdirSync(folder, { withFileTypes: true }).reduce((sum, entry) => {
    const abs = path.join(folder, entry.name);
    return sum + (entry.isDirectory() ? size(abs) : fs.lstatSync(abs).size);
  }, 0);
}

const names = (changes: Changes | null, of: 'files' | 'apart' = 'files') => changes![of].map((f) => `${f.how} ${f.path}`).sort();
const read = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const take = async (snaps: Snapshots) => {
  const name = await snaps.take();
  assert.ok(name, 'a restore point could be made');
  return name;
};

// ---- the room it takes ----

test('looking at what has changed stores nothing, however often a file is saved', async () => {
  const { root, storage, snaps } = open({ 'src/app.py': 'print(1)\n', 'data.bin': randomBytes(300 * KB) });
  const before = await take(snaps);
  const start = size(storage);
  for (let i = 0; i < 12; i++) {
    write(root, { 'data.bin': randomBytes(300 * KB), [`out/${i}.bin`]: randomBytes(100 * KB) });
    assert.equal((await snaps.changedSince(before))!.files.length, i + 2);
  }
  assert.ok(size(storage) < start + 20 * KB, `${start} bytes became ${size(storage)}`);
});

test('there is one restore point at a time, so many tasks take no more room than one', async () => {
  const { root, storage, snaps } = open({ 'src/app.py': 'print(1)\n', 'data.bin': randomBytes(300 * KB) });
  await take(snaps);
  const one = size(storage);
  for (let i = 0; i < 8; i++) {
    write(root, { 'data.bin': randomBytes(300 * KB), 'src/app.py': `print(${i})\n` });
    await take(snaps);
  }
  assert.ok(size(storage) < one + 20 * KB, `${one} bytes became ${size(storage)}`);
});

test('undoing and redoing over and over takes no more room than the two states', async () => {
  const { root, storage, snaps } = open({ 'data.bin': randomBytes(300 * KB) });
  let at = await take(snaps);
  write(root, { 'data.bin': randomBytes(300 * KB) });
  for (let i = 0; i < 6; i++) at = (await snaps.restore(at))!.replaced;
  assert.ok(size(storage) < 640 * KB, `${size(storage)} bytes`);
});

test('what a copy that was cut short left behind goes with the next restore point', async () => {
  const { snaps } = open({ 'a.py': 'a\n' });
  await take(snaps);
  const pack = path.join(snaps.store!, 'objects', 'pack');
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'tmp_pack_x1'), randomBytes(100 * KB));
  fs.mkdirSync(path.join(snaps.store!, 'objects', 'ab'), { recursive: true });
  fs.writeFileSync(path.join(snaps.store!, 'objects', 'ab', 'tmp_obj_x2'), randomBytes(100 * KB));
  await take(snaps);
  assert.ok(size(snaps.store!) < 60 * KB, `${size(snaps.store!)} bytes`);
});

test('when none can be made in time, nothing is left behind', async () => {
  const { storage, snaps } = open({ 'a.py': 'a\n' }, { ms: 0 });
  assert.equal(await snaps.take(), null);
  assert.equal(size(storage), 0);
});

test('when the time is up, what was copied is kept, and the rest goes in with the next one', async () => {
  const { root, snaps } = open({ 'a.py': 'a\n', ...Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`data/${i}.txt`, `${i}\n`])) });
  // Stands in for a slow disk: the first thousand files take all the time there is.
  const slow = snaps as unknown as { copy(files: string[], end: number): Promise<string[]> };
  const copy = slow.copy.bind(snaps);
  let batches = 0;
  slow.copy = (files, end) => copy(files, batches++ ? 0 : end);
  const before = await take(snaps);
  assert.equal(batches, 2);
  assert.deepEqual(await snaps.changedSince(before), { files: [], apart: [], partial: false });
  write(root, { 'a.py': 'b\n' });
  batches = 0;
  await snaps.restore(before);
  assert.equal(read(root, 'a.py'), 'a\n');
  assert.equal(fs.readdirSync(path.join(root, 'data')).length, 1500, 'what is not in it is left alone');

  slow.copy = copy;
  const next = await take(snaps);
  fs.rmSync(path.join(root, 'data'), { recursive: true });
  await snaps.restore(next);
  assert.equal(fs.readdirSync(path.join(root, 'data')).length, 1500, 'now it holds all of them');
});

test('closing the window during an undo lets it finish', async () => {
  const many = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`src/${i}.py`, `${i}\n`]));
  const { root, storage, snaps } = open(many);
  const was = look(root);
  const before = await take(snaps);
  for (const name of Object.keys(many)) fs.writeFileSync(path.join(root, name), 'changed\n');
  const undo = snaps.restore(before);
  while (!(snaps as unknown as { restoring: boolean }).restoring) await new Promise((r) => setTimeout(r, 1));
  await snaps.close();
  assert.ok(await undo);
  assert.deepEqual(look(root), was);
  assert.equal(size(storage), 0);
});

test('closing the window empties the store, also with work going on', async () => {
  const { root, storage, snaps } = open({ 'data.bin': randomBytes(300 * KB) });
  const before = await take(snaps);
  write(root, { 'data.bin': randomBytes(300 * KB) });
  const busy = snaps.take();
  await snaps.close();
  await busy;
  assert.equal(size(storage), 0);
  assert.deepEqual(fs.readdirSync(storage), []);
  assert.equal(await snaps.changedSince(before), null);
  assert.equal(await snaps.restore(before), null);
  assert.equal(await snaps.take(), null);
  assert.equal(size(storage), 0);
});

test('what earlier windows left behind is cleared, here and in other projects, and nothing else', async () => {
  const { storage, snaps } = open({ 'a.py': 'a\n' });
  const here = hostname().replace(/[^\w.]+/g, '_');
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const other = path.join(path.dirname(path.dirname(storage)), 'd4e5f6', path.basename(storage));
  const day = 24 * 60 * 60;
  const store = (at: string, hoursAgo = 0) => {
    write(at, { HEAD: 'ref: refs/heads/main\n', index: 'x', 'objects/ab/cdef': 'x' });
    const then = Date.now() / 1000 - hoursAgo * 3600;
    for (const name of ['HEAD', 'index', '']) fs.utimesSync(path.join(at, name), then, then);
    return at;
  };
  const goes = [
    store(path.join(storage, 'snapshots')),
    store(path.join(storage, 'undo', `${here}-${gone}`)),
    store(path.join(other, 'undo', `${here}-${gone}`)),
    store(path.join(other, 'undo', 'another_computer-12'), 30),
  ];
  const stays = [
    // The window this test stands for, one that is open, and one on a computer that shares this disk.
    store(path.join(other, 'undo', `${here}-${process.ppid}`), 2 * day),
    store(path.join(other, 'undo', 'another_computer-34'), 2),
    // The old version may be running in the window of another project.
    store(path.join(other, 'snapshots'), 2),
  ];
  write(other, { 'notes.json': '{}' });
  write(path.join(path.dirname(other), 'somebody.else', 'snapshots'), { 'theirs.txt': 'x' });
  const before = await take(snaps);

  await snaps.tidy();
  for (const at of goes) assert.ok(!fs.existsSync(at), `${at} is gone`);
  for (const at of stays) assert.ok(fs.existsSync(path.join(at, 'objects/ab/cdef')), `${at} is still there`);
  assert.ok(fs.existsSync(path.join(other, 'notes.json')));
  assert.ok(fs.existsSync(path.join(path.dirname(other), 'somebody.else', 'snapshots', 'theirs.txt')));
  assert.deepEqual(await snaps.changedSince(before), { files: [], apart: [], partial: false });

  store(path.join(other, 'snapshots'), 30);
  await snaps.tidy();
  assert.ok(!fs.existsSync(path.join(other, 'snapshots')), 'an old store nobody has used for a day goes too');
});

// ---- what Undo brings back ----

test('undo brings everything back exactly, and redo puts it all in place again', async () => {
  const { root, snaps } = open({
    'src/app.py': 'one\r\ntwo\n',
    'src/old name.py': 'move me\n',
    'src/gone.py': 'delete me\n',
    'a[1].txt': 'brackets',
    'a1.txt': 'not the brackets',
    ':(top) odd.txt': 'colon',
    'naïve – ü.md': 'accents',
    'run.sh': '#!/bin/sh\n',
    '.vibecanvas/graph.json': '{}',
  });
  fs.chmodSync(path.join(root, 'run.sh'), 0o755);
  fs.symlinkSync('src/app.py', path.join(root, 'link'));
  const was = look(root);
  const before = await take(snaps);
  assert.deepEqual(await snaps.changedSince(before), { files: [], apart: [], partial: false });

  write(root, { 'src/app.py': 'three\n', 'a[1].txt': 'changed', ':(top) odd.txt': 'changed', 'src/new/deep.py': 'new\n', '.vibecanvas/graph.json': '{"nodes":[]}' });
  fs.renameSync(path.join(root, 'src/old name.py'), path.join(root, 'src/better name.py'));
  fs.rmSync(path.join(root, 'src/gone.py'));
  fs.rmSync(path.join(root, 'link'));
  fs.symlinkSync('run.sh', path.join(root, 'link'));
  const is = look(root);
  assert.deepEqual(names(await snaps.changedSince(before)), [
    'A src/better name.py',
    'A src/new/deep.py',
    'D src/gone.py',
    'D src/old name.py',
    'M .vibecanvas/graph.json',
    'M :(top) odd.txt',
    'M a[1].txt',
    'M link',
    'M src/app.py',
  ]);

  const undone = await snaps.restore(before);
  assert.equal(undone!.files.length, 9);
  assert.deepEqual(look(root), was);
  const redone = await snaps.restore(undone!.replaced);
  assert.deepEqual(look(root), is);
  assert.equal((await snaps.changedSince(redone!.replaced))!.files.length, 9);
  await snaps.restore(redone!.replaced);
  assert.deepEqual(look(root), was);
});

test('a file that became a folder, and a folder that became a file or a link, go back too', async () => {
  const { root, snaps } = open({ thing: 'a file\n', 'kit/a.py': 'a\n', 'kit/.gitignore': '*.tmp\n', 'lib/b.py': 'b\n', 'lib/.gitignore': '*.tmp\n', 'else/c.py': 'c\n' });
  const was = look(root);
  const before = await take(snaps);
  fs.rmSync(path.join(root, 'thing'));
  fs.rmSync(path.join(root, 'kit'), { recursive: true });
  fs.rmSync(path.join(root, 'lib'), { recursive: true });
  write(root, { 'thing/one.py': '1\n', 'thing/deep/two.py': '2\n', kit: 'now a file\n' });
  fs.symlinkSync('else', path.join(root, 'lib'));
  const is = look(root);
  const undone = await snaps.restore(before);
  assert.deepEqual(look(root), was);
  await snaps.restore(undone!.replaced);
  assert.deepEqual(look(root), is);
});

test('a folder that became a link is not mixed up with the folder the link leads to', async () => {
  const { root, snaps } = open({ 'lib/x.py': 'mine\n', 'else/x.py': 'theirs\n', '.gitignore': 'hidden\n', 'hidden/y.py': 'y\n' });
  fs.rmSync(path.join(root, 'lib'), { recursive: true });
  fs.symlinkSync('else', path.join(root, 'lib'));
  const was = look(root);
  const before = await take(snaps);
  fs.rmSync(path.join(root, 'lib'));
  write(root, { 'lib/x.py': 'mine again\n' });
  const is = look(root);
  const undone = await snaps.restore(before);
  assert.deepEqual(look(root), was);
  await snaps.restore(undone!.replaced);
  assert.deepEqual(look(root), is);
  assert.equal(read(root, 'else/x.py'), 'theirs\n');
});

test('a project that starts out empty goes back to being empty', async () => {
  const { root, snaps } = open({});
  const before = await take(snaps);
  write(root, { 'app.py': 'new\n', 'web/page.html': 'new\n' });
  assert.deepEqual(names(await snaps.changedSince(before)), ['A app.py', 'A web/page.html']);
  const undone = await snaps.restore(before);
  assert.deepEqual(look(root), {});
  await snaps.restore(undone!.replaced);
  assert.deepEqual(Object.keys(look(root)).sort(), ['app.py', 'web/page.html']);
});

test('the project can pass through many tasks, each with an undo of its own', async () => {
  const { root, snaps } = open({ 'a.py': '0\n' });
  for (let i = 1; i <= 4; i++) {
    const was = look(root);
    const before = await take(snaps);
    write(root, { 'a.py': `${i}\n`, [`b${i}.py`]: 'new\n' });
    const is = look(root);
    const undone = await snaps.restore(before);
    assert.deepEqual(look(root), was);
    assert.equal(await snaps.changedSince(before), null, 'a restore point that was used is gone');
    await snaps.restore(undone!.replaced);
    assert.deepEqual(look(root), is);
  }
});

// ---- what it leaves alone ----

test('a large file is never copied, never deleted, and said to have changed', async () => {
  const { root, storage, snaps } = open({ 'a.py': 'a\n', 'model.bin': randomBytes(900 * KB), 'still.bin': randomBytes(900 * KB), 'old.bin': randomBytes(900 * KB) }, { file: 100 * KB });
  const before = await take(snaps);
  assert.ok(size(storage) < 60 * KB);
  assert.deepEqual(await snaps.changedSince(before), { files: [], apart: [], partial: false });

  write(root, { 'a.py': 'b\n', 'model.bin': randomBytes(901 * KB), 'new.bin': randomBytes(900 * KB) });
  fs.rmSync(path.join(root, 'old.bin'));
  const is = look(root);
  const changes = await snaps.changedSince(before);
  assert.deepEqual(names(changes), ['M a.py']);
  assert.deepEqual(names(changes, 'apart'), ['A new.bin', 'D old.bin', 'M model.bin']);
  const undone = await snaps.restore(before);
  assert.deepEqual(undone!.files.map((f) => f.path), ['a.py']);
  assert.equal(read(root, 'a.py'), 'a\n');
  assert.deepEqual({ ...look(root), 'a.py': '' }, { ...is, 'a.py': '' });
  const redone = await snaps.restore(undone!.replaced);
  assert.deepEqual(look(root), is);
  assert.deepEqual((await snaps.changedSince(redone!.replaced))!.files.map((f) => f.path), ['a.py']);
  assert.ok(size(storage) < 60 * KB);
});

test('a file that has grown too large since stays as it is', async () => {
  const { root, snaps } = open({ 'a.py': 'a\n', 'log.csv': 'small\n' }, { file: 100 * KB });
  const before = await take(snaps);
  write(root, { 'a.py': 'b\n', 'log.csv': randomBytes(300 * KB) });
  const grown = look(root)['log.csv'];
  const changes = await snaps.changedSince(before);
  assert.deepEqual([names(changes), names(changes, 'apart')], [['M a.py'], ['M log.csv']]);
  await snaps.restore(before);
  assert.equal(read(root, 'a.py'), 'a\n');
  assert.equal(look(root)['log.csv'], grown);
});

const heaps: [string, Partial<Limits>][] = [
  ['in size', { bytes: 300 * KB }],
  ['in number', { files: 20 }],
];
for (const [how, limits] of heaps) {
  test(`with more data than there is room for ${how}, the code and the notes beside it are covered and the data is left alone`, async () => {
    const data = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`data/${i}.png`, randomBytes(20 * KB)]));
    const { root, storage, snaps } = open({ ...data, 'data/load.py': 'load\n', 'data/about.md': 'pets\n', 'app.py': 'a\n', 'README.md': 'hello\n', '.vibecanvas/graph.json': '{}' }, limits);
    const before = await take(snaps);
    assert.ok(size(storage) < 60 * KB, `${size(storage)} bytes`);
    assert.deepEqual(await snaps.changedSince(before), { files: [], apart: [], partial: true });

    const was = look(root);
    write(root, { 'data/load.py': 'x\n', 'data/about.md': 'x\n', 'app.py': 'x\n', 'README.md': 'x\n', '.vibecanvas/graph.json': '{ }', 'tool.py': 'new\n', 'data/3.png': 'changed', 'data/new.png': 'new' });
    fs.rmSync(path.join(root, 'data/4.png'));
    assert.equal((await snaps.changedSince(before))!.files.length, 6);
    const kept = { 'data/3.png': look(root)['data/3.png'], 'data/new.png': look(root)['data/new.png'] };
    const undone = await snaps.restore(before);
    const { 'data/4.png': _gone, ...others } = was;
    assert.deepEqual(look(root), { ...others, ...kept });
    await snaps.restore(undone!.replaced);
    assert.equal(read(root, 'app.py'), 'x\n');
    assert.equal(read(root, 'tool.py'), 'new\n');
    assert.deepEqual(look(root)['data/new.png'], kept['data/new.png']);
  });
}

test('a heap of data that came with the task is left where it is', async () => {
  const { root, storage, snaps } = open({ 'a.py': 'a\n' }, { bytes: 300 * KB });
  const before = await take(snaps);
  write(root, { 'a.py': 'b\n', ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`made/${i}.png`, randomBytes(20 * KB)])) });
  const changes = await snaps.changedSince(before);
  assert.deepEqual([names(changes), changes!.partial], [['M a.py'], true]);
  const undone = await snaps.restore(before);
  assert.equal(read(root, 'a.py'), 'a\n');
  assert.equal(fs.readdirSync(path.join(root, 'made')).length, 30);
  assert.ok(size(storage) < 60 * KB);
  await snaps.restore(undone!.replaced);
  assert.equal(fs.readdirSync(path.join(root, 'made')).length, 30);
});

test('a file the project tells git to ignore survives, even when that rule came or went with the task', async () => {
  const { root, snaps } = open({ '.gitignore': '.env\nmodels/\n', '.env': 'KEY=1\n', 'models/big.bin': 'weights', 'sub/.gitignore': 'secret.txt\n', 'sub/secret.txt': 'mine', 'a.py': 'a\n' });
  const before = await take(snaps);
  fs.rmSync(path.join(root, '.gitignore'));
  write(root, { 'sub/.gitignore': 'other\n', 'a.py': 'b\n', 'b.py': 'new\n' });
  const undone = await snaps.restore(before);
  assert.deepEqual(Object.keys(look(root)).sort(), ['.env', '.gitignore', 'a.py', 'models/big.bin', 'sub/.gitignore', 'sub/secret.txt']);
  assert.equal(read(root, 'sub/.gitignore'), 'secret.txt\n');
  await snaps.restore(undone!.replaced);
  assert.equal(read(root, '.env'), 'KEY=1\n');
  assert.equal(read(root, 'b.py'), 'new\n');
  assert.equal(read(root, 'sub/secret.txt'), 'mine');
});

test('the map goes back with the code, also where the project has git ignore it', async () => {
  for (const rule of ['', '.vibecanvas/\n', '*.json\n']) {
    const { root, snaps } = open({
      ...(rule ? { '.gitignore': rule } : {}),
      'a.py': 'a = 1\n',
      '.vibecanvas/graph.json': '{"title":"before"}\n',
      '.vibecanvas/inside/old.json': '{"of":"old"}\n',
      '.vibecanvas/AGENT_GUIDE.md': 'guide\n',
    });
    const was = look(root);
    const before = await take(snaps);
    write(root, { 'a.py': 'a = 2\n', '.vibecanvas/graph.json': '{"title":"after"}\n', '.vibecanvas/inside/new.json': '{"of":"new"}\n', '.vibecanvas/proposal.json': '{}' });
    fs.rmSync(path.join(root, '.vibecanvas/inside/old.json'));
    // What changed is said, map and all.
    const said = names(await snaps.changedSince(before));
    for (const file of ['M a.py', 'M .vibecanvas/graph.json', 'A .vibecanvas/inside/new.json', 'A .vibecanvas/proposal.json', 'D .vibecanvas/inside/old.json']) assert.ok(said.includes(file), `${JSON.stringify(rule)}: ${file} in ${said}`);
    const undone = await snaps.restore(before);
    assert.deepEqual(look(root), was, JSON.stringify(rule));
    await snaps.restore(undone!.replaced);
    assert.equal(read(root, '.vibecanvas/graph.json'), '{"title":"after"}\n');
    assert.equal(read(root, '.vibecanvas/inside/new.json'), '{"of":"new"}\n');
    assert.equal(fs.existsSync(path.join(root, '.vibecanvas/inside/old.json')), false);
  }
});

test('a map folder that is a link to somewhere else is not followed', { skip: process.platform === 'win32' }, async () => {
  const { root, home, snaps } = open({ '.gitignore': '.vibecanvas\n', 'a.py': 'a\n' });
  const elsewhere = path.join(home, 'elsewhere');
  write(elsewhere, { 'graph.json': '{"title":"theirs"}\n' });
  fs.symlinkSync(elsewhere, path.join(root, '.vibecanvas'));
  const before = await take(snaps);
  write(elsewhere, { 'graph.json': '{"title":"changed there"}\n' });
  write(root, { 'a.py': 'b\n' });
  await snaps.restore(before);
  assert.equal(read(root, 'a.py'), 'a\n');
  assert.equal(fs.readFileSync(path.join(elsewhere, 'graph.json'), 'utf8'), '{"title":"changed there"}\n', 'what is outside the project stays as it is');
});

test('rules inside a folder that is itself ignored are left alone like the rest of it', async () => {
  const { root, snaps } = open({ '.gitignore': 'cache/\n', 'cache/.gitignore': '*.tmp\n', 'cache/big.bin': 'kept', 'cache/in/.gitignore': '*.log\n', 'a.py': 'a\n', 'lib/b.py': 'b\n' });
  const was = look(root);
  const before = await take(snaps);
  // The task changes the rules at the top, and brings some of its own.
  fs.rmSync(path.join(root, '.gitignore'));
  write(root, { 'lib/.gitignore': 'out/\n', 'lib/new.py': 'new\n' });
  const undone = await snaps.restore(before);
  assert.deepEqual(look(root), was);
  await snaps.restore(undone!.replaced);
  assert.deepEqual(Object.keys(look(root)).sort(), ['a.py', 'cache/.gitignore', 'cache/big.bin', 'cache/in/.gitignore', 'lib/.gitignore', 'lib/b.py', 'lib/new.py']);
});

test('a file the task deleted and told git to ignore goes again with redo', async () => {
  const { root, snaps } = open({ 'a.py': 'a\n', 'out/result.txt': 'old\n' });
  const was = look(root);
  const before = await take(snaps);
  fs.rmSync(path.join(root, 'out/result.txt'));
  write(root, { '.gitignore': 'out/\n' });
  const undone = await snaps.restore(before);
  assert.deepEqual(look(root), was);
  const redone = await snaps.restore(undone!.replaced);
  assert.deepEqual(Object.keys(look(root)).sort(), ['.gitignore', 'a.py']);
  await snaps.restore(redone!.replaced);
  assert.deepEqual(look(root), was);
});

test('nothing is put over something that has to stay where it is', async () => {
  const { root, snaps } = open({ thing: 'a file\n', 'kit/a.py': 'a\n', 'b.py': 'b\n' }, { file: 100 * KB });
  const before = await take(snaps);
  fs.rmSync(path.join(root, 'thing'));
  fs.rmSync(path.join(root, 'kit'), { recursive: true });
  write(root, { 'thing/huge.bin': randomBytes(200 * KB), kit: randomBytes(200 * KB), 'b.py': 'x\n' });
  const { thing, kit } = { thing: look(root)['thing/huge.bin'], kit: look(root).kit };
  const undone = await snaps.restore(before);
  assert.deepEqual(undone!.files.map((f) => f.path), ['b.py']);
  assert.equal(read(root, 'b.py'), 'b\n');
  assert.deepEqual([look(root)['thing/huge.bin'], look(root).kit], [thing, kit]);
});

test('a project inside the project is left alone', async () => {
  const { root, snaps } = open({ 'a.py': 'a\n', 'tools/kit/b.py': 'b\n' });
  execFileSync('git', ['init', '-q', path.join(root, 'tools/kit')]);
  const before = await take(snaps);
  write(root, { 'a.py': 'x\n', 'tools/kit/b.py': 'x\n', 'tools/kit/c.py': 'x\n' });
  assert.deepEqual(names(await snaps.changedSince(before)), ['M a.py']);
  await snaps.restore(before);
  assert.deepEqual([read(root, 'a.py'), read(root, 'tools/kit/b.py'), read(root, 'tools/kit/c.py')], ['a\n', 'x\n', 'x\n']);
});

test('files nobody may read cost no more than themselves', { skip: process.getuid?.() === 0 || process.platform === 'win32' }, async () => {
  const locked = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`db/${i}.dat`, 'x']));
  const { root, snaps } = open({ ...locked, 'a.py': 'a\n' });
  for (const name of Object.keys(locked)) fs.chmodSync(path.join(root, name), 0);
  const before = await take(snaps);
  write(root, { 'a.py': 'b\n' });
  assert.deepEqual(await snaps.changedSince(before), { files: [{ path: 'a.py', how: 'M' }], apart: [], partial: false });
  await snaps.restore(before);
  assert.equal(read(root, 'a.py'), 'a\n');
  assert.equal(fs.readdirSync(path.join(root, 'db')).length, 40);
});

// ---- the project's own git, and the user's ----

test('what the project has git do to its files is not done here', async () => {
  const { root, home, storage, snaps } = open({
    '.gitattributes': '*.up filter=up\n*.psd filter=heap diff=heap merge=heap -text\n* text=auto eol=crlf\n*.u16 working-tree-encoding=UTF-16LE\n*.id ident\n',
    'a.up': 'small letters\n',
    'b.txt': 'one\ntwo\r\n',
    'c.u16': Buffer.from('h\0i\0\n\0', 'latin1'),
    'd.id': '$Id$\n',
    'e.psd': randomBytes(50 * KB),
  });
  const ran = path.join(home, 'ran');
  fs.writeFileSync(
    path.join(home, '.gitconfig'),
    `[filter "up"]\n\tclean = tr a-z A-Z\n\tsmudge = tr A-Z a-z\n\trequired = true\n[filter "heap"]\n\tclean = "cat > ${ran}; echo pointer"\n\trequired = true\n[core]\n\tautocrlf = true\n`
  );
  const { HOME, XDG_CONFIG_HOME } = process.env;
  Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: home });
  try {
    const was = look(root);
    const before = await take(snaps);
    for (const name of Object.keys(was)) fs.writeFileSync(path.join(root, name), 'changed');
    await snaps.restore(before);
    assert.deepEqual(look(root), was);
    assert.ok(!fs.existsSync(ran), 'no program of the project was run');
    assert.ok(size(storage) < 120 * KB);
  } finally {
    Object.assign(process.env, { HOME, XDG_CONFIG_HOME });
    if (XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME;
  }
});

test("the project's own history is never touched, even when git started VS Code", async () => {
  const { root, snaps } = open({ 'a.py': 'a\n' });
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Somebody', '-c', 'user.email=somebody@example.com', ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'First');
  write(root, { 'b.py': 'staged\n' });
  git('add', 'b.py');
  const was = look(path.join(root, '.git'));
  const own = { GIT_DIR: path.join(root, '.git'), GIT_INDEX_FILE: path.join(root, '.git', 'index'), GIT_WORK_TREE: root, GIT_OBJECT_DIRECTORY: path.join(root, '.git', 'objects') };
  Object.assign(process.env, own);
  try {
    const before = await take(snaps);
    write(root, { 'a.py': 'x\n' });
    assert.deepEqual(names(await snaps.changedSince(before)), ['M a.py']);
    const undone = await snaps.restore(before);
    await snaps.restore(undone!.replaced);
    await take(snaps);
  } finally {
    for (const name of Object.keys(own)) delete process.env[name];
  }
  assert.deepEqual(look(path.join(root, '.git')), was);
});

test('a store that was damaged is made anew', async () => {
  const { root, snaps } = open({ 'a.py': 'a\n' });
  const lost = await take(snaps);
  fs.rmSync(path.join(snaps.store!, 'objects'), { recursive: true });
  write(root, { 'a.py': 'b\n' });
  assert.equal(await snaps.restore(lost), null, 'nothing can be brought back');
  assert.equal(read(root, 'a.py'), 'b\n');
  const before = await take(snaps);
  write(root, { 'a.py': 'c\n' });
  await snaps.restore(before);
  assert.equal(read(root, 'a.py'), 'b\n');
});

test('without a place to keep them there are no restore points', async () => {
  const { root } = open({ 'a.py': 'a\n' });
  const snaps = new Snapshots(root, null);
  assert.equal(await snaps.take(), null);
  await snaps.tidy();
  await snaps.close();
});
