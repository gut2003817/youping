// 檢查 GitHub Actions 的 workflow。吃的是解析好的物件，不是文字，
// 所以註解掉的步驟不會被誤認成有做。
import { globToRegExp } from './glob.js';

export function triggersOf(doc) {
  const on = doc?.on ?? doc?.true; // YAML 1.1 會把 on 讀成 true
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on.map(String);
  return on && typeof on === 'object' ? Object.keys(on) : [];
}

/** 觸發條件限定了分支，但 repo 裡沒有那個分支，等於從來不會跑 */
function neverFires(doc, trigger, branches) {
  const filter = (doc?.on ?? doc?.true)?.[trigger];
  if (!filter || typeof filter !== 'object') return null;
  if (trigger === 'push' && filter.tags && !filter.branches) return `${trigger} 只在推標籤時觸發`;
  const names = [filter.branches ?? []].flat().map(String);
  const allow = names.filter((n) => !n.startsWith('!'));
  if (!allow.length || !branches.length) return null;
  try {
    const res = allow.map((n) => globToRegExp(n));
    return branches.some((b) => res.some((r) => r.test(b))) ? null : `${trigger} 只限分支 ${allow.join('、')}，這個 repo 沒有這樣的分支`;
  } catch { return null; }
}

const isOff = (cond) => /^(?:\$\{\{\s*)?false(?:\s*\}\})?$/.test(String(cond ?? '').trim());

/** 拿掉 shell 註解。引號裡的 # 是內容，不能砍 */
function withoutComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

/** 把所有 job 的步驟攤平，記住每一步在檔案裡的位置。寫死 if: false 的不會跑，不算 */
export function stepsOf(doc) {
  const jobs = doc?.jobs && typeof doc.jobs === 'object' ? doc.jobs : {};
  return Object.entries(jobs).flatMap(([job, def]) =>
    (Array.isArray(def?.steps) && !isOff(def.if) ? def.steps : []).map((step, i) => ({ job, step, path: ['jobs', job, 'steps', i] })).filter(({ step }) => !isOff(step?.if)));
}

/**
 * 檢查單一檔案，回傳缺了什麼、找到什麼。
 * lineOf(path) 由讀檔那一層提供，把物件路徑換成行號。
 */
export function inspectWorkflow(doc, want, lineOf, branches = []) {
  const missing = [];
  let doubt = null;
  const hits = [];
  const triggers = triggersOf(doc);
  for (const t of [want.on ?? []].flat()) {
    if (triggers.includes(t)) {
      doubt ??= neverFires(doc, t, branches);
      const line = lineOf(['on', t]) ?? lineOf(['on']);
      hits.push({ line, text: `觸發條件 ${t}` });
    } else missing.push(`觸發條件 ${t}`);
  }
  const steps = stepsOf(doc);
  for (const u of [want.uses ?? []].flat().map((x) => x.toLowerCase())) { // GitHub 不分大小寫
    // 只比對 @ 前面，版本不同不該扣分；但規準若寫了版本就要完全一樣
    const hit = steps.find(({ step }) => typeof step?.uses === 'string' && (u.includes('@') ? step.uses.toLowerCase() : step.uses.toLowerCase().split('@')[0]) === u);
    if (hit) hits.push({ line: lineOf([...hit.path, 'uses']), text: `使用 ${hit.step.uses}` });
    else missing.push(`使用 ${u}`);
  }
  if (want.run) {
    const matches = (l) => l.length <= 2000 && want.run.test(withoutComment(l));
    const hit = steps.find(({ step }) => typeof step?.run === 'string' && step.run.split('\n').some(matches));
    if (hit) hits.push({ line: lineOf([...hit.path, 'run']), text: `執行 ${hit.step.run.trim().split('\n').find(matches).trim()}` });
    else missing.push(`執行符合 ${want.run.source} 的指令`);
  }
  if (missing.length) {
    doubt = null; // 本來就不符合，不必再談會不會觸發
    // 工作可能寫在被呼叫的檔案裡。缺的若是觸發條件，那就跟別的檔案無關
    const triggerMissing = missing.some((m) => m.startsWith('觸發條件'));
    const called = [...Object.values(doc?.jobs ?? {}).map((j) => j?.uses), ...steps.map(({ step }) => step?.uses).filter((x) => typeof x === 'string' && x.startsWith('./'))].find((x) => typeof x === 'string');
    if (called && !triggerMissing) doubt = `這裡沒有看到${missing.join('、')}，但它呼叫了 ${called}，請打開來看`;
  }
  return { missing, hits, doubt };
}
