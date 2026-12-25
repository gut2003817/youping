// 把規準套到一位學生身上，再疊上助教的人工決定。
import { PASS, FAIL, REVIEW } from './status.js';
import { runCheck } from './checks.js';
import { addPoints } from './rubric.js';

/** 機器評分。repo 讀不到時全部交給人，不能因為網路斷線就給零分。 */
export function gradeStudent(rubric, student, repo) {
  const rules = rubric.rules.map((rule) => {
    let r;
    if (repo.error) r = { status: REVIEW, summary: `讀不到 repo：${repo.error}`, evidence: [] };
    else try {
      r = runCheck(rule.check, repo, { rubric });
    } catch (e) {
      r = { status: REVIEW, summary: `檢查時發生錯誤：${e.message}`, evidence: [] };
    }
    return { id: rule.id, max: rule.points, points: r.status === PASS ? rule.points : 0, ...r };
  });
  return {
    id: student.id, name: student.name ?? '', repo: student.repo ?? '',
    head: repo.head ?? null, ref: repo.ref ?? null, notes: repo.notes ?? [], error: repo.error ?? null, rules,
  };
}

/** 物件鍵的順序不影響結果，YAML 換個寫法不算改版 */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** 這條規則「怎麼算分」的內容。標題與回饋文字不算，改錯字不必重看 */
export function ruleBasis(assignment, rule) {
  const check = JSON.stringify(sorted(rule.check ?? null));
  const limit = check.includes('"type":"deadline"') ? assignment.deadline?.limitMs ?? null : null;
  return JSON.stringify([rule.points, check, limit]);
}

export const overrideKey = (studentId, ruleId) => JSON.stringify([studentId, ruleId]);

/** 檢查一筆人工決定。原因必填：三週後學生來信，助教自己也要看得懂。 */
export function makeOverride(assignment, student, input, now) {
  const rule = assignment.rules.find((r) => r.id === input.rule);
  if (!rule) throw new Error(`${assignment.id} 沒有規則「${input.rule}」`);
  if (!student) throw new Error(`名單裡沒有「${input.student}」`);
  const reason = String(input.reason ?? '').trim();
  if (!reason) throw new Error('人工覆寫一定要寫原因');
  const base = { assignment: assignment.id, student: student.id, rule: rule.id, reason, by: String(input.by ?? '').trim() || '助教', at: now,
    // 匯入網頁上做的決定時，要記得當時看的是哪一版，不能換成現在的版本
    head: input.head === undefined ? student.head ?? null : input.head, basis: input.basis ?? ruleBasis(assignment, rule) };
  if (input.revoke) return { ...base, revoke: true };
  if (![PASS, FAIL].includes(input.status)) throw new Error('人工決定只能是 pass 或 fail');
  const points = input.points ?? (input.status === PASS ? rule.points : 0);
  if (typeof points !== 'number' || !(points >= 0 && points <= rule.points)) throw new Error(`分數要在 0 到 ${rule.points} 之間`);
  return { ...base, status: input.status, points };
}

/** 只往後加、不修改舊紀錄。以決定的時間為準，較舊的檔案晚一點才匯入也不會蓋掉新的 */
export function currentOverrides(log, assignmentId) {
  const map = new Map();
  for (const o of [...log].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    // 防止 A1 的人工決定混進 A2
    if (o.assignment !== assignmentId) throw new Error(`這份人工紀錄屬於 ${o.assignment}，不能用在 ${assignmentId}`);
    const key = overrideKey(o.student, o.rule);
    if (o.revoke) map.delete(key); else map.set(key, o);
  }
  return map;
}

/** 機器結果加上人工決定，變成最後要給人看的樣子 */
export function finalView(assignment, students, log) {
  const decided = currentOverrides(log, assignment.id);
  return students.map((s) => {
    const rules = s.rules.map((r) => {
      const o = decided.get(overrideKey(s.id, r.id));
      if (!o) return { ...r, by: 'machine' };
      // 配分或檢查方式改過，舊決定就不是在回答現在的問題。寧可再看一次，也不要默默沿用
      if (o.basis !== ruleBasis(assignment, assignment.rules.find((x) => x.id === r.id))) {
        return { ...r, by: 'machine', status: REVIEW, points: 0, machineStatus: r.status, expired: o, summary: `規準改過，先前的人工決定要重新確認。${r.summary}` };
      }
      return {
        ...r, status: o.status, points: Math.min(o.points, r.max), by: 'human',
        machineStatus: r.status, override: o,
        stale: Boolean(s.head && o.head !== s.head), // 做決定時看的不是這一版
      };
    });
    const score = addPoints(rules.map((r) => r.points));
    const pending = rules.filter((r) => r.status === REVIEW);
    return { ...s, rules, score, pendingCount: pending.length, pendingPoints: addPoints(pending.map((r) => r.max)) };
  });
}
