// 把 web/ 與 core 模組併成一個 HTML 檔。不靠打包工具，因為需要的只是「照順序接起來」。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const IMPORT = /^import\s+\{[^}]*\}\s+from\s+'(\.[^']+)';\s*$/gm;
const YAML_IMPORT = /^import\s+(\{[^}]*\})\s+from\s+'yaml';\s*$/gm;

/**
 * 把 yaml 套件包成一個物件。它的 dist 是 CommonJS，每個檔案包一層函式就能在瀏覽器跑，
 * 用的跟命令列是同一份程式，兩邊讀出來的 YAML 才不會有出入。
 */
function yamlSource() {
  const dir = path.dirname(createRequire(import.meta.url).resolve('yaml'));
  const mods = new Map();
  const visit = (file) => {
    if (mods.has(file)) return;
    mods.set(file, null);
    // 瀏覽器沒有這兩個 node 模組，給空的就會走套件自己的瀏覽器寫法
    const src = fs.readFileSync(file, 'utf8').replace(/require\('process'\)/g, '({ env: {} })').replace(/require\('buffer'\)/g, '({})')
      .replace(/require\('(\.[^']+)'\)/g, (_, to) => { const target = path.resolve(path.dirname(file), to); visit(target); return `need(${JSON.stringify(path.relative(dir, target))})`; });
    mods.set(file, src);
  };
  visit(path.join(dir, 'index.js'));
  const license = fs.readFileSync(path.join(dir, '..', 'LICENSE'), 'utf8').trim();
  const body = [...mods].map(([f, src]) => `${JSON.stringify(path.relative(dir, f))}(exports, need) {\n${src.replace(/^'use strict';\s*/, '')}\n}`).join(',\n');
  return `/* yaml 套件\n${license}\n*/\nconst YAML = (() => {\nconst mods = {\n${body}\n};\nconst done = {};\nconst need = (n) => { if (!done[n]) { done[n] = {}; mods[n](done[n], need); } return done[n]; };\nreturn need('index.js');\n})();\n`;
}

function bundle(entry) {
  const done = new Set();
  const names = new Map();
  let out = '';
  let yaml = '';
  const visit = (file) => {
    if (done.has(file)) return;
    done.add(file);
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(IMPORT)) visit(path.resolve(path.dirname(file), m[1]));
    const body = src.replace(IMPORT, '').replace(YAML_IMPORT, (_, list) => { yaml ||= yamlSource(); return `const ${list} = YAML;\n`; }).replace(/^export /gm, '');
    if (/^(import|export)\b/m.test(body)) throw new Error(`${file} 用了合併程式不支援的 import 或 export 寫法`);
    // 全部接在同一個範圍裡，頂層名稱撞到會悄悄互相蓋掉，所以先檢查
    for (const m of body.matchAll(/^(?:async )?(?:function|const|let|class)\s+([\w$]+)/gm)) {
      if (names.has(m[1])) throw new Error(`${m[1]} 同時出現在 ${names.get(m[1])} 與 ${file}`);
      names.set(m[1], file);
    }
    out += `${body.trim()}\n`;
  };
  visit(entry);
  return `'use strict';\n${yaml}${out}`;
}

/** 放進 script 標籤的 JSON。把 < 換掉，commit 訊息裡的 </script> 就跳不出來 */
export const embedJson = (data) => JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** 命令列產生的報表用 app.js；工作台多了寫規準與開啟檔案，用 workbench.js */
export function buildPage(data, { csp = true, entry = 'app.js' } = {}) {
  const web = (n) => fs.readFileSync(path.join(ROOT, 'web', n), 'utf8');
  const js = `\n${bundle(path.join(ROOT, 'web', entry))}`;
  // 只允許這一段程式執行，就算有漏掉的注入也跑不起來
  const hash = createHash('sha256').update(js).digest('base64');
  const policy = csp ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">` : '';
  const parts = { POLICY: policy, STYLE: web('style.css'), DATA: embedJson(data), SCRIPT: js };
  return web('index.html').replace(/<!--(POLICY|STYLE|DATA|SCRIPT)-->/g, (_, k) => parts[k]);
}
