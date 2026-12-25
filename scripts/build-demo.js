// 產生示範：假 repo → 真的批改一遍 → 幾筆人工決定 → dist/index.html
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixtures } from './fixtures.js';
import { grade, override, finalize, loadAssignment, pageData } from '../src/node/commands.js';
import { buildPage } from '../src/node/page.js';
import { listTemplates } from '../src/node/init.js';
import { packFacts } from '../src/core/facts.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'youping-demo-'));
const out = path.join(root, 'grades');
// 每位虛構學生的 repo 事實，網頁試跑規準時拿來重新判分
const facts = { a1: { label: '作業一的 repo，2026 年 10 月', students: [] }, a2: { label: '作業二的 repo，2026 年 11 月', students: [] } };
const collect = (id) => (student, repo) => facts[id].students.push(packFacts(student, repo));
try {
  const fx = makeFixtures(root);
  await grade({ rubricFile: 'rubrics/a1.yml', roster: fx.one, out, inspect: collect('a1'), now: '2026-10-10T02:00:00.000Z' });
  override(out, 'a1', [
    { student: 'DEMO03', rule: 'ontime', status: 'fail', points: 5, reason: '晚了 10 秒，酌給一半' },
    { student: 'DEMO10', rule: 'branch', status: 'pass', reason: '合併紀錄看得到 feature/ci，刪分支是好習慣' },
    { student: 'DEMO11', rule: 'commits', status: 'pass', reason: '我 clone 時加了 depth 1，網頁上看有 4 個' },
    { student: 'DEMO11', rule: 'branch', status: 'pass', reason: '網頁上看得到 feature/ci' },
    { student: 'DEMO11', rule: 'merge', status: 'pass', reason: '網頁上看得到 merge commit' },
    { student: 'DEMO12', rule: 'ontime', status: 'pass', reason: '電腦時鐘跑掉，GitHub 推送紀錄在期限前' },
  ], '2026-10-10T03:20:00.000Z');
  finalize(out, 'a1', { now: '2026-10-10T03:30:00.000Z' });

  await grade({ rubricFile: 'rubrics/a2.yml', roster: fx.two, out, inspect: collect('a2'), allowFile: true, now: '2026-11-14T02:00:00.000Z' });
  override(out, 'a2', [
    { student: 'DEMO05', rule: 'pr', status: 'pass', reason: 'PR 頁面看過，兩個都在' },
    { student: 'DEMO08', rule: 'authors', status: 'fail', reason: '兩個信箱都是本人，沒有同學參與' },
  ], '2026-11-14T03:00:00.000Z');

  const assignments = ['a1', 'a2'].map((id) => pageData(loadAssignment(out, id)));
  // 示範頁不需要露出這台電腦的暫存路徑
  for (const a of assignments) for (const s of a.students) s.repo = `https://example.invalid/${s.id}/${a.assignment.id}.git`;
  fs.mkdirSync('dist', { recursive: true });
  // 示範頁可能放在別的網站的框架裡，由對方管安全政策，所以這裡不另外加
  const font = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&display=swap">';
  const html = buildPage({ demo: true, assignments, facts, templates: listTemplates() }, { csp: false, entry: 'workbench.js' }).replace('<title>', () => `${font}\n<title>`);
  if (html.includes(root)) throw new Error('示範頁裡有本機路徑');
  fs.writeFileSync('dist/index.html', html);

  fs.mkdirSync('docs/sample', { recursive: true });
  fs.copyFileSync(path.join(out, 'a2', 'grades.csv'), 'docs/sample/a2-grades.csv');
  fs.copyFileSync(path.join(out, 'a2', 'feedback', 'DEMO08.md'), 'docs/sample/a2-DEMO08.md');
  // 給瀏覽器測試用的正式報表與成績檔
  if (process.argv[2]) {
    fs.mkdirSync(process.argv[2], { recursive: true });
    for (const n of ['report.html', 'results.json', 'overrides.json']) fs.copyFileSync(path.join(out, 'a2', n), path.join(process.argv[2], n));
  }
  console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
