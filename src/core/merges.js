// 從 git 歷史判斷合併方式。
//
// 三種方式留下的痕跡很不一樣：
// - merge commit：有兩個以上的 parent，看結構就能確定。
// - squash：分支上好幾個 commit 變成主線上的一個。結構上跟普通 commit 一模一樣。
// - rebase：分支上的 commit 換了 hash 搬到主線。結構上也跟普通 commit 一模一樣。
//
// 後兩種只有在「原本的分支還在」時才能拿內容指紋（patch-id）對起來。
// 對不起來時只剩標題的 (#12) 之類的線索，那是可以手打的文字，所以只算線索，不算證明。

const PR_MERGE = /^Merge pull request #(\d+)\b/;
const BRANCH_MERGE = /^Merge (?:remote-tracking )?branch '([^']+)'(?: of \S+)?(?: into '?([^'\s]+))?/;
const PR_SUFFIX = /\(#(\d+)\)\s*$/;

/** 沿著第一個 parent 走回起點，就是「主線」 */
export function firstParentChain(commits) {
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const chain = [];
  for (let c = commits[0]; c; c = byHash.get(c.parents[0])) chain.push(c);
  return chain;
}

/**
 * 併進來的是主線自己，才叫同步。
 * git merge origin/feature/x 與 git pull origin feature/x 的訊息很像同步，其實是真的合併。
 */
function isSync(subject, mainName) {
  const m = BRANCH_MERGE.exec(subject);
  if (!m) return false;
  const source = m[1].replace(/^(?:refs\/remotes\/)?(?:origin|upstream)\//, '');
  return ['main', 'master', mainName].includes(source) || source === m[2];
}

/** 把每個 merge commit 分成：PR 合併、一般分支合併、只是同步主線 */
export function classifyMergeCommits(commits, mainName = null) {
  return firstParentChain(commits).filter((c) => c.parents.length > 1).map((c) => {
    const pr = PR_MERGE.exec(c.subject);
    const kind = pr ? 'pr' : isSync(c.subject, mainName) ? 'sync' : 'branch';
    return { commit: c, kind, pr: pr ? Number(pr[1]) : null };
  });
}

export function prNumberInSubject(subject) {
  const m = PR_MERGE.exec(subject) ?? PR_SUFFIX.exec(subject);
  return m ? Number(m[1]) : null;
}

/**
 * 拿還在的分支跟主線對指紋。
 * patches.main：Map(hash → patchId)
 * patches.branches：[{ name, hash, commits:[{hash, patchId, committedAt}], totalPatchId }]
 */
export function matchBranches(commits, patches) {
  const line = firstParentChain(commits).reverse(); // 舊到新
  const place = new Map(line.map((c, i) => [c.hash, i]));
  const byPatch = new Map();
  for (const c of line) {
    const id = patches.main.get(c.hash);
    if (id) byPatch.set(id, [...(byPatch.get(id) ?? []), c]);
  }
  const later = (mainCommit, branchCommit) =>
    Date.parse(mainCommit.committedAt) >= Date.parse(branchCommit.committedAt);

  const found = [];
  const used = new Set(); // 同一個主線 commit 只能當一次證據，否則分支與 PR 參照會重複算
  for (const b of patches.branches) {
    // 空的 commit 沒有內容，rebase 時會被丟掉，不能拿來湊數
    const own = b.commits.filter((c) => c.patchId);
    const n = own.length;
    if (!n) continue;
    // 先試 rebase。分支做了又改回來時，總和會剛好等於其中一個 commit，先試 squash 就會誤判
    const start = n > 1 && (byPatch.get(own[0].patchId) ?? []).find((c) => {
      const at = place.get(c.hash);
      return own.every((bc, k) => {
        const mc = line[at + k];
        return mc && patches.main.get(mc.hash) === bc.patchId && !used.has(mc.hash) && later(mc, bc);
      });
    });
    if (start) {
      const at = place.get(start.hash);
      const mainCommits = line.slice(at, at + n);
      mainCommits.forEach((c) => used.add(c.hash));
      found.push({ method: 'rebase', branch: b, own, mainCommits });
      continue;
    }
    const total = (byPatch.get(b.totalPatchId) ?? []).find((c) => !used.has(c.hash) && later(c, own[n - 1]));
    if (total && b.totalPatchId) {
      used.add(total.hash);
      // 主線那個 commit 也等於分支上的某一個時，可能只是搬了一個過去，沒有人分得出來。
      const single = own.some((c) => c.patchId === b.totalPatchId);
      found.push({ method: single ? 'either' : 'squash', branch: b, own, mainCommits: [total] });
    }
  }
  return found;
}

/** 整理 squash 或 rebase 的證明、線索，以及「還有沒有可能」 */
export function traceRewrites(method, commits, patches, mainName = null) {
  const matches = matchBranches(commits, patches);
  const proofs = matches.filter((m) => m.method === method);
  const other = matches.filter((m) => m.method !== method && m.method !== 'either');
  const explained = new Set(other.flatMap((m) => m.mainCommits.map((c) => c.hash)));
  const proven = new Set(proofs.flatMap((m) => m.mainCommits.map((c) => c.hash)));

  // 主線上可能是 squash 或 rebase 產物的 commit：不是起點、不是 merge、也還沒被另一種方式解釋掉
  const candidates = firstParentChain(commits)
    .filter((c) => c.parents.length === 1 && !explained.has(c.hash) && !proven.has(c.hash));

  const hints = [];
  for (const m of matches.filter((x) => x.method === 'either')) {
    hints.push({ commit: m.mainCommits[0], why: `分支 ${m.branch.name} 的總改動等於其中一個 commit，squash 與 rebase 的結果相同` });
  }
  const hinted = new Set(hints.map((h) => h.commit.hash));
  for (const c of candidates) {
    if (hinted.has(c.hash)) continue;
    if (method === 'squash' && PR_SUFFIX.test(c.subject)) hints.push({ commit: c, why: '標題帶有 PR 編號，像是 squash，但找不到原本的分支可以比對' });
    if (method === 'rebase' && c.authoredAt !== c.committedAt && !PR_SUFFIX.test(c.subject)) hints.push({ commit: c, why: '作者時間與提交時間不同，像是被 rebase 過，但 amend 也會這樣' });
  }
  // 主線曾經反向併進功能分支時，第一個 parent 那條線不一定是原本的主線，不能說沒有可能
  const tangled = classifyMergeCommits(commits, mainName).some((m) => m.kind === 'sync');
  return { proofs, hints, possible: candidates.length > 0 || tangled };
}
