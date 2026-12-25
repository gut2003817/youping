// 批改：成績冊、證據、人工改分。判分與覆寫規則全部用 core 的同一份程式，網頁與命令列才不會各算各的。
import { STATUS_TEXT } from '../src/core/status.js';
import { makeOverride } from '../src/core/grade.js';
import { feedbackMarkdown } from '../src/core/feedback.js';
import { formatTime } from '../src/core/time.js';
import { githubBase, evidenceLink, evidenceLabel, cleanText } from '../src/core/text.js';
import { $, el, fill, choices, copyText, outputButtons } from './dom.js';
import { state, go, localLog, saveLocal, refresh } from './state.js';
import { mark, tone, verdictText } from './marks.js';

const narrow = matchMedia('(max-width: 1040px)');
const FILTERS = [['all', '全部'], ['review', '待確認'], ['fail', '有不通過'], ['human', '人工改過']];

function visible(view) {
  const q = state.search.trim().toLowerCase();
  const hits = { all: () => true, review: (r) => r.status === 'review', fail: (r) => r.status === 'fail', human: (r) => r.by === 'human' }[state.filter];
  return view.filter((s) => (!q || `${s.id} ${s.name}`.toLowerCase().includes(q)) && s.rules.some((r) => (!state.rule || r.id === state.rule) && hits(r)));
}

function renderControls(a) {
  $('filters').replaceChildren(...choices(FILTERS, state.filter, (key) => { state.filter = key; refresh(); }));
  $('ruleFilter').replaceChildren(el('option', { value: '' }, '全部題目'), ...a.rules.map((r) => el('option', { value: r.id, selected: r.id === state.rule }, r.title)));
  if ($('search').value !== state.search) $('search').value = state.search;
}

function renderDecisions({ a, entry, local }) {
  const json = () => JSON.stringify(local, null, 2);
  fill($('decisions'), entry.lock
    ? [el('h2', { id: 'decisionsTitle' }, '已經定案'), el('p', { class: 'hint' }, '要修改請先在命令列解除鎖定。')]
    : [el('h2', { id: 'decisionsTitle' }, '把人工決定存回成績資料夾'),
      el('p', { class: 'hint' }, local.length ? `這裡改的 ${local.length} 筆只存在這個瀏覽器。存成 decisions.json，再執行 node src/cli.js import ${a.id} decisions.json。` : '還沒有在這裡改過分數。改過之後，可以從這裡帶走。'),
      outputButtons([
        { id: 'json', label: local.length ? `複製 ${local.length} 筆人工決定` : '複製人工決定', disabled: !local.length, copy: json, done: `已複製 ${local.length} 筆人工決定` },
        { id: 'jsonFile', label: '下載 decisions.json', disabled: !local.length, save: () => ({ name: 'decisions.json', text: json(), type: 'application/json' }) },
      ])]);
}

function pickCell(student, rule, focus) {
  state.pick = { student, rule };
  refresh();
  const btn = document.querySelector('.mark[aria-pressed="true"]');
  if (focus) btn?.focus({ preventScroll: !narrow.matches });
}

function renderTable(a, rows, view) {
  const count = (id, status) => view.filter((s) => s.rules.some((r) => r.id === id && r.status === status)).length;
  const isOn = (s, r) => state.pick?.student === s.id && state.pick?.rule === r.id;
  const body = rows.map((s) => el('tr', { class: state.pick?.student === s.id && 'on', 'data-student': s.id },
    el('th', { scope: 'row' }, s.name || s.id, s.name ? el('small', {}, s.id) : null),
    el('td', { class: 'num' }, String(s.score), s.pendingCount ? el('small', {}, `${s.pendingPoints} 分待確認`) : null),
    s.rules.map((r, i) => el('td', { class: 'cell' }, el('button', {
      type: 'button', class: `mark ${tone(r)}${state.fresh === `${s.id}/${r.id}` ? ' fresh' : ''}`, 'aria-pressed': String(isOn(s, r)),
      'aria-label': `${s.name || s.id}，${a.rules[i].title}，${verdictText(r)}`, title: `${a.rules[i].title}：${verdictText(r)}`,
      'data-rule': r.id, onclick: () => pickCell(s.id, r.id, true),
    }, mark(r))))));
  $('table').replaceChildren(
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '學生'), el('th', { scope: 'col', class: 'num' }, el('small', {}, '得分')),
      a.rules.map((r) => el('th', { scope: 'col', class: `rule${state.pick?.rule === r.id ? ' on' : ''}` }, el('span', {}, r.title))))),
    el('tbody', {}, body),
    el('tfoot', {}, [['不通過人數', 'fail'], ['待確認人數', 'review']].map(([label, st]) => el('tr', {}, el('th', { scope: 'row', colspan: 2 }, label), a.rules.map((r) => el('td', {}, String(count(r.id, st))))))),
  );
  $('table').hidden = !rows.length;
  $('empty').hidden = rows.length > 0;
  $('legend').hidden = !rows.length;
}

function evidenceItem(e, base, head) {
  const code = el('code', {}, cleanText(evidenceLabel(e)));
  const href = evidenceLink(base, head, e);
  return el('li', {}, href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, code) : code, e.text ? el('span', {}, cleanText(e.text)) : null);
}

function overrideForm(entry, a, s, r) {
  let status = r.status === 'fail' ? 'fail' : 'pass';
  const points = el('input', { type: 'number', min: 0, max: r.max, step: 'any', inputmode: 'decimal', 'aria-label': `分數，最多 ${r.max}`, value: r.by === 'human' ? r.points : status === 'pass' ? r.max : 0 });
  const reason = el('textarea', { placeholder: '例如：到 GitHub 看過 PR 頁面，確實是 squash' });
  const error = el('p', { class: 'err', role: 'alert' });
  const choose = (next, reset) => {
    status = next;
    if (reset) points.value = next === 'pass' ? r.max : 0;
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.to === next)));
  };
  const buttons = ['pass', 'fail'].map((k) => el('button', { type: 'button', 'data-to': k, onclick: () => choose(k, true) }, STATUS_TEXT[k]));
  choose(status, false);

  const write = (input) => {
    try {
      const o = makeOverride(a, s, { rule: r.id, reason: reason.value, ...input }, new Date().toISOString());
      saveLocal(entry, [...localLog(entry), o]);
      state.fresh = input.revoke ? null : `${s.id}/${r.id}`;
      pickCell(s.id, r.id, true);
      state.fresh = null;
    } catch (e) { error.textContent = e.message; if (/原因/.test(e.message)) reason.focus(); }
  };
  return el('div', { class: 'form' },
    el('div', { class: 'pick' }, buttons, points),
    el('label', {}, '原因，只留在內部紀錄，學生看不到', reason), error,
    el('button', { type: 'button', class: 'go', onclick: () => write({ status, points: points.value === '' ? NaN : Number(points.value) }) }, '用紅筆改分'),
    r.by === 'human' ? el('button', { type: 'button', onclick: () => write({ revoke: true }) }, '收回，改回機器判定') : null);
}

function renderDetail({ a, entry, view }) {
  const box = $('detail');
  const s = view.find((x) => x.id === state.pick?.student);
  const r = s?.rules.find((x) => x.id === state.pick.rule);
  if (!r) { box.replaceChildren(el('h2', {}, '點一個記號看證據'), el('p', { class: 'say' }, '紅圈是機器不敢確定的地方。')); return; }
  const rule = a.rules.find((x) => x.id === r.id);
  const base = githubBase(s.repo);
  const md = feedbackMarkdown(a, s);
  const copyNote = el('p', { class: 'hint', role: 'status' });
  fill(box, [
    el('p', { class: 'who' }, `${s.name} ${s.id}，總分 ${s.score} / ${a.total}`),
    el('h2', {}, rule.title),
    el('div', { class: 'verdict' }, el('span', { class: tone(r) }, mark(r)), verdictText(r), el('span', { class: 'pts' }, `${r.points} / ${r.max} 分`)),
    r.by === 'human' ? el('div', { class: 'note' },
      el('p', { class: 'pen' }, r.override.reason),
      el('small', {}, `${r.override.by}，${formatTime(r.override.at, a.deadline?.timezone)}。機器原判${STATUS_TEXT[r.machineStatus]}。`),
      r.stale ? el('p', { class: 'err' }, '做這個決定之後，批改的版本已經不同，請再看一次。') : null) : null,
    r.expired ? el('div', { class: 'note' }, el('p', { class: 'pen' }, r.expired.reason), el('small', {}, `先前人工${STATUS_TEXT[r.expired.status]} ${r.expired.points} 分，之後規準改過，所以沒有沿用。`)) : null,
    el('p', { class: 'say' }, cleanText(r.summary)),
    r.status === 'fail' ? el('p', { class: 'say' }, `給學生：${rule.feedback}`) : null,
    r.evidence.length ? [el('h3', {}, '證據'), el('ul', { class: 'ev' }, r.evidence.map((e) => evidenceItem(e, base, s.head)))] : null,
    entry.lock ? null : el('details', { open: r.status === 'review' }, el('summary', {}, r.by === 'human' ? '再改一次' : '人工改分'), overrideForm(entry, a, s, r)),
    el('button', { type: 'button', class: 'wide', 'data-act': 'toReply', onclick: () => { Object.assign(state.reply, { student: s.id, rules: [r.id] }); go('reply'); scrollTo(0, 0); } }, '學生來信問這一題？寫回信草稿'),
    el('details', {}, el('summary', {}, '給這位學生的完整回饋'), el('pre', { tabindex: 0 }, md),
      el('button', { type: 'button', onclick: async () => { copyNote.textContent = (await copyText(md)) ? '已複製回饋' : '瀏覽器不讓網頁複製，請直接選取上面的文字'; } }, '複製回饋'), copyNote),
    el('p', { class: 'meta say' }, s.head ? `批改版本 ${s.ref} ${s.head.slice(0, 12)}` : '沒有可批改的版本', s.notes.length ? `。${s.notes.join('。')}` : ''),
  ]);
}

/** 寬螢幕放右邊；窄螢幕直接接在那位學生下面，不用捲到頁尾找 */
function placeDetail() {
  const box = $('detail');
  const row = state.pick && [...document.querySelectorAll('tbody tr')].find((x) => x.dataset.student === state.pick.student);
  if (narrow.matches && row) row.after(el('tr', { class: 'inline' }, el('td', { colspan: 99 }, box)));
  else $('side').append(box);
}

export function drawGrades(now) {
  const rows = visible(now.view);
  // 沒選或選的學生被篩掉時，寬螢幕自動選一格最需要看的，右邊不會空著
  if (state.pick && !rows.some((s) => s.id === state.pick.student)) state.pick = null;
  if (!state.pick && !narrow.matches) {
    const s = rows.find((x) => x.rules.some((r) => r.status === 'review')) ?? rows[0];
    if (s) state.pick = { student: s.id, rule: (s.rules.find((r) => r.status === 'review') ?? s.rules[0]).id };
  }
  $('side').append($('detail')); // 重畫表格前先移出來，免得一起被清掉
  renderControls(now.a);
  renderTable(now.a, rows, now.view);
  renderDetail(now);
  placeDetail();
  renderDecisions(now);
}

$('search').addEventListener('input', (e) => { state.search = e.target.value; refresh(); });
$('ruleFilter').addEventListener('change', (e) => { state.rule = e.target.value; refresh(); });
$('clear').addEventListener('click', () => { Object.assign(state, { filter: 'all', search: '', rule: '' }); refresh(); });
// 方向鍵在成績冊裡移動，一路看下去不用拿滑鼠
$('table').addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  if (!step || !e.target.classList.contains('mark')) return;
  e.preventDefault();
  const rows = [...document.querySelectorAll('tbody tr[data-student]')];
  const y = rows.indexOf(e.target.closest('tr'));
  const x = [...rows[y].querySelectorAll('.mark')].indexOf(e.target);
  const next = rows[y + step[0]]?.querySelectorAll('.mark')[x + step[1]];
  if (next) pickCell(next.closest('tr').dataset.student, next.dataset.rule, true);
});
narrow.addEventListener('change', () => refresh());

$('legend').replaceChildren(...[['pass', 'machine', '通過'], ['fail', 'machine', '不通過'], ['review', 'machine', '需人工確認'], ['pass', 'human', '紅筆是人工決定']]
  .map(([status, by, text]) => el('span', { class: 'key' }, el('span', { class: tone({ status, by }) }, mark({ status, by })), text)));
