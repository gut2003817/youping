"""用真的瀏覽器操作一遍主要流程，並存截圖。
先跑 node scripts/build-demo.js 暫存資料夾，再跑 python3 scripts/browser_check.py 暫存資料夾"""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEMO = (ROOT / "dist/index.html").as_uri()
SHOTS = ROOT / "docs"
TMP = Path(sys.argv[1]).resolve()
VIEWS = ["grade", "overview", "reply", "sheet", "rubric"]

def watch(page, log):
    page.on("console", lambda m: m.type == "error" and "fonts.g" not in (m.location or {}).get("url", "") and log.append(m.text))
    page.on("pageerror", lambda e: log.append(str(e)))
    page.on("dialog", lambda d: (log.append("跳出對話框 " + d.message), d.dismiss()))

def layout(page):
    return page.evaluate("""() => ({
      wide: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll('body *')].filter(e => e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 13).length,
      touch: [...document.querySelectorAll('button,input:not([type=checkbox]),select,summary,textarea,.check')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 90)) })""")

def go(page, view):
    page.click(f"#nav [data-key={view}]")

def clip(page):
    page.wait_for_timeout(150)
    return page.evaluate("navigator.clipboard.readText()")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    # 一、五個分頁，兩種寬度，兩種配色
    for w, h, name in ((1200, 860, "desktop"), (390, 844, "mobile")):
        for theme in ("light", "dark"):
            log = []
            page = b.new_context(viewport={"width": w, "height": h}, color_scheme=theme).new_page(); watch(page, log)
            page.goto(DEMO)
            for view in VIEWS:
                go(page, view)
                if view == "grade" and name == "mobile":
                    page.locator('tr[data-student=DEMO03] .mark').nth(1).click()
                if view == "rubric":
                    page.locator("[data-template=pr]").click(); page.click("#tryIt")
                r = layout(page)
                assert r["wide"] <= 0 and r["small"] == 0 and not r["touch"], (name, theme, view, r)
                page.evaluate("scrollTo(0, 0)")
                page.screenshot(path=SHOTS / f"{view}-{name}-{theme}.png", full_page=name == "mobile" or view != "grade")
            assert not log, log
            page.context.close()

    log = []
    ctx = b.new_context(viewport={"width": 1200, "height": 860}, permissions=["clipboard-read", "clipboard-write"], accept_downloads=True)
    page = ctx.new_page(); watch(page, log)
    page.goto(DEMO)
    students = page.locator("#table tbody tr[data-student]")
    squash = page.locator('tr[data-student=DEMO05] .mark[data-rule=squash]')

    # 二、批改：篩選、看證據、改分、重新整理還在、鍵盤
    assert page.locator("#fake").is_visible()
    page.get_by_role("button", name="待確認", exact=True).click()
    assert 0 < students.count() < 12
    page.get_by_role("button", name="全部", exact=True).click()
    page.fill("#search", "聯杰"); assert students.count() == 1
    page.fill("#search", "沒這個人"); assert page.locator("#empty").is_visible()
    page.click("#clear"); assert students.count() == 12 and page.input_value("#search") == ""
    for i in range(page.locator(".mark").count()):
        page.locator(".mark").nth(i).click()
        t = page.locator("#detail").inner_text()
        assert "null" not in t and "[object" not in t and "undefined" not in t, t
    squash.click(); assert "光看歷史無法確定" in page.locator("#detail").inner_text()
    page.get_by_role("button", name="用紅筆改分").click()
    assert "一定要寫原因" in page.locator("#detail .err").first.inner_text()
    page.fill(".form textarea", "=看過了 <img src=x onerror=alert(1)>")
    page.get_by_role("button", name="用紅筆改分").click()
    assert page.locator('tr[data-student=DEMO05] .mark.human[data-rule=squash]').count() == 1
    page.reload(); squash.click()
    assert "看過了" in page.locator("#detail .pen").inner_text() and page.locator("#detail img").count() == 0
    page.click("[data-act=json]")
    j = json.loads(clip(page)); assert j[0]["rule"] == "squash" and j[0]["reason"] and j[0]["at"]
    squash.focus(); page.keyboard.press("ArrowRight")
    assert page.evaluate("document.activeElement.dataset.rule") == "rebase"

    # 三、回信：從證據跳過去、換語言、內部原因不外洩
    squash.click(); page.click("[data-act=toReply]")
    draft = page.locator("#draft")
    assert page.input_value("#replyStudent") == "DEMO05"
    t = draft.input_value(); assert t.startswith("同學你好：") and "人工確認過" in t and "看過了" not in t, t
    page.select_option("#replyStudent", "DEMO03")
    t = draft.input_value(); assert "我再確認後回覆你。" in t and "超過期限" in t, t
    page.locator("#view-reply [data-key=en]").click()
    t = draft.input_value(); assert t.startswith("Hi 連太遲,") and t.rstrip().endswith("Best regards,\nTA"), t
    draft.fill("我自己改過的內容"); page.click("[data-act=reply]"); assert clip(page) == "我自己改過的內容"

    # 四、概況：點一題會帶到批改，表格與圖一致
    go(page, "overview")
    page.get_by_text("用表格看分布").click()
    assert sum(int(x) for x in page.locator(".charts .card").first.locator("td").all_inner_texts()) == 12
    page.locator(".row[data-rule=ci]").click()
    assert page.locator("#view-grade").is_visible() and page.input_value("#ruleFilter") == "ci" and students.count() == 3
    page.click("#nav [data-key=overview]"); page.click("[data-act=pending]"); assert students.count() == 7, students.count()

    # 五、試算表：取消勾選、箭頭、拖曳、記住、複製
    go(page, "sheet")
    keys = lambda: page.evaluate("[...document.querySelectorAll('#columns li')].map(x => x.dataset.key)")
    page.locator("#columns li[data-key=total] input").click()
    page.locator('#columns li[data-key=name] [data-by="-1"]').click()
    assert keys()[:2] == ["name", "id"]
    grip = page.locator("#columns li[data-key=score] .grip").bounding_box(); top = page.locator("#columns li").first.bounding_box()
    page.mouse.move(grip["x"] + 16, grip["y"] + 22); page.mouse.down()
    page.mouse.move(grip["x"] + 16, grip["y"] - 30, steps=5); page.mouse.move(grip["x"] + 16, top["y"] + 3, steps=5); page.mouse.up()
    assert keys()[:3] == ["score", "name", "id"], keys()
    page.reload(); go(page, "sheet"); assert keys()[:3] == ["score", "name", "id"]
    page.click("[data-act=tsv]")
    rows = clip(page).split("\n"); assert len(rows) == 13 and rows[0].startswith("總分\t姓名\t學號\t待確認題數") and len({r.count("\t") for r in rows}) == 1
    page.click("#withHeader"); page.click("[data-act=tsv]"); assert len(clip(page).split("\n")) == 12
    with page.expect_download() as d: page.click("[data-act=csv]")
    assert d.value.suggested_filename == "a2-grades.csv" and Path(d.value.path()).read_bytes().startswith(b"\xef\xbb\xbf")

    # 六、寫規準：表單改 YAML、YAML 改表單、錯誤指到題目、試跑、復原
    go(page, "rubric"); yaml = page.locator("#yaml")
    page.locator("[data-template=ci]").click()
    assert "沒有問題。4 題，共 100 分。" in page.locator("#rubricState").inner_text()
    page.get_by_label("配分", exact=True).first.fill("50")
    assert "points: 50" in yaml.input_value() and "共 110 分" in page.locator("#rubricState").inner_text()
    page.get_by_label("題目名稱", exact=True).first.fill("打字: 測試 #1")
    assert "打字: 測試 #1" in page.locator(".q summary .name").first.inner_text()
    before = yaml.input_value()
    page.locator(".q").first.locator("[data-act=remove]").click(); assert page.locator(".q").count() == 3
    page.click("#undo"); assert page.locator(".q").count() == 4 and yaml.input_value() == before
    page.click("#addRule"); assert page.locator(".q").count() == 5
    page.locator(".q").nth(4).get_by_label("檢查方式", exact=True).select_option("any")
    page.locator(".q").nth(4).get_by_role("button", name="再加一個條件").click()
    assert page.locator(".q").nth(4).locator(".nested").count() == 2
    page.click("#tryIt"); assert "平均" in page.locator("#trialSummary").inner_text()
    yaml.fill("# 我的註解\n" + before.replace("feature/*", "feature/{a"))
    page.wait_for_timeout(400)
    assert "大括號沒有關好" in page.locator("#problems").inner_text() and page.locator("#tryIt").is_disabled()
    bad = page.locator(".q.bad"); assert bad.count() == 1 and bad.get_attribute("data-index") == "2"
    page.locator("#problems button").first.click(); assert bad.evaluate("e => e.open")
    assert "- id: branch" in page.evaluate("(() => { const y = document.getElementById('yaml'); return y.value.slice(y.selectionStart, y.selectionEnd); })()")
    page.screenshot(path=SHOTS / "rubric-error.png")
    bad.get_by_label("分支名稱").fill("feature/*"); assert page.locator(".q.bad").count() == 0 and yaml.input_value().startswith("# 我的註解")
    yaml.fill("a: ["); page.wait_for_timeout(400); assert "讀不懂" in page.locator("#rubricForm").inner_text()
    yaml.fill((ROOT / "rubrics/a2.yml").read_text()); page.wait_for_timeout(400)
    page.select_option("#trialClass", "a2"); page.click("#tryIt")
    # 沒有人工決定時的作業二，跟命令列算的一樣：12 位 96 格裡有 19 格待確認
    assert "要人工確認 19 項" in page.locator("#trialSummary").inner_text(), page.locator("#trialSummary").inner_text()
    page.click("[data-act=yaml]"); assert clip(page) == (ROOT / "rubrics/a2.yml").read_text()
    with page.expect_download() as d: page.click("[data-act=yamlFile]")
    assert d.value.suggested_filename == "a2.yml"
    page.reload(); go(page, "rubric"); assert "作業二的評分標準" in yaml.input_value(), "草稿沒有留下來"

    # 七、開啟自己的結果：竄改的拒絕，正常的連人工決定一起看，HTML 只會是文字
    go(page, "grade")
    good = json.loads((TMP / "results.json").read_text())
    bad_file = TMP / "tampered.json"; d2 = json.loads(json.dumps(good)); d2["students"][6]["rules"][0]["points"] = 10; bad_file.write_text(json.dumps(d2))
    page.set_input_files("#openInput", str(bad_file))
    page.wait_for_function("document.querySelector('#openError').textContent !== ''")
    assert "可能被改過" in page.locator("#openError").inner_text() and page.locator("#fake").is_visible()
    evil = '<img src=x onerror="window.pwned=1">'
    d3 = json.loads(json.dumps(good)); s = d3["students"][2]; s["name"] = evil; s["notes"] = [evil]; s["rules"][7]["summary"] = evil; s["rules"][7]["evidence"][0]["text"] = evil
    evil_file = TMP / "evil.json"; evil_file.write_text(json.dumps(d3))
    page.set_input_files("#openInput", [str(evil_file), str(TMP / "overrides.json")])
    page.get_by_text("正在看你的 a2").wait_for()
    assert page.locator(".mark.human").count() == 2
    page.locator('tr[data-student=DEMO03] .mark[data-rule=ontime]').click()
    for v in VIEWS: go(page, v)
    go(page, "reply"); page.select_option("#replyStudent", "DEMO03")
    page.wait_for_timeout(200)
    assert page.evaluate("window.pwned") is None and page.locator("img").count() == 0
    go(page, "grade"); page.click("[data-act=demo]"); assert page.locator("#fake").is_visible()

    # 八、定案的作業不能改
    page.locator("#tabs button").first.click()
    assert "定案" in page.locator("#lock").inner_text() and page.locator(".go").count() == 0
    page.screenshot(path=SHOTS / "locked.png")
    assert not log, log
    ctx.close()

    # 九、放在 Claude 裡：有下載能力就用它，取消要接住；沒有能力也不能壞
    for mode, want in (("ok", "已存成 a2-grades.csv"), ("cancel", "可能是取消了")):
        page = b.new_page(); watch(page, log)
        page.add_init_script("window.saved=[]; window.claude={use: async n => n==='downloads' ? {save: async x => { if ('%s'==='cancel') throw new Error('declined'); window.saved.push([x.filename, await x.data.text()]); }} : null}" % mode)
        page.goto(DEMO); go(page, "sheet"); page.click("[data-act=csv]")
        page.get_by_text(want).wait_for()
        if mode == "ok": assert page.evaluate("window.saved[0][1]").lstrip("\ufeff").startswith("學號,姓名")
        page.close()
    page = b.new_page(); watch(page, log)
    # 用檔案當外框。直接把整頁塞進空白頁的 srcdoc，會讓這個版本的 Chrome 自己當掉
    host = TMP / "host.html"; host.write_text(f'<iframe sandbox="allow-scripts" src="{DEMO}" style="width:1100px;height:800px"></iframe>')
    page.goto(host.as_uri())
    f = page.frame_locator("iframe"); f.locator("#nav [data-key=sheet]").click()
    f.locator("[data-act=tsv]").click(); f.locator("#view-sheet .said:not(:empty)").wait_for()
    assert "已複製 12 位" in f.locator("#view-sheet .said").inner_text(), f.locator("#view-sheet .said").inner_text()  # 新的複製方式被擋，退回舊的
    f.locator("[data-act=csv]").click(); f.get_by_text("請改用複製").wait_for()
    sandbox = [x for x in log if "sandbox" in x.lower() or "Clipboard API has been blocked" in x]; log = [x for x in log if x not in sandbox]
    assert not log, log
    page.close()

    # 十、命令列產生的報表：安全政策開著也要能動，而且不連外
    page = b.new_page(viewport={"width": 1200, "height": 860}); watch(page, log)
    outside = []; page.on("request", lambda r: r.url.startswith("http") and outside.append(r.url))
    page.goto((TMP / "report.html").as_uri())
    assert page.locator("#table tbody tr[data-student]").count() == 12 and page.locator("#fake").count() == 0 and page.locator("#nav button").count() == 4
    for v in VIEWS[:4]: go(page, v)
    with page.expect_download() as d: page.click("[data-act=csv]")
    assert not log, log
    page.evaluate("const s=document.createElement('script');s.textContent='window.pwned=1';document.body.append(s)")
    assert page.evaluate("window.pwned") is None, "安全政策沒有擋下外來程式"
    assert not outside, outside
    b.close()
print("瀏覽器流程全部通過")
