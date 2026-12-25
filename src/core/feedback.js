// 給學生看的回饋。只寫學生需要知道的事，助教寫的覆寫原因留在內部紀錄。
import { mdText, mdCode, githubBase, evidenceLink, evidenceLabel } from './text.js';

function evidenceMd(e, base, head) {
  const label = mdCode(evidenceLabel(e));
  const link = evidenceLink(base, head, e);
  const text = e.text ? ` ${mdText(e.text)}` : '';
  return `  - ${link ? `[${label}](${link})` : label}${text}`;
}

export function feedbackMarkdown(assignment, student) {
  const base = githubBase(student.repo);
  const out = [`# ${mdText(assignment.title)}`, '', `${mdText(student.id)} ${mdText(student.name)}`.trim(), ''];
  out.push(`目前得分 **${student.score} / ${assignment.total}**`);
  if (student.pendingCount) out.push('', `還有 ${student.pendingCount} 項（共 ${student.pendingPoints} 分）等助教確認，分數可能再增加。`);
  if (student.head) out.push('', `批改的版本：${mdCode(student.head.slice(0, 12))}`);

  const groups = [['需要改進', 'fail'], ['等助教確認', 'review'], ['已通過', 'pass']];
  for (const [title, status] of groups) {
    const rules = student.rules.filter((r) => r.status === status);
    if (!rules.length) continue;
    out.push('', `## ${title}`, '');
    for (const r of rules) {
      const rule = assignment.rules.find((x) => x.id === r.id);
      out.push(`- **${mdText(rule.title)}** ${r.points} / ${r.max}${r.by === 'human' ? '（助教人工判定）' : ''}`);
      if (status === 'fail') out.push(`  - ${rule.feedback.replace(/\s*\n\s*/g, ' ')}`);
      // 人工改判後，機器原本的說法可能與結果相反，不再列出來混淆學生
      if (r.by === 'machine') {
        out.push(`  - ${mdText(r.summary)}`);
        out.push(...r.evidence.map((e) => evidenceMd(e, base, student.head)));
      }
    }
  }
  if (assignment.deadline) out.push('', `截止時間：${assignment.deadline.due}（${assignment.deadline.timezone}），寬限 ${assignment.deadline.graceMinutes} 分鐘。`);
  return `${out.join('\n')}\n`;
}
