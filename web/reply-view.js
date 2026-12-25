// 回信草稿。只產生文字，不會寄出。
import { replyDraft, replyNotes } from '../src/core/reply.js';
import { $, el, fill, choices, outputButtons } from './dom.js';
import { state, refresh } from './state.js';
import { badge, verdictText } from './marks.js';

export function drawReply({ a, view }) {
  const box = $('view-reply');
  const pick = state.reply;
  const s = view.find((x) => x.id === pick.student) ?? view.find((x) => x.score < a.total) ?? view[0];
  if (!s) { fill(box, [el('p', { class: 'empty' }, '這份作業還沒有學生。')]); return; }
  // 沒特別選題目時，先勾沒拿滿分的，學生通常就是問這些
  const lost = s.rules.filter((r) => r.points < r.max).map((r) => r.id);
  const rules = pick.student === s.id && pick.rules ? pick.rules.filter((id) => a.rules.some((r) => r.id === id)) : lost.length ? lost : [a.rules[0].id];
  Object.assign(pick, { student: s.id, rules });

  const toggle = (id, on) => { pick.rules = a.rules.map((r) => r.id).filter((x) => (x === id ? on : rules.includes(x))); refresh(); $('view-reply').querySelector(`input[value="${CSS.escape(id)}"]`)?.focus(); };
  const text = rules.length ? replyDraft(a, s, rules, { lang: pick.lang }) : '';
  const draft = el('textarea', { id: 'draft', class: 'letter', 'aria-label': '回信草稿，可以直接修改', value: text, lang: pick.lang === 'en' ? 'en' : 'zh-Hant-TW' });
  fill(box, [el('div', { class: 'two' },
    el('div', { class: 'card' },
      el('label', { class: 'find' }, '哪位學生來信', el('select', { id: 'replyStudent', onchange: (e) => { Object.assign(pick, { student: e.target.value, rules: null }); refresh(); $('replyStudent').focus(); } },
        view.map((x) => el('option', { value: x.id, selected: x.id === s.id }, `${x.name} ${x.id}，${x.score} 分`.trim())))),
      el('fieldset', { class: 'ask' }, el('legend', {}, '問哪幾題'), s.rules.map((r, i) => el('label', { class: 'check' },
        el('input', { type: 'checkbox', value: r.id, checked: rules.includes(r.id), onchange: (e) => toggle(r.id, e.target.checked) }), badge(r), el('span', { class: 'name' }, a.rules[i].title), el('span', { class: 'n', title: verdictText(r) }, `${r.points} / ${r.max}`)))),
    ),
    el('div', { class: 'card' },
      el('div', { class: 'seg', role: 'group', 'aria-label': '語言' }, choices([['zh', '中文'], ['en', 'English']], pick.lang, (k) => { pick.lang = k; refresh(); })),
      rules.length ? [
        replyNotes(a, s, rules, { lang: pick.lang }).map((n) => el('p', { class: 'tip' }, n)),
        draft,
        outputButtons([{ id: 'reply', label: '複製草稿', main: true, copy: () => draft.value, done: '已複製。貼到信裡，看過再寄。' }]),
        el('p', { class: 'hint' }, '內容都來自判分證據。這裡不會寄信，換學生或換題目會重新產生草稿。'),
      ] : el('p', { class: 'empty' }, '至少勾一題，才有草稿。')),
  )]);
  draft.style.height = `${Math.min(900, draft.scrollHeight + 4)}px`;
}
