// 同時批改好幾位學生。讀 git 用的是會停住整個執行緒的寫法，所以要開多條執行緒才會真的同時跑。
import { Worker } from 'node:worker_threads';
import { gradeStudent } from '../core/grade.js';
import { gradeOne } from './worker.js';

export const MAX_JOBS = 16;
/** 時間多半花在等下載，不是在算，所以不看核心數。再多的話，下載會互相搶網路，也可能被對方網站擋 */
const DEFAULT_JOBS = 4;

export function parseJobs(text) {
  if (text === undefined) return DEFAULT_JOBS;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > MAX_JOBS) throw new Error(`--jobs 要是 1 到 ${MAX_JOBS} 的整數`);
  return n;
}

/**
 * 結果照名單順序回報：後面的先做完，也要等前面的。
 * 這樣不管開幾條，畫面與檔案都一模一樣。
 */
export async function gradeAll(students, job, { jobs = 1, onStudent = () => {} } = {}) {
  const results = new Array(students.length);
  let shown = 0;
  const finish = (index, item) => {
    results[index] = item;
    while (shown < students.length && results[shown]) { const r = results[shown++]; onStudent(r.result, r.ms); }
  };
  const lanes = Math.min(jobs, students.length);
  if (lanes <= 1) {
    for (const [i, s] of students.entries()) finish(i, await gradeOne(s, job));
    return results.map((r) => r.result);
  }

  let next = 0;
  await Promise.all(Array.from({ length: lanes }, () => new Promise((resolve, reject) => {
    let worker;
    let busy = null;
    const give = () => {
      if (next >= students.length) { busy = null; worker.terminate().then(resolve, reject); return; }
      busy = next++;
      worker.postMessage({ index: busy, student: students[busy] });
    };
    const start = () => {
      worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: { youping: true, job } });
      worker.on('message', ({ index, result, ms }) => { try { finish(index, { result, ms }); give(); } catch (e) { worker.terminate(); reject(e); } });
      worker.on('error', (e) => {
        // 一位學生的 repo 讓執行緒倒掉，只影響那一位，其他人繼續
        if (busy === null) { reject(e); return; }
        const s = students[busy];
        try { finish(busy, { result: gradeStudent(job.rubric, s.folder ? { ...s, repo: '' } : s, { error: `處理時中斷（${e.code ?? e.name}）` }), ms: 0 }); start(); } catch (err) { reject(err); }
      });
      give();
    };
    start();
  })));
  return results.map((r) => r.result);
}
