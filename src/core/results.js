// 讀別人給的 results.json。檔案可能被改過、寄丟一半、或根本是別的東西，
// 所以每個欄位都檢查型別，再抄進新的物件。沒抄到的欄位不會進到畫面。
import { validateRubric } from './rubric.js';
import { makeOverride } from './grade.js';
import { PASS, STATUS_TEXT } from './status.js';

export const MAX_RESULTS_CHARS = 20_000_000;
const MAX_STUDENTS = 2000;
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function need(ok, message) { if (!ok) throw new Error(message); }
function text(v, where, max = 4000) {
  need(typeof v === 'string', `${where} 要是文字`);
  need(v.length <= max, `${where} 太長`);
  return v;
}
const optional = (v, read) => (v === null || v === undefined ? null : read(v));
const hashOf = (v, where) => { need(HASH.test(typeof v === 'string' ? v : ''), `${where} 不是 commit 編號`); return v; };
function timeOf(v, where) { need(typeof v === 'string' && v.length < 40 && Number.isFinite(Date.parse(v)), `${where} 不是時間`); return v; }

/** 規準存進成績檔時整理過，這裡還原成原本的寫法，再走一次同樣的檢查 */
function readAssignment(a) {
  need(isObj(a), '缺少 assignment，這不是有憑的成績檔');
  const raw = { id: a.id, title: a.title, rules: a.rules };
  if (a.description) raw.description = a.description;
  if (a.title_en) raw.title_en = a.title_en;
  if (a.ref !== null && a.ref !== undefined) raw.ref = a.ref;
  if (a.deadline !== null && a.deadline !== undefined) {
    need(isObj(a.deadline), 'deadline 格式不對');
    raw.deadline = { due: a.deadline.due, timezone: a.deadline.timezone, grace_minutes: a.deadline.graceMinutes };
  }
  const clean = validateRubric(raw);
  need(a.total === clean.total, `總分寫 ${String(a.total).slice(0, 20)}，但配分加起來是 ${clean.total}`);
  need(!clean.deadline || (a.deadline.dueMs === clean.deadline.dueMs && a.deadline.limitMs === clean.deadline.limitMs), '期限的文字與換算後的時間對不起來');
  return clean;
}

function readEvidence(e, where) {
  need(isObj(e), `${where} 格式不對`);
  const note = text(e.text ?? '', `${where} 的說明`);
  if (e.kind === 'commit') return { kind: 'commit', hash: hashOf(e.hash, where), text: note };
  if (e.kind === 'branch') return { kind: 'branch', name: text(e.name, `${where} 的分支`, 1000), hash: hashOf(e.hash, where), text: note };
  need(e.kind === 'file', `${where} 的種類不認得`);
  need(e.line === null || (Number.isInteger(e.line) && e.line > 0), `${where} 的行號不對`);
  return { kind: 'file', path: text(e.path, `${where} 的路徑`, 4096), line: e.line, text: note };
}

function readRule(r, rule, who) {
  const where = `${who} 的「${rule.title}」`;
  need(isObj(r) && r.id === rule.id, `${where} 對不上規準的題目順序`);
  need(Object.hasOwn(STATUS_TEXT, String(r.status)), `${where} 的結果只能是 pass、fail、review`);
  need(r.max === rule.points, `${where} 的配分跟規準不同`);
  // 機器只會給滿分或零分。分數跟結果對不起來，就是檔案被改過
  need(r.points === (r.status === PASS ? rule.points : 0), `${where} 的分數跟結果對不起來，檔案可能被改過`);
  need(Array.isArray(r.evidence) && r.evidence.length <= 50, `${where} 的證據格式不對`);
  return { id: rule.id, max: rule.points, points: r.points, status: r.status, summary: text(r.summary, `${where} 的說明`, 20_000), evidence: r.evidence.map((e, i) => readEvidence(e, `${where} 的證據 ${i + 1}`)) };
}

function readStudent(s, assignment, i) {
  need(isObj(s), `第 ${i + 1} 位學生的格式不對`);
  const id = text(s.id, `第 ${i + 1} 位學生的學號`, 200);
  need(id, `第 ${i + 1} 位學生沒有學號`);
  need(Array.isArray(s.rules) && s.rules.length === assignment.rules.length, `${id} 的題數跟規準不同`);
  need(Array.isArray(s.notes ?? []) && (s.notes ?? []).length <= 50, `${id} 的備註格式不對`);
  return {
    id, name: text(s.name ?? '', `${id} 的姓名`, 200), repo: text(s.repo ?? '', `${id} 的 repo`),
    head: optional(s.head, (v) => hashOf(v, `${id} 的版本`)), ref: optional(s.ref, (v) => text(v, `${id} 的分支`, 1000)),
    notes: (s.notes ?? []).map((n) => text(n, `${id} 的備註`)), error: optional(s.error, (v) => text(v, `${id} 的錯誤訊息`)),
    rules: s.rules.map((r, k) => readRule(r, assignment.rules[k], id)),
  };
}

export function parseJson(input, name = '檔案') {
  need(input.length <= MAX_RESULTS_CHARS, `${name} 太大，上限 ${MAX_RESULTS_CHARS / 1e6} MB`);
  try { return JSON.parse(input.replace(/^\ufeff/, '')); } catch { throw new Error(`${name} 不是正確的 JSON`); }
}

export function readResults(data) {
  need(isObj(data) && data.schema === 1, '這不是有憑的成績檔，或版本不同');
  const assignment = readAssignment(data.assignment);
  need(Array.isArray(data.students) && data.students.length <= MAX_STUDENTS, `學生名單格式不對，最多 ${MAX_STUDENTS} 位`);
  const students = data.students.map((s, i) => readStudent(s, assignment, i));
  const ids = new Set(students.map((s) => s.id));
  need(ids.size === students.length, '有學號重複出現');
  return { assignment, students, generatedAt: timeOf(data.generatedAt, '批改時間') };
}

/** 人工決定。整份一起檢查，有一筆不對就不收 */
export function readOverrides(list, { assignment, students }) {
  need(Array.isArray(list) && list.length <= 100_000, '人工決定要是一串紀錄');
  const byId = new Map(students.map((s) => [s.id, s]));
  return list.flatMap((o, i) => {
    const where = `第 ${i + 1} 筆人工決定`;
    need(isObj(o), `${where} 格式不對`);
    need(o.assignment === assignment.id, `${where} 屬於 ${String(o.assignment).slice(0, 60)}，不是 ${assignment.id}`);
    // 退選的學生或拿掉的題目，舊紀錄還在檔案裡，這是正常的，略過就好
    if (!byId.has(o.student) || !assignment.rules.some((r) => r.id === o.rule)) return [];
    text(o.reason, `${where} 的原因`, 20_000);
    text(o.by ?? '', `${where} 的名字`, 200);
    const made = { assignment: o.assignment, student: o.student, rule: o.rule, reason: o.reason, by: o.by || '助教', at: timeOf(o.at, `${where} 的時間`),
      head: optional(o.head, (v) => hashOf(v, `${where} 的版本`)), basis: text(o.basis ?? '', `${where} 的規準紀錄`, 20_000) };
    if (o.revoke === true) return [{ ...made, revoke: true }];
    // 規準改過之後，舊決定的分數可能超過現在的配分，這時只檢查型別，finalView 會要求重新確認
    const rule = assignment.rules.find((r) => r.id === o.rule);
    need(['pass', 'fail'].includes(o.status), `${where} 只能是 pass 或 fail`);
    need(typeof o.points === 'number' && Number.isFinite(o.points) && o.points >= 0, `${where} 的分數不對`);
    if (o.points <= rule.points) makeOverride(assignment, byId.get(o.student), o, made.at);
    return [{ ...made, status: o.status, points: o.points }];
  });
}

export function readLock(lock) {
  need(isObj(lock), 'lock.json 格式不對');
  return { at: timeOf(lock.at, '定案時間'), by: text(lock.by ?? '', '定案的人', 200) };
}

/**
 * 一次收下成績資料夾裡的檔案，靠內容分辨是哪一個，檔名改過也沒關係。
 * files: [{ name, text }]
 */
export function openGradeFiles(files) {
  const found = {};
  for (const f of files) {
    const data = parseJson(f.text, f.name);
    const kind = Array.isArray(data) ? 'overrides' : isObj(data) && 'digest' in data ? 'lock' : 'results';
    need(!found[kind], `${f.name} 跟另一個檔案是同一種，請一次開一份作業`);
    found[kind] = { data, name: f.name };
  }
  need(found.results, '還需要 results.json，它在 grades/作業代號/ 裡');
  const results = readResults(found.results.data);
  return { ...results, overrides: found.overrides ? readOverrides(found.overrides.data, results) : [], lock: found.lock ? readLock(found.lock.data) : null };
}
