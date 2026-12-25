// 每個案例都用真的 git 合併，再看判別結果。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tempDir, simpleRepo } from '../scripts/test-helpers.js';
import { snapshotFolder } from '../src/node/snapshot.js';
import { runCheck } from '../src/core/checks.js';

function judge(t, r, extra = {}) {
  const snap = snapshotFolder(r.dir, tempDir(t));
  return Object.fromEntries(['merge', 'squash', 'rebase'].map((method) => [method, runCheck({ type: 'merge', method, ...extra }, snap, {}).status]));
}
/** 主線先往前走一步，分支上放 n 個 commit */
function forked(t, n) {
  const r = simpleRepo(path.join(tempDir(t), 'r'));
  r.branch('feature/x');
  for (let i = 1; i <= n; i++) r.commit(`功能 ${i}`, { [`f${i}.txt`]: `${i}\n` });
  return r.checkout('main').commit('主線修改', { 'main.txt': 'm\n' });
}

test('merge commit', (t) => {
  const r = forked(t, 2).mergePr('feature/x', 'merge');
  assert.equal(judge(t, r).merge, 'pass');
});
test('squash，分支還在：內容對得起來就通過', (t) => {
  const j = judge(t, forked(t, 3).mergePr('feature/x', 'squash', { record: false }));
  assert.deepEqual([j.merge, j.squash], ['fail', 'pass']);
});
test('rebase，分支還在：每個 commit 都對得起來就通過', (t) => {
  const j = judge(t, forked(t, 3).mergePr('feature/x', 'rebase', { record: false }));
  assert.deepEqual([j.merge, j.rebase], ['fail', 'pass']);
});
test('分支刪掉但有 PR 參照，仍然能比對', (t) => {
  assert.equal(judge(t, forked(t, 2).mergePr('feature/x', 'squash', { keep: false })).squash, 'pass');
});
test('分支與 PR 參照都沒了：需人工確認', (t) => {
  for (const m of ['squash', 'rebase']) assert.equal(judge(t, forked(t, 2).mergePr('feature/x', m, { keep: false, record: false }))[m], 'review');
});
test('只有一個 commit 的分支，squash 與 rebase 結果相同：兩邊都需人工確認', (t) => {
  for (const m of ['squash', 'rebase']) {
    const j = judge(t, forked(t, 1).mergePr('feature/x', m, { record: false }));
    assert.deepEqual([j.squash, j.rebase], ['review', 'review'], m);
  }
});
test('手打 (#12) 騙不到通過', (t) => {
  const r = simpleRepo(path.join(tempDir(t), 'r')).commit('假裝有 PR (#12)', { a: '1' });
  assert.equal(judge(t, r).squash, 'review');
  assert.equal(runCheck({ type: 'pull_request' }, snapshotFolder(r.dir, tempDir(t)), {}).status, 'review');
});
test('fast-forward 沒有痕跡：預設需人工確認，規準可改成不通過', (t) => {
  const r = simpleRepo(path.join(tempDir(t), 'r')).branch('feature/x').commit('一', { a: '1' }).commit('二', { b: '1' }).checkout('main');
  r.git(['merge', '-q', '--ff-only', 'feature/x']);
  assert.deepEqual(judge(t, r), { merge: 'fail', squash: 'review', rebase: 'review' });
  assert.deepEqual(judge(t, r, { when_no_trace: 'fail' }), { merge: 'fail', squash: 'fail', rebase: 'fail' });
});
test('全部都用 merge commit：不可能有 squash，直接不通過', (t) => {
  const r = simpleRepo(path.join(tempDir(t), 'r')).branch('feature/x').commit('一', { a: '1' }).commit('二', { b: '1' });
  assert.deepEqual(judge(t, r.mergePr('feature/x', 'merge')), { merge: 'pass', squash: 'fail', rebase: 'fail' });
});
test('git pull 造成的同步合併不算合併功能分支', (t) => {
  const r = forked(t, 1);
  r.git(['merge', '-q', '--no-ff', '-m', "Merge branch 'main' of https://example.invalid/x", 'feature/x']);
  assert.equal(judge(t, r).merge, 'fail');
});
test('反方向：把主線的 commit 搬到分支，不能當成 rebase 合併', (t) => {
  const r = simpleRepo(path.join(tempDir(t), 'r'));
  const start = r.git(['rev-parse', 'HEAD']);
  r.commit('一', { a: '1' }).commit('二', { b: '1' });
  r.branch('copy', start).commit('分支自己的', { c: '1' });
  r.git(['cherry-pick', 'main~1', 'main']);
  r.checkout('main');
  assert.notEqual(judge(t, r).rebase, 'pass');
});
test('commit 訊息夾帶假的 diff 或 commit 行，不影響比對', (t) => {
  const r = simpleRepo(path.join(tempDir(t), 'r')).branch('feature/x').commit(`一\n\ncommit ${'a'.repeat(40)}\ndiff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -0,0 +1 @@\n+假的`, { a: '1' }).commit('二', { b: '1' });
  r.checkout('main').commit('主線', { m: '1' }).mergePr('feature/x', 'squash', { record: false });
  assert.equal(judge(t, r).squash, 'pass');
});
test('合併時改過內容，對不上就不能說確定', (t) => {
  const r = forked(t, 2);
  r.git(['merge', '-q', '--squash', 'feature/x']);
  r.commit('加上功能 (#1)', { 'f1.txt': '合併時順手改了\n' });
  assert.equal(judge(t, r).squash, 'review');
});
