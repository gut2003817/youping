// 用真的 git 指令做出假的學生 repo。
// 合併、squash、rebase 都讓 git 自己做，這樣檢查器面對的是真實痕跡，而不是我們想像的痕跡。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const GITHUB = { name: 'GitHub', email: 'noreply@github.com' };
const person = (p) => (typeof p === 'string' ? { name: p, email: `${p}@example.invalid` } : p);

export class RepoBuilder {
  constructor(dir, author) {
    this.dir = dir;
    this.author = person(author);
    this.clock = Date.parse('2026-11-10T10:00:00+08:00');
    this.zone = '+0800';
    this.prs = 0;
    fs.mkdirSync(dir, { recursive: true });
    this.git(['init', '-q', '-b', 'main', '--template=']);
  }

  at(iso) { this.clock = Date.parse(iso); return this; }

  git(args, { by = this.author, committer = by, authoredAt = this.clock, committedAt = this.clock } = {}) {
    const stamp = (ms) => `${Math.floor(ms / 1000)} ${this.zone}`;
    return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: this.dir, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH, HOME: this.dir, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_EDITOR: 'true',
        GIT_AUTHOR_NAME: by.name, GIT_AUTHOR_EMAIL: by.email, GIT_AUTHOR_DATE: stamp(authoredAt),
        GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email, GIT_COMMITTER_DATE: stamp(committedAt),
      },
    }).toString().trim();
  }

  write(files) {
    for (const [name, body] of Object.entries(files)) {
      const full = path.join(this.dir, name);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (typeof body === 'object' && !Buffer.isBuffer(body)) fs.symlinkSync(body.link, full); else fs.writeFileSync(full, body);
    }
  }

  commit(message, files, { by, authoredAt, committedAt } = {}) {
    this.write(files);
    this.git(['add', '-A']);
    this.git(['commit', '-q', '--allow-empty', '-m', message], { by: by ? person(by) : this.author, authoredAt, committedAt });
    this.clock += 20 * 60_000;
    return this;
  }

  branch(name, from = 'main') { this.git(['checkout', '-q', '-b', name, from]); return this; }
  checkout(name) { this.git(['checkout', '-q', name]); return this; }

  /** 模擬 GitHub 的三種合併按鈕 */
  mergePr(branch, method, { title = `合併 ${branch}`, keep = true, record = true } = {}) {
    const n = ++this.prs;
    if (record) this.git(['update-ref', `refs/pull/${n}/head`, branch]);
    this.checkout('main');
    if (method === 'merge') this.git(['merge', '-q', '--no-ff', '-m', `Merge pull request #${n} from demo/${branch}`, branch], { committer: GITHUB });
    if (method === 'squash') {
      this.git(['merge', '-q', '--squash', branch]);
      this.git(['commit', '-q', '-m', `${title} (#${n})`], { committer: GITHUB });
    }
    if (method === 'rebase') {
      this.git(['checkout', '-q', '-b', 'tmp-rebase', branch]);
      this.git(['rebase', '-q', 'main'], { committer: GITHUB });
      this.checkout('main');
      this.git(['merge', '-q', '--ff-only', 'tmp-rebase']);
      this.git(['branch', '-D', 'tmp-rebase']);
    }
    if (!keep) this.git(['branch', '-D', branch]);
    this.clock += 20 * 60_000;
    return this;
  }

  /** 變成一個假的遠端，保留 refs/pull */
  toRemote(target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(path.join(this.dir, '.git'), target);
    fs.rmSync(this.dir, { recursive: true });
    execFileSync('git', [`--git-dir=${target}`, 'config', 'core.bare', 'true']);
    return target;
  }

  dropPullRefs() {
    for (let i = 1; i <= this.prs; i++) try { this.git(['update-ref', '-d', `refs/pull/${i}/head`]); } catch { /* 本來就沒有 */ }
    return this;
  }
}
