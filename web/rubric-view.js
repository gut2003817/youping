// 寫規準。右邊的 YAML 文字是唯一的正本，表單每改一格就改文字裡的那一處，
// 所以助教自己寫的註解不會消失，兩邊也不會不一致。
import { CHECK_FORMS } from '../src/core/check-forms.js';
import { tryRubric } from '../src/core/trial.js';
import { STATUS_TEXT } from '../src/core/status.js';
import { cleanText } from '../src/core/text.js';
import { addRule, moveRule, parseWorkflow, readRubric, removeRule, setField } from '../src/yaml.js';
import { $, el, fill, outputButtons } from './dom.js';
import { pageData, storage } from './state.js';
import { barLegend, statusBar } from './marks.js';

const DRAFT_KEY = 'youping:rubric-draft';
const editor = { text: null, undo: null, open: new Set([0]), trialClass: null, tried: false };
let parsed = null;
let typing = 0;

const FIELD_NAMES = { id: '代號', title: '名稱', points: '配分', feedback: '給學生的說明', total: '滿分', due: '截止時間', timezone: '時區', grace_minutes: '寬限', path: '檔案路徑', pattern: '樣式', name: '分支名稱', min: '至少', max: '最多', rules: '題目', check: '檢查方式', checks: '條件', method: '合併方式' };
/** 錯誤訊息用的是 YAML 的欄位名，補上表單的說法，兩邊都對得起來 */
const friendly = (p) => cleanText(p.text.replace(/^規則 .+?：/, '').replace(/^規準：/, '')).replace(/缺少 (\w+)$/, (m, k) => (FIELD_NAMES[k] ? `還沒填${FIELD_NAMES[k]}（${k}）` : m));

function commit(text, { redraw = false, remember = false } = {}) {
  if (remember) editor.undo = editor.text;
  editor.text = text;
  editor.tried = false;
  storage.write(DRAFT_KEY, text);
  parsed = readRubric(text);
  if (document.activeElement !== $('yaml')) $('yaml').value = text;
  if (redraw) drawForm();
  drawProblems();
}
/** 表單改一格。打字時不重畫表單，游標才不會跑掉 */
function change(path, value, options) {
  try { commit(setField(editor.text, path, value), options); } catch (e) { $('rubricState').textContent = e.message; }
}
function restructure(fn) {
  try { commit(fn(editor.text), { redraw: true, remember: true }); } catch (e) { $('rubricState').textContent = e.message; }
}

let serial = 0;
function labelled(label, hint, control) {
  const id = `f${++serial}`;
  control.id = id;
  if (hint) control.setAttribute('aria-describedby', `${id}h`);
  return el('div', { class: 'field' }, el('label', { for: id }, label), control, hint ? el('small', { id: `${id}h` }, hint) : null);
}
const textInput = (label, value, onValue, { hint, code, area, ...attrs } = {}) => labelled(label, hint, el(area ? 'textarea' : 'input', { ...attrs, class: code && 'mono', spellcheck: code ? 'false' : null, value: value === undefined || value === null || typeof value === 'object' ? '' : String(value), oninput: (e) => onValue(e.target.value) }));
const numberInput = (label, value, onValue, attrs = {}) => textInput(label, value, (v) => onValue(v === '' ? undefined : Number(v)), { type: 'number', min: 0, inputmode: 'numeric', ...attrs });
const checkbox = (label, value, onValue) => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: value === true, onchange: (e) => onValue(e.target.checked) }), el('span', {}, label));

/** 一個條件的欄位。all、any、not 裡面還有條件，所以會呼叫自己 */
function checkFields(check, path) {
  const form = Object.hasOwn(CHECK_FORMS, String(check?.type)) ? CHECK_FORMS[check.type] : null;
  // 最多包兩層，再複雜請直接寫 YAML
  const types = Object.entries(CHECK_FORMS).filter(([k]) => path.length <= 5 || !['all', 'any', 'not'].includes(k) || k === check?.type);
  const type = el('select', { onchange: (e) => change(path, { type: e.target.value, ...CHECK_FORMS[e.target.value].start }, { redraw: true, remember: true }) },
    form ? null : el('option', { value: '', selected: true }, '請選擇'), types.map(([k, f]) => el('option', { value: k, selected: k === check?.type }, f.label)));
  const out = [labelled('檢查方式', form?.help, type)];
  for (const f of form?.fields ?? []) {
    const at = [...path, f.key];
    const value = check[f.key];
    if (f.kind === 'text') out.push(textInput(f.label, value, (v) => change(at, v === '' ? undefined : v), { hint: f.hint, code: f.code }));
    if (f.kind === 'number') out.push(numberInput(f.label, value, (v) => change(at, v)));
    if (f.kind === 'bool') out.push(checkbox(f.label, value, (v) => change(at, v || undefined)));
    if (f.kind === 'choice') out.push(labelled(f.label, f.hint, el('select', { onchange: (e) => change(at, e.target.value || undefined) }, f.options.map(([k, t]) => el('option', { value: k, selected: k === (value ?? '') }, t)))));
    if (f.kind === 'list') out.push(textInput(f.label, [value ?? ''].flat().join('\n'), (v) => {
      const lines = v.split('\n').map((x) => x.trim()).filter(Boolean);
      change(at, lines.length > 1 ? lines : lines[0]);
    }, { hint: f.hint, area: true, rows: Math.max(1, [value ?? ''].flat().length), code: true }));
    if (f.kind === 'check') out.push(el('div', { class: 'nested' }, checkFields(value ?? {}, at)));
    if (f.kind === 'checks') out.push((Array.isArray(value) ? value : []).map((c, i, all) => el('div', { class: 'nested' }, checkFields(c, [...at, i]),
      all.length > 1 ? el('button', { type: 'button', onclick: () => change(at, all.filter((_, k) => k !== i), { redraw: true, remember: true }) }, '拿掉這個條件') : null)),
    el('button', { type: 'button', onclick: () => change(at, [...(Array.isArray(value) ? value : []), { type: 'file_exists', path: 'README.md' }], { redraw: true, remember: true }) }, '再加一個條件'));
  }
  return out;
}

function ruleCard(r, i, count) {
  const at = (k) => ['rules', i, k];
  const swap = (to) => {
    const [a, b] = [editor.open.has(i), editor.open.has(to)];
    editor.open[b ? 'add' : 'delete'](i); editor.open[a ? 'add' : 'delete'](to);
    restructure((t) => moveRule(t, i, to));
    document.querySelector(`.q[data-index="${to}"] summary`)?.focus();
  };
  const remove = () => {
    editor.open = new Set([...editor.open].filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)));
    restructure((t) => removeRule(t, i));
  };
  return el('details', { class: 'q', 'data-index': i, open: editor.open.has(i), ontoggle: (e) => { if (e.target === e.currentTarget) editor.open[e.target.open ? 'add' : 'delete'](i); } },
    el('summary', {}, el('span', { class: 'name' }), el('span', { class: 'n' })),
    el('ul', { class: 'errs' }),
    el('div', { class: 'grid' },
      textInput('題目名稱', r?.title, (v) => change(at('title'), v)),
      numberInput('配分', r?.points, (v) => change(at('points'), v), { step: 'any', inputmode: 'decimal' }),
      textInput('代號', r?.id, (v) => change(at('id'), v), { hint: '英數字，成績檔用它認題目。', code: true })),
    checkFields(r?.check, at('check')),
    textInput('給學生的說明', r?.feedback, (v) => change(at('feedback'), v), { area: true, rows: 2, hint: '沒過的時候，學生會看到這段。' }),
    el('details', { class: 'more', open: Boolean(r?.title_en || r?.feedback_en) }, el('summary', {}, '英文版，選填'),
      textInput('題目名稱（英文）', r?.title_en, (v) => change(at('title_en'), v || undefined), { lang: 'en' }),
      textInput('給學生的說明（英文）', r?.feedback_en, (v) => change(at('feedback_en'), v || undefined), { area: true, rows: 2, lang: 'en', hint: '英文回信會用到。' })),
    el('div', { class: 'buttons' }, el('button', { type: 'button', disabled: i === 0, onclick: () => swap(i - 1) }, '往上移'), el('button', { type: 'button', disabled: i === count - 1, onclick: () => swap(i + 1) }, '往下移'), el('button', { type: 'button', 'data-act': 'remove', onclick: remove }, '刪除這題')));
}

function deadlineFields(d) {
  const on = d !== undefined && d !== null;
  const due = String(d?.due ?? '');
  const simple = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d$/.test(due) || !due;
  return [
    checkbox('有截止時間', on, (v) => change(['deadline'], v ? { due: '2027-03-15 23:59', timezone: 'Asia/Taipei', grace_minutes: 0 } : undefined, { redraw: true, remember: true })),
    on ? el('div', { class: 'grid' },
      // 有寫秒數或時差的，日期選擇器放不下，就用一般文字
      textInput('截止時間', simple ? due.replace(' ', 'T') : due, (v) => change(['deadline', 'due'], simple ? v.replace('T', ' ') : v), simple ? { type: 'datetime-local' } : {}),
      numberInput('寬限幾分鐘', d?.grace_minutes, (v) => change(['deadline', 'grace_minutes'], v)),
      textInput('時區', d?.timezone, (v) => change(['deadline', 'timezone'], v || undefined), { code: true })) : null,
  ];
}

function drawForm() {
  const { raw } = parsed;
  const box = $('rubricForm');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { fill(box, [el('p', { class: 'empty' }, 'YAML 目前讀不懂，修好之後表單就會回來。也可以按「復原」，或從範本重新開始。')]); return; }
  const rules = Array.isArray(raw.rules) ? raw.rules.slice(0, 100) : [];
  fill(box, [
    el('div', { class: 'card' }, el('ul', { class: 'errs', id: 'topErrors' }),
      el('div', { class: 'grid' }, textInput('作業名稱', raw.title, (v) => change(['title'], v)), textInput('滿分，選填', raw.total, (v) => change(['total'], v === '' ? undefined : Number(v)), { type: 'number', min: 0, step: 'any', hint: '填了會核對配分。' }), textInput('代號', raw.id, (v) => change(['id'], v), { code: true, hint: '成績資料夾的名字。' })),
      deadlineFields(raw.deadline)),
    rules.map((r, i) => ruleCard(r, i, rules.length)),
    el('button', { type: 'button', class: 'wide', id: 'addRule', onclick: () => {
      const used = new Set(rules.map((r) => String(r?.id)));
      let n = rules.length + 1;
      while (used.has(`q${n}`)) n++;
      editor.open.add(rules.length);
      restructure((t) => addRule(t, { id: `q${n}`, title: '新題目', points: 10, check: { type: 'file_exists', path: 'README.md' }, feedback: '請補上這個檔案。' }));
      document.querySelector(`.q[data-index="${rules.length}"] input`)?.select();
    } }, '新增一題'),
  ]);
}

/** 跳到錯的那一題，並選取 YAML 裡對應的那一行 */
function jumpTo(p) {
  if (p.line) {
    const lines = editor.text.split('\n');
    const start = lines.slice(0, p.line - 1).join('\n').length + (p.line > 1 ? 1 : 0);
    const area = $('yaml');
    area.setSelectionRange(start, start + lines[p.line - 1].length);
    area.scrollTop = Math.max(0, (p.line - 4) * parseFloat(getComputedStyle(area).lineHeight));
    if (p.rule === null) area.focus();
  }
  const card = p.rule === null ? $('topErrors') : document.querySelector(`.q[data-index="${p.rule}"]`);
  if (!card) return;
  if (p.rule !== null) { card.open = true; card.querySelector('summary').focus({ preventScroll: true }); }
  card.scrollIntoView({ block: 'center' });
}

function drawProblems() {
  const { raw, rubric, problems } = parsed;
  const rules = Array.isArray(raw?.rules) ? raw.rules : [];
  document.querySelectorAll('.q').forEach((card, i) => {
    const mine = problems.filter((p) => p.rule === i);
    const r = rules[i];
    const [name, n] = card.querySelector('summary').children;
    name.textContent = cleanText(typeof r?.title === 'object' ? '' : r?.title) || `第 ${i + 1} 題`;
    n.textContent = mine.length ? `${mine.length} 個問題` : `${r?.points} 分`;
    card.classList.toggle('bad', mine.length > 0);
    fill(card.querySelector('.errs'), mine.map((p) => el('li', {}, friendly(p))));
  });
  if ($('topErrors')) fill($('topErrors'), problems.filter((p) => p.rule === null).map((p) => el('li', {}, friendly(p))));
  $('rubricState').textContent = rubric ? `沒有問題。${rubric.rules.length} 題，共 ${rubric.total} 分。` : `有 ${problems.length} 個問題，點一下跳過去。`;
  fill($('problems'), problems.slice(0, 20).map((p) => el('li', {}, el('button', { type: 'button', onclick: () => jumpTo(p) }, `${p.rule === null ? '' : `第 ${p.rule + 1} 題，`}${p.line && p.rule !== null ? `第 ${p.line} 行：` : ''}${friendly(p)}`))));
  $('undo').hidden = editor.undo === null;
  fill($('yamlOut'), outputButtons([
    { id: 'yaml', label: '複製 YAML', main: true, copy: () => editor.text, done: rubric ? `已複製。存成 ${rubric.id}.yml 就能用。` : '已複製，但還有問題沒修好。' },
    { id: 'yamlFile', label: '下載', disabled: !rubric, save: () => ({ name: `${rubric.id}.yml`, text: editor.text, type: 'text/yaml' }) },
  ]));
  if (!editor.tried) fill($('trialResult'), []);
  $('tryIt').disabled = !rubric;
}

function drawTrial() {
  const o = tryRubric(parsed.rubric, pageData.facts[editor.trialClass].students, parseWorkflow);
  editor.tried = true;
  const stuck = o.rules.filter((r) => r.warning).length;
  fill($('trialResult'), [
    el('p', { class: 'lead', id: 'trialSummary' }, `平均 ${o.mean} 分，要人工確認 ${o.pendingItems} 項。${stuck ? `有 ${stuck} 題值得再看一眼。` : '沒有看起來怪怪的題目。'}`),
    el('div', { class: 'rows' }, o.rules.map((r) => el('details', { class: 'row', 'data-rule': r.id, open: false },
      el('summary', {}, el('span', { class: 'name' }, r.title), el('span', { class: 'n' }, `${r.pass} / ${o.count} 通過`), statusBar(r), r.warning ? el('span', { class: 'warn' }, r.warning) : null),
      r.others.length ? el('ul', { class: 'ev' }, r.others.map((s) => el('li', {}, `${s.name}，${STATUS_TEXT[s.status]}`, el('span', { class: 'hint' }, cleanText(s.summary))))) : el('p', { class: 'hint' }, '全部通過。')))),
    barLegend(),
  ]);
}

/** 只建一次外框，之後切分頁回來，打到一半的內容還在 */
export function drawRubric() {
  const box = $('view-rubric');
  if (box.childNodes.length) return;
  const saved = storage.read(DRAFT_KEY);
  editor.text = typeof saved === 'string' && saved.trim() ? saved : pageData.templates[0].text;
  const classes = Object.entries(pageData.facts);
  editor.trialClass = classes[0][0];
  const from = (t) => {
    editor.open = new Set([0]);
    // PR 的題目要用有開 PR 的那一班來試，不然每一題都會卡住
    editor.trialClass = t.name === 'pr' ? 'a2' : 'a1';
    $('trialClass').value = editor.trialClass;
    commit(t.text, { redraw: true, remember: true });
  };

  fill(box, [
    el('div', { class: 'tools' }, el('div', {}, el('h2', {}, '寫規準'), el('p', { class: 'hint' }, '填好表單，命令列要的 YAML 就會寫好。兩邊都能改，草稿會留在這個瀏覽器。')),
      el('div', { class: 'field' }, el('span', { class: 'label', id: 'tplLabel' }, '從範本開始'), el('div', { class: 'buttons', role: 'group', 'aria-labelledby': 'tplLabel' }, pageData.templates.map((t) => el('button', { type: 'button', 'data-template': t.name, onclick: () => from(t) }, t.label))))),
    el('div', { class: 'two rubric' },
      el('div', { id: 'rubricForm' }),
      el('div', { class: 'card yaml' },
        el('label', { for: 'yaml' }, 'YAML，可以直接貼上既有的規準'),
        el('textarea', { id: 'yaml', class: 'mono', spellcheck: 'false', autocapitalize: 'off', wrap: 'off', oninput: (e) => { clearTimeout(typing); typing = setTimeout(() => commit(e.target.value, { redraw: true }), 250); },
          // 離開文字框就馬上套用，接著動表單才不會蓋掉剛打的字
          onchange: (e) => { clearTimeout(typing); if (e.target.value !== editor.text) commit(e.target.value, { redraw: true }); },
          onpaste: () => { editor.undo = editor.text; } }),
        el('p', { id: 'rubricState', role: 'status' }), el('ul', { id: 'problems' }), el('div', { id: 'yamlOut' }),
        el('button', { type: 'button', id: 'undo', hidden: true, onclick: () => { const t = editor.undo; editor.undo = null; commit(t, { redraw: true }); $('yaml').value = t; } }, '復原上一個大改動'))),
    el('section', { class: 'card trial', 'aria-labelledby': 'trialTitle' }, el('h2', { id: 'trialTitle' }, '拿虛構學生試跑'),
      el('p', { class: 'hint' }, '用 12 位虛構學生的 repo 重新判分，看哪一題會卡住。他們的情況是設計好的，只能幫你抓寫錯的條件，不代表你的班會考幾分。'),
      el('div', { class: 'tools' }, el('label', { class: 'find' }, '用哪一份作業的 repo', el('select', { id: 'trialClass', onchange: (e) => { editor.trialClass = e.target.value; if (editor.tried) drawTrial(); } }, classes.map(([k, c]) => el('option', { value: k }, c.label)))),
        el('button', { type: 'button', class: 'main', id: 'tryIt', onclick: drawTrial }, '試跑')),
      el('div', { id: 'trialResult', 'aria-live': 'polite' })),
  ]);
  commit(editor.text, { redraw: true });
}
