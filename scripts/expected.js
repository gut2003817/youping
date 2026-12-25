// 預期答案。依照每個假 repo 的劇本用人工寫下，在第一次執行批改之前就寫好。
// P 通過、F 不通過、R 需人工確認，順序與規準裡的規則相同。
export const EXPECTED = {
  a1: { // readme ignore ci commits branch merge ontime
    DEMO01: 'PPPPPPP', // 全部做對
    DEMO02: 'PPPPPPP', // 23:59:30 交，23:59 截止算準時
    DEMO03: 'PPPPPPF', // 晚 10 秒，commit 用 UTC 記時間，日期看起來還是同一天
    DEMO04: 'PPPPPFP', // 用 rebase 合併，沒有 merge commit
    DEMO05: 'PPPFFFP', // squash 後刪分支，本機歷史什麼都沒留下
    DEMO06: 'PPPPFFP', // 只有 git pull 產生的同步合併
    DEMO07: 'FFPPPPP', // 檔名小寫 readme.md，也沒有 .gitignore
    DEMO08: 'PPFPPPP', // npm test 被註解掉
    DEMO09: 'PFPPPPP', // node_modules 被註解掉
    DEMO10: 'PPPPRPP', // 合併後刪了分支，但合併紀錄提過
    DEMO11: 'PPPRRRP', // shallow clone
    DEMO12: 'PPPPPPR', // 有 commit 的時間比前一個早了兩週
  },
  a2: { // readme ci commits authors pr squash rebase ontime
    DEMO01: 'PPPPPPPP', // 全部做對
    DEMO02: 'PPPPPPPP', // 在寬限時間內
    DEMO03: 'PRPPPPPF', // YAML 縮排錯誤，而且遲交
    DEMO04: 'PPPPPPPR', // 期限前寫好，期限後才 rebase
    DEMO05: 'PPPPRRRP', // 分支刪了又是本機資料夾，只剩線索
    DEMO06: 'PPPPPFFP', // 兩個 PR 都用 merge commit
    DEMO07: 'FFFFFFFF', // 空的 repo
    DEMO08: 'FFPRPPPP', // README 沒寫執行方式、觸發條件被註解、兩個信箱同一人
    DEMO09: 'RPPPRPPP', // README 太大，.git 裡埋了陷阱
    DEMO10: 'RPPPPPPP', // README 是指向 /etc/passwd 的符號連結
    DEMO11: 'PFFFFRRP', // 直接推 main
    DEMO12: 'RRRRRRRR', // 網址打錯
  },
};
export const LETTER = { pass: 'P', fail: 'F', review: 'R' };
