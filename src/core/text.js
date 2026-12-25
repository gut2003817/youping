// commit 訊息、檔名、作者名都是學生能控制的文字，輸出前要先處理。

/** 拿掉控制字元與會讓文字左右顛倒的字元，避免弄亂終端機或報表 */
export function cleanText(s) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[\t\n]+/g, ' ');
}

/** 放進 Markdown 的行內程式碼。反引號數量要比內容裡的多，內容才跳不出來。 */
export function mdCode(s) {
  const text = cleanText(s);
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) ? ' ' : '';
  return text ? `${fence}${pad}${text}${pad}${fence}` : '';
}

/** 放進 Markdown 的一般文字 */
export function mdText(s) {
  return cleanText(s).replace(/[\\`*_[\]<>#|~!&@]/g, '\\$&');
}

/** 只替真正的 GitHub 網址做連結，其他一律不連 */
export function githubBase(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url ?? '');
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}
export function evidenceLink(base, head, e) {
  if (!base) return null;
  if (e.kind === 'file' && head) return `${base}/blob/${head}/${e.path.split('/').map(encodeURIComponent).join('/')}${e.line ? `#L${e.line}` : ''}`;
  return e.hash ? `${base}/commit/${e.hash}` : null;
}
export function evidenceLabel(e) {
  if (e.kind === 'file') return e.line ? `${e.path}:${e.line}` : e.path;
  if (e.kind === 'branch') return `${e.name} ${e.hash.slice(0, 7)}`;
  return e.hash.slice(0, 7);
}
