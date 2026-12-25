// 畫面共用的小工具：建元素、複製、下載。
export const $ = (id) => document.getElementById(id);

/** 建元素。文字一律走 textContent，學生寫的內容不會變成標籤 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'value') node.value = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  return fill(node, children);
}
/** 換掉內容。瀏覽器會把 null 與陣列直接印成文字，所以先攤平、去空 */
export function fill(node, children) {
  if (children.length || node.childNodes.length) node.replaceChildren(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** 一組只能選一個的按鈕 */
export const choices = (items, chosen, onPick) => items.map(([key, label]) => el('button', { type: 'button', 'data-key': key, 'aria-pressed': String(key === chosen), onclick: () => onPick(key) }, label));

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 換老方法 */ }
  const back = document.activeElement;
  const t = el('textarea', { readonly: true, value: text, style: 'position:fixed;top:0;opacity:0' });
  document.body.append(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* 兩種都不行就請人手動複製 */ }
  t.remove();
  back?.focus?.({ preventScroll: true });
  return ok;
}

// 放在 Claude 的沙盒裡時，下載要先跟外層要能力。可能很久才回、也可能永遠沒有，
// 所以一開頁就在背景問，按下去的當下有就用，沒有就走一般下載，不讓人等。
let downloads = null;
(async () => { try { downloads = await window.claude?.use?.('downloads') ?? null; } catch { /* 沒有就算了 */ } })();

export async function saveFile(filename, text, type) {
  const blob = new Blob([text], { type });
  if (downloads) {
    try { await downloads.save({ filename, data: blob }); return `已存成 ${filename}`; } catch { return '沒有存檔。可能是取消了，也可以改用複製。'; }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return `已交給瀏覽器下載 ${filename}。沒看到檔案的話，請改用複製。`;
  } catch { return '這裡不能下載，請改用複製。'; }
}

/**
 * 一排「複製、下載」按鈕，加上結果訊息。複製不了時把文字攤開，讓人自己選取。
 * actions：[{ label, copy() 或 save(), done, main, disabled }]
 */
export function outputButtons(actions) {
  const note = el('p', { class: 'said', role: 'status' });
  const manual = el('textarea', { class: 'manual', readonly: true, hidden: true, 'aria-label': '請手動複製這段文字' });
  const run = async (a) => {
    manual.hidden = true;
    if (a.save) { const { name, text, type } = a.save(); note.textContent = await saveFile(name, text, type); return; }
    const text = a.copy();
    const ok = await copyText(text);
    note.textContent = ok ? a.done : '瀏覽器不讓網頁複製，請從下面手動複製';
    manual.hidden = ok;
    manual.value = ok ? '' : text;
    if (!ok) manual.select();
  };
  return [el('div', { class: 'buttons' }, actions.map((a) => el('button', { type: 'button', class: a.main && 'main', disabled: a.disabled, 'data-act': a.id, onclick: () => run(a) }, a.label))), note, manual];
}
