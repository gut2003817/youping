// 工作台的進入點：看成績的四個分頁，加上「寫規準」與「開啟我的結果」。
import { MAX_RESULTS_CHARS, openGradeFiles } from '../src/core/results.js';
import { $, el, fill } from './dom.js';
import { addView, go, refresh, state, useEntries } from './state.js';
import { addGradeViews } from './views.js';
import { drawRubric } from './rubric-view.js';

let opened = null; // 使用者自己開的成績，只放在記憶體，重新整理就沒了

async function openFiles(files) {
  const error = $('openError');
  error.textContent = '';
  try {
    const list = [...files];
    // 先看大小再讀，免得幾 GB 的檔案把分頁拖垮
    const big = list.find((f) => f.size > MAX_RESULTS_CHARS);
    if (big) throw new Error(`${big.name} 太大，上限 ${MAX_RESULTS_CHARS / 1e6} MB`);
    opened = openGradeFiles(await Promise.all(list.map(async (f) => ({ name: f.name, text: await f.text() }))));
    useEntries([opened]);
    state.view = 'grade';
    drawStart();
    refresh();
  } catch (e) { error.textContent = `沒有開啟：${e.message.split('\n').slice(0, 4).join(' ')}`; }
}

function drawStart() {
  const input = el('input', { type: 'file', id: 'openInput', multiple: true, accept: '.json,application/json', hidden: true, onchange: (e) => { openFiles(e.target.files); e.target.value = ''; } });
  const open = (label, main) => el('button', { type: 'button', class: main && 'main', 'data-act': 'open', onclick: () => input.click() }, label);
  const error = el('p', { id: 'openError', class: 'err', role: 'alert' });
  fill($('start'), [el('section', { class: 'start', 'aria-label': '開始' },
    opened
      ? [el('div', {}, el('p', { class: 'lead' }, `正在看你的 ${opened.assignment.id}。`), el('p', {}, `檔案只在這個分頁處理，沒有上傳。重新整理後要再開一次。${opened.overrides.length || opened.lock ? '' : '如果有人工決定，請把 overrides.json 跟 results.json 一起選。'}`)),
        el('div', { class: 'buttons' }, open('開另一份'), el('button', { type: 'button', 'data-act': 'demo', onclick: () => { opened = null; useEntries(); drawStart(); refresh(); } }, '回到示範'))]
      : [el('div', {}, el('p', { class: 'lead' }, '這是助教的批改工作台，現在放的是 12 位虛構學生。'), el('p', { id: 'fake' }, '隨意點、隨意改都沒關係。學生、學號與 repo 由腳本產生，不對應任何真人。')),
        el('div', { class: 'buttons' }, open('開啟我的結果', true), el('button', { type: 'button', 'data-act': 'toRubric', onclick: () => go('rubric') }, '寫一份規準')),
        el('details', {}, el('summary', {}, '第一次用，怎麼開始'), el('ol', { class: 'steps' },
          el('li', {}, '在「寫規準」把評分標準填好，存成 a3.yml。'),
          el('li', {}, '在自己的電腦執行 ', el('code', {}, 'node src/cli.js grade a3.yml --roster 名單.csv'), '。讀學生的 repo 要用 git，網頁做不到。'),
          el('li', {}, '回到這裡按「開啟我的結果」，選 grades/a3 裡的 results.json。改過分數的話，overrides.json 一起選。'),
          el('li', {}, '看全班概況、回信、把成績貼進試算表。')))],
    input, error)]);
}

addGradeViews();
addView('rubric', '寫規準', drawRubric, { needsGrades: false });
drawStart();
refresh();
// 也可以直接把檔案拖進視窗
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); openFiles(e.dataTransfer.files); } });
