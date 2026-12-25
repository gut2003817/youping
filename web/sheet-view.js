// 貼到試算表。欄位可以勾選、拖曳，也可以用按鈕移動，排法記在這個瀏覽器。
import { applyLayout, gradeColumns, gradeRows, safeCell, toCsv, toTsv } from '../src/core/table.js';
import { $, el, fill, outputButtons } from './dom.js';
import { refresh, state, storage } from './state.js';

const layoutKey = (a) => `youping:columns:${a.id}`;
const saved = new Map();

function layoutOf(a, columns) {
  if (!saved.has(a.id)) saved.set(a.id, storage.read(layoutKey(a)) ?? {});
  const s = saved.get(a.id);
  return { header: s.header !== false, columns: applyLayout(columns, s.columns) };
}
function keep(a, layout) { saved.set(a.id, layout); storage.write(layoutKey(a), layout); refresh(); }

/** 用指標事件自己做拖曳，瀏覽器內建的拖曳在手機上不能用 */
function dragRow(e, list, done) {
  if (e.button) return;
  const row = e.currentTarget.closest('li');
  e.preventDefault();
  row.classList.add('moving');
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const others = [...list.children].filter((x) => x !== row);
    const next = others.find((x) => { const b = x.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
    if ((next ?? null) !== row.nextElementSibling) list.insertBefore(row, next ?? null);
  };
  // 聽整個視窗，不用 setPointerCapture：把手跟著列搬動時會被瀏覽器當成離開頁面，捕捉就斷了，只能移一格
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    row.classList.remove('moving');
    done([...list.children].map((x) => x.dataset.key));
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
}

export function drawSheet({ a, view }) {
  const columns = gradeColumns(a);
  const layout = layoutOf(a, columns);
  const label = new Map(columns.map((c) => [c.key, c.label]));
  const change = (next) => keep(a, { ...layout, ...next });
  const reorder = (keys) => change({ columns: keys.map((k) => layout.columns.find((c) => c.key === k)) });
  const shift = (i, by) => {
    const keys = layout.columns.map((c) => c.key);
    const [key] = keys.splice(i, 1);
    keys.splice(i + by, 0, key);
    reorder(keys);
    // 重畫後焦點留在同一欄，才能連續按
    const row = $('columns').children[i + by];
    (row.querySelector(`[data-by="${by}"]:not(:disabled)`) ?? row.querySelector('[data-by]:not(:disabled)')).focus();
  };

  const list = el('ol', { id: 'columns' });
  fill(list, layout.columns.map((c, i) => el('li', { 'data-key': c.key },
    el('span', { class: 'grip', title: '拖曳排序', 'aria-hidden': 'true', onpointerdown: (e) => dragRow(e, list, reorder) }),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: c.on, onchange: (e) => { change({ columns: layout.columns.map((x) => (x === c ? { ...x, on: e.target.checked } : x)) }); $('columns').children[i].querySelector('input').focus(); } }), el('span', { class: 'name' }, label.get(c.key))),
    el('button', { type: 'button', class: 'arrow', 'data-by': -1, disabled: i === 0, 'aria-label': `${label.get(c.key)} 往前移`, onclick: () => shift(i, -1) }, '↑'),
    el('button', { type: 'button', class: 'arrow', 'data-by': 1, disabled: i === layout.columns.length - 1, 'aria-label': `${label.get(c.key)} 往後移`, onclick: () => shift(i, 1) }, '↓'))));

  const rows = () => gradeRows(a, view, layout.columns, { header: layout.header });
  const preview = gradeRows(a, view.slice(0, 5), layout.columns, { header: true });
  const none = !layout.columns.some((c) => c.on);
  fill($('view-sheet'), [el('div', { class: 'two sheet' },
    el('div', { class: 'card' }, el('h2', {}, '要哪些欄位'), el('p', { class: 'hint' }, '照你試算表的順序排。拖左邊的把手，或按箭頭。'), list,
      el('button', { type: 'button', onclick: () => change({ columns: null }) }, '恢復原本的排法')),
    el('div', { class: 'card' }, el('h2', {}, '貼上去會長這樣'), el('p', { class: 'hint' }, `前 ${preview.length - 1} 位，全部共 ${view.length} 位，順序跟名單一樣。`),
      none ? el('p', { class: 'empty' }, '至少勾一個欄位。') : el('div', { class: 'scroll', tabindex: 0, 'aria-label': '預覽' }, el('table', { class: 'plain', id: 'preview' },
        el('thead', { class: !layout.header && 'off' }, el('tr', {}, preview[0].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, preview.slice(1).map((r) => el('tr', {}, r.map((v) => el('td', { class: typeof v === 'number' && 'r' }, safeCell(v)))))))),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'withHeader', checked: layout.header, onchange: (e) => { change({ header: e.target.checked }); $('withHeader').focus(); } }), el('span', {}, '包含標題列')),
      outputButtons([
        { id: 'tsv', label: '複製，貼進試算表', main: true, disabled: none, copy: () => toTsv(rows()), done: `已複製 ${view.length} 位，到試算表點一格再貼上` },
        { id: 'csv', label: '下載 CSV', disabled: none, save: () => ({ name: `${a.id}-grades.csv`, text: `\ufeff${toCsv(rows())}`, type: 'text/csv' }) },
        { id: 'csvCopy', label: '複製 CSV', disabled: none, copy: () => toCsv(rows()), done: `已複製 ${view.length} 位的 CSV` },
      ]),
      el('p', { class: 'hint' }, '前面多一個單引號的格子，是為了不讓試算表把它當成公式、日期或科學記號。備註含有內部原因，要給學生看的表請先取消勾選。')),
  )]);
}
