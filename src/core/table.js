// 名單讀取與成績輸出。
import { STATUS_TEXT } from './status.js';
import { cleanText } from './text.js';

/** 讀 CSV：支援引號、引號內換行、BOM */
export function parseCsv(input) {
  const s = input.replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error('CSV 的引號沒有關好');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const HEADERS = { id: ['學號', 'id', 'student_id'], name: ['姓名', 'name'], repo: ['repo', 'url', 'repo_url', '網址'] };

export function parseRoster(text) {
  const [head, ...rows] = parseCsv(text);
  if (!head) throw new Error('名單是空的');
  const at = (names) => head.findIndex((h) => names.includes(h.trim().toLowerCase()));
  const col = { id: at(HEADERS.id), name: at(HEADERS.name), repo: at(HEADERS.repo) };
  if (col.id < 0) throw new Error('名單需要「學號」或 id 欄位');
  const students = rows.map((r) => ({
    id: (r[col.id] ?? '').trim(), name: col.name < 0 ? '' : (r[col.name] ?? '').trim(), repo: col.repo < 0 ? '' : (r[col.repo] ?? '').trim(),
  }));
  const seen = new Set();
  students.forEach((s, i) => {
    if (!s.id) throw new Error(`名單第 ${i + 2} 列沒有學號`);
    if (seen.has(s.id)) throw new Error(`學號 ${s.id} 重複出現`);
    seen.add(s.id);
  });
  return students;
}

/**
 * 試算表會把 = + - @ 開頭的文字當公式執行，學生只要把 commit 訊息寫成
 * =IMPORTXML(...) 就能把整張成績表送出去。前面加單引號，讓它只是文字。
 */
export function safeCell(value) {
  if (typeof value === 'number') return String(value);
  const text = cleanText(value);
  if (/^\s*[=+\-@＝＋－＠|%]/.test(text)) return `'${text}`;
  // 試算表會自作主張：吃掉開頭的 0，把 113E0012 當科學記號，把 1-2 當日期，長數字四捨五入
  if (/^(?:0\d+|\d+e\d+|\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,4})?|\d{12,})$/i.test(text)) return `'${text}`;
  return text;
}

export function toCsv(rows) {
  return rows.map((r) => r.map((v) => {
    const t = safeCell(v);
    return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
  }).join(',')).join('\r\n') + '\r\n';
}

/** 直接貼進試算表時，表格程式認的是 Tab，不是逗號 */
export function toTsv(rows) {
  return rows.map((r) => r.map((v) => {
    const t = safeCell(v);
    return t.includes('"') ? `"${t.replaceAll('"', '""')}"` : t;
  }).join('\t')).join('\n');
}

const scoreCell = (r) => (r.status === 'review' ? '待確認' : r.points);

/** 成績表可以選的欄位。key 會存在瀏覽器裡，改名會讓使用者的排法失效 */
export function gradeColumns(assignment) {
  const note = (s) => s.rules.filter((r) => r.by === 'human' || r.status !== 'pass').map((r) => {
    const { title } = assignment.rules.find((x) => x.id === r.id);
    return `${title}：${r.by === 'human' ? `人工${STATUS_TEXT[r.status]}，${r.override.reason}` : `${STATUS_TEXT[r.status]}，${r.summary}`}`;
  }).join('；');
  return [
    { key: 'id', label: '學號', cell: (s) => s.id },
    { key: 'name', label: '姓名', cell: (s) => s.name },
    { key: 'score', label: '總分', cell: (s) => s.score },
    { key: 'total', label: '滿分', cell: () => assignment.total },
    { key: 'pendingCount', label: '待確認題數', cell: (s) => s.pendingCount },
    { key: 'pendingPoints', label: '待確認配分', cell: (s) => s.pendingPoints },
    ...assignment.rules.map((rule, i) => ({ key: `rule:${rule.id}`, label: `${rule.title}（${rule.points}）`, cell: (s) => scoreCell(s.rules[i]) })),
    { key: 'notes', label: '備註', cell: note },
    { key: 'repo', label: 'repo', cell: (s) => s.repo, extra: true },
    { key: 'head', label: '批改版本', cell: (s) => (s.head ?? '').slice(0, 12), extra: true },
  ];
}

/** 檔案一律用這個固定的排法，網頁才讓人自己排 */
export const defaultLayout = (columns) => columns.map((c) => ({ key: c.key, on: !c.extra }));

/** 把存起來的排法套到現在的題目：拿掉已經沒有的，新題目補在原本的位置附近 */
export function applyLayout(columns, saved) {
  const known = new Map(columns.map((c) => [c.key, c]));
  const seen = new Set();
  const layout = (Array.isArray(saved) ? saved : []).filter((x) => known.has(x?.key) && !seen.has(x.key) && seen.add(x.key)).map((x) => ({ key: x.key, on: x.on === true }));
  columns.forEach((c, i) => {
    if (seen.has(c.key)) return;
    const before = layout.findIndex((x) => x.key === columns[i - 1]?.key);
    layout.splice(before + 1, 0, { key: c.key, on: !c.extra });
    seen.add(c.key);
  });
  return layout;
}

export function gradeRows(assignment, view, layout = null, { header = true } = {}) {
  const columns = gradeColumns(assignment);
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const used = (layout ?? defaultLayout(columns)).filter((x) => x.on).map((x) => byKey.get(x.key));
  const body = view.map((s) => used.map((c) => c.cell(s)));
  return header ? [used.map((c) => c.label), ...body] : body;
}
