// 各個指令實際做的事。cli.js 只負責解析參數與印訊息。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateRubric } from '../core/rubric.js';
import { readRubric } from '../yaml.js';
import { parseRoster, gradeRows, toCsv } from '../core/table.js';
import { finalView, makeOverride } from '../core/grade.js';
import { diffResults } from '../core/diff.js';
import { parseJson, readResults } from '../core/results.js';
import { feedbackMarkdown } from '../core/feedback.js';
import { gradeAll } from './pool.js';
import { Store, writeAtomic } from './store.js';
import { buildPage } from './page.js';

export function loadRubric(file) {
  const text = fs.readFileSync(file, 'utf8');
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 16);
  if (file.endsWith('.json')) return { rubric: validateRubric(JSON.parse(text)), hash };
  const { rubric, problems } = readRubric(text);
  if (!rubric) throw new Error(`${file} 有 ${problems.length} 個問題：\n${problems.map((p) => `- ${p.line ? `第 ${p.line} 行，` : ''}${p.text}`).join('\n')}`);
  return { rubric, hash };
}

/** 名單與資料夾可以只給一個，也可以一起給 */
export function loadStudents({ roster, repos }) {
  if (!roster && !repos) throw new Error('請用 --roster 給名單，或用 --repos 給放 repo 的資料夾');
  if (!roster) {
    return fs.readdirSync(repos, { withFileTypes: true }).filter((e) => !e.isFile() && !e.name.startsWith('.'))
      .map((e) => ({ id: e.name, name: '', repo: '', folder: path.join(repos, e.name) })).sort((a, b) => a.id.localeCompare(b.id));
  }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(roster)); } catch { throw new Error('名單不是 UTF-8 編碼。請在 Excel 另存成「CSV UTF-8」'); }
  return parseRoster(text).map((s) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s.repo) && !/^[a-z]:\\/i.test(s.repo)) return s;
    if (s.repo) return { ...s, folder: path.resolve(path.dirname(roster), s.repo) };
    if (repos) {
      if (/[/\\]|^\.\.?$/.test(s.id)) throw new Error(`學號「${s.id}」不能當資料夾名稱`);
      return { ...s, folder: path.join(repos, s.id) };
    }
    return s;
  });
}

export async function grade({ rubricFile, roster, repos, out, allowFile = false, jobs = 1, now = new Date().toISOString(), onStudent = () => {}, inspect }) {
  const { rubric, hash } = loadRubric(rubricFile);
  const store = new Store(out, rubric.id);
  store.assertOpen(); // 先擋，不要讓助教等五分鐘才發現不能寫
  const students = loadStudents({ roster, repos });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'youping-'));
  let graded;
  try {
    // inspect 只給產生示範資料用，函式傳不進別的執行緒，所以只能一條跑
    graded = await gradeAll(students, { rubric, workDir, allowFile, ...(inspect && { inspect }) }, { jobs: inspect ? 1 : jobs, onStudent });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  store.saveResults({ schema: 1, assignment: rubric, rubricFile: path.basename(rubricFile), rubricHash: hash, generatedAt: now, students: graded });
  return exportAll(out, rubric.id);
}

/** since 可以是檔案、舊的作業資料夾，或不給（用上一次的結果） */
export function diff(out, id, since) {
  const { store, results, overrides } = loadAssignment(out, id);
  let file = since ?? store.lastRun();
  if (!file) throw new Error(`${id} 只批改過一次，還沒有舊結果可以比較`);
  if (!fs.existsSync(file)) throw new Error(`找不到舊結果 ${file}`);
  if (fs.statSync(file).isDirectory()) file = path.join(file, 'results.json');
  const old = readResults(parseJson(fs.readFileSync(file, 'utf8'), file));
  return { file, old, current: results, ...diffResults(old, results, overrides) };
}

export function loadAssignment(out, id) {
  const store = new Store(out, id);
  const results = store.results();
  if (!results) throw new Error(`${id} 還沒有成績，請先執行 grade`);
  if (results.assignment.id !== id) throw new Error(`${id} 資料夾裡放的是 ${results.assignment.id} 的成績`);
  const overrides = store.overrides();
  const view = finalView(results.assignment, results.students, overrides);
  const known = new Set(results.students.flatMap((s) => s.rules.map((r) => JSON.stringify([s.id, r.id]))));
  const orphans = overrides.filter((o) => !known.has(JSON.stringify([o.student, o.rule])));
  return { store, results, overrides, view, orphans, lock: store.lock() };
}

export const pageData = ({ results, overrides, lock }) => ({
  assignment: results.assignment, students: results.students, overrides, lock: lock && { at: lock.at, by: lock.by }, generatedAt: results.generatedAt,
});

/** 學號會變成檔名，所以只留安全的字元，撞名就加編號 */
function feedbackNames(students) {
  const used = new Set();
  return students.map((s) => {
    const base = s.id.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 60) || 'student';
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base}-${i}`;
    used.add(name.toLowerCase());
    return `${name}.md`;
  });
}

export function exportAll(out, id) {
  const a = loadAssignment(out, id);
  const { store, results, view } = a;
  // 加 BOM，Excel 開中文才不會亂碼，Google 試算表也認得
  writeAtomic(store.file('grades.csv'), `\ufeff${toCsv(gradeRows(results.assignment, view))}`);
  const dir = store.file('feedback');
  fs.rmSync(dir, { recursive: true, force: true }); // 退選的學生不要留下舊檔
  fs.mkdirSync(dir);
  const names = feedbackNames(view);
  view.forEach((s, i) => fs.writeFileSync(path.join(dir, names[i]), feedbackMarkdown(results.assignment, s)));
  writeAtomic(store.file('report.html'), buildPage({ demo: false, assignments: [pageData(a)] }));
  return a;
}

/** 一次收多筆，全部檢查過才寫入，不會只寫進一半 */
export function override(out, id, inputs, now = new Date().toISOString()) {
  const { store, results, overrides } = loadAssignment(out, id);
  const made = inputs.map((x) => {
    if (x.assignment && x.assignment !== id) throw new Error(`這筆人工決定屬於 ${x.assignment}，不能套到 ${id}`);
    // 以時間決定先後，未來的時間會讓之後的修改全部失效，所以不收
    if (Date.parse(x.at) > Date.parse(now) + 5 * 60_000) throw new Error(`${x.student} 的決定時間 ${x.at} 在未來，請檢查電腦時鐘`);
    return makeOverride(results.assignment, results.students.find((s) => s.id === x.student), x, x.at && !Number.isNaN(Date.parse(x.at)) ? new Date(x.at).toISOString() : now);
  });
  // 同一份檔案匯入兩次，不重複記錄
  const seen = new Set(overrides.map((o) => JSON.stringify([o.student, o.rule, o.at])));
  const list = made.filter((o) => !inputs.some((x) => x.at && x.student === o.student && x.rule === o.rule) || !seen.has(JSON.stringify([o.student, o.rule, o.at])));
  if (list.length) store.addOverrides(list);
  return exportAll(out, id);
}

export function finalize(out, id, { by = '助教', allowPending = false, now = new Date().toISOString() } = {}) {
  const { store, view } = loadAssignment(out, id);
  const pending = view.reduce((n, s) => n + s.pendingCount, 0);
  if (pending && !allowPending) throw new Error(`還有 ${pending} 項需人工確認，全部處理完才能定案（或加 --allow-pending）`);
  store.finalize(by, now);
  return exportAll(out, id);
}

export function unlock(out, id, { by = '助教', reason, now = new Date().toISOString() } = {}) {
  new Store(out, id).unlock(by, reason, now);
  return exportAll(out, id);
}
