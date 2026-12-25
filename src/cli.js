#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { diff, grade, loadRubric, loadAssignment, exportAll, override, finalize, unlock } from './node/commands.js';
import { init } from './node/init.js';
import { parseJobs } from './node/pool.js';
import { STATUS_TEXT } from './core/status.js';
import { cleanText, evidenceLabel } from './core/text.js';
import { formatTime } from './core/time.js';

const HELP = `有憑：每一分都附證據的 Git 作業批改工具

youping init [規準檔] [--template basic|ci|pr] [--id a3] [--title 名稱] [--due "2027-03-15 23:59"]
             [--timezone Asia/Taipei] [--grace 30] [--points readme=10,ci=0]
                                              產生規準。沒給參數就一題一題問，配分 0 代表不要那一題
youping check <規準檔>                        檢查規準有沒有寫錯
youping grade <規準檔> --roster 名單.csv      批改。也可以用 --repos 資料夾
             [--jobs 4]                       同時處理幾個 repo，1 到 16
youping diff <作業> [--since 舊結果]          重跑之後誰的分數變了、為什麼。不給 --since 就跟上一次比
youping show <作業> <學號>                    列出一位學生的分數與證據
youping override <作業> <學號> <規則> pass|fail|undo --reason "原因" [--points 分數] [--by 名字]
youping import <作業> <報表匯出的.json>       匯入在網頁報表做的人工決定
youping export <作業>                         重新產生 CSV、回饋與報表
youping finalize <作業> [--allow-pending]     定案並鎖定
youping unlock <作業> --reason "原因"         解除鎖定
youping verify <作業>                         檢查定案後有沒有被改過

共用選項：--out 成績資料夾（預設 grades）`;

function printSummary({ results, view, orphans, store }) {
  const pending = view.reduce((n, s) => n + s.pendingCount, 0);
  console.log(`\n${results.assignment.title}：${view.length} 位，${pending} 項需人工確認`);
  for (const o of orphans) console.log(`注意：${o.student} 的 ${o.rule} 有人工決定，但名單或規準裡已經沒有這一項，紀錄仍保留`);
  for (const s of view) for (const r of s.rules) if (r.stale) console.log(`注意：${s.id} 的 ${r.id} 人工決定之後，批改的版本已經不同`);
  for (const s of view) for (const r of s.rules) if (r.expired) console.log(`注意：${s.id} 的 ${r.id} 規準改過，先前的人工決定（${STATUS_TEXT[r.expired.status]} ${r.expired.points} 分，${cleanText(r.expired.reason)}）要重新確認`);
  console.log(`輸出在 ${store.dir}`);
}

function show({ results, view }, studentId) {
  const s = view.find((x) => x.id === studentId);
  if (!s) throw new Error(`名單裡沒有「${studentId}」`);
  const tz = results.assignment.deadline?.timezone;
  console.log(`${s.id} ${s.name}  ${s.score} / ${results.assignment.total}${s.pendingCount ? `（另有 ${s.pendingPoints} 分待確認）` : ''}`);
  for (const r of s.rules) {
    const rule = results.assignment.rules.find((x) => x.id === r.id);
    console.log(`\n${STATUS_TEXT[r.status]}  ${r.points}/${r.max}  ${rule.title}  [${r.id}]`);
    if (r.by === 'human') console.log(`  人工決定：${r.override.reason}（${r.override.by}，${formatTime(r.override.at, tz)}）\n  機器原判：${STATUS_TEXT[r.machineStatus]}`);
    console.log(`  ${cleanText(r.summary)}`);
    for (const e of r.evidence) console.log(`  · ${cleanText(evidenceLabel(e))}  ${cleanText(e.text)}`);
  }
}

function printDiff(d) {
  const tz = d.current.assignment.deadline?.timezone;
  const signed = (n) => (n > 0 ? `+${n}` : String(n));
  const lines = (list) => list.map((s) => cleanText(s)).join('、');
  console.log(`${d.current.assignment.title}\n舊：${formatTime(d.old.generatedAt, tz)}\n新：${formatTime(d.current.generatedAt, tz)}`);
  if (d.added.length) console.log(`\n新加入：${lines(d.added)}`);
  if (d.removed.length) console.log(`\n已不在名單：${lines(d.removed)}`);
  for (const s of d.changed) {
    console.log(`\n${cleanText(`${s.id} ${s.name}`).trim()}  ${s.from} → ${s.to}`);
    for (const why of s.reasons) console.log(`  ${cleanText(why)}`);
    for (const r of s.rules) {
      console.log(`  ${cleanText(r.title)}  ${[r.from, r.to].filter(Boolean).join(' → ')}（${signed(r.delta)}）`);
      for (const why of r.why) console.log(`    · ${cleanText(why)}`);
    }
  }
  console.log(`\n${d.changed.length} 位有變化，${d.same} 位跟之前一樣`);
}

async function main() {
  const { values: v, positionals: [cmd, ...args] } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', default: 'grades' }, roster: { type: 'string' }, repos: { type: 'string' }, reason: { type: 'string' },
      points: { type: 'string' }, template: { type: 'string' }, id: { type: 'string' }, title: { type: 'string' }, due: { type: 'string' }, timezone: { type: 'string' }, grace: { type: 'string' }, since: { type: 'string' }, jobs: { type: 'string' }, by: { type: 'string' }, 'allow-pending': { type: 'boolean' }, 'allow-file-url': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help || !cmd) { console.log(HELP); return; }
  const need = (n, what) => { if (args.length < n) throw new Error(`少了參數：${what}`); };

  switch (cmd) {
    case 'init': {
      // 有給 --id 就當作在腳本裡用，不發問。沒給又不是在終端機，就直接說缺什麼
      const ask = v.id === undefined && process.stdin.isTTY;
      const { file, rubric } = await init({ ...v, file: args[0] }, { io: ask ? { input: process.stdin, output: process.stdout } : null });
      console.log(`已寫入 ${file}：${rubric.rules.length} 條規則，共 ${rubric.total} 分\n下一步：youping grade ${file} --roster 名單.csv`);
      break;
    }
    case 'diff': need(1, '作業'); printDiff(diff(v.out, args[0], v.since)); break;
    case 'check': {
      need(1, '規準檔');
      const { rubric } = loadRubric(args[0]);
      console.log(`${rubric.id}：${rubric.rules.length} 條規則，共 ${rubric.total} 分，沒有問題`);
      if (rubric.deadline) console.log(`期限 ${formatTime(rubric.deadline.dueMs, rubric.deadline.timezone)}，含寬限到 ${formatTime(rubric.deadline.limitMs, rubric.deadline.timezone)}（${rubric.deadline.timezone}）`);
      break;
    }
    case 'grade': {
      need(1, '規準檔');
      const jobs = parseJobs(v.jobs);
      const t0 = performance.now();
      printSummary(await grade({
        rubricFile: args[0], roster: v.roster, repos: v.repos, out: v.out, jobs, allowFile: v['allow-file-url'],
        onStudent: (s, ms) => {
          const n = (st) => s.rules.filter((r) => r.status === st).length;
          console.log(`${cleanText(s.id)}  通過 ${n('pass')}  不通過 ${n('fail')}  需確認 ${n('review')}  ${Math.round(ms)} ms${s.error ? `  ${s.error}` : ''}`);
        },
      }));
      console.log(`共花 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`);
      break;
    }
    case 'show': need(2, '作業與學號'); show(loadAssignment(v.out, args[0]), args[1]); break;
    case 'override': {
      need(4, '作業、學號、規則、決定');
      const [id, student, rule, decision] = args;
      printSummary(override(v.out, id, [{ student, rule, status: decision, revoke: decision === 'undo', reason: v.reason, by: v.by, points: v.points === undefined ? undefined : v.points.trim() ? Number(v.points) : NaN }]));
      break;
    }
    case 'import': {
      need(2, '作業與 JSON 檔');
      const list = JSON.parse(fs.readFileSync(args[1], 'utf8'));
      if (!Array.isArray(list) || !list.length) throw new Error('檔案裡沒有人工決定');
      printSummary(override(v.out, args[0], list));
      break;
    }
    case 'export': need(1, '作業'); printSummary(exportAll(v.out, args[0])); break;
    case 'finalize': need(1, '作業'); printSummary(finalize(v.out, args[0], { by: v.by, allowPending: v['allow-pending'] })); console.log('已定案並鎖定'); break;
    case 'unlock': need(1, '作業'); unlock(v.out, args[0], { by: v.by, reason: v.reason }); console.log('已解除鎖定，原因已留在 history.json'); break;
    case 'verify': {
      need(1, '作業');
      const { store, lock } = loadAssignment(v.out, args[0]);
      if (!lock) console.log('尚未定案');
      else if (store.intact()) console.log(`${lock.at} 定案，內容沒有被改過`);
      else throw new Error('定案後 results.json 或 overrides.json 被改過');
      break;
    }
    default: throw new Error(`沒有「${cmd}」這個指令，用 --help 看說明`);
  }
}

main().catch((e) => { console.error(`錯誤：${e.message}`); process.exitCode = 1; });
