// 記號的畫法。機器的筆畫工整，人的筆畫帶一點手抖。
import { STATUS_TEXT } from '../src/core/status.js';
import { el } from './dom.js';

const SHAPES = {
  pass: [['', 'M8 17l6 6 11-13']],
  fail: [['box', 'M6 4h20a2 2 0 012 2v20a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2z'], ['x', 'M11 11l10 10M21 11L11 21']],
  review: [['ring', 'M16 4a12 12 0 110 24a12 12 0 010-24z']],
  humanpass: [['', 'M5 17c3 2 5 5 7 9C15 17 20 9 28 4']],
  humanfail: [['', 'M7 6c5 6 11 13 18 20M26 6C19 11 12 19 6 27']],
};
export const tone = (r) => (r.by === 'human' ? 'human' : r.status);
export const verdictText = (r) => (r.by === 'human' ? `人工${STATUS_TEXT[r.status]}` : STATUS_TEXT[r.status]);

export function mark(rule) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  for (const [cls, d] of SHAPES[(rule.by === 'human' ? 'human' : '') + rule.status]) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    if (cls) p.setAttribute('class', cls);
    svg.append(p);
  }
  return svg;
}
export const badge = (r) => el('span', { class: `badge ${tone(r)}` }, mark(r));

const SEGMENTS = [['pass', '通過'], ['fail', '不通過'], ['review', '待確認']];
/** 一題一條，三段加起來是全班。數字另外寫在旁邊，不靠顏色分辨 */
export function statusBar(counts) {
  return el('span', { class: 'bar', role: 'img', 'aria-label': SEGMENTS.map(([k, t]) => `${t} ${counts[k]} 位`).join('，') },
    SEGMENTS.filter(([k]) => counts[k]).map(([k, t]) => el('span', { class: `part ${k}`, style: `flex-grow:${counts[k]}`, title: `${t} ${counts[k]} 位` })));
}
export const barLegend = () => el('p', { class: 'legend' }, SEGMENTS.map(([k, t]) => el('span', { class: 'key' }, el('span', { class: `swatch part ${k}` }), t)));
