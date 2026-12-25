// 學生來信問分數時的回信草稿。只排列判分結果裡已經有的東西，不推測、不補充。
// 兩件事絕對不寫進去：助教改分的內部原因、還沒確認的題目可能是什麼結果。
import { cleanText, evidenceLabel, evidenceLink, githubBase } from './text.js';
import { toEnglish, requirementInEnglish } from './english.js';

const MAX_EVIDENCE = 4;

/** 學生寫的 commit 標題常有表情符號或長長的橫線，引用時拿掉，編號還在就找得到原文 */
const quoteText = (s) => cleanText(s).replace(/[\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}\ufe0f\u20e3]/gu, '').replace(/[—–…]+|\.{3,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
const endWith = (s, mark) => (/[。！？.!?]$/.test(s) ? s : s + mark);
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const usesDeadline = (check) => check.type === 'deadline' || [check.checks ?? [], check.check ?? []].flat().some(usesDeadline);

function place(e, english) {
  if (e.kind === 'file') return e.line ? (english ? `${cleanText(e.path)}, line ${e.line}` : `${cleanText(e.path)} 第 ${e.line} 行`) : cleanText(e.path);
  if (e.kind === 'branch') return cleanText(evidenceLabel(e));
  return `commit ${evidenceLabel(e)}`;
}

function evidenceLines(rule, student, english) {
  const base = githubBase(student.repo);
  const sep = english ? ': ' : '：';
  return rule.evidence.slice(0, MAX_EVIDENCE).map((e) => {
    // 檢查器自己的說明要翻譯，學生寫的原文就加引號照抄
    const note = english ? toEnglish(e.text) ?? (e.text ? `"${quoteText(e.text)}"` : '') : quoteText(e.text);
    const link = evidenceLink(base, student.head, e);
    return `${english ? '- ' : '・'}${place(e, english)}${note && e.text !== rule.summary ? sep + quoteText(note) : ''}${link ? ` ${link}` : ''}`;
  });
}

const deadlineLine = (d, english) => (english
  ? `The deadline was ${d.due} (${d.timezone})${d.graceMinutes ? `, with a grace period of ${d.graceMinutes} minutes` : ''}.`
  : `截止時間是 ${d.due}（${d.timezone}）${d.graceMinutes ? `，寬限 ${d.graceMinutes} 分鐘` : '，沒有寬限'}。`);

function ruleZh(a, s, r, rule) {
  const title = `「${cleanText(rule.title)}」`;
  if (r.status === 'review') return [`${title}這一題還沒有定案，我再確認後回覆你。`];
  const out = [`${title}這一題拿到 ${r.points} 分，配分是 ${r.max} 分。`];
  if (r.by === 'human') out.push('這一題由助教人工確認過。');
  else {
    out.push(endWith(`檢查結果是：${cleanText(r.summary)}`, '。'));
    if (r.evidence.length) out.push('我看的是這些地方：', ...evidenceLines(r, s, false));
  }
  if (r.points < r.max) {
    if (usesDeadline(rule.check) && a.deadline) out.push(deadlineLine(a.deadline, false));
    out.push(...rule.feedback.split(/\n+/).map((l) => cleanText(l).trim()).filter(Boolean));
  }
  return out;
}

function ruleEn(a, s, r, rule) {
  const title = `"${cleanText(rule.title_en ?? rule.title)}"`;
  if (r.status === 'review') return [`${title} has not been finalized yet. I will check it and get back to you.`];
  const out = [`For ${title}, you received ${r.points} out of ${r.max} points.`];
  if (r.by === 'human') out.push('This part was reviewed by the TA.');
  else {
    const said = toEnglish(r.summary);
    if (said) out.push(endWith(`Result: ${said}`, '.'));
    if (r.evidence.length) out.push('This is based on:', ...evidenceLines(r, s, true));
  }
  if (r.points < r.max) {
    if (usesDeadline(rule.check) && a.deadline) out.push(deadlineLine(a.deadline, true));
    // 給學生的說明多半只有中文。沒有英文版就改講檢查條件，不自己翻
    out.push(...(rule.feedback_en ? rule.feedback_en.split(/\n+/).map((l) => cleanText(l).trim()).filter(Boolean) : [endWith(upper(`requirement: ${requirementInEnglish(rule.check)}`), '.')]));
  }
  return out;
}

/** student 要是 finalView 算過的樣子，才會包含人工決定 */
export function replyDraft(assignment, student, ruleIds, { lang = 'zh' } = {}) {
  const chosen = assignment.rules.filter((r) => ruleIds.includes(r.id));
  if (!chosen.length) throw new Error('至少選一題');
  const english = lang === 'en';
  const write = english ? ruleEn : ruleZh;
  const blocks = chosen.map((rule) => write(assignment, student, student.rules.find((r) => r.id === rule.id), rule).join('\n'));
  const { score, pendingCount: pending } = student;
  const name = cleanText(student.name).trim();
  const title = cleanText(assignment.title);
  const head = english
    ? [name ? `Hi ${name},` : 'Hi,', '', 'Thank you for your email.', `Your current score for "${cleanText(assignment.title_en ?? assignment.title)}" is ${score} out of ${assignment.total}.`,
      pending ? `${pending === 1 ? '1 question is' : `${pending} questions are`} still being checked, so the score may change.` : null]
    : ['同學你好：', '', '謝謝你的來信。', `「${title}」你目前的總分是 ${score} 分，滿分 ${assignment.total} 分。`, pending ? `還有 ${pending} 題待確認，總分可能會再調整。` : null];
  const tail = english
    ? ['If you have any questions about the grading, please feel free to email me again.', '', 'Best regards,', 'TA']
    : ['如果對評分還有疑問，歡迎再來信。', '', '祝 順心', '助教'];
  return `${[...head.filter((x) => x !== null), '', blocks.join('\n\n'), '', ...tail].join('\n')}\n`;
}

/** 草稿沒說的事，要在畫面上提醒助教 */
export function replyNotes(assignment, student, ruleIds, { lang = 'zh' } = {}) {
  const picked = student.rules.filter((r) => ruleIds.includes(r.id));
  const notes = [];
  if (picked.some((r) => r.status === 'review')) notes.push('有題目還沒確認，草稿只說會再回覆。先到「批改」處理完，這裡會自動更新。');
  if (picked.some((r) => r.by === 'human')) notes.push('有題目是人工改分。原因是內部紀錄，沒有放進草稿，需要的話請自己補一句。');
  if (lang === 'en') {
    const rules = assignment.rules.filter((r) => ruleIds.includes(r.id));
    if (rules.some((r) => !r.title_en)) notes.push('有題目沒有英文名稱，先用中文名稱。可以在規準加 title_en。');
    if (picked.some((r) => r.points < r.max && r.status !== 'review' && !rules.find((x) => x.id === r.id).feedback_en)) notes.push('有題目沒有英文說明，改寫成檢查條件。可以在規準加 feedback_en。');
    if (picked.some((r) => r.status !== 'review' && r.by !== 'human' && toEnglish(r.summary) === null)) notes.push('有一句檢查結果沒有英文對照，草稿略過了，請自己補上。');
  }
  return notes;
}
