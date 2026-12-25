// 重跑之後，誰的分數變了、為什麼。
import { finalView, ruleBasis } from './grade.js';
import { addPoints } from './rubric.js';
import { STATUS_TEXT } from './status.js';

const short = (hash) => (hash ? hash.slice(0, 7) : '沒有版本');
const words = (r) => `${STATUS_TEXT[r.status]} ${r.points} 分`;

function ruleWhy(before, after, oldRule, newRule) {
  const why = [];
  const [oldPoints, oldCheck, oldLimit] = JSON.parse(ruleBasis(before.assignment, oldRule));
  const [newPoints, newCheck, newLimit] = JSON.parse(ruleBasis(after.assignment, newRule));
  if (oldPoints !== newPoints) why.push(`配分從 ${oldPoints} 改成 ${newPoints}`);
  if (oldCheck !== newCheck) why.push('檢查方式改過');
  if (oldLimit !== newLimit) why.push('期限或寬限改過');
  return why;
}

/**
 * 比較兩次批改。兩邊都疊上「這次重跑之前」就有的人工決定，
 * 這樣看到的差別只來自重跑，不會混進之後才改的分數。
 */
export function diffResults(before, after, overrides = []) {
  if (before.assignment.id !== after.assignment.id) throw new Error(`舊結果是 ${before.assignment.id}，現在的是 ${after.assignment.id}，不能比較`);
  const log = overrides.filter((o) => Date.parse(o.at) <= Date.parse(after.generatedAt));
  const oldView = new Map(finalView(before.assignment, before.students, log).map((s) => [s.id, s]));
  const newView = finalView(after.assignment, after.students, log);
  const oldRules = new Map(before.assignment.rules.map((r) => [r.id, r]));
  const newIds = new Set(after.assignment.rules.map((r) => r.id));

  const changed = [];
  for (const now of newView) {
    const old = oldView.get(now.id);
    if (!old) continue;
    const reasons = [];
    if (old.head !== now.head) reasons.push(`批改的版本從 ${short(old.head)} 變成 ${short(now.head)}`);
    if (now.error && !old.error) reasons.push(`這次讀不到 repo：${now.error}`);
    if (old.error && !now.error) reasons.push('上次讀不到 repo，這次讀到了');
    const rules = now.rules.flatMap((r, i) => {
      const rule = after.assignment.rules[i];
      const was = old.rules.find((x) => x.id === r.id);
      if (!was) return [{ id: r.id, title: rule.title, from: null, to: words(r), delta: r.points, why: ['新增的題目', r.summary] }];
      if (was.status === r.status && was.points === r.points) return [];
      const why = ruleWhy(before, after, oldRules.get(r.id), rule);
      if (r.expired) why.push('先前的人工決定要重新確認');
      if (was.summary !== r.summary) why.push(`原本是「${was.summary}」，現在是「${r.summary}」`);
      if (!why.length && !reasons.length) why.push('規準與版本都一樣，差別可能來自工具更新或讀取環境');
      return [{ id: r.id, title: rule.title, from: words(was), to: words(r), delta: addPoints([r.points, -was.points]), why }];
    });
    for (const was of old.rules) if (!newIds.has(was.id)) rules.push({ id: was.id, title: oldRules.get(was.id).title, from: words(was), to: null, delta: -was.points, why: ['題目拿掉了'] });
    if (rules.length) changed.push({ id: now.id, name: now.name, from: old.score, to: now.score, reasons, rules });
  }
  const nowIds = new Set(newView.map((s) => s.id));
  return {
    changed, same: newView.length - changed.length - newView.filter((s) => !oldView.has(s.id)).length,
    added: newView.filter((s) => !oldView.has(s.id)).map((s) => s.id),
    removed: [...oldView.keys()].filter((id) => !nowIds.has(id)),
  };
}
