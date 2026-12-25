// 安全地讀別人的 git repo。
//
// 威脅：git 會照著 repo 裡的 .git/config 做事，例如 core.fsmonitor 可以指定任意程式，
// 光是在那個資料夾裡打 git status 就會被執行。hooks、filter、submodule 也都是入口。
//
// 做法叫「乾淨房間」：另外開一個自己的空 git 目錄，只用 alternates 借學生的物件來讀。
// 學生的 config、hooks、attributes、replace refs、commit-graph 完全不會被載入。
// 全程不 checkout，所以 filter 與符號連結也沒有機會作用。
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const LIMITS = {
  fileBytes: 1024 * 1024, // 單一檔案最多讀 1 MB
  outputBytes: 32 * 1024 * 1024, // git 單次輸出上限，擋「樹炸彈」
  commandMs: 30_000,
  fetchMs: 180_000,
  fetchBytes: 300 * 1024 * 1024,
  commits: 5000,
  refs: 5000,
  objectFiles: 200_000,
};

export class RepoError extends Error {}

const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function gitEnv(home) {
  const keep = ['PATH', 'SystemRoot', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE', 'GIT_SSL_CAINFO', 'CURL_CA_BUNDLE'];
  const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  return {
    ...env,
    HOME: home, // 也不讀助教自己的設定，結果才不會因人而異
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_REPLACE_OBJECTS: '1', // replace refs 可以偽造歷史
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
  };
}

export function run(gitDir, args, { input, maxBuffer = LIMITS.outputBytes, timeout = LIMITS.commandMs } = {}) {
  const r = spawnSync('git', [`--git-dir=${gitDir}`, '--no-pager', ...args], { env: gitEnv(gitDir), cwd: gitDir, input, maxBuffer, timeout, killSignal: 'SIGKILL' });
  if (r.error) {
    if (r.error.code === 'ENOBUFS') throw new RepoError('內容超過大小上限，已停止讀取');
    if (r.error.code === 'ETIMEDOUT') throw new RepoError('讀取太久，已停止');
    throw new RepoError(`無法執行 git（${r.error.code}）`);
  }
  if (r.status !== 0) throw new RepoError('git 物件不完整或已損毀');
  return r.stdout;
}

/** 手寫一個最小的 git 目錄，不用 git init，才不會帶進範本裡的 hooks */
function makeRoom(dir, { sha256 = false, allowProtocol = null } = {}) {
  fs.mkdirSync(path.join(dir, 'objects', 'info'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'refs'));
  fs.writeFileSync(path.join(dir, 'HEAD'), 'ref: refs/heads/none\n');
  fs.writeFileSync(path.join(dir, 'config'), [
    '[core]', `\trepositoryformatversion = ${sha256 ? 1 : 0}`, '\tbare = true', '\thooksPath = /dev/null',
    '\tfsmonitor = false', '\tcommitGraph = false', '\tattributesFile = /dev/null', '\tbigFileThreshold = 1m',
    ...(sha256 ? ['[extensions]', '\tobjectFormat = sha256'] : []),
    '[protocol]', '\tallow = never',
    ...(allowProtocol ? [`[protocol "${allowProtocol}"]`, '\tallow = always'] : []),
    '[gc]', '\tauto = 0', '[maintenance]', '\tauto = false', '[fetch]', '\trecurseSubmodules = false', '',
  ].join('\n'));
}

function lstat(p) { try { return fs.lstatSync(p); } catch { return null; } }

/** 找到真正的 git 目錄，途中任何一段是符號連結就拒絕 */
function locateGitDir(folder) {
  const st = lstat(folder);
  if (!st) throw new RepoError('資料夾不存在');
  if (st.isSymbolicLink()) throw new RepoError('資料夾是符號連結，拒絕讀取');
  if (!st.isDirectory()) throw new RepoError('不是資料夾');
  const dot = path.join(folder, '.git');
  const dotStat = lstat(dot);
  if (dotStat?.isSymbolicLink()) throw new RepoError('.git 是符號連結，拒絕讀取');
  if (dotStat?.isFile()) throw new RepoError('.git 指向別的地方（worktree 或 submodule），拒絕讀取');
  const dir = dotStat?.isDirectory() ? dot : folder;
  for (const name of ['objects', 'refs']) {
    const s = lstat(path.join(dir, name));
    if (!s) throw new RepoError('這裡不是 git repo');
    if (!s.isDirectory()) throw new RepoError(`.git/${name} 不是一般資料夾，拒絕讀取`);
  }
  // 新的 reftable 格式把分支存在別處。沒擋下來的話會被當成空 repo，害學生全部不通過
  if (lstat(path.join(dir, 'reftable'))) throw new RepoError('這個 repo 使用 reftable 格式，目前讀不懂');
  return dir;
}

/** 物件資料夾裡不該有連結或管線檔。有的話可能會讀到外面，或讓程式卡住 */
function vetObjects(dir) {
  let count = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (++count > LIMITS.objectFiles) throw new RepoError('物件檔案太多，拒絕讀取');
      if (e.isDirectory()) walk(path.join(d, e.name));
      else if (!e.isFile()) throw new RepoError('物件資料夾裡有符號連結或特殊檔案，拒絕讀取');
    }
  };
  walk(dir);
  if (lstat(path.join(dir, 'info', 'alternates'))) throw new RepoError('這個 repo 借用別處的物件（alternates），拒絕讀取。請重新 clone，不要加 --shared');
}

function readSmall(file, max) {
  const st = lstat(file);
  if (!st?.isFile()) return null;
  if (st.size > max) throw new RepoError(`${path.basename(file)} 太大，拒絕讀取`);
  return fs.readFileSync(file, 'utf8');
}

/** 自己讀 refs，不請 git 代勞，這樣就不必信任學生的 git 目錄 */
export function readRefs(gitDir) {
  const refs = new Map();
  for (const line of (readSmall(path.join(gitDir, 'packed-refs'), 4 * 1024 * 1024) ?? '').split('\n')) {
    const [hash, name] = line.split(' ');
    if (HASH.test(hash) && name?.startsWith('refs/')) refs.set(name.trim(), hash);
  }
  const symbolic = new Map();
  let count = 0;
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (++count > LIMITS.refs) throw new RepoError('分支太多，拒絕讀取');
      const name = `${prefix}/${e.name}`;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, name);
      else if (e.isFile()) {
        const text = (readSmall(full, 1024) ?? '').trim();
        if (HASH.test(text)) refs.set(name, text);
        else if (text.startsWith('ref: ')) symbolic.set(name, text.slice(5).trim());
      }
    }
  };
  walk(path.join(gitDir, 'refs'), 'refs');
  const head = (readSmall(path.join(gitDir, 'HEAD'), 1024) ?? '').trim();
  return { refs, symbolic, head: head.startsWith('ref: ') ? head.slice(5).trim() : null, detached: HASH.test(head) ? head : null };
}

/** clone --single-branch 只抓一條分支。這裡只把設定檔當文字看，不交給 git 執行 */
function isSingleBranch(gitDir) {
  const lines = (readSmall(path.join(gitDir, 'config'), 1024 * 1024) ?? '').split('\n').filter((l) => /^\s*fetch\s*=.*refs\/heads\//i.test(l));
  return lines.length > 0 && !lines.some((l) => l.includes('refs/heads/*'));
}

/** 開一間乾淨房間，借學生的物件來讀 */
export function openLocal(folder, workDir) {
  const gitDir = locateGitDir(path.resolve(folder));
  const objects = path.join(gitDir, 'objects');
  if (/[\n"]/.test(objects)) throw new RepoError('資料夾名稱含有特殊字元，拒絕讀取');
  vetObjects(objects);
  const info = readRefs(gitDir);
  // 有內容卻沒有分支，是 clone 中斷或檔案壞掉，不是學生沒交
  const hasObjects = fs.readdirSync(objects).some((n) => /^[0-9a-f]{2}$/.test(n) || (n === 'pack' && fs.readdirSync(path.join(objects, n)).length));
  if (!info.refs.size && !info.detached && hasObjects) throw new RepoError('有內容但沒有任何分支，可能是 clone 沒完成，請重新 clone');
  const anyHash = [...info.refs.values()][0] ?? info.detached ?? '';
  const room = fs.mkdtempSync(path.join(workDir, 'room-'));
  makeRoom(room, { sha256: anyHash.length === 64 });
  fs.writeFileSync(path.join(room, 'objects', 'info', 'alternates'), `${objects}\n`);
  const shallow = (readSmall(path.join(gitDir, 'shallow'), 1024 * 1024) ?? '').split('\n').filter((l) => HASH.test(l));
  if (shallow.length) fs.writeFileSync(path.join(room, 'shallow'), `${shallow.join('\n')}\n`);
  return { room, info, shallow: shallow.length > 0, branchesPartial: isSingleBranch(gitDir) };
}

/** 只收 https。ext:: 之類的協定可以直接執行指令，網址裡帶密碼則會流進報表 */
export function checkUrl(text, { allowFile = false } = {}) {
  let url;
  try { url = new URL(text); } catch { throw new RepoError('網址格式不對'); }
  if (/[\s\u0000-\u001f\\]/.test(text)) throw new RepoError('網址含有不允許的字元');
  if (url.username || url.password) throw new RepoError('網址裡不能帶帳號或密碼');
  if (url.protocol === 'https:') return { url: text, protocol: 'https', host: url.hostname };
  if (url.protocol === 'file:' && allowFile) return { url: text, protocol: 'file', host: '' };
  throw new RepoError(`不接受 ${url.protocol} 網址，只收 https`);
}

function folderSize(dir) {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += folderSize(p);
    else total += lstat(p)?.size ?? 0; // 暫存檔可能剛好消失
  }
  return total;
}

function fetchInto(room, args, { maxBytes, timeoutMs }) {
  return new Promise((resolve, reject) => {
    // detached 讓 git 與它叫起來的下載程式同一組，停的時候才能一起停
    const p = spawn('git', [`--git-dir=${room}`, ...args], { env: gitEnv(room), cwd: room, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    let out = '';
    let why = null;
    const stop = (msg) => { why ??= msg; try { process.kill(-p.pid, 'SIGKILL'); } catch { /* 已經結束 */ } };
    const timer = setTimeout(() => stop('下載太久，已停止'), timeoutMs);
    const watch = setInterval(() => {
      try { if (folderSize(room) > maxBytes) stop('repo 太大，已停止下載'); } catch { /* 檔案正在搬動，下次再量 */ }
    }, 200);
    p.stdout.on('data', (d) => { if (out.length < 1e6) out += d; });
    p.on('error', () => { why ??= '無法執行 git'; });
    p.on('close', (code) => {
      clearTimeout(timer); clearInterval(watch);
      if (why || code !== 0) reject(new RepoError(why ?? '下載失敗，網址可能打錯、repo 是私人的，或網路不通'));
      else resolve(out);
    });
  });
}

/** 從網址下載到自己的空目錄。連 PR 的參照一起拿，分支刪掉了也還能比對 */
export async function openRemote(text, workDir, { allowFile = false, maxBytes = LIMITS.fetchBytes, timeoutMs = LIMITS.fetchMs } = {}) {
  const { url, protocol, host } = checkUrl(text, { allowFile });
  const store = fs.mkdtempSync(path.join(workDir, 'fetch-'));
  makeRoom(store, { allowProtocol: protocol });
  const limits = { maxBytes, timeoutMs };
  const symref = await fetchInto(store, ['ls-remote', '--symref', '--', url, 'HEAD'], limits);
  await fetchInto(store, ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--', url,
    '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*', '+refs/pull/*/head:refs/pull/*/head'], limits);
  if (folderSize(store) > maxBytes) throw new RepoError('repo 太大，拒絕讀取');
  const head = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(symref)?.[1];
  if (head) fs.writeFileSync(path.join(store, 'HEAD'), `ref: ${head}\n`);
  const opened = openLocal(store, workDir);
  return { ...opened, pullsComplete: host === 'github.com' || protocol === 'file' };
}
