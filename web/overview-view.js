// 全班概況。先給結論，再給圖，最後是表格。
import { summarizeClass } from '../src/core/overview.js';
import { $, el, fill } from './dom.js';
import { state, go } from './state.js';
import { statusBar, barLegend } from './marks.js';

function toGrades(filter, rule = '') {
  Object.assign(state, { filter, rule, search: '', pick: null });
  go('grade');
  scrollTo(0, 0);
}

const percent = (x) => (x === null ? '沒有資料' : `${Math.round(x * 100)}%`);

function histogram(o) {
  const top = Math.max(1, ...o.bins.map((b) => b.count));
  const last = o.bins.length - 1;
  const range = (b, i) => `${b.from} 分到${i === last ? ` ${b.to} 分` : `未滿 ${b.to} 分`}`;
  // 滿分除不盡時，刻度只標頭、中、尾，不印一長串小數
  const whole = o.bins.every((b) => Number.isInteger(b.from));
  const ticks = [...o.bins.map((b) => b.from), o.total].map((n, i) => (whole || [0, 5, 10].includes(i) ? String(n) : ''));
  return [
    el('div', { class: 'hist', role: 'img', 'aria-label': `分數分布。${o.bins.map((b, i) => (b.count ? `${range(b, i)} ${b.count} 位` : null)).filter(Boolean).join('，')}` },
      o.bins.map((b, i) => el('div', { class: 'col', title: `${range(b, i)}：${b.count} 位` }, el('span', { class: 'n' }, b.count ? String(b.count) : ''), el('span', { class: 'fill', style: `height:${(b.count / top) * 100}%` })))),
    el('div', { class: 'ticks', 'aria-hidden': 'true' }, ticks.map((t) => el('span', {}, t))),
    el('details', {}, el('summary', {}, '用表格看分布'), el('div', { class: 'scroll', tabindex: 0 }, el('table', { class: 'plain' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, '分數'), el('th', { scope: 'col', class: 'r' }, '人數'))),
      el('tbody', {}, o.bins.map((b, i) => el('tr', {}, el('th', { scope: 'row' }, range(b, i)), el('td', { class: 'r' }, String(b.count)))))))),
  ];
}

export function drawOverview({ a, view }) {
  const o = summarizeClass(a, view);
  const box = $('view-overview');
  if (!o.count) { fill(box, [el('p', { class: 'empty' }, '這份作業還沒有學生。')]); return; }
  const hard = o.hardest.map((r) => r.title).join('、');
  const pending = o.pendingItems > 0;
  fill(box, [
    el('div', { class: 'tiles' },
      el('div', {}, el('p', { class: 'label' }, '平均'), el('p', { class: 'big' }, String(o.mean)), el('p', { class: 'hint' }, pending ? `中位數 ${o.median}。待確認先算 0 分，全判通過的話平均是 ${o.meanIfAllPass}。` : `中位數 ${o.median}，滿分 ${o.total}。`)),
      el('div', {}, el('p', { class: 'label' }, '最多人沒過'), el('p', { class: 'big words' }, o.hardest.length ? (o.hardest.length > 2 ? `${o.hardest.length} 題並列` : hard) : '沒有'), el('p', { class: 'hint' }, o.hardest.length ? `${o.hardest.length > 1 ? '各' : ''}有 ${o.hardest[0].fail} 位不通過${o.hardest.length > 2 ? `：${hard}` : ''}。` : '每一題都沒有人不通過。')),
      el('div', {}, el('p', { class: 'label' }, '等你確認'), el('p', { class: 'big' }, `${o.pendingItems} 項`),
        pending ? [el('p', { class: 'hint' }, `分在 ${o.pendingStudents} 位學生身上。`), el('button', { type: 'button', class: 'main', 'data-act': 'pending', onclick: () => toGrades('review') }, '去處理')] : el('p', { class: 'hint' }, '都看完了。'))),
    el('div', { class: 'charts' },
      el('section', { class: 'card' }, el('h2', {}, '分數分布'), el('p', { class: 'hint' }, `${o.count} 位，每一格是滿分的十分之一。`), histogram(o)),
      el('section', { class: 'card' }, el('h2', {}, '每一題的通過情況'), el('p', { class: 'hint' }, '點一題，只看那一題沒過的人。'),
        el('div', { class: 'rows' }, o.rules.map((r) => el('button', { type: 'button', class: 'row', 'data-rule': r.id, onclick: () => toGrades(r.fail ? 'fail' : r.review ? 'review' : 'all', r.id) },
          el('span', { class: 'name' }, r.title), el('span', { class: 'n' }, percent(r.passRate)), statusBar(r)))),
        barLegend(),
        el('details', {}, el('summary', {}, '用表格看每一題'), el('div', { class: 'scroll', tabindex: 0 }, el('table', { class: 'plain' },
          el('thead', {}, el('tr', {}, ['題目', '通過', '不通過', '待確認', '通過率'].map((t, i) => el('th', { scope: 'col', class: i && 'r' }, t)))),
          el('tbody', {}, o.rules.map((r) => el('tr', {}, el('th', { scope: 'row' }, r.title), [r.pass, r.fail, r.review, percent(r.passRate)].map((v) => el('td', { class: 'r' }, String(v))))))))))),
  ]);
}
