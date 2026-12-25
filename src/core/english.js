// 檢查結果的英文對照，只給英文回信用。
// 檢查器說的話就這幾種句型，所以用對照表，不用機器翻譯，才不會多講或講錯。
// 對不到的句子回傳 null，由呼叫的人決定略過，不能硬湊。

const plural = (n, word) => `${n} ${word}${Number(n) === 1 ? '' : 's'}`;
const items = (s) => s.split('、').join(', ');
// 「不到 1 分鐘」要先換，不然裡面的「1 分」會先被換掉，剩下半句中文
const span = (s) => s.replace('不到 1 分鐘', 'less than 1 minute').replace(/(\d+) 天/, (_, n) => plural(n, 'day')).replace(/(\d+) 小時/, (_, n) => plural(n, 'hour')).replace(/(\d+) 分/, (_, n) => plural(n, 'minute'));
const commits = (n, extra) => `${plural(n, 'commit')}${extra ? ' (merge commits not counted)' : ''}`;
const missing = (s) => items(s).replaceAll('觸發條件 ', 'trigger ').replaceAll('使用 ', 'step using ').replace(/執行符合 (.+) 的指令/, 'command matching $1');

const SUMMARY = [
  [/^找到分支 (.+)$/, (m) => `branch ${m[1]} was found`],
  [/^找到 (.+)$/, (m) => `${m[1]} was found`],
  [/^大小寫不同：只有 (.+)$/, (m) => `the letter case is different, only ${m[1]} was found`],
  [/^找不到分支 (.+)$/, (m) => `branch ${items(m[1])} was not found`],
  [/^找不到 (.+)$/, (m) => `${items(m[1])} was not found`],
  [/^(.+) 第 (\d+) 行符合$/, (m) => `line ${m[2]} of ${m[1]} meets the requirement`],
  [/^看過 (\d+) 個檔案，沒有符合的內容$/, (m) => `${plural(m[1], 'file')} checked, no matching content was found`],
  [/^沒有 workflow 檔$/, () => 'no workflow file was found'],
  [/^缺少：(.+)$/, (m) => `missing ${missing(m[1])}`],
  [/^(.+) 符合$/, (m) => `${m[1]} meets the requirement`],
  [/^有 (\d+) 個 commit(（不含合併）)?，上限 (\d+)$/, (m) => `there are ${commits(m[1], m[2])}, the maximum is ${m[3]}`],
  [/^只有 (\d+) 個 commit(（不含合併）)?，需要 (\d+)$/, (m) => `only ${commits(m[1], m[2])} found, ${m[3]} required`],
  [/^有 (\d+) 個 commit(（不含合併）)?$/, (m) => `${commits(m[1], m[2])} found`],
  [/^只有 (\d+) 位作者，需要 (\d+)$/, (m) => `only ${plural(m[1], 'author')} found, ${m[2]} required`],
  [/^有 (\d+) 位作者，上限 (\d+)$/, (m) => `there are ${plural(m[1], 'author')}, the maximum is ${m[2]}`],
  [/^有 (\d+) 位作者$/, (m) => `${plural(m[1], 'author')} found`],
  [/^沒有任何 commit$/, () => 'the repository has no commits'],
  [/^有 (\d+) 個 commit 超過期限，最晚的晚了 (.+)$/, (m) => `${plural(m[1], 'commit')} made after the deadline, the last one was late by ${span(m[2])}`],
  [/^在寬限時間內，晚了 (.+)$/, (m) => `submitted within the grace period, late by ${span(m[1])}`],
  [/^期限前完成$/, () => 'submitted before the deadline'],
  [/^遠端有 (\d+) 個 PR，需要 (\d+)$/, (m) => `${plural(m[1], 'pull request')} found, ${m[2]} required`],
  [/^有 (\d+) 個 PR$/, (m) => `${plural(m[1], 'pull request')} found`],
  [/^有 (\d+) 個 merge commit，需要 (\d+)$/, (m) => `${plural(m[1], 'merge commit')} found, ${m[2]} required`],
  [/^有 (\d+) 個 merge commit$/, (m) => `${plural(m[1], 'merge commit')} found`],
  [/^只有同步用的 merge，沒有合併功能分支$/, () => 'the only merges are syncs with the main branch, no feature branch was merged'],
  [/^有 (\d+) 次 (squash|rebase)，和原分支比對相符$/, (m) => `${plural(m[1], `${m[2]} merge`)} found, matching the original branch`],
  [/^主線上沒有任何 commit 可能來自 (squash|rebase)$/, (m) => `no commit on the main branch could come from a ${m[1]} merge`],
  [/^沒有 (squash|rebase) 的痕跡，但歷史無法證明沒做過$/, (m) => `no trace of a ${m[1]} merge was found in the history`],
  // 以下只會出現在證據後面
  [/^大小寫與要求不同$/, () => 'the letter case is different from the requirement'],
  [/^沒有符合的內容$/, () => 'no matching content'],
  [/^作者 (.+)$/, (m) => `author ${m[1]}`],
  [/^([\d-]+ [\d:]+) 提交：(.*)$/, (m) => `committed at ${m[1]}, "${m[2]}"`],
  [/^最後提交 ([\d-]+ [\d:]+)$/, (m) => `last commit at ${m[1]}`],
  [/^只是同步主線：(.*)$/, (m) => `only a sync with the main branch, "${m[1]}"`],
  [/^內容等於 (.+) 的 (\d+) 個 commit 加總$/, (m) => `same content as the ${plural(m[2], 'commit')} of ${m[1]} combined`],
  [/^內容與 (.+) 的 ([0-9a-f]{7}) 相同，hash 不同$/, (m) => `same content as ${m[2]} of ${m[1]}, with a different hash`],
  [/^觸發條件 (.+)$/, (m) => `trigger ${m[1]}`],
  [/^使用 (.+)$/, (m) => `uses ${m[1]}`],
  [/^執行 (.+)$/, (m) => `runs ${m[1]}`],
];

function phrase(text) {
  for (const [re, say] of SUMMARY) { const m = re.exec(text); if (m) return say(m); }
  return null;
}

/** 組合條件會用「；」接起來，拆開逐句對照，有一句對不到就整段不用 */
export function toEnglish(text) {
  const parts = text.split('；').map((p) => phrase(p.replace(/^(反向條件：)+/, '')));
  return parts.includes(null) ? null : parts.join('; ');
}

const listOf = (v) => [v].flat().join(', ');

/** 用檢查條件本身描述這一題要什麼 */
export function requirementInEnglish(check) {
  const c = check;
  const atLeast = (n, word) => `at least ${plural(n ?? 1, word)}`;
  switch (c.type) {
    case 'file_exists': return `${listOf(c.path)} must exist, with the same letter case`;
    case 'file_contains': return `${listOf(c.path)} must have a line that matches ${c.pattern}`;
    case 'workflow': return `a GitHub Actions workflow must have ${[c.on && `the trigger ${listOf(c.on)}`, c.uses && `a step using ${listOf(c.uses)}`, c.run && `a command that matches ${c.run}`].filter(Boolean).join(', ')}`;
    case 'commits': return `the history must have ${atLeast(c.min, 'commit')}${c.max === undefined ? '' : ` and at most ${c.max}`}`;
    case 'authors': return `the history must have ${[c.min !== undefined && atLeast(c.min, 'author'), c.max !== undefined && `at most ${plural(c.max, 'author')}`].filter(Boolean).join(' and ')}`;
    case 'deadline': return 'all commits must be made before the deadline';
    case 'branch': return `there must be a branch named ${listOf(c.name)}`;
    case 'pull_request': return `there must be ${atLeast(c.min, 'pull request')}`;
    case 'merge': return c.method === 'merge' ? `there must be ${atLeast(c.min, 'merge commit')} from a feature branch` : `there must be ${atLeast(c.min, `${c.method} merge`)}`;
    case 'all': return c.checks.map(requirementInEnglish).join('; and ');
    case 'any': return `one of these is enough: ${c.checks.map(requirementInEnglish).join('; or ')}`;
    case 'not': return `this must not be the case: ${requirementInEnglish(c.check)}`;
    default: return 'this part is checked by the TA';
  }
}
