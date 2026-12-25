// 從範本產生規準檔。有給參數就用參數，在終端機裡執行則一題一題問。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { readRubric, removeRule, setField } from '../yaml.js';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'rubrics', 'templates');

export const listTemplates = () => ['basic', 'ci', 'pr'].map((name) => {
  const text = fs.readFileSync(path.join(DIR, `${name}.yml`), 'utf8');
  return { name, text, label: /^# 範本：(.+)$/m.exec(text)[1] };
});

/** readme=10,ci=0。0 代表不要這一題 */
export function parsePoints(text) {
  return Object.fromEntries(text.split(',').filter((x) => x.trim()).map((part) => {
    const [, id, n] = /^\s*([\w-]+)\s*=\s*(\d+(?:\.\d+)?)\s*$/.exec(part) ?? [];
    if (!id) throw new Error(`看不懂配分「${part}」，請寫成 readme=10,ci=30`);
    return [id, Number(n)];
  }));
}

/** 純文字進、純文字出，產生後一定過得了 check */
export function buildRubric(template, { id, title, due, timezone, grace, points = {} }) {
  // 第一行是範本說明，換成自己的作業後就不對了
  let text = template.replace(/^# 範本：.*\n/, '');
  const set = (keys, value) => { if (value !== undefined && value !== '') text = setField(text, keys, value); };
  set(['id'], id); set(['title'], title); set(['deadline', 'due'], due); set(['deadline', 'timezone'], timezone); set(['deadline', 'grace_minutes'], grace);
  const ids = readRubric(template).raw.rules.map((r) => r.id);
  for (const [rule, n] of Object.entries(points)) {
    const at = readRubric(text).raw?.rules.findIndex((r) => r.id === rule) ?? -1;
    if (at < 0) throw new Error(`範本沒有「${rule}」這一題，可用的有 ${ids.join('、')}`);
    text = n === 0 ? removeRule(text, at) : setField(text, ['rules', at, 'points'], n);
  }
  const { rubric, problems } = readRubric(text);
  if (!rubric) throw new Error(`產生的規準有問題：\n${problems.map((p) => `- ${p.text}`).join('\n')}`);
  return { text, rubric };
}

const toNumber = (v, what) => {
  if (v === undefined || v === '') return undefined;
  if (!/^\d+(\.\d+)?$/.test(v.trim())) throw new Error(`${what}要是 0 以上的數字`);
  return Number(v);
};

async function interview(options, templates, io) {
  const rl = readline.createInterface(io);
  // 輸入提早結束（按 Ctrl+D）時 question 不會回來，要自己結束，不然會無聲無息地停掉
  const closed = new Promise((_, reject) => { rl.once('close', () => reject(new Error('輸入中斷，沒有寫入檔案'))); });
  closed.catch(() => {});
  const ask = async (question, fallback) => (await Promise.race([rl.question(`${question}${fallback === undefined ? '' : `（Enter 用 ${fallback}）`}：`), closed])).trim() || fallback;
  try {
    const out = { ...options };
    if (!out.template) {
      templates.forEach((t, i) => io.output.write(`  ${i + 1}  ${t.label}\n`));
      const n = Number(await ask('用哪一個範本，輸入編號', 1));
      if (!templates[n - 1]) throw new Error('沒有這個編號');
      out.template = templates[n - 1].name;
    }
    const base = readRubric(templates.find((t) => t.name === out.template)?.text ?? '').raw;
    if (!base) return out; // 名稱打錯，交給外面回報
    out.id ??= await ask('作業代號，只能用英數字', base.id);
    out.title ??= await ask('作業名稱', base.title);
    out.due ??= await ask('截止時間', base.deadline.due);
    out.grace ??= await ask('寬限幾分鐘', String(base.deadline.grace_minutes));
    if (out.points === undefined) {
      io.output.write('接著是配分。輸入 0 代表不要這一題。\n');
      const got = [];
      for (const r of base.rules) got.push(`${r.id}=${await ask(`  ${r.title}`, r.points)}`);
      out.points = got.join(',');
    }
    return out;
  } finally { rl.close(); }
}

export async function init(options, { io = null } = {}) {
  const templates = listTemplates();
  const o = io ? await interview(options, templates, io) : options;
  const template = templates.find((t) => t.name === (o.template ?? 'basic'));
  if (!template) throw new Error(`沒有範本「${o.template}」，可用的有 ${templates.map((t) => `${t.name}（${t.label}）`).join('、')}`);
  if (!io && !o.id) throw new Error('請用 --id 給作業代號，例如 --id a3');
  const { text, rubric } = buildRubric(template.text, { id: o.id, title: o.title, due: o.due, timezone: o.timezone, grace: toNumber(o.grace, '寬限'), points: parsePoints(o.points ?? '') });
  const file = o.file ?? path.join('rubrics', `${rubric.id}.yml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // wx：檔案已經存在就失敗，不會蓋掉寫好的規準
  try { fs.writeFileSync(file, text, { flag: 'wx' }); } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`${file} 已經存在，不會覆蓋。請換一個代號或檔名`);
    throw e;
  }
  return { file, rubric };
}
