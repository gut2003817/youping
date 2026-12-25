// 三種狀態。整個系統只認這三個字串，避免各處各寫各的。
export const PASS = 'pass';
export const FAIL = 'fail';
export const REVIEW = 'review';
export const STATUS_TEXT = { pass: '通過', fail: '不通過', review: '需人工確認' };

/** 全部都要過：有一個確定不過就不過，否則有疑問就交給人 */
export function allOf(list) {
  if (list.includes(FAIL)) return FAIL;
  return list.includes(REVIEW) ? REVIEW : PASS;
}
/** 任一個過就好：有一個確定過就過，否則有疑問就交給人 */
export function anyOf(list) {
  if (list.includes(PASS)) return PASS;
  return list.includes(REVIEW) ? REVIEW : FAIL;
}
/** 反向：有疑問反過來還是有疑問 */
export function notOf(status) {
  return { pass: FAIL, fail: PASS, review: REVIEW }[status];
}
