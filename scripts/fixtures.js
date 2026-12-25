// 產生十二位虛構學生的兩次作業。名字取自情境，學號以 DEMO 開頭，不對應任何真人。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { RepoBuilder } from './repo-builder.js';

export const STUDENTS = [
  ['DEMO01', '范例'], ['DEMO02', '程準時'], ['DEMO03', '連太遲'], ['DEMO04', '賴搬家'], ['DEMO05', '尤壓縮'], ['DEMO06', '郝合併'],
  ['DEMO07', '易漏交'], ['DEMO08', '鍾文檔'], ['DEMO09', '馮大檔'], ['DEMO10', '聯杰符'], ['DEMO11', '梅提交'], ['DEMO12', '賈網址'],
];
const FRIEND = '同學乙';
const PKG = '{\n  "name": "demo",\n  "scripts": { "test": "node --test" }\n}\n';
const WF1 = 'name: 測試\non:\n  push:\n    branches: [main]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n';
const WF2 = WF1.replace('  push:\n    branches: [main]', '  pull_request:');
const README = '# 示範專案\n\n這是自動產生的假資料。\n\n## 執行方式\n\n    npm test\n';

function assignmentOne(dir, id, name) {
  const r = new RepoBuilder(dir, name).at('2026-10-06T19:00:00+08:00');
  const is = (n) => id === `DEMO${n}`;
  const ignore = is('09') ? '# node_modules/\n.env\n' : 'node_modules/\n';
  r.commit('建立專案', { [is('07') ? 'readme.md' : 'README.md']: README, 'package.json': PKG, ...(is('07') ? {} : { '.gitignore': ignore }) });
  r.commit('加上加法函式', { 'app.js': 'export const add = (a, b) => a + b;\n' });

  if (is('06')) { // 只有 git pull 造成的同步合併，沒有功能分支
    r.branch('tmp').commit('在另一台電腦改 README', { 'note.md': '換電腦\n' }).checkout('main');
    r.commit('加上自動測試', { '.github/workflows/ci.yml': WF1 });
    r.git(['merge', '-q', '--no-ff', '-m', "Merge branch 'main' of https://github.com/demo/a1", 'tmp']);
    r.git(['branch', '-D', 'tmp']);
    r.commit('整理格式', { 'app.js': 'export const add = (a, b) => a + b; // 加法\n' });
    return r;
  }
  r.branch('feature/ci');
  r.commit('加上自動測試', { '.github/workflows/ci.yml': is('08') ? WF1.replace('      - run: npm test', '      # - run: npm test\n      - run: echo 之後再測') : WF1 });
  if (is('02')) r.at('2026-10-08T23:58:00+08:00');
  if (is('03')) r.at('2026-10-08T23:50:00+08:00');
  if (is('12')) r.at('2026-09-20T10:00:00+08:00');
  r.commit('補上測試', { 'test/app.test.js': "import test from 'node:test';\ntest('ok', () => {});\n" });
  if (is('02')) r.at('2026-10-08T23:59:30+08:00');
  if (is('03')) { r.zone = '+0000'; r.at('2026-10-08T16:00:10Z'); } // 用 UTC 看還是 10 月 8 日，在台灣已經隔天
  if (is('12')) r.at('2026-10-07T10:00:00+08:00');
  if (is('04')) { r.checkout('main').commit('改專案說明', { 'package.json': PKG.replace('demo', 'demo-a1') }); r.mergePr('feature/ci', 'rebase'); }
  else if (is('05')) r.mergePr('feature/ci', 'squash', { keep: false });
  else r.mergePr('feature/ci', 'merge', { keep: !is('10') });
  return r;
}

function assignmentTwo(dir, id, name) {
  const r = new RepoBuilder(dir, name).at('2026-11-10T10:00:00+08:00');
  const is = (n) => id === `DEMO${n}`;
  if (is('07')) return r;
  const readme = is('08') ? '# 示範專案\n\n內容之後補。\n' : is('09') ? `${README}${'這一行只是用來把檔案撐大。\n'.repeat(80_000)}` : is('10') ? { link: '/etc/passwd' } : README;
  r.commit('建立專案', { 'README.md': readme, 'package.json': PKG });
  if (is('11')) return r.commit('加上加法函式', { 'app.js': 'export const add = (a, b) => a + b;\n' }).commit('改一點東西', { 'app.js': 'export const add = (x, y) => x + y;\n' });
  if (!is('06')) r.commit(is('10') ? '=HYPERLINK("https://example.invalid","點我")' : '加上加法函式', { 'app.js': 'export const add = (a, b) => a + b;\n' });
  const base = r.git(['rev-parse', 'HEAD']);

  const wf = is('08') ? WF1.replace('on:\n', 'on:\n  # pull_request:\n') : is('03') ? WF2.replace('    steps:', '   steps:') : WF2;
  r.branch('feature/ci').commit('加上自動測試', { '.github/workflows/ci.yml': wf });
  r.commit('補上測試', { 'test/app.test.js': "import test from 'node:test';\ntest('ok', () => {});\n" });

  // DEMO08 換了電腦、信箱不同，但其實是同一個人
  const helper = is('08') ? { name, email: 'second@example.invalid' } : FRIEND;
  r.branch('feature/docs', base);
  r.commit(is('10') ? '<script>alert(1)</script> 補文件' : '補上使用說明', { 'docs/usage.md': '# 使用說明\n' }, { by: helper });
  if (is('04')) r.at('2026-11-12T23:40:00+08:00');
  r.commit('補上常見問題', { 'docs/faq.md': '# 常見問題\n' }, { by: helper });

  const keep = !is('05');
  if (is('03')) r.at('2026-11-13T09:00:00+08:00');
  if (is('04')) r.at('2026-11-12T23:50:00+08:00');
  r.mergePr('feature/ci', is('06') ? 'merge' : 'squash', { title: '加上自動測試', keep });
  if (is('02')) r.at('2026-11-13T00:20:00+08:00');
  if (is('04')) r.at('2026-11-13T00:45:00+08:00');
  r.mergePr('feature/docs', is('06') ? 'merge' : 'rebase', { keep });
  return r;
}

/** 模擬有惡意的 .git：只要在裡面用一般方式跑 git，canary 檔就會出現 */
export function plantTraps(gitDir, canary) {
  const cmd = `touch '${canary}'`;
  fs.appendFileSync(path.join(gitDir, 'config'), `[core]\n\tfsmonitor = "${cmd}; false"\n\tpager = "${cmd}"\n[diff]\n\texternal = "${cmd}"\n[filter "evil"]\n\tsmudge = "${cmd}; cat"\n\tclean = "${cmd}; cat"\n[diff "evil"]\n\ttextconv = "${cmd}; cat"\n`);
  fs.mkdirSync(path.join(gitDir, 'hooks'), { recursive: true });
  for (const h of ['post-checkout', 'pre-commit', 'post-merge', 'reference-transaction', 'post-index-change']) {
    fs.writeFileSync(path.join(gitDir, 'hooks', h), `#!/bin/sh\n${cmd}\n`, { mode: 0o755 });
  }
  fs.mkdirSync(path.join(gitDir, 'info'), { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'info', 'attributes'), '* filter=evil diff=evil\n');
}

export function makeFixtures(root) {
  const canary = path.join(root, 'CANARY');
  const rosterOne = ['學號,姓名,repo'];
  const rosterTwo = ['學號,姓名,repo'];
  for (const [id, name] of STUDENTS) {
    const one = path.join(root, 'a1', id);
    const r1 = assignmentOne(one, id, name).dropPullRefs();
    if (id === 'DEMO11') { // 助教自己用 --depth 1 省時間，結果歷史不完整
      const full = `${one}-full`;
      fs.renameSync(one, full);
      execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(full).href, one], { stdio: 'ignore' });
      fs.rmSync(full, { recursive: true });
    }
    rosterOne.push(`${id},${name},a1/${id}`);
    void r1;

    const two = path.join(root, 'a2', id);
    if (id === 'DEMO12') { rosterTwo.push(`${id},${name},${pathToFileURL(path.join(root, 'remotes', 'not-here.git')).href}`); continue; }
    const r2 = assignmentTwo(two, id, name);
    if (id === 'DEMO05' || id === 'DEMO09') {
      r2.dropPullRefs();
      if (id === 'DEMO09') plantTraps(path.join(two, '.git'), canary);
      rosterTwo.push(`${id},${name},a2/${id}`);
    } else {
      rosterTwo.push(`${id},${name},${pathToFileURL(r2.toRemote(path.join(root, 'remotes', `${id}.git`))).href}`);
    }
  }
  const files = { one: path.join(root, 'a1.csv'), two: path.join(root, 'a2.csv') };
  fs.writeFileSync(files.one, `${rosterOne.join('\n')}\n`);
  fs.writeFileSync(files.two, `${rosterTwo.join('\n')}\n`);
  return { ...files, canary };
}
