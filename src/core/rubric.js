// 評分規準的檢查。寫錯一個字就默默少扣十分是最糟的情況，所以不認得的欄位一律報錯。
import { parseDue, isTimeZone } from './time.js';
import { globToRegExp } from './glob.js';

const ID = /^[a-z0-9][a-z0-9_-]{0,40}$/i;

// 每種檢查可用的欄位。[必填, 選填]
export const CHECK_FIELDS = {
  file_exists: [['path'], []],
  file_contains: [['path', 'pattern'], ['ignore_case']],
  workflow: [[], ['path', 'on', 'uses', 'run']],
  commits: [['min'], ['max', 'include_merges']],
  authors: [[], ['min', 'max']],
  deadline: [[], []],
  branch: [['name'], []],
  pull_request: [[], ['min']],
  merge: [['method'], ['min', 'when_no_trace']],
  manual: [[], ['hint']],
  all: [['checks'], []],
  any: [['checks'], []],
  not: [['check'], []],
};
export const CHECK_TYPES = Object.keys(CHECK_FIELDS);

const MAX_DEPTH = 6; // 條件一層包一層，超過這個深度沒有人看得懂，也擋掉自己指向自己的別名
const MAX_RULES = 100;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const asList = (v) => (Array.isArray(v) ? v : [v]);

/** 電腦算 0.1 + 0.2 會多一點零頭，成績表上不該出現 */
export const addPoints = (list) => Math.round(list.reduce((n, p) => n + p, 0) * 1e6) / 1e6;

export function compilePattern(source, ignoreCase = false) {
  // 樣式是助教寫的，但內容是學生給的。(a+)+ 這類寫法遇到刁鑽內容會跑到天荒地老，直接不收。
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/.test(source)) {
    throw new Error(`樣式「${source}」有巢狀重複，可能跑不完，請換個寫法`);
  }
  try { return new RegExp(source, ignoreCase ? 'iu' : 'u'); } catch (e) { throw new Error(`樣式「${source}」不是正確的正規表示式：${e.message}`); }
}

function checkKeys(obj, required, optional, where, errors) {
  for (const k of required) if (obj[k] === undefined || obj[k] === null || obj[k] === '') errors.push(`${where}：缺少 ${k}`);
  for (const k of Object.keys(obj)) if (![...required, ...optional].includes(k)) errors.push(`${where}：不認得欄位 ${k}`);
}

function validateCheck(check, where, errors, ctx, depth = 1) {
  if (depth > MAX_DEPTH) { errors.push(`${where}：條件包太多層，最多 ${MAX_DEPTH} 層`); return; }
  if (!isObject(check)) { errors.push(`${where}：check 要是一個物件`); return; }
  const fields = Object.hasOwn(CHECK_FIELDS, check.type) ? CHECK_FIELDS[check.type] : null;
  if (!fields) { errors.push(`${where}：不認得檢查方式「${check.type}」，可用的有 ${CHECK_TYPES.join('、')}`); return; }
  checkKeys(check, ['type', ...fields[0]], fields[1], where, errors);

  for (const key of ['min', 'max']) {
    if (check[key] !== undefined && !(Number.isInteger(check[key]) && check[key] >= 0)) errors.push(`${where}：${key} 要是 0 以上的整數`);
  }
  if (check.min > check.max) errors.push(`${where}：min 不能大於 max`);
  const attempt = (fn) => { try { fn(); } catch (e) { errors.push(`${where}：${e.message}`); } };
  for (const key of ['path', 'name']) {
    if (check[key] !== undefined) for (const g of asList(check[key])) {
      if (typeof g !== 'string' || !g) errors.push(`${where}：${key} 要是文字`);
      else attempt(() => globToRegExp(g));
    }
  }
  for (const key of ['pattern', 'run']) {
    if (check[key] !== undefined) {
      if (typeof check[key] !== 'string') errors.push(`${where}：${key} 要是文字`);
      else attempt(() => compilePattern(check[key], check.ignore_case));
    }
  }
  for (const key of ['on', 'uses']) {
    if (check[key] !== undefined && !(asList(check[key]).length && asList(check[key]).every((x) => typeof x === 'string' && x))) errors.push(`${where}：${key} 要是文字，或一串文字`);
  }
  // 「ignore_case: "no"」在程式裡算是「有」，所以只收 true 與 false
  for (const key of ['ignore_case', 'include_merges']) {
    if (check[key] !== undefined && typeof check[key] !== 'boolean') errors.push(`${where}：${key} 只能是 true 或 false`);
  }
  if (check.hint !== undefined && typeof check.hint !== 'string') errors.push(`${where}：hint 要是文字`);
  if (check.type === 'workflow' && !check.on && !check.uses && !check.run) errors.push(`${where}：workflow 至少要指定 on、uses、run 其中一個`);
  if (check.type === 'authors' && check.min === undefined && check.max === undefined) errors.push(`${where}：authors 要有 min 或 max`);
  if (check.type === 'merge') {
    if (!['merge', 'squash', 'rebase'].includes(check.method)) errors.push(`${where}：method 只能是 merge、squash、rebase`);
    if (check.when_no_trace !== undefined && !['review', 'fail'].includes(check.when_no_trace)) errors.push(`${where}：when_no_trace 只能是 review 或 fail`);
  }
  if (check.type === 'deadline' && !ctx.hasDeadline) errors.push(`${where}：用了 deadline 檢查，但規準沒有寫 deadline`);
  if (check.type === 'all' || check.type === 'any') {
    if (!Array.isArray(check.checks) || !check.checks.length) errors.push(`${where}：checks 至少要有一項`);
    else check.checks.forEach((c, i) => validateCheck(c, `${where} 第 ${i + 1} 項`, errors, ctx, depth + 1));
  }
  if (check.type === 'not' && check.check !== undefined) validateCheck(check.check, `${where} 的 not`, errors, ctx, depth + 1);
}

const isPlain = (v) => ['string', 'number'].includes(typeof v);
function checkTexts(obj, keys, where, errors) {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && !isPlain(obj[k])) errors.push(`${where}：${k} 要是文字`);
}

/**
 * 找出規準的所有問題，每個都記得是哪一題（rule 從 0 算，null 代表整份規準）。
 * 命令列把它們印成一份清單，網頁用同一份結果標在題目旁邊。
 */
export function inspectRubric(raw) {
  const problems = [];
  const collect = (rule, errors) => errors.forEach((text) => problems.push({ rule, text }));
  if (!isObject(raw)) return { problems: [{ rule: null, text: '規準檔要是一個物件' }], deadline: null, total: 0 };

  const top = [];
  checkKeys(raw, ['id', 'title', 'rules'], ['total', 'ref', 'deadline', 'description', 'title_en'], '規準', top);
  checkTexts(raw, ['id', 'title', 'title_en', 'description'], '規準', top);
  if (isPlain(raw.id) && raw.id !== '' && !ID.test(String(raw.id))) top.push('規準：id 只能用英數字、底線、連字號');
  if (raw.ref !== undefined && !/^[\w][\w./-]*$/.test(raw.ref)) top.push('規準：ref 不是正常的分支或標籤名稱');

  let deadline = null;
  if (raw.deadline !== undefined) {
    if (!isObject(raw.deadline)) top.push('deadline：要有 due 與 timezone');
    else {
      checkKeys(raw.deadline, ['due'], ['timezone', 'grace_minutes'], 'deadline', top);
      const grace = raw.deadline.grace_minutes ?? 0;
      const timezone = raw.deadline.timezone ?? 'UTC';
      if (typeof grace !== 'number' || !(grace >= 0) || !Number.isFinite(grace)) top.push('deadline：grace_minutes 要是 0 以上的數字');
      if (!isTimeZone(timezone)) top.push(`deadline：不認得時區「${timezone}」`);
      else if (raw.deadline.due) try {
        const dueMs = parseDue(raw.deadline.due, raw.deadline.timezone);
        deadline = { due: String(raw.deadline.due), timezone, graceMinutes: grace, dueMs, limitMs: dueMs + grace * 60_000 };
      } catch (e) { top.push(`deadline：${e.message}`); }
    }
  }

  const rules = Array.isArray(raw.rules) ? raw.rules.slice(0, MAX_RULES) : [];
  if (!rules.length) top.push('規準：rules 至少要有一條');
  if (raw.rules?.length > MAX_RULES) top.push(`規準：最多 ${MAX_RULES} 條規則`);
  const seen = new Set();
  const perRule = rules.map((r, i) => {
    const errors = [];
    const where = `規則 ${isPlain(r?.id) && r.id !== '' ? r.id : `第 ${i + 1} 條`}`;
    if (!isObject(r)) return [`${where}：格式不對`];
    checkKeys(r, ['id', 'title', 'points', 'check', 'feedback'], ['description', 'title_en', 'feedback_en'], where, errors);
    checkTexts(r, ['id', 'title', 'feedback', 'description', 'title_en', 'feedback_en'], where, errors);
    if (isPlain(r.id) && r.id !== '') {
      if (!ID.test(String(r.id))) errors.push(`${where}：id 只能用英數字、底線、連字號`);
      if (seen.has(String(r.id))) errors.push(`${where}：id 重複`);
      seen.add(String(r.id));
    }
    if (r.points !== undefined && r.points !== null && r.points !== '' && !(Number.isFinite(r.points) && r.points >= 0)) errors.push(`${where}：points 要是 0 以上的數字`);
    if (r.check !== undefined && r.check !== null) validateCheck(r.check, where, errors, { hasDeadline: raw.deadline !== undefined });
    return errors;
  });
  const total = addPoints(rules.map((r) => Number(r?.points) || 0));
  if (raw.total !== undefined && raw.total !== total) top.push(`規準：total 寫 ${raw.total}，但配分加起來是 ${total}`);

  collect(null, top);
  perRule.forEach((errors, i) => collect(i, errors));
  return { problems, deadline, total };
}

/** 檢查並整理規準。有任何問題就一次列完，讓助教不用改一個跑一次。 */
export function validateRubric(raw) {
  const { problems, deadline, total } = inspectRubric(raw);
  if (problems.length) throw new Error(`規準有 ${problems.length} 個問題：\n- ${problems.map((p) => p.text).join('\n- ')}`);
  // 英文是選填，沒寫就不要多出欄位，舊的成績檔才會跟以前一模一樣
  const english = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k]).map((k) => [k, String(obj[k]).trim()]));
  return {
    id: String(raw.id), title: String(raw.title), description: raw.description ?? '',
    ref: raw.ref ?? null, deadline, total, ...english(raw, ['title_en']),
    rules: raw.rules.map((r) => ({
      id: String(r.id), title: String(r.title), description: r.description ?? '',
      points: r.points, feedback: String(r.feedback).trim(), check: r.check, ...english(r, ['title_en', 'feedback_en']),
    })),
  };
}
