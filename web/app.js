// 命令列產生的 report.html 從這裡開始。工作台從 workbench.js 開始，多了寫規準與開啟檔案。
import { refresh } from './state.js';
import { addGradeViews } from './views.js';

addGradeViews();
refresh();
