// 從規準到輸出的完整流程：互不影響、人工決定、鎖定。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempDir, simpleRepo } from '../scripts/test-helpers.js';
import { grade, override, finalize, unlock, loadAssignment, loadRubric } from '../src/node/commands.js';
import { makeFixtures } from '../scripts/fixtures.js';
import { EXPECTED, LETTER } from '../scripts/expected.js';
import { buildPage, embedJson } from '../src/node/page.js';

const RUBRIC = (id, file, points = 10) => `id: ${id}\ntitle: ${id}\nrules:\n  - id: r\n    title: 檔案\n    points: ${points}\n    check: { type: file_exists, path: ${file} }\n    feedback: 缺檔案\n`;

function setup(t) {
  const dir = tempDir(t);
  simpleRepo(path.join(dir, 'repos', 'D1'));
  fs.writeFileSync(path.join(dir, 'a1.yml'), RUBRIC('a1', 'README.md'));
  fs.writeFileSync(path.join(dir, 'a2.yml'), RUBRIC('a2', 'other.md', 30));
  const out = path.join(dir, 'grades');
  const run = (name) => grade({ rubricFile: path.join(dir, name), repos: path.join(dir, 'repos'), out });
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  return { dir, out, run, read };
}

test('兩次作業各自獨立，批改 a2 不會動到 a1 的任何檔案', async (t) => {
  const { out, run, read } = setup(t);
  await run('a1.yml');
  const before = fs.readdirSync(path.join(out, 'a1')).filter((f) => f !== 'feedback').map((f) => read(`a1/${f}`));
  const a2 = await run('a2.yml');
  assert.equal(a2.view[0].score, 0);
  assert.equal(loadAssignment(out, 'a1').view[0].score, 10);
  assert.deepEqual(fs.readdirSync(path.join(out, 'a1')).filter((f) => f !== 'feedback').map((f) => read(`a1/${f}`)), before);
});

test('複製規準忘了改 id，會被擋下來', async (t) => {
  const { dir, run, out } = setup(t);
  await run('a1.yml');
  fs.writeFileSync(path.join(dir, 'a3.yml'), RUBRIC('a1', 'other.md'));
  await assert.rejects(run('a3.yml'), /忘了改規準裡的 id/);
  assert.equal(loadAssignment(out, 'a1').view[0].score, 10);
});

test('重跑不會蓋掉人工決定，而且保留原因與時間', async (t) => {
  const { out, run, read } = setup(t);
  await run('a2.yml');
  override(out, 'a2', [{ student: 'D1', rule: 'r', status: 'pass', points: 12, reason: '檔名打錯，內容有做' }], '2026-11-20T01:02:03.000Z');
  const kept = read('a2/overrides.json');
  const again = await run('a2.yml');
  assert.equal(read('a2/overrides.json'), kept);
  const rule = again.view[0].rules[0];
  assert.deepEqual([rule.points, rule.by, rule.machineStatus, rule.override.at, rule.override.reason], [12, 'human', 'fail', '2026-11-20T01:02:03.000Z', '檔名打錯，內容有做']);
  assert.match(read('a2/grades.csv'), /檔名打錯/);
});

test('一批人工決定有一筆錯，就一筆都不寫', async (t) => {
  const { out, run } = setup(t);
  await run('a2.yml');
  assert.throws(() => override(out, 'a2', [{ student: 'D1', rule: 'r', status: 'pass', reason: '好' }, { student: 'D9', rule: 'r', status: 'pass', reason: '好' }]), /D9/);
  assert.throws(() => override(out, 'a2', [{ assignment: 'a1', student: 'D1', rule: 'r', status: 'pass', reason: '好' }]), /不能套到 a2/);
  assert.equal(loadAssignment(out, 'a2').overrides.length, 0);
});

test('定案後拒絕重跑與覆寫，解鎖要原因，手動改檔會被發現', async (t) => {
  const { out, run, read } = setup(t);
  await run('a1.yml');
  finalize(out, 'a1');
  const saved = read('a1/results.json');
  await assert.rejects(run('a1.yml'), /已在 .* 定案/);
  assert.throws(() => override(out, 'a1', [{ student: 'D1', rule: 'r', status: 'fail', reason: 'x' }]), /定案/);
  assert.equal(read('a1/results.json'), saved);
  await run('a2.yml'); // 別的作業不受影響

  assert.ok(loadAssignment(out, 'a1').store.intact());
  fs.writeFileSync(path.join(out, 'a1', 'results.json'), saved.replace('"points": 10', '"points": 99'));
  assert.ok(!loadAssignment(out, 'a1').store.intact());
  fs.writeFileSync(path.join(out, 'a1', 'results.json'), saved);

  assert.throws(() => unlock(out, 'a1', {}), /原因/);
  unlock(out, 'a1', { reason: '規準有誤' });
  await run('a1.yml');
  assert.deepEqual(JSON.parse(read('a1/history.json')).map((h) => h.action), ['finalize', 'unlock']);
});

test('還有待確認項目時不能定案', async (t) => {
  const { dir, out } = setup(t);
  fs.writeFileSync(path.join(dir, 'roster.csv'), '學號,姓名,repo\nD9,無,https://user:pw@github.com/a/b\n');
  await grade({ rubricFile: path.join(dir, 'a1.yml'), roster: path.join(dir, 'roster.csv'), out });
  assert.throws(() => finalize(out, 'a1'), /還有 1 項/);
  finalize(out, 'a1', { allowPending: true });
});

test('奇怪的學號不會寫到資料夾外面', async (t) => {
  const { dir, out } = setup(t);
  fs.writeFileSync(path.join(dir, 'roster.csv'), '學號,repo\n../../evil,repos/D1\n.._.._evil,repos/D1\n');
  await grade({ rubricFile: path.join(dir, 'a1.yml'), roster: path.join(dir, 'roster.csv'), out });
  assert.deepEqual(fs.readdirSync(path.join(out, 'a1', 'feedback')).sort(), ['______evil-2.md', '______evil.md']);
});

test('報表：commit 訊息裡的 </script> 跳不出來，且不含本機路徑', async (t) => {
  assert.ok(!embedJson({ x: '</script><script>' }).includes('<'));
  const { dir, run, read } = setup(t);
  await run('a1.yml');
  assert.ok(!read('a1/report.html').includes(dir));
  assert.match(buildPage({ demo: false, assignments: [] }), /script-src 'sha256-/);
});

test('JSON 規準與 YAML 規準結果相同', (t) => {
  const { dir } = setup(t);
  const yml = loadRubric(path.join(dir, 'a1.yml')).rubric;
  fs.writeFileSync(path.join(dir, 'j.json'), JSON.stringify({ id: 'a1', title: 'a1', rules: [{ id: 'r', title: '檔案', points: 10, check: { type: 'file_exists', path: 'README.md' }, feedback: '缺檔案' }] }));
  assert.deepEqual(loadRubric(path.join(dir, 'j.json')).rubric, yml);
});

test('命令列：錯誤時回傳非零並說明原因', (t) => {
  const { dir } = setup(t);
  const cli = (...a) => spawnSync(process.execPath, ['src/cli.js', ...a, '--out', path.join(dir, 'g')], { encoding: 'utf8' });
  assert.equal(cli('grade', path.join(dir, 'a1.yml'), '--repos', path.join(dir, 'repos')).status, 0);
  assert.match(cli('show', 'a1', 'D1').stdout, /README\.md/);
  assert.equal(cli('override', 'a1', 'D1', 'r', 'fail').status, 1);
  assert.equal(cli('override', 'a1', 'D1', 'r', 'fail', '--reason', '抄襲').status, 0);
  assert.equal(cli('finalize', 'a1').status, 0);
  const again = cli('grade', path.join(dir, 'a1.yml'), '--repos', path.join(dir, 'repos'));
  assert.equal(again.status, 1);
  assert.match(again.stderr, /定案/);
  assert.match(cli('verify', 'a1').stdout, /沒有被改過/);
});

test('十二位虛構學生、兩次作業，全部與預期答案一致', async (t) => {
  const root = tempDir(t);
  const fx = makeFixtures(root);
  for (const [id, roster] of [['a1', fx.one], ['a2', fx.two]]) {
    const { results } = await grade({ rubricFile: `rubrics/${id}.yml`, roster, out: path.join(root, 'out'), allowFile: true });
    const got = Object.fromEntries(results.students.map((s) => [s.id, s.rules.map((r) => LETTER[r.status]).join('')]));
    assert.deepEqual(got, EXPECTED[id]);
    for (const s of results.students) for (const r of s.rules) if (r.status === 'pass') assert.ok(r.evidence.length, `${id} ${s.id} ${r.id} 通過卻沒有證據`);
  }
  assert.ok(!fs.existsSync(fx.canary));
});
