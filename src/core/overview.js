// 全班概況的數字。畫面與表格都從這裡拿，不各算各的。
import { addPoints } from './rubric.js';

const BINS = 10;
const middle = (sorted) => {
  const n = sorted.length;
  if (!n) return null;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
};
const round1 = (n) => (n === null ? null : Math.round(n * 10) / 10);

export function summarizeClass(assignment, view) {
  const { total } = assignment;
  const scores = view.map((s) => s.score).sort((a, b) => a - b);
  const mean = (list) => (list.length ? addPoints(list) / list.length : null);

  // 分成十格，滿分歸在最後一格。滿分不是 100 的作業也能用同一套
  const bins = Array.from({ length: BINS }, (_, i) => ({ from: addPoints([(total * i) / BINS]), to: addPoints([(total * (i + 1)) / BINS]), count: 0 }));
  for (const n of scores) bins[total ? Math.min(BINS - 1, Math.floor((n / total) * BINS + 1e-9)) : 0].count++;

  const rules = assignment.rules.map((rule, k) => {
    const count = (status) => view.filter((s) => s.rules[k].status === status).length;
    const [pass, fail, review] = ['pass', 'fail', 'review'].map(count);
    return { id: rule.id, title: rule.title, pass, fail, review, passRate: view.length ? pass / view.length : null };
  });
  const mostFailed = Math.max(0, ...rules.map((r) => r.fail));
  return {
    count: view.length, total, bins, rules,
    mean: round1(mean(scores)), median: round1(middle(scores)),
    // 待確認的題目先算 0 分。全部判通過的話，平均最高會到這裡
    meanIfAllPass: round1(mean(view.map((s) => s.score + s.pendingPoints))),
    pendingItems: view.reduce((n, s) => n + s.pendingCount, 0),
    pendingStudents: view.filter((s) => s.pendingCount).length,
    hardest: mostFailed ? rules.filter((r) => r.fail === mostFailed) : [],
  };
}
