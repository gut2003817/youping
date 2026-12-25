// 時間處理。截止時間差一秒就差十分，所以時區一定要講清楚，不猜。

const PARTS = ['year', 'month', 'day', 'hour', 'minute', 'second'];

/** 某個瞬間在指定時區的「牆上時鐘」讀數 */
function wallClock(ms, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const got = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return PARTS.map((k) => Number(got[k]));
}

export function isTimeZone(name) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return true; } catch { return false; }
}

/**
 * 把「2026-10-15 23:59」加時區換成毫秒。
 * 只寫到分鐘時算到那一分鐘的最後一刻：學生看到 23:59 截止，23:59:30 交應該算準時。
 */
export function parseDue(text, timeZone) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?\s*(Z|[+-]\d\d:\d\d)?$/.exec(String(text).trim());
  if (!m) throw new Error(`看不懂截止時間「${text}」，請寫成 2026-10-15 23:59`);
  const nums = m.slice(1, 7).map((v) => Number(v ?? 0));
  const [y, mo, d, h, mi, s] = nums;
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const back = new Date(asUtc);
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || mi > 59 || s > 59) {
    throw new Error(`截止時間「${text}」不是存在的日期或時刻`);
  }
  const tail = m[6] === undefined ? 59_999 : 999;

  if (m[7]) {
    const sign = m[7][0] === '-' ? -1 : 1;
    const [oh, om] = m[7] === 'Z' ? [0, 0] : m[7].slice(1).split(':').map(Number);
    return asUtc - sign * (oh * 60 + om) * 60_000 + tail;
  }
  if (!timeZone) throw new Error('截止時間沒有時區，請加上 timezone，例如 Asia/Taipei');
  if (!isTimeZone(timeZone)) throw new Error(`不認得時區「${timeZone}」`);

  // 日光節約時間切換時，同一個牆上時間可能不存在或出現兩次。把可能的時差都試一遍。
  const hits = new Set();
  for (let q = -14 * 4; q <= 14 * 4; q++) {
    const guess = asUtc - q * 15 * 60_000;
    if (wallClock(guess, timeZone).every((v, i) => v === nums[i])) hits.add(guess);
  }
  if (hits.size !== 1) {
    throw new Error(`「${text}」在 ${timeZone} ${hits.size ? '會出現兩次' : '不存在'}（日光節約時間），請改寫成帶時差的格式，例如 2026-10-15T23:59+08:00`);
  }
  return [...hits][0] + tail;
}

/** 顯示用：2026-10-15 23:59:30 */
export function formatTime(value, timeZone = 'UTC') {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return '時間無法辨識';
  const [y, mo, d, h, mi, s] = wallClock(ms, timeZone).map((n) => String(n).padStart(2, '0'));
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
}

/** 顯示用：3 小時 20 分 */
export function formatSpan(ms) {
  const min = Math.floor(Math.abs(ms) / 60_000);
  if (min < 1) return '不到 1 分鐘';
  const parts = [[Math.floor(min / 1440), '天'], [Math.floor((min % 1440) / 60), '小時'], [min % 60, '分']];
  return parts.filter(([n]) => n).slice(0, 2).map(([n, u]) => `${n} ${u}`).join(' ');
}
