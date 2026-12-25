// 所有檢查器。每個都吃 repo 快照，回傳 { status, summary, evidence }。
// 原則：能確定才判通過或不通過，其餘一律交給人。
import { PASS, FAIL, REVIEW, allOf, anyOf, notOf } from './status.js';
import { globToRegExp } from './glob.js';
import { compilePattern } from './rubric.js';
import { formatTime, formatSpan } from './time.js';
import { classifyMergeCommits, traceRewrites, prNumberInSubject } from './merges.js';
import { inspectWorkflow } from './workflow.js';

const DAY = 86_400_000;
const MAX_LINE = 2000;
const result = (status, summary, evidence = []) => ({ status, summary, evidence });
const list = (v) => [v].flat();

export const commitEvidence = (c, text) => ({ kind: 'commit', hash: c.hash, text: text ?? c.subject });
const fileEvidence = (path, line, text) => ({ kind: 'file', path, line: line ?? null, text: text ?? '' });

const PROBLEM_TEXT = {
  symlink: '這是符號連結，為了安全不跟過去',
  submodule: '這是 submodule，不會下載',
  too_large: '檔案太大，沒有讀取',
  binary: '不是文字檔',
  lfs: '這是 Git LFS 指標，內容不在 repo 裡',
  yaml: 'YAML 解析失敗',
  encoding: '不是 UTF-8 編碼，中文讀不出來',
};

function findFiles(repo, globs) {
  const res = list(globs).map((g) => globToRegExp(g));
  return repo.files.filter((f) => res.some((r) => r.test(f.path)));
}

/** 讀不到完整歷史時，「沒看到」不等於「沒有」 */
const historyIsPartial = (repo) => repo.shallow || repo.truncated;
const partialNote = '這個 repo 的歷史不完整（shallow clone 或太長），看不到全部 commit';

const checkers = {
  file_exists(check, repo) {
    const found = findFiles(repo, check.path);
    const real = found.filter((f) => f.type === 'file');
    if (real.length) return result(PASS, `找到 ${real[0].path}`, real.slice(0, 3).map((f) => fileEvidence(f.path)));
    if (found.length) return result(REVIEW, `${found[0].path} 不是一般檔案`, found.slice(0, 3).map((f) => fileEvidence(f.path, null, PROBLEM_TEXT[f.type])));
    // 大小寫不同是最常見的「我明明有交」，先把線索附上，學生來信時就有答案
    const loose = list(check.path).map((g) => globToRegExp(g, 'i'));
    const near = repo.files.filter((f) => loose.some((r) => r.test(f.path))).slice(0, 3);
    return result(FAIL, near.length ? `大小寫不同：只有 ${near[0].path}` : `找不到 ${list(check.path).join('、')}`, near.map((f) => fileEvidence(f.path, null, '大小寫與要求不同')));
  },

  file_contains(check, repo) {
    const re = compilePattern(check.pattern, check.ignore_case);
    const files = findFiles(repo, check.path);
    if (!files.length) return result(FAIL, `找不到 ${list(check.path).join('、')}`);
    const doubts = [];
    for (const f of files) {
      const { text, problem, lossy } = repo.readText(f.path);
      if (problem) { doubts.push(fileEvidence(f.path, null, PROBLEM_TEXT[problem])); continue; }
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].length > MAX_LINE) { doubts.push(fileEvidence(f.path, i + 1, '這一行太長，沒有比對')); continue; }
        if (re.test(lines[i])) return result(PASS, `${f.path} 第 ${i + 1} 行符合`, [fileEvidence(f.path, i + 1, lines[i].trim().slice(0, 160))]);
      }
      if (lossy) doubts.push(fileEvidence(f.path, null, PROBLEM_TEXT.encoding));
    }
    if (doubts.length) return result(REVIEW, '有檔案沒辦法完整讀取', doubts.slice(0, 3));
    return result(FAIL, `看過 ${files.length} 個檔案，沒有符合的內容`, files.slice(0, 3).map((f) => fileEvidence(f.path, null, '沒有符合的內容')));
  },

  workflow(check, repo) {
    const files = findFiles(repo, check.path ?? '.github/workflows/*.{yml,yaml}');
    if (!files.length) return result(FAIL, '沒有 workflow 檔');
    const want = { on: check.on, uses: check.uses, run: check.run ? compilePattern(check.run) : null };
    const doubts = [];
    const misses = [];
    for (const f of files) {
      const read = repo.readWorkflow(f.path);
      if (read.problem) { doubts.push(fileEvidence(f.path, read.line, read.detail ?? PROBLEM_TEXT[read.problem])); continue; }
      const { missing, hits, doubt } = inspectWorkflow(read.doc, want, read.lineOf, repo.branches.map((b) => b.name));
      if (doubt) { doubts.push(fileEvidence(f.path, null, doubt)); continue; }
      // 條件要在同一份 workflow 裡湊齊，A 檔有觸發、B 檔有測試不算數
      if (!missing.length) return result(PASS, `${f.path} 符合`, hits.map((h) => fileEvidence(f.path, h.line, h.text)));
      misses.push(fileEvidence(f.path, null, `缺少：${missing.join('、')}`));
    }
    if (doubts.length) return result(REVIEW, '有 workflow 沒辦法確定', [...doubts, ...misses].slice(0, 4));
    return result(FAIL, misses[0].text, misses.slice(0, 4));
  },

  commits(check, repo) {
    const counted = check.include_merges ? repo.commits : repo.commits.filter((c) => c.parents.length < 2);
    const n = counted.length;
    const what = check.include_merges ? 'commit' : 'commit（不含合併）';
    const ev = counted.slice(0, 3).map((c) => commitEvidence(c));
    if (n > (check.max ?? Infinity)) return result(FAIL, `有 ${n} 個 ${what}，上限 ${check.max}`, ev);
    if (n < check.min) return historyIsPartial(repo) ? result(REVIEW, partialNote, ev) : result(FAIL, `只有 ${n} 個 ${what}，需要 ${check.min}`, ev);
    if (check.max !== undefined && historyIsPartial(repo)) return result(REVIEW, partialNote, ev);
    return result(PASS, `有 ${n} 個 ${what}`, ev);
  },

  authors(check, repo) {
    const people = new Map();
    const helpers = new Set();
    for (const c of repo.commits) {
      const email = c.authorEmail.toLowerCase();
      if (/\[bot\]/.test(c.authorName) || /\[bot\]@/.test(email)) continue;
      if (!people.has(email)) people.set(email, c);
      for (const h of c.coAuthors ?? []) helpers.add((/<([^>]+)>/.exec(h)?.[1] ?? h).trim().toLowerCase());
    }
    for (const e of people.keys()) helpers.delete(e);
    const n = people.size;
    const names = new Set([...people.values()].map((c) => c.authorName.trim().toLowerCase())).size;
    // 只列名字：信箱是個資，沒必要抄進報表
    const ev = [...people.values()].slice(0, 5).map((c) => commitEvidence(c, `作者 ${c.authorName}`));
    const min = check.min ?? 0;
    const max = check.max ?? Infinity;
    // squash 之後，隊友只會留在訊息的 Co-authored-by。那是可以手打的字，所以算線索，不算證明
    if (n < min && n + helpers.size >= min) return result(REVIEW, `有 ${n} 位作者，另有 ${helpers.size} 位只寫在 Co-authored-by`, ev);
    if (n < min) return historyIsPartial(repo) ? result(REVIEW, partialNote, ev) : result(FAIL, `只有 ${n} 位作者，需要 ${min}`, ev);
    if (names < min) return result(REVIEW, `有 ${n} 個信箱但只有 ${names} 個名字，可能是同一個人`, ev);
    if (names > max) return result(FAIL, `有 ${names} 位作者，上限 ${max}`, ev);
    if (n > max) return result(REVIEW, `有 ${n} 個信箱但只有 ${names} 個名字，可能是同一個人`, ev);
    if (check.max !== undefined && historyIsPartial(repo)) return result(REVIEW, partialNote, ev);
    return result(PASS, `有 ${n} 位作者`, ev);
  },

  deadline(_check, repo, { rubric }) {
    const { dueMs, limitMs, timezone } = rubric.deadline;
    const show = (iso) => formatTime(iso, timezone);
    if (!repo.commits.length) return result(FAIL, '沒有任何 commit');
    const stamped = repo.commits.map((c) => ({ c, author: Date.parse(c.authoredAt), commit: Date.parse(c.committedAt) }));
    const broken = stamped.filter((s) => !Number.isFinite(s.author) || !Number.isFinite(s.commit));
    if (broken.length) return result(REVIEW, 'commit 的時間無法辨識', broken.slice(0, 3).map((s) => commitEvidence(s.c)));

    const late = stamped.filter((s) => s.commit > limitMs);
    const surelyLate = late.filter((s) => s.author > limitMs);
    if (surelyLate.length) {
      const worst = surelyLate.reduce((a, b) => (b.commit > a.commit ? b : a));
      return result(FAIL, `有 ${surelyLate.length} 個 commit 超過期限，最晚的晚了 ${formatSpan(worst.commit - limitMs)}`,
        surelyLate.slice(0, 3).map((s) => commitEvidence(s.c, `${show(s.c.committedAt)} 提交：${s.c.subject}`)));
    }
    if (late.length) {
      return result(REVIEW, '內容在期限前寫好，但期限後才 rebase 或合併',
        late.slice(0, 3).map((s) => commitEvidence(s.c, `作者時間 ${show(s.c.authoredAt)}，提交時間 ${show(s.c.committedAt)}`)));
    }
    // 子 commit 比父 commit 早很多，代表時鐘亂了或日期被改過
    const at = new Map(stamped.map((s) => [s.c.hash, s.commit]));
    const odd = stamped.filter((s) => s.c.parents.some((p) => at.has(p) && at.get(p) - s.commit > DAY));
    if (odd.length) return result(REVIEW, 'commit 時間前後矛盾，可能改過日期或電腦時鐘不準', odd.slice(0, 3).map((s) => commitEvidence(s.c, `提交時間 ${show(s.c.committedAt)}，比上一個 commit 還早`)));

    const last = stamped.reduce((a, b) => (b.commit > a.commit ? b : a));
    const ev = [commitEvidence(last.c, `最後提交 ${show(last.c.committedAt)}`)];
    return last.commit > dueMs
      ? result(PASS, `在寬限時間內，晚了 ${formatSpan(last.commit - dueMs)}`, ev)
      : result(PASS, '期限前完成', ev);
  },

  branch(check, repo) {
    const res = list(check.name).map((g) => globToRegExp(g));
    const found = repo.branches.filter((b) => res.some((r) => r.test(b.name)));
    if (found.length) return result(PASS, `找到分支 ${found[0].name}`, found.slice(0, 3).map((b) => ({ kind: 'branch', name: b.name, hash: b.hash, text: '' })));
    // 合併後順手刪掉分支是好習慣，不該直接當作沒做過
    const trace = repo.commits.find((c) => {
      const m = /^Merge (?:pull request #\d+ from [^/\s]+\/|branch '|remote-tracking branch '(?:origin\/)?)([^'\s]+)/.exec(c.subject);
      return m && res.some((r) => r.test(m[1]));
    });
    if (trace) return result(REVIEW, '分支已經不在，但合併紀錄提過它', [commitEvidence(trace)]);
    if (repo.branchesPartial || historyIsPartial(repo)) return result(REVIEW, '這份 clone 沒有帶齊所有分支，看不到不等於沒有');
    if (repo.pulls.length) return result(REVIEW, '分支不在了，但有 PR，請到 PR 頁面看原本的分支名稱', repo.pulls.slice(0, 3).map((p) => ({ kind: 'branch', name: `PR #${p.number}`, hash: p.hash, text: '' })));
    return result(FAIL, `找不到分支 ${list(check.name).join('、')}`);
  },

  pull_request(check, repo) {
    const min = check.min ?? 1;
    // GitHub 會替每個 PR 保留 refs/pull/N/head，這個參照不是學生自己推得上去的
    if (repo.pulls.length >= min) {
      return result(PASS, `有 ${repo.pulls.length} 個 PR`, repo.pulls.slice(0, 3).map((p) => ({ kind: 'branch', name: `PR #${p.number}`, hash: p.hash, text: '' })));
    }
    if (repo.pullsComplete) return result(FAIL, `遠端有 ${repo.pulls.length} 個 PR，需要 ${min}`);
    const byNumber = new Map();
    for (const c of repo.commits) {
      const n = prNumberInSubject(c.subject);
      if (n !== null && !byNumber.has(n)) byNumber.set(n, c);
    }
    const ev = [...byNumber.values()].slice(0, 3).map((c) => commitEvidence(c));
    // 就算提交者寫著 GitHub 也不算證明，那個信箱任何人都能用 git config 設成一樣
    if (byNumber.size) return result(REVIEW, '標題帶有 PR 編號，但本機歷史無法證明真的開過 PR', ev);
    return result(REVIEW, '本機歷史看不到 PR 編號，請到 GitHub 的 PR 頁面確認');
  },

  merge(check, repo) {
    const min = check.min ?? 1;
    const none = check.when_no_trace === 'fail' ? FAIL : REVIEW;
    if (!repo.commits.length) return result(FAIL, '沒有任何 commit');
    if (check.method === 'merge') {
      const merges = classifyMergeCommits(repo.commits, repo.ref);
      const real = merges.filter((m) => m.kind !== 'sync');
      if (real.length >= min) return result(PASS, `有 ${real.length} 個 merge commit`, real.slice(0, 3).map((m) => commitEvidence(m.commit)));
      if (historyIsPartial(repo)) return result(REVIEW, partialNote);
      const sync = merges.filter((m) => m.kind === 'sync').slice(0, 3).map((m) => commitEvidence(m.commit, `只是同步主線：${m.commit.subject}`));
      return result(FAIL, sync.length ? '只有同步用的 merge，沒有合併功能分支' : `有 ${real.length} 個 merge commit，需要 ${min}`, sync);
    }

    const name = check.method;
    const patches = repo.patches();
    const { proofs, hints, possible } = traceRewrites(name, repo.commits, patches, repo.ref);
    const ev = proofs.flatMap((p) => (name === 'squash'
      ? [commitEvidence(p.mainCommits[0], `內容等於 ${p.branch.name} 的 ${p.own.length} 個 commit 加總`)]
      : p.mainCommits.map((c, i) => commitEvidence(c, `內容與 ${p.branch.name} 的 ${p.own[i].hash.slice(0, 7)} 相同，hash 不同`))));
    if (proofs.length >= min) return result(PASS, `有 ${proofs.length} 次 ${name}，和原分支比對相符`, ev.slice(0, 4));
    const hintEv = [...ev, ...hints.map((h) => commitEvidence(h.commit, `${h.commit.subject}（${h.why}）`))].slice(0, 4);
    if (historyIsPartial(repo)) return result(REVIEW, partialNote, hintEv);
    if (repo.branchesPartial) return result(REVIEW, '這份 clone 沒有帶齊所有分支，沒辦法比對', hintEv);
    if (patches.incomplete) return result(REVIEW, '分支比對沒有完成（內容太大或太多）', hintEv);
    if (hints.length) return result(REVIEW, `像是 ${name}，但光看歷史無法確定`, hintEv);
    if (!possible) return result(FAIL, `主線上沒有任何 commit 可能來自 ${name}`, ev);
    return result(none, `沒有 ${name} 的痕跡，但歷史無法證明沒做過`, ev);
  },

  manual(check) {
    return result(REVIEW, check.hint ?? '這一項需要助教自己看');
  },

  all: (check, repo, ctx) => combine(allOf, check.checks, repo, ctx),
  any: (check, repo, ctx) => combine(anyOf, check.checks, repo, ctx),
  not(check, repo, ctx) {
    const r = runCheck(check.check, repo, ctx);
    return result(notOf(r.status), `反向條件：${r.summary}`, r.evidence);
  },
};

function combine(join, checks, repo, ctx) {
  const parts = checks.map((c) => runCheck(c, repo, ctx));
  const status = join(parts.map((p) => p.status));
  // 只列出決定結果的那幾項，助教不用自己猜是哪一項沒過
  const deciding = parts.filter((p) => p.status === status);
  const evidence = new Map(deciding.flatMap((p) => p.evidence).map((e) => [JSON.stringify(e), e])); // 去掉重複
  return result(status, deciding.map((p) => p.summary).join('；'), [...evidence.values()].slice(0, 6));
}

export function runCheck(check, repo, ctx) {
  return checkers[check.type](check, repo, ctx);
}
