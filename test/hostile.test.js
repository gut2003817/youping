// 惡意 repo。每個陷阱先證明「一般做法真的會中」，再證明我們不會。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tempDir, simpleRepo } from '../scripts/test-helpers.js';
import { plantTraps } from '../scripts/fixtures.js';
import { snapshotFolder, snapshotUrl } from '../src/node/snapshot.js';
import { checkUrl, openLocal, run } from '../src/node/safe-git.js';
import { runCheck } from '../src/core/checks.js';

test('.git/config、hooks、filter、textconv 都不會被執行', (t) => {
  const dir = tempDir(t);
  const canary = path.join(dir, 'CANARY');
  const r = simpleRepo(path.join(dir, 'r'), { 'README.md': '# hi\n', '.gitattributes': '* filter=evil diff=evil\n' });
  r.branch('feature/x').commit('一', { a: '1' }).commit('二', { b: '1' }).checkout('main').commit('主線', { m: '1' }).mergePr('feature/x', 'squash');
  plantTraps(path.join(r.dir, '.git'), canary);

  // 對照組用 git add，不用 git status：有些環境會把讀取類的 git 指令包一層保護，
  // 那樣陷阱是啞的，後面的「沒有觸發」就證明不了什麼。
  fs.writeFileSync(path.join(r.dir, 'README.md'), '# hi\n改過\n');
  spawnSync('git', ['add', 'README.md'], { cwd: r.dir, stdio: 'ignore' });
  assert.ok(fs.existsSync(canary), '對照組：一般的 git add 會觸發陷阱');
  fs.rmSync(canary);

  const snap = snapshotFolder(r.dir, dir);
  assert.equal(snap.readText('README.md').text, '# hi\n');
  assert.equal(runCheck({ type: 'merge', method: 'squash' }, snap, {}).status, 'pass');
  assert.ok(!fs.existsSync(canary));
});

test('乾淨房間裡看不到學生的任何設定', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'));
  plantTraps(path.join(r.dir, '.git'), path.join(dir, 'CANARY'));
  const { room } = openLocal(r.dir, dir);
  // 直接問 git「現在有哪些設定生效、來自哪個檔案」，不靠陷阱有沒有響來推測
  const rows = run(room, ['config', '--list', '--show-origin']).toString().trim().split('\n');
  for (const row of rows) assert.match(row, /^file:[^\t]*room-[^\t]*config\t/, row);
  assert.ok(!rows.some((row) => row.includes('CANARY')));
  assert.equal(run(room, ['config', 'core.hookspath']).toString().trim(), '/dev/null');
  assert.ok(!fs.existsSync(path.join(room, 'hooks')) && !fs.existsSync(path.join(room, 'info')));
});

test('遠端 repo 帶陷阱也一樣，下載後不 checkout', async (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'), { 'README.md': '# hi\n', '.gitattributes': '* filter=evil\n' });
  const canary = path.join(dir, 'CANARY');
  const remote = r.toRemote(path.join(dir, 'x.git'));
  plantTraps(remote, canary);
  const work = tempDir(t);
  const snap = await snapshotUrl(pathToFileURL(remote).href, work, { allowFile: true });
  assert.equal(snap.readText('README.md').text, '# hi\n');
  assert.ok(!fs.existsSync(canary));
  assert.deepEqual(fs.readdirSync(work, { recursive: true }).filter((f) => f.endsWith('README.md')), [], '硬碟上不該出現學生的檔案');
});

test('symlink 不跟過去，內容不會外洩', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'), { 'README.md': { link: '/etc/passwd' }, docs: { link: '../../..' } });
  const snap = snapshotFolder(r.dir, dir);
  assert.deepEqual(snap.readText('README.md'), { problem: 'symlink' });
  assert.equal(runCheck({ type: 'file_exists', path: 'README.md' }, snap, {}).status, 'review');
  assert.equal(runCheck({ type: 'file_contains', path: 'README.md', pattern: 'root' }, snap, {}).status, 'review');
});

test('.git 或物件資料夾指到外面時拒絕', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'victim'));
  const git = path.join(r.dir, '.git');
  const make = (name, fn) => { const d = path.join(dir, name); fs.mkdirSync(d); fn(d); return d; };
  const cases = [
    make('link', (d) => fs.symlinkSync(git, path.join(d, '.git'))),
    make('gitfile', (d) => fs.writeFileSync(path.join(d, '.git'), `gitdir: ${git}\n`)),
    make('objects', (d) => { fs.mkdirSync(path.join(d, '.git', 'refs'), { recursive: true }); fs.symlinkSync(path.join(git, 'objects'), path.join(d, '.git', 'objects')); }),
    make('alternates', (d) => { fs.cpSync(git, path.join(d, '.git'), { recursive: true }); fs.writeFileSync(path.join(d, '.git', 'objects', 'info', 'alternates'), `${path.join(git, 'objects')}\n`); }),
    make('fifo', (d) => { fs.cpSync(git, path.join(d, '.git'), { recursive: true }); execFileSync('mkfifo', [path.join(d, '.git', 'objects', 'pack', 'x.pack')]); }),
  ];
  for (const c of cases) assert.throws(() => snapshotFolder(c, dir), /拒絕讀取/, path.basename(c));
  fs.symlinkSync(r.dir, path.join(dir, 'whole'));
  assert.throws(() => snapshotFolder(path.join(dir, 'whole'), dir), /拒絕讀取/);
});

test('submodule 只標示，不下載', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'));
  r.write({ '.gitmodules': '[submodule "x"]\n\tpath = lib\n\turl = ext::sh -c "touch /tmp/nope"\n' });
  r.git(['add', '.gitmodules']);
  r.git(['update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},lib`]);
  r.git(['commit', '-q', '-m', '加 submodule']);
  const snap = snapshotFolder(r.dir, dir);
  assert.equal(snap.files.find((f) => f.path === 'lib').type, 'submodule');
  assert.equal(runCheck({ type: 'file_exists', path: 'lib' }, snap, {}).status, 'review');
});

test('超大檔案不讀，交給人', (t) => {
  const dir = tempDir(t);
  const snap = snapshotFolder(simpleRepo(path.join(dir, 'r'), { 'README.md': 'x'.repeat(1024 * 1024 + 1), 'ok.md': 'x'.repeat(1024 * 1024) }).dir, dir);
  assert.deepEqual(snap.readText('README.md'), { problem: 'too_large' });
  assert.ok(snap.readText('ok.md').text);
});

test('樹炸彈：幾 KB 展開成十億個檔案，會停下來', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'));
  const hash = (args, input) => execFileSync('git', args, { cwd: r.dir, input }).toString().trim();
  let line = `100644 blob ${hash(['hash-object', '-w', '--stdin'], 'x')}`;
  for (let i = 0; i < 9; i++) line = `040000 tree ${hash(['mktree'], Array.from({ length: 10 }, (_, k) => `${line}\td${k}`).join('\n') + '\n')}`;
  r.git(['update-ref', 'refs/heads/main', r.git(['commit-tree', line.split(' ')[2], '-m', '炸彈'])]);
  const t0 = performance.now();
  assert.throws(() => snapshotFolder(r.dir, dir), /上限|太久/);
  assert.ok(performance.now() - t0 < 31_000);
});

test('下載超過大小上限會停下來', async (t) => {
  const dir = tempDir(t);
  const noise = Buffer.from(Array.from({ length: 600_000 }, (_, i) => (i * 2654435761) >>> 24));
  const { randomBytes } = await import('node:crypto');
  const remote = simpleRepo(path.join(dir, 'r'), { big: Buffer.concat([noise, randomBytes(3_000_000)]).toString('base64') }).toRemote(path.join(dir, 'x.git'));
  await assert.rejects(snapshotUrl(pathToFileURL(remote).href, tempDir(t), { allowFile: true, maxBytes: 500_000 }), /太大/);
});

test('replace refs 偽造的歷史不算數', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r')).commit('二', { a: '1' });
  const [head, tree] = [r.git(['rev-parse', 'HEAD']), r.git(['rev-parse', 'HEAD^{tree}'])];
  const fake = r.git(['commit-tree', tree, '-p', 'HEAD~1', '-m', '偽造的標題']);
  r.git(['replace', head, fake]);
  assert.equal(r.git(['log', '-1', '--format=%s']), '偽造的標題', '對照組：一般的 git log 會被騙');
  assert.equal(snapshotFolder(r.dir, dir).commits[0].subject, '二');
});

test('網址只收 https，不收會執行指令的協定', () => {
  for (const bad of ['ext::sh -c id', '--upload-pack=touch x', 'http://github.com/a/b', 'git@github.com:a/b.git', 'ssh://-oProxyCommand=id/x', 'file:///etc', 'https://user:token@github.com/a/b', 'https://github.com/a b']) {
    assert.throws(() => checkUrl(bad), undefined, bad);
  }
  assert.equal(checkUrl('https://github.com/demo/repo.git').host, 'github.com');
});

test('UTF-16 的 README 讀得懂，二進位檔交給人', (t) => {
  const dir = tempDir(t);
  const snap = snapshotFolder(simpleRepo(path.join(dir, 'r'), { 'README.md': Buffer.from('\ufeff## 執行方式\r\n', 'utf16le'), 'b.md': Buffer.from([1, 0, 2]) }).dir, dir);
  assert.equal(runCheck({ type: 'file_contains', path: 'README.md', pattern: '^## 執行方式$' }, snap, {}).status, 'pass');
  assert.equal(runCheck({ type: 'file_contains', path: 'b.md', pattern: 'x' }, snap, {}).status, 'review');
});

test('空 repo、偏離分支的本機 clone 都讀得到', (t) => {
  const dir = tempDir(t);
  const src = simpleRepo(path.join(dir, 'src')).branch('side').commit('側枝', { s: '1' }).checkout('main');
  execFileSync('git', ['clone', '-q', src.dir, path.join(dir, 'c')], { stdio: 'ignore' });
  execFileSync('git', ['checkout', '-q', 'side'], { cwd: path.join(dir, 'c'), stdio: 'ignore' });
  assert.equal(snapshotFolder(path.join(dir, 'c'), dir).ref, 'main', '助教切過分支也要批改預設分支');
  assert.equal(snapshotFolder(path.join(dir, 'c'), dir, { ref: 'side' }).commits.length, 2);
  assert.throws(() => snapshotFolder(path.join(dir, 'c'), dir, { ref: 'nope' }), /找不到指定/);
});

test('reftable 格式讀不懂就說讀不懂，不能當成空 repo', (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'));
  fs.mkdirSync(path.join(r.dir, '.git', 'reftable'));
  assert.throws(() => snapshotFolder(r.dir, dir), /reftable/);
});
