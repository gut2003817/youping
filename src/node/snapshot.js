// 把一個 repo 變成純資料的「快照」，core 只看快照，不碰 git 也不碰磁碟。
import { parseWorkflow } from '../yaml.js';
import { LIMITS, RepoError, openLocal, openRemote, run } from './safe-git.js';

const MAIN_PATCHES = 1000;
const LOG_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%s%x00%(trailers:key=Co-authored-by,valueonly,separator=%x1f)';

function readLog(room, args) {
  const f = run(room, ['log', '-z', '--topo-order', `--format=${LOG_FORMAT}`, ...args, '--']).toString('utf8').split('\0');
  const commits = [];
  for (let i = 0; i + 9 < f.length; i += 10) {
    commits.push({
      hash: f[i], parents: f[i + 1] ? f[i + 1].split(' ') : [], authorName: f[i + 2], authorEmail: f[i + 3], authoredAt: f[i + 4],
      committerName: f[i + 5], committerEmail: f[i + 6], committedAt: f[i + 7], subject: f[i + 8],
      coAuthors: f[i + 9].split('\x1f').filter(Boolean),
    });
  }
  return commits;
}

function readTree(room, head) {
  const files = [];
  for (const row of run(room, ['ls-tree', '-r', '-l', '-z', head]).toString('utf8').split('\0')) {
    const m = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t([\s\S]*)$/.exec(row);
    if (!m) continue;
    const type = { 120000: 'symlink', 160000: 'submodule' }[m[1]] ?? 'file';
    files.push({ path: m[5], hash: m[3], size: m[4] === '-' ? 0 : Number(m[4]), type });
  }
  return files;
}

function decode(buf) {
  // Windows PowerShell 的 echo > README.md 會產生 UTF-16，學生不會知道，別因此判錯
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  return buf.includes(0) ? null : new TextDecoder().decode(buf);
}
/** Windows 記事本可能存成 Big5。硬當 UTF-8 讀會變亂碼，然後誤判成「沒寫」 */
function isUtf8(buf) {
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; }
}

/** 決定要批改哪個版本 */
function pickHead({ refs, symbolic, head, detached }, wanted) {
  const get = (name) => (refs.has(name) ? { ref: name.replace(/^refs\/(heads|tags|remotes\/origin)\//, ''), hash: refs.get(name) } : null);
  if (wanted) {
    const hit = get(`refs/remotes/origin/${wanted}`) ?? get(`refs/heads/${wanted}`) ?? get(`refs/tags/${wanted}`);
    if (!hit) throw new RepoError(`找不到指定的版本 ${wanted}`);
    return hit;
  }
  // 助教可能在本機切過分支，所以遠端記錄的預設分支優先
  const hit = get(symbolic.get('refs/remotes/origin/HEAD')) ?? get(head) ?? get('refs/remotes/origin/main') ?? get('refs/heads/main') ?? get('refs/heads/master');
  if (hit) return hit;
  if (detached) return { ref: '（未在分支上）', hash: detached };
  if (refs.size) throw new RepoError('找不到預設分支，請在規準用 ref 指定');
  return null;
}

function patchIds(room, args) {
  const diff = run(room, [...args, '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--full-index']);
  const out = run(room, ['patch-id', '--stable'], { input: diff }).toString();
  return out.split('\n').filter(Boolean).map((l) => l.split(' '));
}

function collectPatches(room, head, commits, tips) {
  const main = new Map();
  const branches = [];
  let incomplete = commits.filter((c) => c.parents.length < 2).length > MAIN_PATCHES; // 太舊的沒有比對到
  const inMain = new Set(commits.map((c) => c.hash));
  try {
    // 標題只留 hash，避免 commit 訊息裡夾帶假的 diff 混淆 patch-id
    for (const [id, hash] of patchIds(room, ['log', '-p', '--no-merges', '--format=commit %H', `--max-count=${MAIN_PATCHES}`, head])) main.set(hash, id);
  } catch { return { main, branches, incomplete: true }; }

  const seen = new Set();
  for (const t of tips) {
    // 分支頂端已經在主線裡，代表是 merge commit 或 fast-forward，不是 squash 或 rebase
    if (inMain.has(t.hash) || seen.has(t.hash)) continue;
    seen.add(t.hash);
    if (seen.size > 40) { incomplete = true; break; }
    try {
      const base = run(room, ['merge-base', head, t.hash]).toString().trim();
      const own = readLog(room, ['--reverse', '--no-merges', `${base}..${t.hash}`]);
      const ids = new Map(patchIds(room, ['log', '-p', '--no-merges', '--format=commit %H', `${base}..${t.hash}`]).map(([id, h]) => [h, id]));
      const total = patchIds(room, ['diff-tree', '-r', '-p', base, t.hash])[0]?.[0] ?? null;
      branches.push({ name: t.name, hash: t.hash, totalPatchId: total, commits: own.map((c) => ({ hash: c.hash, committedAt: c.committedAt, patchId: ids.get(c.hash) ?? null })) });
    } catch { incomplete = true; }
  }
  return { main, branches, incomplete };
}

function buildSnapshot({ room, info, shallow, branchesPartial = false, pullsComplete = false }, { ref = null } = {}) {
  const picked = pickHead(info, ref);
  const branches = new Map();
  for (const [name, hash] of info.refs) {
    const m = /^refs\/(heads|remotes\/origin)\/(.+)$/.exec(name);
    if (m && m[2] !== 'HEAD' && (m[1] !== 'heads' || !branches.has(m[2]))) branches.set(m[2], hash);
  }
  const pulls = [...info.refs].map(([n, hash]) => ({ number: Number(/^refs\/pull\/(\d+)\/head$/.exec(n)?.[1]), hash })).filter((p) => p.number).sort((a, b) => a.number - b.number);
  const base = { branches: [...branches].map(([name, hash]) => ({ name, hash })), pulls, pullsComplete, shallow, branchesPartial, truncated: false, notes: [] };
  const unread = () => ({ problem: 'binary' });
  if (!picked) return { ...base, head: null, ref: null, commits: [], files: [], notes: ['repo 是空的，沒有任何 commit'], readText: unread, readWorkflow: unread, patches: () => ({ main: new Map(), branches: [] }) };

  const head = run(room, ['rev-parse', '--verify', `${picked.hash}^{commit}`]).toString().trim();
  const commits = readLog(room, [`--max-count=${LIMITS.commits + 1}`, head]);
  const files = readTree(room, head);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const notes = [];
  if (shallow) notes.push('這是 shallow clone，只有部分歷史');
  if (branchesPartial) notes.push('這是 single-branch clone，沒有帶齊所有分支');
  const mode = files.filter((f) => f.type !== 'file').length;
  if (mode) notes.push(`有 ${mode} 個符號連結或 submodule，一律不跟過去`);

  const texts = new Map();
  const readText = (p) => {
    if (texts.has(p)) return texts.get(p);
    const f = byPath.get(p);
    let r;
    if (f.type !== 'file') r = { problem: f.type };
    else if (f.size > LIMITS.fileBytes) r = { problem: 'too_large' };
    else {
      const buf = run(room, ['cat-file', 'blob', f.hash]); // 直接讀物件，不經過 filter
      const text = decode(buf);
      if (text === null) r = { problem: 'binary' };
      else r = text.startsWith('version https://git-lfs.github.com/spec/') ? { problem: 'lfs' } : { text, lossy: text.includes('\ufffd') && !isUtf8(buf) };
    }
    texts.set(p, r);
    return r;
  };

  let patches;
  return {
    ...base, head, ref: picked.ref, commits: commits.slice(0, LIMITS.commits), truncated: commits.length > LIMITS.commits, files, notes, readText,
    readWorkflow(p) { const r = readText(p); return r.problem ? r : parseWorkflow(r.text); },
    patches() {
      // 只有規準真的問到 squash 或 rebase 才算，平常不必花這個時間
      patches ??= collectPatches(room, head, commits, [...pulls.map((x) => ({ name: `PR #${x.number}`, hash: x.hash })), ...base.branches]);
      return patches;
    },
  };
}

export const snapshotFolder = (folder, workDir, options) => buildSnapshot(openLocal(folder, workDir), options);
export const snapshotUrl = async (url, workDir, options) => buildSnapshot(await openRemote(url, workDir, options), options);
