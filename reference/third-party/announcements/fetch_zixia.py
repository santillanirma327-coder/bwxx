# -*- coding: utf-8 -*-
"""Fetch each zixia article, extract title/date/body, save as .md"""
import re, time, json, os, sys, html as htmlmod, urllib.request

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
ARTDIR = os.path.join(BASE, "zixia")
os.makedirs(ARTDIR, exist_ok=True)

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    raw = urllib.request.urlopen(req, timeout=30).read()
    return raw.decode("gbk", errors="replace")

def clean(html):
    h = re.sub(r"<script.*?</script>", "", html, flags=re.S|re.I)
    h = re.sub(r"<style.*?</style>", "", h, flags=re.S|re.I)
    h = re.sub(r"<br\s*/?>", "\n", h, flags=re.I)
    h = re.sub(r"</p>", "\n\n", h, flags=re.I)
    h = re.sub(r"</(div|li|tr|h\d)>", "\n", h, flags=re.I)
    h = re.sub(r"<img[^>]*src=[\"']?([^\"' >]+)[\"']?[^>]*>", r"[图片:\1]", h, flags=re.I)
    h = re.sub(r"<[^>]+>", "", h)
    h = htmlmod.unescape(h)
    h = re.sub(r"[ \t\xa0　]+", " ", h)
    h = re.sub(r"\n\s*\n\s*\n+", "\n\n", h)
    return h.strip()

arts = json.load(open(os.path.join(BASE, "articles_zixia.json"), encoding="utf-8"))
ok = fail = 0
for a in arts:
    path = os.path.join(ARTDIR, f"zx_{a['id']}.md")
    if os.path.exists(path):
        ok += 1
        continue
    try:
        html = fetch(a["url"])
    except Exception as e:
        print(f"FAIL {a['id']}: {e}", flush=True)
        fail += 1
        continue
    mt = re.search(r'<h1[^>]*id="title"[^>]*>(.*?)</h1>', html, re.S)
    title = clean(mt.group(1)) if mt else a["title"]
    md = re.search(r"发表于[:：]\s*([\d\-: ]+)", html)
    date = md.group(1).strip() if md else a["list_date"]
    mc = re.search(r'<div id="content">(.*?)</div>\s*<p style="text-align:right', html, re.S)
    body = clean(mc.group(1)) if mc else "(正文提取失败)"
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"# {title}\n\n")
        f.write(f"- 日期: {date}\n- 来源: 紫霞 h.zixia.com\n- 链接: {a['url']}\n- 分类: {a['type_name']}\n\n---\n\n{body}\n")
    ok += 1
    print(f"OK {a['id']} {date} {title[:30]}", flush=True)
    time.sleep(0.7)
print(f"DONE ok={ok} fail={fail}")
