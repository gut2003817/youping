// 看成績的四個分頁，報表與工作台都有。
import { addView } from './state.js';
import { drawGrades } from './grade-view.js';
import { drawOverview } from './overview-view.js';
import { drawReply } from './reply-view.js';
import { drawSheet } from './sheet-view.js';

export function addGradeViews() {
  addView('grade', '批改', drawGrades);
  addView('overview', '概況', drawOverview);
  addView('reply', '回信', drawReply);
  addView('sheet', '試算表', drawSheet);
}
