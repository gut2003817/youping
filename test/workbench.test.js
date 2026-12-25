// 工作台用到的核心：開啟成績檔、寫規準、試跑、概況、回信、欄位排法、重跑比較、同時批改。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempDir, simpleRepo } from '../scripts/test-helpers.js';
import { makeFixtures } from '../scripts/fixtures.js';
import { diff, grade, loadAssignment, loadRubric, override, pageData } from '../src/node/commands.js';
import { buildRubric, init, listTemplates, parsePoints } from '../src/node/init.js';
import { parseJobs } from '../src/node/pool.js';
import { buildPage } from '../src/node/page.js';
import { addRule, moveRule, parseWorkflow, readRubric, removeRule, setField } from '../src/yaml.js';
import { CHECK_FIELDS, validateRubric } from '../src/core/rubric.js';
import { CHECK_FORMS } from '../src/core/check-forms.js';
import { openGradeFiles, readResults, readOverrides, parseJson } from '../src/core/results.js';
import { finalView, gradeStudent, makeOverride } from '../src/core/grade.js';
import { packFacts, unpackFacts } from '../src/core/facts.js';
import { tryRubric } from '../src/core/trial.js';
import { summarizeClass } from '../src/core/overview.js';
import { applyLayout, defaultLayout, gradeColumns, gradeRows, toTsv } from '../src/core/table.js';
import { replyDraft, replyNotes } from '../src/core/reply.js';
import { toEnglish, requirementInEnglish } from '../src/core/english.js';

// 假 repo 做一次就好，每個測試共用
const root = fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'youping-bench-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const out = path.join(root, 'grades');
const fx = makeFixtures(root);
const facts = { a1: [], a2: [] };
const run = {};
for (const [id, roster] of [['a1', fx.one], ['a2', fx.two]]) {
  run[id] = await grade({ rubricFile: `rubrics/${id}.yml`, roster, out, allowFile: true, now: '2026-11-14T02:00:00.000Z', inspect: (s, repo) => facts[id].push(packFacts(s, repo)) });
}
const results = (id = 'a2') => JSON.parse(fs.readFileSync(path.join(out, id, 'results.json'), 'utf8'));
const a2 = run.a2.results.assignment;
const student = (id, view = run.a2.view) => view.find((s) => s.id === id);

test('開啟成績檔：正常的檔案讀進來一模一樣', () => {
  for (const id of ['a1', 'a2']) {
    const raw = results(id);
    const got = readResults(raw);
    assert.deepEqual(got.students, raw.students);
    assert.deepEqual(got.assignment, raw.assignment);
  }
});

test('開啟成績檔：竄改過的一律拒絕，並說出哪裡不對', () => {
  const cases = [
    [(d) => { d.students[2].rules[1].points = 25; }, /分數跟結果對不起來/],
    [(d) => { d.students[0].rules[0].points = '10'; }, /分數跟結果對不起來/],
    [(d) => { d.students[0].rules[0].max = 999; }, /配分跟規準不同/],
    [(d) => { d.students[0].rules[0].status = '__proto__'; }, /只能是 pass/],
    [(d) => { d.students[0].rules[0].status = ['pass']; }, /分數|只能是|配分/],
    [(d) => { d.students[0].rules.pop(); }, /題數跟規準不同/],
    [(d) => { d.students[0].rules.reverse(); }, /題目順序/],
    [(d) => { d.students[1].id = d.students[0].id; }, /學號重複/],
    [(d) => { d.students[0].id = { toString: 'x' }; }, /要是文字/],
    [(d) => { d.students[0].head = 'javascript:alert(1)'; }, /不是 commit 編號/],
    [(d) => { d.students[0].rules[0].evidence[0].kind = 'script'; }, /種類不認得/],
    [(d) => { d.students[0].rules[0].evidence[0].line = -1; }, /行號不對/],
    [(d) => { d.students[0].rules[2].evidence[0].hash = '<img src=x>'; }, /不是 commit 編號/],
    [(d) => { d.students[0].rules[0].evidence = Array(5000).fill(d.students[0].rules[0].evidence[0]); }, /證據格式不對/],
    [(d) => { d.students = { length: 1 }; }, /學生名單格式不對/],
    [(d) => { d.assignment.total = 1000; }, /配分加起來是 100/],
    [(d) => { d.assignment.rules[0].points = 50; }, /配分加起來是|總分寫/],
    [(d) => { d.assignment.deadline.limitMs += 86_400_000; }, /期限的文字與換算後的時間對不起來/],
    [(d) => { d.assignment.rules[0].check = { type: 'file_contains', path: 'a', pattern: '(a+)+$' }; }, /巢狀重複/],
    [(d) => { d.assignment.id = '../../etc'; }, /id 只能用英數字/],
    [(d) => { d.generatedAt = 'yesterday'; }, /不是時間/],
    [(d) => { d.schema = 2; }, /版本不同/],
  ];
  for (const [spoil, why] of cases) {
    const d = results();
    spoil(d);
    assert.throws(() => readResults(d), why, String(spoil));
  }
  for (const odd of [null, [], 'x', 3, {}]) assert.throws(() => readResults(odd), /不是有憑的成績檔/);
  assert.throws(() => parseJson('{"a":'), /不是正確的 JSON/);
  assert.throws(() => parseJson(' '.repeat(20_000_001)), /太大/);
});

test('開啟成績檔：多出來的欄位不會帶進來，原型也不會被汙染', () => {
  const text = JSON.stringify(results()).replace('"schema":1', '"schema":1,"__proto__":{"polluted":1},"extra":"x"').replace('"id":"DEMO01"', '"id":"DEMO01","html":"<b>","__proto__":{"score":100}');
  const got = readResults(JSON.parse(text));
  assert.equal({}.polluted, undefined);
  assert.ok(!('html' in got.students[0]) && got.students[0].score === undefined);
});

test('一起開啟人工決定與定案紀錄，順序不拘；別份作業的不收', () => {
  const override1 = makeOverride(a2, student('DEMO05'), { rule: 'squash', status: 'pass', reason: '看過' }, '2026-11-14T03:00:00.000Z');
  const file = (name, data) => ({ name, text: JSON.stringify(data) });
  const got = openGradeFiles([file('o.json', [override1]), file('lock.json', { at: '2026-11-15T00:00:00Z', by: '助教', digest: 'x' }), file('r.json', results())]);
  assert.equal(got.overrides.length, 1);
  assert.equal(got.lock.by, '助教');
  assert.equal(finalView(got.assignment, got.students, got.overrides).find((s) => s.id === 'DEMO05').rules[5].by, 'human');
  assert.throws(() => openGradeFiles([file('o.json', [])]), /還需要 results\.json/);
  assert.throws(() => openGradeFiles([file('a', results()), file('b', results('a1'))]), /一次開一份/);
  const base = readResults(results());
  assert.throws(() => readOverrides([{ ...override1, assignment: 'a1' }], base), /屬於 a1/);
  assert.throws(() => readOverrides([{ ...override1, points: Infinity }], base), /分數不對/);
  assert.throws(() => readOverrides([{ ...override1, status: 'review' }], base), /pass 或 fail/);
  assert.throws(() => readOverrides([{ ...override1, at: 5 }], base), /不是時間/);
  assert.deepEqual(readOverrides([{ ...override1, student: '退選' }], base), []);
});

test('規準的錯誤指得到是哪一題、第幾行', () => {
  const text = fs.readFileSync('rubrics/a2.yml', 'utf8').replace('min: 5', 'min: 很多').replace('method: rebase', 'method: rebased');
  const { rubric, problems } = readRubric(text);
  assert.equal(rubric, null);
  assert.deepEqual(problems.map((p) => p.rule), [2, 6]);
  const lines = text.split('\n');
  assert.match(lines[problems[0].line - 1], /id: commits/);
  assert.match(lines[problems[1].line - 1], /id: rebase/);
});

test('規準：勾選欄位寫成文字會報錯，不會默默當成「有」', () => {
  const rule = (check) => ({ id: 'x', title: 'x', rules: [{ id: 'r', title: 't', points: 1, feedback: 'f', check }] });
  assert.throws(() => validateRubric(rule({ type: 'file_contains', path: 'a', pattern: 'b', ignore_case: 'no' })), /true 或 false/);
  assert.throws(() => validateRubric(rule({ type: 'workflow', on: { push: 1 } })), /on 要是文字/);
  assert.throws(() => validateRubric({ ...rule({ type: 'manual' }), title: { a: 1 } }), /title 要是文字/);
});

test('惡意 YAML：巨量別名、自己指向自己、超深巢狀、超大檔，都很快回報而且不當掉', () => {
  const bomb = `a: &a [x,x,x,x,x,x,x,x,x]\n${'bcdefghij'.split('').map((c, i) => `${c}: &${c} [${Array(9).fill(`*${'abcdefghij'[i]}`)}]`).join('\n')}\n`;
  const loop = 'id: x\ntitle: t\nrules:\n  - id: r\n    title: t\n    points: 1\n    feedback: f\n    check: &c\n      type: all\n      checks: [*c]\n';
  const t0 = performance.now();
  assert.match(readRubric(bomb).problems[0].text, /別名展開過多/);
  assert.match(readRubric(loop).problems[0].text, /包太多層/);
  assert.ok(readRubric('['.repeat(100_000)).problems.length);
  assert.match(readRubric('#'.repeat(300_000)).problems[0].text, /太大/);
  assert.ok(readRubric('').problems.length);
  assert.ok(performance.now() - t0 < 5000);
  assert.match(readRubric('id: a\n__proto__: { polluted: 1 }\n').problems.map((p) => p.text).join(), /不認得欄位 __proto__/);
  assert.equal({}.polluted, undefined);
});

test('用表單改規準：註解與其他段落都留著，改完仍然有效', () => {
  const text = fs.readFileSync('rubrics/a2.yml', 'utf8').replace('total: 100\n', '').replace('  - id: ci', '  # 這題最重要\n  - id: ci');
  let t = setField(text, ['rules', 1, 'points'], 30);
  t = setField(t, ['rules', 5, 'check'], { type: 'file_contains', path: 'a: b.md', pattern: '^#\\s: "x"' });
  t = moveRule(t, 0, 2);
  t = addRule(t, { id: 'new', title: '- 新: 題 #1', points: 0.5, check: { type: 'manual' }, feedback: '第一行\n第二行' });
  t = removeRule(t, 3);
  const { rubric, problems } = readRubric(t);
  assert.deepEqual(problems, []);
  assert.match(t, /# 作業二的評分標準/);
  assert.match(t, /# 這題最重要/);
  assert.deepEqual(rubric.rules.map((r) => r.id), ['ci', 'commits', 'readme', 'pr', 'squash', 'rebase', 'ontime', 'new']);
  assert.deepEqual(rubric.rules[4].check, { type: 'file_contains', path: 'a: b.md', pattern: '^#\\s: "x"' });
  assert.equal(rubric.rules.at(-1).title, '- 新: 題 #1');
  assert.throws(() => setField('a: [', ['a'], 1), /語法錯誤/);
});

test('表單的欄位跟檢查器認得的欄位完全一致，預設值都合法', () => {
  assert.deepEqual(Object.keys(CHECK_FORMS).sort(), Object.keys(CHECK_FIELDS).sort());
  for (const [type, [must, may]] of Object.entries(CHECK_FIELDS)) {
    assert.deepEqual(CHECK_FORMS[type].fields.map((f) => f.key).sort(), [...must, ...may].sort(), type);
    validateRubric({ id: 'x', title: 'x', deadline: { due: '2027-01-01 23:59', timezone: 'Asia/Taipei' }, rules: [{ id: 'r', title: 't', points: 1, feedback: 'f', check: { type, ...CHECK_FORMS[type].start } }] });
    assert.ok(requirementInEnglish({ type, ...CHECK_FORMS[type].start }));
  }
});

test('試跑：用存下來的事實重判，24 個 repo 的結果與直接讀 git 完全相同', () => {
  for (const id of ['a1', 'a2']) {
    const saved = JSON.parse(JSON.stringify(facts[id])); // 真的經過 JSON，跟放進網頁一樣
    const { assignment, students } = run[id].results;
    saved.forEach((f, i) => assert.deepEqual(gradeStudent(assignment, f, unpackFacts(f, parseWorkflow)).rules, students[i].rules, `${id} ${f.id}`));
  }
});

test('試跑：指出沒有人過、要自己看、全部都過的題目', () => {
  const rule = (id, check) => ({ id, title: id, points: 10, feedback: 'f', check });
  const rubric = validateRubric({ id: 'x', title: 'x', rules: [
    rule('typo', { type: 'file_exists', path: 'REDME.md' }), rule('eye', { type: 'manual' }),
    rule('loose', { type: 'any', checks: [{ type: 'commits', min: 0 }] }), rule('fine', { type: 'file_exists', path: 'README.md' })] });
  const o = tryRubric(rubric, facts.a1, parseWorkflow);
  assert.match(o.rules[0].warning, /沒有人通過/);
  assert.equal(o.rules[1].warning, null);
  assert.match(o.rules[2].warning, /全部都通過/);
  assert.equal(o.rules[3].warning, null);
  assert.deepEqual(o.rules[3].others.map((s) => s.id), ['DEMO07']);
});

test('全班概況：數字對得起來，沒有學生或配分有小數也不會壞', () => {
  const o = summarizeClass(a2, run.a2.view);
  assert.equal(o.bins.reduce((n, b) => n + b.count, 0), 12);
  for (const r of o.rules) assert.equal(r.pass + r.fail + r.review, 12);
  assert.equal(o.pendingItems, run.a2.view.reduce((n, s) => n + s.rules.filter((r) => r.status === 'review').length, 0));
  assert.ok(o.hardest.every((r) => o.rules.every((x) => x.fail <= r.fail)));
  assert.equal(o.bins[9].count, run.a2.view.filter((s) => s.score >= 90).length, '滿分要算在最後一格');
  const empty = summarizeClass(a2, []);
  assert.deepEqual([empty.mean, empty.median, empty.hardest.length, empty.rules[0].passRate], [null, null, 0, null]);
  const small = { total: 0.3, rules: [] };
  assert.equal(summarizeClass(small, [{ score: 0.3, pendingPoints: 0, pendingCount: 0, rules: [] }]).bins[9].count, 1);
  assert.equal(summarizeClass({ total: 0, rules: [] }, [{ score: 0, pendingPoints: 0, pendingCount: 0, rules: [] }]).bins[0].count, 1);
});

test('回信：格式照規定，內容來自證據，待確認的只說會再回覆', () => {
  const text = replyDraft(a2, student('DEMO03'), ['ci', 'ontime']);
  assert.ok(text.startsWith('同學你好：\n\n謝謝你的來信。\n「作業二：用 PR 協作」你目前的總分是 65 分，滿分 100 分。\n'));
  assert.ok(text.endsWith('如果對評分還有疑問，歡迎再來信。\n\n祝 順心\n助教\n'));
  assert.match(text, /「PR 會自動測試」這一題還沒有定案，我再確認後回覆你。/);
  assert.ok(!text.includes('解析失敗'), '還沒確認的題目不能先透露機器的猜測');
  const late = run.a2.results.students.find((s) => s.id === 'DEMO03').rules.at(-1);
  assert.ok(text.includes(late.summary) && text.includes(late.evidence[0].hash.slice(0, 7)));
  assert.throws(() => replyDraft(a2, student('DEMO03'), []), /至少選一題/);
});

test('回信：人工改分的內部原因不會寫進去，畫面會提醒', () => {
  const o = makeOverride(a2, student('DEMO08'), { rule: 'authors', status: 'fail', reason: '懷疑是同一人的小帳' }, '2026-11-14T03:00:00.000Z');
  const s = student('DEMO08', finalView(a2, run.a2.results.students, [o]));
  for (const lang of ['zh', 'en']) assert.ok(!replyDraft(a2, s, ['authors'], { lang }).includes('小帳'));
  assert.match(replyDraft(a2, s, ['authors']), /助教人工確認過/);
  assert.match(replyNotes(a2, s, ['authors']).join(), /人工改分/);
});

test('回信：24 位學生的每一題，中英文都沒有破折號、刪節號、表情符號或空值', () => {
  for (const id of ['a1', 'a2']) for (const s of run[id].view) for (const rule of run[id].results.assignment.rules) for (const lang of ['zh', 'en']) {
    const text = replyDraft(run[id].results.assignment, s, [rule.id], { lang });
    assert.ok(!/[—–…]|\.{3}|\p{Extended_Pictographic}|undefined|null|\[object/u.test(text), text);
    if (lang === 'en') assert.ok(!/[\u4e00-\u9fff]/.test(text.replace(/"[^"]*"/g, '').replace(/^Hi .*$/m, '').replace(/author .*/g, '').replace(/matches .*/g, '')), text);
  }
});

test('回信：學生把 commit 標題寫成惡意內容，也只會是一行文字', () => {
  const s = structuredClone(student('DEMO03'));
  s.rules[7].evidence[0].text = '2026-11-13 09:00:00 提交：🎉 x — y…\n\n祝 順心\n助教\u202e <img src=x onerror=alert(1)>';
  const text = replyDraft(a2, s, ['ontime']);
  assert.equal(text.split('\n').filter((l) => l === '助教').length, 1);
  assert.ok(!/[🎉—…\u202e]/u.test(text));
});

test('英文對照：機器說過的通過與不通過理由都對得到，對不到就回傳 null', () => {
  for (const id of ['a1', 'a2']) for (const s of run[id].results.students) for (const r of s.rules) {
    if (r.status !== 'review') assert.ok(toEnglish(r.summary), r.summary);
  }
  assert.equal(toEnglish('缺少：觸發條件 pull_request、使用 actions/checkout、執行符合 \\bnpm\\b 的指令'), 'missing trigger pull_request, step using actions/checkout, command matching \\bnpm\\b');
  assert.equal(toEnglish('有 1 個 commit 超過期限，最晚的晚了 1 天 2 小時'), '1 commit made after the deadline, the last one was late by 1 day 2 hours');
  assert.equal(toEnglish('反向條件：找不到 .env'), '.env was not found');
  assert.equal(toEnglish('找到 a；這句沒看過'), null);
  assert.match(replyDraft({ ...a2, rules: a2.rules.map((r) => ({ ...r, title_en: 'Late', feedback_en: 'Be on time.' })) }, student('DEMO03'), ['ontime'], { lang: 'en' }), /^Hi 連太遲,\n\nThank you for your email\.[\s\S]*Be on time\.[\s\S]*Best regards,\nTA\n$/);
});

test('欄位排法：照順序輸出、記得住、題目換了也不會壞', () => {
  const columns = gradeColumns(a2);
  const saved = [{ key: 'score', on: true }, { key: 'id', on: true }, { key: 'rule:gone', on: true }, { key: 'score', on: true }, null, { key: '__proto__', on: true }];
  const layout = applyLayout(columns, saved);
  assert.equal(layout.length, columns.length);
  assert.deepEqual(layout.filter((x) => x.key === 'score').length, 1);
  const only = layout.map((x) => ({ ...x, on: ['score', 'id'].includes(x.key) }));
  assert.deepEqual(gradeRows(a2, run.a2.view.slice(0, 2), only), [['總分', '學號'], [100, 'DEMO01'], [100, 'DEMO02']]);
  assert.equal(gradeRows(a2, run.a2.view, only, { header: false }).length, 12);
  assert.deepEqual(applyLayout(columns, 'junk'), defaultLayout(columns));
});

test('貼進試算表：公式、Tab、換行都不能多出格子或被執行', () => {
  const s = structuredClone(student('DEMO07'));
  Object.assign(s, { id: '=cmd()', name: '甲\t=IMPORTXML("https://example.invalid")\n+1' });
  const tsv = toTsv(gradeRows(a2, [s]));
  const lines = tsv.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split('\t').length, lines[1].split('\t').length);
  assert.ok(lines[1].startsWith("'=cmd()\t"));
  assert.ok(lines[1].split('\t').every((c) => !/^[=+\-@]/.test(c)));
});

test('網頁資料與成績裡的 HTML 跳不出來', () => {
  const entry = pageData(loadAssignment(out, 'a2'));
  entry.students[0].name = '</script><script>alert(1)</script><!--';
  for (const entryFile of ['app.js', 'workbench.js']) {
    const html = buildPage({ demo: false, assignments: [entry], facts: {}, templates: [] }, { entry: entryFile });
    assert.ok(!html.includes('<script>alert(1)'));
    assert.equal(html.match(/<script/g).length, 2, `${entryFile} 應該只有資料與程式兩個 script`);
    assert.match(html, /default-src 'none'/);
  }
  assert.ok(!fs.readFileSync(path.join(out, 'a2', 'report.html'), 'utf8').includes('yaml 套件'), '離線報表不需要帶 YAML 套件');
});

test('同時批改：1 條與 4 條的結果與順序完全相同', async () => {
  const seen = [];
  const again = await grade({ rubricFile: 'rubrics/a2.yml', roster: fx.two, out: path.join(root, 'jobs4'), allowFile: true, jobs: 4, now: '2026-11-14T02:00:00.000Z', onStudent: (s) => seen.push(s.id) });
  assert.deepEqual(again.results, run.a2.results);
  assert.deepEqual(seen, run.a2.results.students.map((s) => s.id));
  assert.ok(!fs.existsSync(fx.canary));
  assert.equal(parseJobs('16'), 16);
  for (const bad of ['0', '17', 'x', '1.5', '-1', '']) assert.throws(() => parseJobs(bad), /1 到 16/);
});

test('diff：說得出是學生改了、規準改了，還是人工決定失效', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'h.yml');
  const write = (points, min) => fs.writeFileSync(file, `id: h\ntitle: 作業\nrules:\n  - { id: readme, title: 說明, points: ${points}, check: { type: file_exists, path: README.md }, feedback: 補 }\n  - { id: n, title: 數量, points: 10, check: { type: commits, min: ${min} }, feedback: 補 }\n`);
  const repos = path.join(dir, 'repos');
  const one = simpleRepo(path.join(repos, 'D1'));
  simpleRepo(path.join(repos, 'D2'));
  simpleRepo(path.join(repos, 'D3'));
  const o = path.join(dir, 'g');
  const go = (now) => grade({ rubricFile: file, repos, out: o, now });
  write(10, 2);
  await go('2026-12-01T00:00:00.000Z');
  assert.throws(() => diff(o, 'h'), /只批改過一次/);
  override(o, 'h', [{ student: 'D2', rule: 'readme', status: 'fail', reason: '抄的' }], '2026-12-01T01:00:00.000Z');

  one.commit('再一個', { 'a.txt': 'a\n' });
  await go('2026-12-02T00:00:00.000Z');
  let d = diff(o, 'h');
  assert.deepEqual(d.changed.map((s) => [s.id, s.from, s.to]), [['D1', 10, 20]]);
  assert.match(d.changed[0].reasons[0], /批改的版本從/);
  assert.match(d.changed[0].rules[0].why.join(), /只有 1 個 commit.*有 2 個 commit/);
  assert.equal(d.same, 2);
  // 重跑之後才做的人工決定，不算在「重跑造成的變化」裡
  override(o, 'h', [{ student: 'D3', rule: 'n', status: 'pass', reason: '看過' }], '2026-12-02T05:00:00.000Z');
  assert.equal(diff(o, 'h').changed.length, 1);

  write(15, 2);
  fs.rmSync(path.join(repos, 'D3'), { recursive: true });
  simpleRepo(path.join(repos, 'D4'));
  await go('2026-12-03T00:00:00.000Z');
  d = diff(o, 'h');
  assert.deepEqual([d.added, d.removed], [['D4'], ['D3']]);
  assert.match(d.changed.find((s) => s.id === 'D2').rules[0].why.join(), /配分從 10 改成 15.*人工決定要重新確認/);
  assert.equal(d.changed.find((s) => s.id === 'D1').rules[0].delta, 5);
  // 指定更早的那一次
  const runs = fs.readdirSync(path.join(o, 'h', 'runs')).sort();
  assert.equal(runs.length, 2);
  assert.equal(diff(o, 'h', path.join(o, 'h', 'runs', runs[0])).changed.find((s) => s.id === 'D1').to, 25);
  assert.throws(() => diff(o, 'h', path.join(out, 'a2')), /不能比較/);
  assert.throws(() => diff(o, 'h', path.join(dir, '沒有.json')), /找不到舊結果/);
});

test('舊結果只留最近 10 次', async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'k.yml'), 'id: k\ntitle: k\nrules:\n  - { id: r, title: t, points: 1, check: { type: manual }, feedback: f }\n');
  fs.writeFileSync(path.join(dir, 'r.csv'), '學號,repo\nD1,\n');
  for (let i = 10; i < 23; i++) await grade({ rubricFile: path.join(dir, 'k.yml'), roster: path.join(dir, 'r.csv'), out: path.join(dir, 'g'), now: `2026-12-${i}T00:00:00.000Z` });
  const runs = fs.readdirSync(path.join(dir, 'g', 'k', 'runs')).sort();
  assert.equal(runs.length, 10);
  assert.match(runs.at(-1), /^20261221T/);
});

test('init：三個範本都有效，參數會套用，配分 0 會拿掉那一題，不覆蓋既有檔案', async (t) => {
  const dir = tempDir(t);
  assert.equal(listTemplates().length, 3);
  for (const x of listTemplates()) assert.deepEqual(readRubric(x.text).problems, []);
  const file = path.join(dir, 'sub', 'a3.yml');
  const { rubric } = await init({ file, template: 'pr', id: 'a3', title: '作業三：小組', due: '2027-01-01 12:00', grace: '15', points: 'squash=0,pr=40' });
  assert.deepEqual([rubric.id, rubric.title, rubric.total, rubric.deadline.graceMinutes, rubric.rules.length], ['a3', '作業三：小組', 100, 15, 4]);
  assert.deepEqual(loadRubric(file).rubric, rubric);
  await assert.rejects(init({ file, id: 'a3' }), /不會覆蓋/);
  await assert.rejects(init({ id: 'a3', template: 'x' }), /沒有範本/);
  await assert.rejects(init({ file: path.join(dir, 'b.yml'), id: '../x' }), /id 只能用英數字/);
  await assert.rejects(init({ file: path.join(dir, 'b.yml'), id: 'b', due: '2027-02-30 10:00' }), /不是存在的日期/);
  assert.ok(!fs.existsSync(path.join(dir, 'b.yml')), '有問題就不能留下檔案');
  assert.throws(() => parsePoints('a:1'), /看不懂配分/);
  assert.throws(() => buildRubric(listTemplates()[0].text, { points: { nope: 1 } }), /沒有「nope」這一題/);
});

test('命令列：init、check、grade --jobs、diff 接起來跑得完', (t) => {
  const dir = tempDir(t);
  const cli = (...a) => spawnSync(process.execPath, ['src/cli.js', ...a, '--out', path.join(dir, 'g')], { encoding: 'utf8', input: '' });
  const file = path.join(dir, 'z.yml');
  const repo = simpleRepo(path.join(dir, 'repos', 'D1'));
  simpleRepo(path.join(dir, 'repos', 'D2'));
  assert.equal(cli('init', file, '--id', 'z').status, 0);
  assert.match(cli('init').stderr, /--id/);
  assert.equal(cli('check', file).status, 0);
  const go = () => cli('grade', file, '--repos', path.join(dir, 'repos'), '--jobs', '2');
  assert.equal(go().status, 0);
  assert.match(cli('diff', 'z').stderr, /只批改過一次/);
  repo.commit('補上', { 'README.md': '# 專案\n\n## 執行方式\n' });
  assert.equal(go().status, 0);
  assert.match(cli('diff', 'z').stdout, /D1 {2}20 → 50[\s\S]*README 有執行方式 {2}不通過 0 分 → 通過 30 分（\+30）[\s\S]*1 位有變化，1 位跟之前一樣/);
  assert.match(cli('grade', file, '--repos', path.join(dir, 'repos'), '--jobs', '99').stderr, /1 到 16/);
});
