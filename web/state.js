// 現在看的是哪份作業、哪個分頁、在這裡改了哪些分數。
import { finalView } from '../src/core/grade.js';
import { formatTime } from '../src/core/time.js';
import { $, choices } from './dom.js';

export const pageData = JSON.parse($('data').textContent);
// 每份作業自己記得是不是示範，示範與真實成績的紀錄才不會混在一起
const demoEntries = pageData.assignments.map((x) => ({ ...x, demo: Boolean(pageData.demo) }));

export const state = {
  entries: demoEntries, index: demoEntries.length - 1, view: 'grade',
  filter: 'all', search: '', rule: '', pick: null, fresh: null,
  reply: { student: null, rules: null, lang: 'zh' },
};

/** 瀏覽器儲存。沙盒裡可能不能用，那就只留在這一頁 */
export const storage = {
  read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  write(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 不能存就算了 */ } },
};

// 在網頁做的決定先放瀏覽器，匯出後再用命令列匯入成績資料夾
export const storeKey = (entry) => `youping:${entry.demo ? 'demo:' : ''}${entry.assignment.id}:${entry.assignment.title}`;
const memory = new Map();
export function localLog(entry) {
  const key = storeKey(entry);
  if (!memory.has(key)) {
    const saved = storage.read(key);
    memory.set(key, Array.isArray(saved) ? saved.filter((o) => o?.assignment === entry.assignment.id && (o.revoke || ['pass', 'fail'].includes(o.status))) : []);
  }
  return memory.get(key);
}
export function saveLocal(entry, log) { memory.set(storeKey(entry), log); storage.write(storeKey(entry), log); }

export function current() {
  const entry = state.entries[state.index];
  const a = entry.assignment;
  const same = (x, y) => x.student === y.student && x.rule === y.rule && x.at === y.at;
  // 已經匯入成績資料夾的就不再重複計算
  const local = entry.lock ? [] : localLog(entry).filter((o) => !entry.overrides.some((p) => same(o, p)));
  return { entry, a, local, view: finalView(a, entry.students, [...entry.overrides, ...local]) };
}

/** 換一批作業來看。不給就回到示範 */
export function useEntries(entries = null) {
  Object.assign(state, { entries: entries ?? demoEntries, filter: 'all', search: '', rule: '', pick: null, reply: { student: null, rules: null, lang: state.reply.lang } });
  state.index = state.entries.length - 1;
}

const views = [];
/** needsGrades：這個分頁要不要顯示上方的作業名稱 */
export function addView(name, label, draw, { needsGrades = true } = {}) { views.push({ name, label, draw, needsGrades }); }

function drawContext({ a, entry, view }) {
  const pending = view.reduce((n, s) => n + s.pendingCount, 0);
  $('summary').textContent = `${a.title}，${view.length} 位。${pending ? `還有 ${pending} 項等你確認` : entry.lock ? '全部確認完畢' : '都看完了，可以定案'}`;
  const due = a.deadline ? `截止 ${a.deadline.due}${a.deadline.graceMinutes ? `，寬限 ${a.deadline.graceMinutes} 分鐘` : '，沒有寬限'}` : '';
  $('lock').textContent = (entry.demo ? '虛構學生示範。' : '') + (entry.lock ? `已於 ${formatTime(entry.lock.at, a.deadline?.timezone)} 定案，不能修改` : due);
  $('tabs').hidden = state.entries.length < 2;
  $('tabs').replaceChildren(...choices(state.entries.map((x, i) => [i, x.assignment.title.split('：')[0]]), state.index, (i) => { Object.assign(state, { index: i, rule: '', pick: null, reply: { student: null, rules: null, lang: state.reply.lang } }); refresh(); }));
}

export function refresh() {
  for (const v of views) $(`view-${v.name}`).hidden = v.name !== state.view;
  $('nav').replaceChildren(...choices(views.map((v) => [v.name, v.label]), state.view, go));
  const active = views.find((v) => v.name === state.view);
  $('start').hidden = state.view !== 'grade'; // 其他分頁直接看內容，不重複介紹
  $('context').hidden = !active.needsGrades;
  const now = current();
  if (active.needsGrades) drawContext(now);
  active.draw(now);
}
export function go(name) { state.view = name; refresh(); }
