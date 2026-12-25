// 每種檢查方式在表單上長什麼樣子。欄位名稱跟 rubric.js 的 CHECK_FIELDS 一致，測試會核對。
// kind：text 單行文字、list 一行一個、number 整數、bool 勾選、choice 選單、check 一個條件、checks 多個條件

const MIN = (label, extra = {}) => ({ key: 'min', label, kind: 'number', ...extra });

export const CHECK_FORMS = {
  file_exists: { label: '檔案存在', help: '大小寫要一致。', start: { path: 'README.md' },
    fields: [{ key: 'path', label: '檔案路徑', kind: 'list', hint: '一行一個，有其中一個就算。可以用 * 代表任意文字。' }] },
  file_contains: { label: '檔案裡有某段文字', help: '一行一行比對。', start: { path: 'README.md', pattern: '^#+ .*(執行|安裝|使用)' },
    fields: [{ key: 'path', label: '檔案路徑', kind: 'list', hint: '一行一個。' }, { key: 'pattern', label: '要找的樣式', kind: 'text', code: true, hint: '正規表示式。只是要找一般文字，直接打字就可以。' }, { key: 'ignore_case', label: '不分大小寫', kind: 'bool' }] },
  workflow: { label: 'GitHub Actions 設定', help: '這幾項要出現在同一份 workflow。註解掉或停用的步驟不算。', start: { on: 'push', run: '\\bnpm test\\b' },
    fields: [{ key: 'on', label: '觸發條件', kind: 'list', hint: '例如 push 或 pull_request，一行一個。' }, { key: 'run', label: '要執行的指令', kind: 'text', code: true, hint: '正規表示式，例如 \\bnpm test\\b' }, { key: 'uses', label: '要用到的 action', kind: 'list', hint: '例如 actions/checkout，一行一個。' }, { key: 'path', label: '只看哪些檔案', kind: 'list', hint: '不填就看整個 .github/workflows。' }] },
  commits: { label: 'commit 數量', help: '合併紀錄預設不算。', start: { min: 4 },
    fields: [MIN('至少幾個'), { key: 'max', label: '最多幾個', kind: 'number' }, { key: 'include_merges', label: '合併紀錄也算', kind: 'bool' }] },
  authors: { label: '作者人數', help: '用信箱分辨，機器人不算。', start: { min: 2 }, fields: [MIN('至少幾位'), { key: 'max', label: '最多幾位', kind: 'number' }] },
  deadline: { label: '準時繳交', help: '用上面的截止時間與寬限判斷。', start: {}, fields: [] },
  branch: { label: '有某個分支', help: '', start: { name: 'feature/*' }, fields: [{ key: 'name', label: '分支名稱', kind: 'list', hint: '可以用 feature/* 這種寫法，一行一個。' }] },
  pull_request: { label: '開過 PR', help: '只有用網址批改才能確定，本機資料夾會交給你確認。', start: { min: 1 }, fields: [MIN('至少幾個')] },
  merge: { label: '合併方式', help: 'squash 與 rebase 要比對原本的分支，比不出來就交給你確認。', start: { method: 'merge' },
    fields: [{ key: 'method', label: '哪一種', kind: 'choice', options: [['merge', 'merge commit'], ['squash', 'squash'], ['rebase', 'rebase']] }, MIN('至少幾次'), { key: 'when_no_trace', label: '找不到痕跡時', kind: 'choice', options: [['', '交給我確認'], ['fail', '直接不通過']] }] },
  manual: { label: '我自己看', help: '機器不判，一律列為需人工確認。', start: {}, fields: [{ key: 'hint', label: '提醒自己看什麼', kind: 'text' }] },
  all: { label: '下面全部都要符合', help: '', start: { checks: [{ type: 'file_exists', path: 'README.md' }] }, fields: [{ key: 'checks', label: '條件', kind: 'checks' }] },
  any: { label: '下面符合一個就好', help: '', start: { checks: [{ type: 'file_exists', path: 'README.md' }] }, fields: [{ key: 'checks', label: '條件', kind: 'checks' }] },
  not: { label: '不能符合下面這項', help: '', start: { check: { type: 'file_exists', path: '.env' } }, fields: [{ key: 'check', label: '條件', kind: 'check' }] },
};
