# -*- coding: utf-8 -*-
"""Crawl mengw bwxx article lists (gg/gl/hd/sdkgg/sdktz/wxgl) and fetch articles."""
import re, time, json, os, html as htmlmod, urllib.request

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
ARTDIR = os.path.join(BASE, "mengw")
os.makedirs(ARTDIR, exist_ok=True)
SECTIONS = ["gg", "gl", "hd", "sdkgg", "sdktz", "wxgl"]
SECNAME = {"gg":"公告","gl":"攻略","hd":"活动","sdkgg":"SDK公告","sdktz":"SDK通知","wxgl":"公众号攻略"}

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", errors="replace")

def clean(html):
    h = re.sub(r"<script.*?</script>", "", html, flags=re.S|re.I)
    h = re.sub(r"<style.*?</style>", "", h, flags=re.S|re.I)
    h = re.sub(r"<br\s*/?>", "\n", h, flags=re.I)
    h = re.sub(r"</(p|div)>", "\n", h, flags=re.I)
    h = re.sub(r"</(li|tr|h\d)>", "\n", h, flags=re.I)
    h = re.sub(r"<img[^>]*src=[\"']?([^\"' >]+)[\"']?[^>]*>", r"[图片:\1]", h, flags=re.I)
    h = re.sub(r"<[^>]+>", "", h)
    h = htmlmod.unescape(h)
    h = re.sub(r"[ \t\xa0　]+", " ", h)
    h = re.sub(r"\n\s*\n\s*\n+", "\n\n", h)
    return h.strip()

arts = {}
for sec in SECTIONS:
    for page in ["index", "index-2", "index-3", "index-4"]:
        url = f"https://m.mengw.com/bwxx/{sec}/" if page == "index" else f"https://m.mengw.com/bwxx/{sec}/{page}.html"
        try:
            html = fetch(url)
        except Exception as e:
            print(f"list fail {sec} {page}: {e}", flush=True)
            break
        items = re.findall(
            rf'<a href="https://m\.mengw\.com/bwxx/{sec}/(\d+)\.html"><span>([\d\-]+)</span>(.*?)</a>',
            html, re.S)
        if not items:
            break
        new = 0
        for aid, date, title in items:
            key = f"{sec}_{aid}"
            if key not in arts:
                arts[key] = {"id": aid, "sec": sec, "sec_name": SECNAME[sec],
                             "date": date, "title": clean(title),
                             "url": f"https://m.mengw.com/bwxx/{sec}/{aid}.html"}
                new += 1
        print(f"{sec} {page}: {len(items)} items, {new} new (total {len(arts)})", flush=True)
        if new == 0:
            break
        time.sleep(0.7)

with open(os.path.join(BASE, "articles_mengw.json"), "w", encoding="utf-8") as f:
    json.dump(list(arts.values()), f, ensure_ascii=False, indent=1)

ok = fail = 0
for key, a in arts.items():
    path = os.path.join(ARTDIR, f"mw_{a['sec']}_{a['id']}.md")
    if os.path.exists(path):
        ok += 1; continue
    try:
        html = fetch(a["url"])
    except Exception as e:
        print(f"FAIL {key}: {e}", flush=True); fail += 1; continue
    mt = re.search(r'<div class="article_tit">(.*?)</div>', html, re.S)
    title = clean(mt.group(1)) if mt else a["title"]
    md = re.search(r'发布日期[:：]\s*([\d\-]+)', html)
    date = md.group(1) if md else a["date"]
    mc = re.search(r'<div class="article_body">(.*?)(?:<ul class="article_more">|</div></div></div>)', html, re.S)
    body = clean(mc.group(1)) if mc else "(正文提取失败)"
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"# {title}\n\n")
        f.write(f"- 日期: {date}\n- 来源: 梦玩 m.mengw.com\n- 链接: {a['url']}\n- 分类: {a['sec_name']}\n\n---\n\n{body}\n")
    ok += 1
    print(f"OK {key} {date} {title[:30]}", flush=True)
    time.sleep(0.7)
print(f"DONE ok={ok} fail={fail}")
