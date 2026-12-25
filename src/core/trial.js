// 拿一班虛構學生的事實，用新的規準重判一次，提醒助教哪一題可能寫錯。
import { gradeStudent, finalView } from './grade.js';
import { summarizeClass } from './overview.js';
import { unpackFacts } from './facts.js';

function warningFor(rule, counts, total) {
  if (rule.check.type === 'manual') return null;
  if (!counts.pass) return counts.review === total ? '每一位都要你自己看，機器幫不上忙' : '沒有人通過。可能是條件太嚴、樣式寫錯，或這份作業本來就沒要求';
  if (counts.review * 2 >= total) return '一半以上要你自己看';
  if (counts.pass === total) return '全部都通過，條件可能太鬆';
  return null;
}

export function tryRubric(rubric, facts, parseWorkflow) {
  const students = facts.map((f) => gradeStudent(rubric, f, unpackFacts(f, parseWorkflow)));
  const view = finalView(rubric, students, []);
  const summary = summarizeClass(rubric, view);
  return {
    ...summary,
    rules: summary.rules.map((r, i) => ({
      ...r, warning: warningFor(rubric.rules[i], r, view.length),
      others: view.filter((s) => s.rules[i].status !== 'pass').map((s) => ({ id: s.id, name: s.name, status: s.rules[i].status, summary: s.rules[i].summary })),
    })),
  };
}
