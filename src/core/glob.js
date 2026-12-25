// 很小的路徑比對：* 不跨資料夾，** 可以跨，? 一個字元，{a,b} 任選一個。
export function globToRegExp(glob, flags = '') {
  let out = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') { i++; out += '(?:.*/)?'; } else out += '.*';
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '{') { depth++; out += '(?:'; } else if (c === '}' && depth) { depth--; out += ')'; } else if (c === ',' && depth) out += '|';
    else out += c.replace(/[\\^$.|+()[\]{}]/g, '\\$&');
  }
  if (depth) throw new Error(`路徑樣式「${glob}」的大括號沒有關好`);
  return new RegExp(`^${out}$`, flags);
}
