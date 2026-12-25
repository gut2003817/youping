# 有憑

改 Git 作業時，助教要打開幾十個 repo，逐一看有沒有 CI、有沒有開 PR、怎麼合併、是不是準時交，再抄進試算表。學生來信問分數，又要回頭找一次。有憑把這些檢查寫成規準檔，一次跑完，而且每一分都附上 commit 或檔案行號。機器不確定的地方不硬判，留給助教看。

![批改畫面，學生與學號都是虛構的](docs/grade-desktop-light.png)

有憑分成兩半。命令列讀學生的 repo、算分、存檔。工作台是一個網頁，用來看證據、改分、寫規準、回信、把成績貼進試算表。網頁不會上傳任何東西。

## 工作台

打開 `dist/index.html` 就能用，裡面先放了 12 位虛構學生。

| 分頁 | 做什麼 |
|---|---|
| 批改 | 看每一分的證據，人工改分。按「開啟我的結果」可以載入自己的 `results.json`，連 `overrides.json` 一起選就會帶進人工決定 |
| 概況 | 分數分布、每題通過情況、最多人沒過的題目、還有幾項等你確認。每張圖都有表格版 |
| 回信 | 選學生和題目，產生附證據的回信草稿，有中文和英文。只能複製，不會寄出 |
| 試算表 | 勾選欄位、拖曳排序，再複製貼上。排法記在瀏覽器 |
| 寫規準 | 填表單就會寫好 YAML，也能貼上既有的 YAML 來改。錯誤會指到哪一題、第幾行。可以拿虛構學生試跑 |

![寫規準，錯誤會指到題目](docs/rubric-error.png)

![全班概況](docs/overview-desktop-light.png)

回信草稿只用判分結果裡有的內容。還沒確認的題目只會寫「我再確認後回覆你」。人工改分的原因是內部紀錄，不會寫進去。英文版用固定的句型對照，不是機器翻譯。題目名稱和說明要有英文，請在規準加 `title_en` 和 `feedback_en`。

## 怎麼用

需要 Node.js 22 以上與 git。只有一個相依套件 `yaml`。

```bash
npm ci
node src/cli.js init                                        # 一題一題問，產生規準
node src/cli.js check rubrics/a2.yml
node src/cli.js grade rubrics/a2.yml --roster 名單.csv
```

`init` 也可以直接給參數：

```bash
node src/cli.js init rubrics/a3.yml --template pr --id a3 --title "作業三：小組" \
  --due "2027-05-10 23:59" --points pr=30,squash=0
```

範本有 `basic`、`ci`、`pr` 三個。配分寫 0 代表不要那一題。已經存在的檔案不會被蓋掉。

名單有三欄。`repo` 可以是 https 網址，也可以是本機資料夾，相對路徑從名單所在的位置算起。

```csv
學號,姓名,repo
DEMO01,范例,https://github.com/示範帳號/示範作業
DEMO02,程準時,clones/DEMO02
```

私人 repo 請先自己 clone，再填資料夾路徑。也可以不給名單，用 `--repos 資料夾`，每個子資料夾算一位學生。

結果放在 `grades/a2/`：

| 檔案 | 用途 |
|---|---|
| `report.html` | 單檔報表，可以篩選、看證據、改分 |
| `grades.csv` | 匯入試算表 |
| `feedback/學號.md` | 給每位學生的回饋 |
| `results.json` | 機器判定 |
| `overrides.json` | 人工決定，附原因與時間 |
| `runs/` | 最近 10 次的舊結果，給 `diff` 比較 |

同時處理幾個 repo 用 `--jobs` 設定，1 到 16，預設 4。不管開幾個，輸出的順序都跟名單一樣。

重跑之後，看誰的分數變了、為什麼：

```bash
node src/cli.js diff a2                                     # 跟上一次比
node src/cli.js diff a2 --since 舊的/results.json
```

```
DEMO03 連太遲  65 → 90
  批改的版本從 f9a5d16 變成 3c21b7e
  PR 會自動測試  需人工確認 0 分 → 通過 25 分（+25）
```

上面是格式示意。`diff` 會分辨學生有新的 commit、規準改過、人工決定失效、讀不到 repo。重跑之後才做的人工決定不算在內。

其他指令：

```bash
node src/cli.js show a2 DEMO05
node src/cli.js override a2 DEMO05 squash pass --reason "PR 頁面看過"
node src/cli.js import a2 decisions.json
node src/cli.js finalize a2
node src/cli.js unlock a2 --reason "規準有誤"
```

`import` 用來匯入在網頁報表裡改的分數。定案後，`grade`、`override`、`import` 都會被拒絕。

規準的配分或檢查方式改過後，那一題的舊人工決定不會直接沿用，會變回需人工確認，原本的決定與原因仍看得到。

示範頁可以用 `npm run demo` 重新產生。

## 規準怎麼寫

最簡單是在工作台填表單。想直接寫的話，每次作業一個檔案，完整範例在 `rubrics/`。

```yaml
id: a2
title: 作業二：用 PR 協作
deadline:
  due: "2026-11-12 23:59"
  timezone: Asia/Taipei
  grace_minutes: 30
rules:
  - id: ci
    title: PR 會自動測試
    points: 25
    check: { type: workflow, on: [pull_request], uses: actions/checkout, run: "\\bnpm test\\b" }
    feedback: workflow 要在 pull_request 時觸發，並執行 npm test。
```

| 檢查方式 | 看什麼 |
|---|---|
| `file_exists` | 檔案存在，大小寫要一致 |
| `file_contains` | 某一行符合樣式 |
| `workflow` | 同一份 workflow 裡有指定的觸發條件、action、指令。寫死停用的步驟不算 |
| `commits`、`authors` | 數量，可設 `min`、`max` |
| `deadline` | 準時，含時區與寬限 |
| `branch` | 分支存在 |
| `pull_request` | 有沒有開 PR，不管最後有沒有合併。只有用網址批改才能確定 |
| `merge` | `method` 可填 `merge`、`squash`、`rebase` |
| `manual` | 一律交給助教 |
| `all`、`any`、`not` | 把上面的組合起來 |

欄位打錯字會直接報錯，不會默默略過。複製規準卻忘了改 `id` 時，也會拒絕寫入，舊成績不會被蓋掉。

## 怎麼運作

**合併方式。** merge commit 有兩個 parent，看結構就能確定。squash 與 rebase 的結果跟普通 commit 長得一樣，所以要拿原本的分支比對內容指紋（git 的 patch-id）。對得起來才判通過。分支刪了、分支的總改動剛好等於其中一個 commit、或標題只有手打也行的 `(#12)`，都回報需人工確認。從 GitHub 網址下載時，會一起拿 PR 的參照，分支刪了也常常還能比對。

**安全。** git 會照 `.git/config` 執行程式，所以打開陌生人的 repo 有風險。有憑另外建一個乾淨的 git 目錄，只借學生的物件來讀，不載入學生的設定與 hooks，也從不 checkout。符號連結、submodule 不跟過去。檔案超過 1 MB 不讀，下載超過 300 MB 會停。學生的程式碼完全不執行。

**試跑。** 檢查器只看 repo 的「快照」，不碰 git。產生示範頁時把 24 個假 repo 的快照存進網頁，換一份規準就能在瀏覽器重新判分。測試確認結果跟直接讀 git 完全相同。

**開啟成績檔。** 檔案可能被改過，所以每個欄位都檢查型別，再抄進新的物件。規準重新驗證，分數要跟結果對得起來。如果有人把結果和分數一起改得前後一致，這裡看不出來，要用定案後的 `verify`。

**輸出。** CSV 儲存格若以 `=`、`+`、`-`、`@` 等開頭，會加上單引號，避免被試算表當公式。正式報表不連外，並用安全政策擋掉外來程式。

```
src/core/   判分、概況、回信、比較，純函式，命令列與網頁共用
src/yaml.js 讀寫 YAML，唯一用到外部套件的地方，兩邊共用
src/node/   讀 git、存檔、多執行緒、產生網頁
web/        畫面。app.js 是離線報表，workbench.js 是工作台
rubrics/    規準範例
scripts/    產生假資料、量測、瀏覽器檢查
```

## 測試結果

2026 年 12 月 25 日，在兩核心的 Linux 機器上執行，當時還有其他工作在跑。

- `npm test`：106 項全部通過。這一版新增 25 項，包含 22 種竄改過的 `results.json`、YAML 巨量別名、自己指向自己的 YAML、HTML 與公式注入。
- `npm run measure`：12 位虛構學生、兩次作業，共 180 個判定，全部與預期答案一致。其中通過 128、不通過 28、需人工確認 24。
- 時間：各跑 5 次取中位數，12 個 repo 都在本機，作業一 1.3 秒，作業二 2.6 秒。
- 同時處理：全部在本機時差別很小，`--jobs` 1、2、4 分別是 2.5、2.0、2.1 秒。機器很忙時量過一次，開多條反而更慢。差別在等網路：模擬每次連線多等 1 秒，三種分別是 23.9、11.9、7.4 秒。這是模擬，不是真的從 GitHub 下載。用 `npm run measure -- --network` 可以重跑。
- 瀏覽器：用 Chrome 走過五個分頁的完整流程，包含改分、拖曳欄位、寫規準、試跑、開啟成績檔、下載與取消下載、沙盒框架。1200px 與 390px、淺色與深色都沒有水平捲動或錯誤。

瀏覽器檢查要另外裝 Python 的 Playwright，CI 沒有跑這一項：

```bash
node scripts/build-demo.js 暫存資料夾
python3 scripts/browser_check.py 暫存資料夾
```

180 個全對只代表程式做到了設計時想到的情況。預期答案雖然在第一次執行前寫好，但假資料、答案和程式出自同一方，不能當成真實作業的準確率。

## 已知限制

- 沒有用真實學生的 repo 或 GitHub 網址測過。網址下載只用本機模擬的遠端驗證。
- 沒有實際貼進 Google 試算表測過，只檢查了輸出的文字。
- commit 時間由學生的電腦決定，可以造假。有憑只抓得到前後矛盾的情況。推送時間要到 GitHub 看。
- workflow 只看寫了什麼，不看有沒有跑成功。`echo "npm test"` 這種寫法騙得過樣式比對。
- 同一人用兩個名字和兩個信箱提交，會被算成兩位作者。證據會列出名字，請順手看一眼。
- 照順序 cherry-pick 整條分支，結果跟 rebase 合併一樣，分不出來。
- `.gitignore` 有寫 node_modules，不代表套件沒有被放進 repo。範例規準只查前者。
- 本機資料夾裡的 `.git` 可以整個偽造。介意的話請用網址下載。
- 找不到 squash 或 rebase 的痕跡時，預設也是需人工確認。想直接扣分，可在規準加 `when_no_trace: fail`。
- 規準樣式會擋掉常見的巢狀重複，但不是所有跑很久的樣式都擋得住。
- 工作台只用模擬的 Claude 下載功能測過，還沒有真的放上去試。
- 網頁不能讀 git，所以批改一定要用命令列。
- 試跑用的虛構學生是設計好的，只能抓出寫錯的條件，不能預測真實班級的分數。
- 在網頁改的分數存在瀏覽器裡，換電腦或清除資料就沒了，記得匯出。
- 用表單改規準時註解會留著，但陣列可能多出空格。用了 YAML 別名的地方，表單改不了，要直接改文字。
- 開發環境的 git 外面包了一層保護，讀取類指令會先經過它。因此另外檢查了設定來源，也用 strace 看實際啟動的程式，沒有看到陷阱裡的指令。2026 年 12 月 26 日，GitHub 上的自動測試用一般的 git 跑過整套，全部通過。

## 授權

MIT。`yaml` 套件採 ISC 授權，工作台網頁內含這個套件與它的授權文字。示範頁的標題字使用 Google Fonts 的 LXGW WenKai TC，採 SIL Open Font License 1.1，連不上時會改用系統字型。所有示範資料由腳本產生，沒有使用外部資料。

與 Claude（Anthropic 的 AI 助理）共同撰寫。
