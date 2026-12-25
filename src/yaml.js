// 唯一會碰到 yaml 套件的地方。命令列與網頁都從這裡讀寫 YAML，規則本身的檢查在 core/rubric.js。
import { LineCounter, isMap, isSeq, parseDocument } from 'yaml';
import { inspectRubric, validateRubric } from './core/rubric.js';

const MAX_RUBRIC = 200_000;

/** 把物件路徑換成行號，例如 ['rules', 2] 是第 24 行 */
function lineFinder(doc, lines) {
  return (path) => {
    let node = doc.contents;
    let at = null;
    for (const key of path) {
      if (isMap(node)) {
        const pair = node.items.find((p) => String(p.key?.value ?? p.key) === String(key));
        if (!pair) return null;
        at = pair.key.range?.[0] ?? at;
        node = pair.value;
      } else if (isSeq(node)) {
        const i = typeof key === 'number' ? key : node.items.findIndex((n) => n?.value === key);
        node = node.items[i];
        if (!node) return null;
        at = node.range?.[0] ?? at;
      } else return null;
    }
    return at === null ? null : lines.linePos(at).line;
  };
}

export function parseWorkflow(text) {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length) {
    const line = lines.linePos(doc.errors[0].pos[0]).line;
    return { problem: 'yaml', line, detail: `YAML 第 ${line} 行解析失敗` };
  }
  let js;
  // 別名一層包一層可以把幾百 bytes 撐成幾 GB，套件預設會擋，擋下來就交給人看
  try { js = doc.toJS({ maxAliasCount: 100 }); } catch { return { problem: 'yaml', line: 1, detail: 'YAML 別名展開過多，沒有解析' }; }
  return { doc: js, lineOf: lineFinder(doc, lines) };
}

/**
 * 讀規準的文字。不丟例外，問題全部列在 problems，並附上第幾行。
 * rubric 只有在完全沒問題時才有值。
 */
export function readRubric(text) {
  const broken = (message, line = null) => ({ raw: null, rubric: null, problems: [{ rule: null, text: message, line }] });
  if (text.length > MAX_RUBRIC) return broken(`規準檔太大，上限 ${MAX_RUBRIC / 1000} KB`);
  const lines = new LineCounter();
  let doc;
  let raw;
  try {
    doc = parseDocument(text, { lineCounter: lines });
    if (doc.errors.length) {
      const { line } = lines.linePos(doc.errors[0].pos[0]);
      return broken(`YAML 第 ${line} 行解析失敗：${doc.errors[0].message.split('\n')[0]}`, line);
    }
    // 幾百個字的別名可以展開成幾 GB，超過 100 個就停
    raw = doc.toJS({ maxAliasCount: 100 });
  } catch (e) {
    return broken(e instanceof ReferenceError ? 'YAML 別名展開過多，沒有解析' : 'YAML 結構太深或不正常，沒有解析');
  }
  const lineOf = lineFinder(doc, lines);
  const problems = inspectRubric(raw).problems.map((p) => ({ ...p, line: p.rule === null ? null : lineOf(['rules', p.rule]) }));
  return { raw, rubric: problems.length ? null : validateRubric(raw), problems };
}

/**
 * 表單改一個欄位，就改 YAML 裡的那一個地方，助教寫的註解與其他段落都留著。
 * change 收到 yaml 文件物件；每次都從文字開始，文字永遠是唯一的正本。
 */
function edit(text, change) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error('YAML 還有語法錯誤，請先修好');
  try { change(doc); } catch { throw new Error('這裡用了 YAML 別名，表單改不了，請直接改右邊的 YAML'); }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: true });
}

/** value 是 undefined 就拿掉欄位。物件寫成一行，檢查方式才好讀 */
export const setField = (text, path, value) => edit(text, (doc) => {
  if (value === undefined) { if (doc.hasIn(path)) doc.deleteIn(path); return; }
  doc.setIn(path, value !== null && typeof value === 'object' ? doc.createNode(value, { flow: true }) : value);
});

export const addRule = (text, rule) => edit(text, (doc) => {
  const node = doc.createNode(rule);
  const check = node.get('check');
  if (check) check.flow = true;
  if (isSeq(doc.get('rules'))) doc.addIn(['rules'], node); else doc.set('rules', doc.createNode([node]));
});

export const removeRule = (text, index) => edit(text, (doc) => { doc.deleteIn(['rules', index]); });

export const moveRule = (text, from, to) => edit(text, (doc) => {
  const { items } = doc.get('rules');
  if (to < 0 || to >= items.length) return;
  items.splice(to, 0, ...items.splice(from, 1));
});
