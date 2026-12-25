// 獨立審查時補的案例：都是「程式很有把握，但其實錯了」或「可能執行到學生程式」的情況。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tempDir, simpleRepo } from '../scripts/test-helpers.js';
import { RepoBuilder, GITHUB } from '../scripts/repo-builder.js';
import { plantTraps } from '../scripts/fixtures.js';
import { snapshotFolder, snapshotUrl } from '../src/node/snapshot.js';
import { parseWorkflow } from '../src/yaml.js';
import { runCheck } from '../src/core/checks.js';
import { validateRubric } from '../src/core/rubric.js';
import { makeOverride, finalView } from '../src/core/grade.js';
import { safeCell } from '../src/core/table.js';
import { grade, override, finalize, loadAssignment } from '../src/node/commands.js';

const repoAt = (t) => path.join(tempDir(t), 'r');
const snapOf = (t, r) => snapshotFolder(r.dir ?? r, tempDir(t));
const check = (t, r, c, ctx = {}) => runCheck(c, snapOf(t, r), ctx);
const merge = (t, r, method, extra = {}) => check(t, r, { type: 'merge', method, ...extra }).status;
const WF = (on, step = 'npm test', extra = '') => `${on}\njobs:\n  t:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: ${step}\n`;
const ci = (t, text, want = { on: 'push', run: 'npm test' }) => check(t, simpleRepo(repoAt(t), { '.github/workflows/ci.yml': text }), { type: 'workflow', ...want });

test('空 repo 不通過；有物件卻沒有任何分支是 clone 壞掉，交給人', (t) => {
  assert.equal(check(t, new RepoBuilder(repoAt(t), '甲'), { type: 'commits', min: 1 }).status, 'fail');
  const r = simpleRepo(repoAt(t));
  fs.rmSync(path.join(r.dir, '.git', 'refs', 'heads', 'main'));
  assert.throws(() => snapOf(t, r), /沒有任何分支/);
});

test('只有一個 commit、預設分支叫 master', (t) => {
  const r = simpleRepo(repoAt(t));
  r.git(['branch', '-m', 'main', 'master']);
  const s = snapOf(t, r);
  assert.deepEqual([s.ref, s.commits.length], ['master', 1]);
  for (const method of ['merge', 'squash', 'rebase']) assert.equal(runCheck({ type: 'merge', method }, s, {}).status, 'fail', method);
});

test('git merge origin/feature、git pull origin feature 都是真的合併，不是同步', (t) => {
  for (const [msg, want] of [
    ["Merge remote-tracking branch 'origin/feature/x'", 'pass'], ["Merge branch 'feature/x' of https://example.invalid/r", 'pass'],
    ["Merge remote-tracking branch 'origin/main'", 'fail'], ["Merge branch 'main' into feature/x", 'fail'], ["Merge branch 'dev' of https://example.invalid/r into dev", 'fail'],
  ]) {
    const r = simpleRepo(repoAt(t)).branch('feature/x').commit('一', { a: '1' }).checkout('main');
    r.git(['merge', '-q', '--no-ff', '-m', msg, 'feature/x']);
    assert.equal(merge(t, r, 'merge'), want, msg);
  }
});

test('預設分支叫 develop 時，拉自己的 develop 是同步', (t) => {
  const r = simpleRepo(repoAt(t));
  r.git(['branch', '-m', 'main', 'develop']);
  r.branch('tmp', 'develop').commit('一', { a: '1' }).checkout('develop');
  r.git(['merge', '-q', '--no-ff', '-m', "Merge branch 'develop' of https://example.invalid/r", 'tmp']);
  assert.equal(merge(t, r, 'merge'), 'fail');
});

test('rebase 合併的分支若淨改動等於其中一個 commit，不能說成 squash', (t) => {
  const make = (last) => {
    const r = simpleRepo(repoAt(t), { 'a.txt': '1\n' }).branch('feature/x').commit('一', { 'b.txt': 'b\n' });
    last(r);
    return r.checkout('main').commit('主線', { 'm.txt': 'm\n' }).mergePr('feature/x', 'rebase', { record: false });
  };
  const undone = make((r) => r.commit('改壞', { 'a.txt': '2\n' }).commit('改回來', { 'a.txt': '1\n' }));
  assert.deepEqual([merge(t, undone, 'squash') === 'pass', merge(t, undone, 'rebase')], [false, 'pass']);
  const empty = make((r) => r.commit('空的', {}));
  assert.notEqual(merge(t, empty, 'squash'), 'pass');
});

test('GitHub squash 格式的標題、作者是 GitHub，但其實是直接推的', (t) => {
  const r = simpleRepo(repoAt(t));
  r.write({ a: '1' }); r.git(['add', '-A']);
  r.git(['commit', '-q', '-m', '加上功能 (#7)'], { committer: GITHUB });
  assert.equal(merge(t, r, 'squash'), 'review');
  assert.equal(check(t, r, { type: 'pull_request' }).status, 'review');
});

test('提交者信箱可以自己設成 noreply@github.com，本機資料夾不能當 PR 的證明', (t) => {
  const r = simpleRepo(repoAt(t)).branch('feature/x').commit('一', { a: '1' });
  r.mergePr('feature/x', 'merge', { record: false });
  assert.equal(check(t, r, { type: 'pull_request' }).status, 'review');
});

test('不同的二進位檔、不同名稱的空檔，不能算同一個改動', (t) => {
  for (const [x, y] of [[{ 'i.bin': Buffer.from([0, 1]) }, { 'i.bin': Buffer.from([0, 2]) }], [{ e1: '' }, { e2: '' }]]) {
    const r = simpleRepo(repoAt(t)).branch('feature/x').commit('一', { 'z.txt': 'z\n' }).commit('二', x).checkout('main');
    r.commit('不相干', { 'z.txt': 'z\n', ...y });
    assert.notEqual(merge(t, r, 'squash'), 'pass');
  }
});

test('真的 repo：期限最後一秒與下一秒、不同時區、作者時間與提交時間不同', (t) => {
  const rubric = validateRubric({ id: 'a', title: 'a', deadline: { due: '2026-10-08 23:59', timezone: 'Asia/Taipei' }, rules: [{ id: 'r', title: 'r', points: 1, feedback: 'f', check: { type: 'deadline' } }] });
  const at = (authored, committed, zone) => {
    const r = new RepoBuilder(repoAt(t), '甲'); r.zone = zone;
    r.commit('x', { a: '1' }, { authoredAt: Date.parse(authored), committedAt: Date.parse(committed) });
    return check(t, r, { type: 'deadline' }, { rubric }).status;
  };
  for (const zone of ['+0800', '+0000', '-0700', '+1400']) {
    assert.equal(at('2026-10-08T15:59:59Z', '2026-10-08T15:59:59Z', zone), 'pass', zone);
    assert.equal(at('2026-10-08T16:00:00Z', '2026-10-08T16:00:00Z', zone), 'fail', zone);
    assert.equal(at('2026-10-08T15:59:59Z', '2026-10-08T16:00:00Z', zone), 'review', zone);
  }
});

test('檔名含空白、中文、換行、引號', (t) => {
  const names = ['有 空白.md', '說明.md', '換\n行.md', '"引號".md', '-n.md'];
  const s = snapOf(t, simpleRepo(repoAt(t), Object.fromEntries(names.map((n) => [n, `${n.length}號\n`]))));
  assert.deepEqual(s.files.map((f) => f.path).sort(), [...names].sort());
  for (const n of names) assert.equal(s.readText(n).text, `${n.length}號\n`);
});

test('workflow 的 on 各種寫法，含 YAML 1.1 會把 on 變成 true', (t) => {
  for (const on of ['on: push', 'on: [push]', '"on": push', "'on': [push]", 'on:\n  push:', 'on:\n  - push', '%YAML 1.1\n---\non: push']) assert.equal(ci(t, WF(on)).status, 'pass', on);
  assert.equal(ci(t, 'on: push\nx: &s\n  - run: npm test\njobs:\n  t:\n    steps: *s\n').status, 'pass', 'anchor');
  for (const bad of ['on: push\njobs: *nope\n', 'on: push\non: pull_request\njobs: {}\n', 'on: push\n\tjobs: x\n']) assert.equal(ci(t, bad).status, 'review', bad);
});

test('workflow 寫了但不會跑：停用、註解、分支不存在', (t) => {
  assert.equal(ci(t, WF('on: push', 'npm test', '    if: false\n')).status, 'fail', 'job 停用');
  assert.equal(ci(t, 'on: push\njobs:\n  t:\n    steps:\n      - if: ${{ false }}\n        run: npm test\n').status, 'fail', '步驟停用');
  assert.equal(ci(t, WF('on: push', 'npm ci # npm test')).status, 'fail', '行尾註解');
  assert.equal(ci(t, WF('on: push', "echo '#' && npm test")).status, 'pass', '引號裡的 # 不是註解');
  assert.equal(ci(t, WF('on:\n  push:\n    branches: [master]')).status, 'review', 'repo 只有 main');
  assert.equal(ci(t, WF('on:\n  push:\n    tags: ["v*"]')).status, 'review', '只在標籤觸發');
  for (const b of ['[main]', '["**"]', 'main', '[master, "ma*"]']) assert.equal(ci(t, WF(`on:\n  push:\n    branches: ${b}`)).status, 'pass', b);
});

test('workflow 把測試放在別的檔案時，不能說沒做；action 名稱不分大小寫', (t) => {
  assert.equal(ci(t, 'on: push\njobs:\n  t:\n    uses: ./.github/workflows/test.yml\n').status, 'review');
  assert.equal(ci(t, 'on: push\njobs:\n  t:\n    steps:\n      - uses: ./.github/actions/test\n').status, 'review');
  assert.equal(ci(t, 'on: push\njobs:\n  t:\n    steps:\n      - uses: Actions/Checkout@v4\n', { uses: 'actions/checkout' }).status, 'pass');
});

test('Big5 編碼的 README 讀不懂，不能說沒寫', (t) => {
  const big5 = Buffer.concat([Buffer.from('## '), Buffer.from([0xb0, 0xf5, 0xa6, 0xe6]), Buffer.from('\nnode_modules\n')]); // 「執行」的 Big5
  const r = simpleRepo(repoAt(t), { 'README.md': big5 });
  assert.equal(check(t, r, { type: 'file_contains', path: 'README.md', pattern: '執行' }).status, 'review');
  assert.equal(check(t, r, { type: 'file_contains', path: 'README.md', pattern: '^node_modules$' }).status, 'pass');
});

test('squash 後隊友只留在 Co-authored-by，交給人', (t) => {
  const r = simpleRepo(repoAt(t));
  r.commit('加上功能 (#1)\n\nCo-authored-by: 乙 <b@example.invalid>', { a: '1' });
  assert.equal(check(t, r, { type: 'authors', min: 2 }).status, 'review');
  assert.equal(check(t, r, { type: 'authors', min: 3 }).status, 'fail');
});

test('分支看不到，不等於沒有：single-branch、shallow、遠端合併紀錄、PR 參照', async (t) => {
  const feature = { type: 'branch', name: 'feature/*' };
  const src = simpleRepo(repoAt(t)).branch('feature/x').commit('一', { a: '1' }).checkout('main').commit('二', { b: '1' });
  for (const flags of [['--single-branch'], ['--depth', '1']]) {
    const to = repoAt(t);
    execFileSync('git', ['clone', '-q', ...flags, pathToFileURL(src.dir).href, to], { stdio: 'ignore' });
    assert.equal(check(t, to, feature).status, 'review', flags.join(' '));
  }
  const full = repoAt(t);
  execFileSync('git', ['clone', '-q', src.dir, full], { stdio: 'ignore' });
  assert.equal(check(t, full, feature).status, 'pass');
  src.git(['merge', '-q', '--no-ff', '-m', "Merge remote-tracking branch 'origin/feature/x'", 'feature/x']);
  src.git(['branch', '-D', 'feature/x']);
  assert.equal(check(t, src, feature).status, 'review');
  const gone = simpleRepo(repoAt(t)).branch('feature/x').commit('一', { a: '1' }).commit('二', { b: '1' }).mergePr('feature/x', 'squash', { keep: false });
  const url = pathToFileURL(gone.toRemote(path.join(tempDir(t), 'x.git'))).href;
  assert.equal(runCheck(feature, await snapshotUrl(url, tempDir(t), { allowFile: true }), {}).status, 'review');
});

test('用 strace 看實際啟動了哪些程式：陷阱裡的指令一次都沒有', { skip: spawnSync('strace', ['-V']).error ? '沒有 strace' : false }, (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'r'), { 'README.md': '# hi\n', '.gitattributes': '* filter=evil diff=evil merge=evil\n' });
  r.branch('feature/x').commit('一', { a: '1' }).commit('二', { b: '1' }).checkout('main').commit('主線', { m: '1' }).mergePr('feature/x', 'squash');
  const canary = path.join(dir, 'CANARY');
  plantTraps(path.join(r.dir, '.git'), canary);
  fs.appendFileSync(path.join(r.dir, '.git', 'config'), `[include]\n\tpath = ${dir}/more\n[core]\n\thooksPath = ${dir}\n\tsshCommand = touch ${canary}\n\talternateRefsCommand = touch ${canary}\n[credential]\n\thelper = "!touch ${canary}"\n[alias]\n\tlog = "!touch ${canary}"\n[filter "evil"]\n\tprocess = touch ${canary}\n\trequired = true\n`);
  fs.writeFileSync(path.join(dir, 'more'), `[pager]\n\tlog = touch ${canary}\n`);
  fs.writeFileSync(path.join(dir, 'ls.csv'), `學號,repo\nD1,r\n`);
  const log = path.join(dir, 'trace');
  const p = spawnSync('strace', ['-f', '-s', '4096', '-e', 'trace=execve', '-o', log, process.execPath, 'src/cli.js', 'grade', 'rubrics/a2.yml', '--roster', path.join(dir, 'ls.csv'), '--out', path.join(dir, 'out')], { encoding: 'utf8' });
  if (/ptrace|not permitted/i.test(p.stderr)) { t.skip('這台機器不准 strace'); return; }
  assert.equal(p.status, 0, p.stderr);
  const trace = fs.readFileSync(log, 'utf8');
  assert.match(trace, /execve\([^\n]*"patch-id"/, '對照：確實看得到 git 被啟動');
  assert.ok(!trace.includes('CANARY') && !fs.existsSync(canary));
});

const raw = (over = {}) => ({ id: 'a', title: 'a', rules: [{ id: 'r', title: 'r', points: 10, feedback: 'f', check: { type: 'manual' } }], ...over });
const students = (head = 'h1') => [{ id: 'D1', head, rules: [{ id: 'r', status: 'fail', points: 0, max: 10, summary: '機器', evidence: [] }] }];

test('配分有小數時總分不會變成 99.99999，無限大不收', () => {
  const pts = [0.1, 0.2, 33.3, 33.3, 33.1];
  const a = validateRubric(raw({ total: 100, rules: pts.map((points, i) => ({ ...raw().rules[0], id: `r${i}`, points })) }));
  const s = [{ id: 'D', rules: pts.map((points, i) => ({ id: `r${i}`, status: 'pass', points, max: points })) }];
  assert.deepEqual([a.total, finalView(a, s, [])[0].score], [100, 100]);
  assert.equal(validateRubric(raw({ total: 0.3, rules: [0.1, 0.2].map((points, i) => ({ ...raw().rules[0], id: `r${i}`, points })) })).total, 0.3);
  assert.throws(() => validateRubric(raw({ rules: [{ ...raw().rules[0], points: Infinity }] })), /points/);
  assert.throws(() => validateRubric(raw({ rules: [{ ...raw().rules[0], id: 1 }, { ...raw().rules[0], id: '1' }] })), /重複/);
});

test('規準改版後，舊的人工決定不能直接沿用；只改說明文字不受影響', () => {
  const old = validateRubric(raw());
  const o = makeOverride(old, students()[0], { rule: 'r', status: 'pass', reason: '內部原因' }, '2026-01-01T00:00:00.000Z');
  const view = (rule) => finalView(validateRubric(raw({ rules: [{ ...raw().rules[0], ...rule }] })), students(), [o])[0];
  assert.equal(view({ feedback: '換句話說' }).score, 10);
  for (const change of [{ points: 30 }, { check: { type: 'commits', min: 3 } }]) {
    const v = view(change);
    assert.deepEqual([v.rules[0].status, v.score, v.pendingCount], ['review', 0, 1]);
    assert.ok(!v.rules[0].summary.includes('內部原因'), '摘要會給學生看，不能帶出原因');
    assert.equal(v.rules[0].expired.reason, '內部原因');
  }
});

test('較舊的決定晚一點才匯入，不會蓋掉較新的決定', () => {
  const a = validateRubric(raw());
  const make = (status, at) => makeOverride(a, students()[0], { rule: 'r', status, reason: 'x' }, at);
  const log = [make('fail', '2026-01-02T00:00:00.000Z'), make('pass', '2026-01-01T00:00:00.000Z')];
  assert.equal(finalView(a, students(), log)[0].rules[0].status, 'fail');
});

test('匯入時保留決定當下看的版本，重複匯入不會多記一筆', async (t) => {
  const dir = tempDir(t);
  const r = simpleRepo(path.join(dir, 'repos', '0012'));
  fs.writeFileSync(path.join(dir, 'a1.yml'), JSON.stringify(raw()));
  const out = path.join(dir, 'g');
  const run = () => grade({ rubricFile: path.join(dir, 'a1.yml'), repos: path.join(dir, 'repos'), out });
  const first = await run();
  const web = makeOverride(first.results.assignment, first.results.students[0], { rule: 'r', status: 'pass', reason: '網頁上改的' }, '2026-01-01T00:00:00.000Z');
  r.commit('後來又推的', { late: '1' });
  await run();
  assert.equal(override(out, 'a', [web]).view[0].rules[0].stale, true);
  override(out, 'a', [web]);
  assert.equal(loadAssignment(out, 'a').overrides.length, 1);
  assert.throws(() => override(out, 'a', [{ ...web, at: '2999-01-01T00:00:00.000Z' }]), /在未來/);
  // 規準改了配分：舊決定失效，不能定案
  fs.writeFileSync(path.join(dir, 'a1.yml'), JSON.stringify(raw({ rules: [{ ...raw().rules[0], points: 30 }] })));
  await run();
  assert.throws(() => finalize(out, 'a'), /還有 1 項/);
});

test('同名學生各算各的，學號前導零保留', async (t) => {
  const dir = tempDir(t);
  simpleRepo(path.join(dir, 'x')); simpleRepo(path.join(dir, 'y'), { other: '1' });
  fs.writeFileSync(path.join(dir, 'l.csv'), '學號,姓名,repo\n0012,王同名,x\n12,王同名,y\n');
  fs.writeFileSync(path.join(dir, 'a.yml'), JSON.stringify(raw({ rules: [{ ...raw().rules[0], check: { type: 'file_exists', path: 'README.md' } }] })));
  const out = path.join(dir, 'g');
  await grade({ rubricFile: path.join(dir, 'a.yml'), roster: path.join(dir, 'l.csv'), out });
  const { view } = override(out, 'a', [{ student: '12', rule: 'r', status: 'pass', points: 3, reason: '補交' }]);
  assert.deepEqual(view.map((s) => [s.id, s.score]), [['0012', 10], ['12', 3]]);
  const csv = fs.readFileSync(path.join(out, 'a', 'grades.csv'), 'utf8').split('\r\n');
  assert.match(csv[1], /^'0012,王同名,10,/);
  assert.match(csv[2], /^12,王同名,3,/);
});

test('會被試算表改掉的學號：科學記號、日期、超長數字', () => {
  for (const s of ['113E0012', '1-2', '2026/1/2', '1234567890123456']) assert.equal(safeCell(s), `'${s}`);
  for (const s of ['B11309001', '11309001', 'DEMO01']) assert.equal(safeCell(s), s);
});

test('Big5 名單直接說明原因，不會產生亂碼姓名', async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'l.csv'), Buffer.concat([Buffer.from('id,name,repo\nD1,'), Buffer.from([0xb0, 0xf5]), Buffer.from(',x\n')]));
  fs.writeFileSync(path.join(dir, 'a.yml'), JSON.stringify(raw()));
  await assert.rejects(grade({ rubricFile: path.join(dir, 'a.yml'), roster: path.join(dir, 'l.csv'), out: path.join(dir, 'g') }), /UTF-8/);
});
