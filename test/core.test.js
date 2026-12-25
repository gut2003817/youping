import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDue, formatTime, formatSpan } from '../src/core/time.js';
import { globToRegExp } from '../src/core/glob.js';
import { allOf, anyOf, notOf } from '../src/core/status.js';
import { validateRubric, compilePattern } from '../src/core/rubric.js';
import { safeCell, toCsv, toTsv, parseCsv, parseRoster } from '../src/core/table.js';
import { mdCode, mdText, githubBase, evidenceLink, cleanText } from '../src/core/text.js';
import { runCheck } from '../src/core/checks.js';
import { finalView, makeOverride, gradeStudent } from '../src/core/grade.js';
import { feedbackMarkdown } from '../src/core/feedback.js';
import { parseWorkflow } from '../src/yaml.js';

const rubric = (over = {}) => ({ id: 'a1', title: '作業', deadline: { due: '2026-10-08 23:59', timezone: 'Asia/Taipei', grace_minutes: 10 }, rules: [{ id: 'r', title: '準時', points: 10, check: { type: 'deadline' }, feedback: '晚了' }], ...over });
const commit = (hash, at, extra = {}) => ({ hash, parents: [], authorName: '甲', authorEmail: 'a@x', authoredAt: at, committerName: '甲', committerEmail: 'a@x', committedAt: at, subject: 'x', ...extra });
const repo = (over = {}) => ({ commits: [], files: [], branches: [], pulls: [], pullsComplete: false, shallow: false, truncated: false, readText: () => ({ text: '' }), patches: () => ({ main: new Map(), branches: [] }), ...over });
const due = (commits) => runCheck({ type: 'deadline' }, repo({ commits }), { rubric: validateRubric(rubric()) });

test('截止時間：時區、整分鐘、日光節約', () => {
  assert.equal(parseDue('2026-10-08 23:59', 'Asia/Taipei'), Date.parse('2026-10-08T15:59:59.999Z'));
  assert.equal(parseDue('2026-10-08T23:59+08:00'), Date.parse('2026-10-08T15:59:59.999Z'));
  assert.equal(parseDue('2026-10-08 23:59:10', 'Asia/Taipei'), Date.parse('2026-10-08T15:59:10.999Z'));
  assert.throws(() => parseDue('2026-10-08 23:59'), /時區/);
  assert.throws(() => parseDue('2026-02-30 10:00', 'Asia/Taipei'), /不是存在/);
  assert.throws(() => parseDue('2026-10-08 24:00', 'Asia/Taipei'), /不是存在/);
  assert.throws(() => parseDue('2026-03-08 02:30', 'America/New_York'), /不存在/);
  assert.throws(() => parseDue('2026-11-01 01:30', 'America/New_York'), /兩次/);
  assert.equal(formatTime('2026-10-08T16:00:10Z', 'Asia/Taipei'), '2026-10-09 00:00:10');
  assert.equal(formatSpan(90_000_000), '1 天 1 小時');
});

test('準時判定：期限、寬限的最後一秒與下一秒', () => {
  assert.equal(due([commit('a', '2026-10-08T23:59:59+08:00')]).summary, '期限前完成');
  assert.match(due([commit('a', '2026-10-09T00:09:59+08:00')]).summary, /寬限/);
  assert.equal(due([commit('a', '2026-10-09T00:10:00+08:00')]).status, 'fail');
  assert.equal(due([commit('a', '2026-10-08T16:10:00Z')]).status, 'fail', '同一瞬間換時區寫也一樣');
  assert.equal(due([]).status, 'fail');
});

test('準時判定：日期可疑時交給人，不硬判', () => {
  const rebased = commit('a', '2026-10-01T10:00:00+08:00', { committedAt: '2026-10-20T10:00:00+08:00' });
  assert.equal(due([rebased]).status, 'review');
  const parent = commit('p', '2026-10-05T10:00:00+08:00');
  assert.equal(due([commit('c', '2026-09-01T10:00:00+08:00', { parents: ['p'] }), parent]).status, 'review');
  assert.equal(due([commit('a', '亂寫')]).status, 'review');
});

test('路徑樣式不跨資料夾，特殊字元照字面', () => {
  assert.ok(globToRegExp('.github/workflows/*.{yml,yaml}').test('.github/workflows/ci.yaml'));
  assert.ok(!globToRegExp('.github/workflows/*.yml').test('.github/workflows/sub/ci.yml'));
  assert.ok(!globToRegExp('README.md').test('READMExmd'));
  assert.ok(globToRegExp('**/*.js').test('a/b/c.js') && globToRegExp('**/*.js').test('c.js'));
});

test('三種狀態的組合', () => {
  assert.equal(allOf(['pass', 'review']), 'review');
  assert.equal(allOf(['fail', 'review']), 'fail');
  assert.equal(anyOf(['pass', 'review']), 'pass');
  assert.equal(anyOf(['fail', 'review']), 'review');
  assert.equal(notOf('review'), 'review');
});

test('規準寫錯會一次列出全部問題', () => {
  assert.throws(() => validateRubric(rubric({ total: 100, 截止: 1, rules: [
    { id: 'r', title: 't', points: -1, check: { type: 'file_exist', path: 'x' }, feedback: 'f' },
    { id: 'r', title: 't', points: 1, check: { type: 'merge', method: 'octopus' } },
  ] })), (e) => ['不認得欄位 截止', 'points', 'file_exist', 'id 重複', 'method', 'feedback', 'total'].every((k) => e.message.includes(k)));
  assert.throws(() => validateRubric(rubric({ deadline: undefined })), /沒有寫 deadline/);
  assert.throws(() => validateRubric(rubric({ id: '../a2' })), /id 只能/);
  assert.throws(() => validateRubric(rubric({ rules: [{ id: 'r', title: 't', points: 1, feedback: 'f', check: { type: 'constructor' } }] })), /不認得檢查方式/);
});

test('可能跑不完的樣式直接拒絕', () => {
  assert.throws(() => compilePattern('(a+)+$'), /巢狀重複/);
  assert.throws(() => compilePattern('('), /不是正確/);
  assert.ok(compilePattern('\\bnpm (run )?test\\b').test('npm test'));
});

test('公式注入：會被當公式的開頭都加單引號，數字不動', () => {
  for (const s of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '  =1', '＝1', '\u200b=1']) assert.match(safeCell(s), /^'/, JSON.stringify(s));
  assert.equal(safeCell(-3), '-3');
  assert.equal(safeCell('0012'), "'0012");
  assert.equal(safeCell('正常 a=b'), '正常 a=b');
  assert.equal(toCsv([['=A1,"x"', 5]]), `"'=A1,""x""",5\r\n`);
  assert.equal(toTsv([['a\tb\nc', '"q']]), 'a b c\t"""q"');
});

test('名單 CSV：引號、BOM、重複學號', () => {
  assert.deepEqual(parseCsv('\ufeffa,"b\n""c"""\r\n\r\n'), [['a', 'b\n"c"']]);
  assert.deepEqual(parseRoster('學號,姓名,repo\nD1,甲,https://x\n'), [{ id: 'D1', name: '甲', repo: 'https://x' }]);
  assert.throws(() => parseRoster('學號\nD1\nD1\n'), /重複/);
  assert.throws(() => parseRoster('名字\nD1\n'), /學號/);
});

test('學生文字放進 Markdown 跳不出來', () => {
  assert.equal(mdCode('a`b``c'), '```a`b``c```');
  assert.equal(mdText('[點我](http://x) <img>'), '\\[點我\\](http://x) \\<img\\>');
  assert.equal(cleanText('a\u001b[31mb\u202ec'), 'a[31mbc');
});

test('只替 github.com 做連結', () => {
  assert.equal(githubBase('https://github.com/demo/a1.git'), 'https://github.com/demo/a1');
  assert.equal(githubBase('https://github.com.evil.example/demo/a1'), null);
  assert.equal(githubBase('javascript:alert(1)'), null);
  assert.equal(evidenceLink('https://github.com/d/r', 'abc', { kind: 'file', path: 'a b/#x.md', line: 3 }), 'https://github.com/d/r/blob/abc/a%20b/%23x.md#L3');
});

const wf = (text, check) => runCheck({ type: 'workflow', ...check }, repo({ files: [{ path: '.github/workflows/ci.yml', type: 'file' }], readWorkflow: () => parseWorkflow(text) }), {});

test('workflow：on 的三種寫法、註解、行號', () => {
  for (const on of ['on: push', 'on: [push, pull_request]', 'on:\n  push:\n']) assert.equal(wf(`${on}\njobs: {}\n`, { on: 'push' }).status, 'pass', on);
  assert.equal(wf('# on: push\non: workflow_dispatch\n', { on: 'push' }).status, 'fail');
  const text = 'on: push\njobs:\n  t:\n    steps:\n      - uses: actions/checkout@v4\n      - run: |\n          npm ci\n          npm test\n';
  const r = wf(text, { on: 'push', uses: 'actions/checkout', run: 'npm test' });
  assert.deepEqual(r.evidence.map((e) => e.line), [1, 5, 6]);
  assert.equal(wf(text.replace('npm test', '# npm test'), { run: 'npm test' }).status, 'fail', 'shell 註解不算');
  assert.equal(wf(text, { uses: 'actions/checkout@v3' }).status, 'fail', '規準指定版本時要一致');
});

test('workflow：壞掉或惡意的 YAML 交給人', () => {
  assert.equal(wf('on: push\n jobs: [', { on: 'push' }).status, 'review');
  const bomb = `a0: &a0 [x,x,x,x,x,x,x,x,x]\n${Array.from({ length: 9 }, (_, i) => `a${i + 1}: &a${i + 1} [${Array(9).fill(`*a${i}`).join(',')}]`).join('\n')}\non: push\n`;
  assert.equal(wf(bomb, { on: 'push' }).status, 'review');
  assert.equal(wf('- 只是一個清單\n', { on: 'push' }).status, 'fail');
  assert.equal(wf('on: push\njobs:\n  a: null\n  b: {steps: [null, 3]}\n', { run: 'x' }).status, 'fail');
});

test('作者：同名不同信箱交給人，機器人不算', () => {
  const by = (authorName, authorEmail) => commit(authorEmail, '2026-10-01T00:00:00Z', { authorName, authorEmail });
  const check = (...c) => runCheck({ type: 'authors', min: 2 }, repo({ commits: c }), {}).status;
  assert.equal(check(by('甲', 'a@x'), by('乙', 'b@x')), 'pass');
  assert.equal(check(by('甲', 'a@x'), by('甲', 'b@x')), 'review');
  assert.equal(check(by('甲', 'a@x'), by('甲', 'A@X')), 'fail');
  assert.equal(check(by('甲', 'a@x'), by('dependabot[bot]', 'd@x')), 'fail');
});

test('歷史不完整時，沒看到不等於沒有', () => {
  const c = [commit('a', '2026-10-01T00:00:00Z')];
  assert.equal(runCheck({ type: 'commits', min: 3 }, repo({ commits: c, shallow: true }), {}).status, 'review');
  assert.equal(runCheck({ type: 'commits', min: 3 }, repo({ commits: c }), {}).status, 'fail');
});

test('讀不到 repo 時全部待確認，不是零分不通過', () => {
  const s = gradeStudent(validateRubric(rubric()), { id: 'D1' }, { error: '下載失敗' });
  assert.equal(s.rules[0].status, 'review');
});

test('人工決定：要有原因、不能跨作業、復原後回到機器結果', () => {
  const a = validateRubric(rubric());
  const students = [{ id: 'D1', head: 'h1', rules: [{ id: 'r', status: 'fail', points: 0, max: 10, summary: '', evidence: [] }] }];
  const make = (x) => makeOverride(a, students[0], { student: 'D1', rule: 'r', status: 'pass', reason: '看過', ...x }, '2026-10-10T00:00:00.000Z');
  assert.throws(() => make({ reason: '  ' }), /原因/);
  assert.throws(() => make({ points: 11 }), /0 到 10/);
  assert.throws(() => make({ points: NaN }), /0 到 10/);
  assert.throws(() => make({ rule: 'zz' }), /沒有規則/);
  const o = make({ points: 6 });
  assert.equal(finalView(a, students, [o])[0].score, 6);
  assert.equal(finalView(a, students, [o, make({ revoke: true })])[0].rules[0].by, 'machine');
  assert.throws(() => finalView(a, students, [{ ...o, assignment: 'a2' }]), /不能用在 a1/);
  assert.equal(finalView(a, [{ ...students[0], head: 'h2' }], [o])[0].rules[0].stale, true);
});

test('學生回饋不會洩漏助教寫的覆寫原因', () => {
  const a = validateRubric(rubric());
  const s = [{ id: 'D1', name: '甲', head: 'h', rules: [{ id: 'r', status: 'fail', points: 0, max: 10, summary: '機器說法', evidence: [] }] }];
  const o = makeOverride(a, s[0], { rule: 'r', status: 'pass', reason: '內部備註' }, 't');
  const md = feedbackMarkdown(a, finalView(a, s, [o])[0]);
  assert.ok(md.includes('助教人工判定') && !md.includes('內部備註') && !md.includes('機器說法'));
  assert.ok(feedbackMarkdown(a, finalView(a, s, [])[0]).includes('晚了'));
});
