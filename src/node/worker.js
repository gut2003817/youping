// 批改一位學生。主程式只開一條時直接呼叫，開多條時放在獨立的執行緒裡跑。
import path from 'node:path';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gradeStudent } from '../core/grade.js';
import { RepoError } from './safe-git.js';
import { snapshotFolder, snapshotUrl } from './snapshot.js';

async function takeSnapshot(student, workDir, options) {
  try {
    if (student.folder) return snapshotFolder(student.folder, workDir, options);
    if (!student.repo) throw new RepoError('名單沒有填 repo');
    return await snapshotUrl(student.repo, workDir, options);
  } catch (e) {
    if (e instanceof RepoError) return { error: e.message };
    return { error: `讀取時發生未預期的錯誤（${e.code ?? e.name}）` };
  }
}

export async function gradeOne(student, { rubric, workDir, allowFile, inspect }) {
  const t0 = performance.now();
  const repo = await takeSnapshot(student, workDir, { ref: rubric.ref, allowFile });
  // 報表只留網址或資料夾名稱，不洩漏助教電腦上的完整路徑
  const label = student.folder ? path.basename(student.folder) : student.repo;
  const result = gradeStudent(rubric, { ...student, repo: label }, repo);
  inspect?.(student, repo);
  return { result, ms: performance.now() - t0 };
}

if (!isMainThread && workerData?.youping) {
  parentPort.on('message', async ({ index, student }) => {
    parentPort.postMessage({ index, ...await gradeOne(student, workerData.job) });
  });
}
