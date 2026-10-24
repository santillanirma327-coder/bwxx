# -*- coding: utf-8 -*-
"""Fetch aotian bwxx articles (ids known from bwxx homepage)."""
import re, time, os, html as htmlmod, urllib.request

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
ARTDIR = os.path.join(BASE, "aotian")
os.makedirs(ARTDIR, exist_ok=True)
IDS = ["47941", "47980", "48015", "48054", "48087", "48126", "48163"]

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

for aid in IDS:
    url = f"https://h5.aotian.com/news/{aid}.html"
    path = os.path.join(ARTDIR, f"at_{aid}.md")
    if os.path.exists(path):
        continue
    try:
        html = fetch(url)
    except Exception as e:
        print(f"FAIL {aid}: {e}", flush=True); continue
    mt = re.search(r"<h1>(.*?)</h1>", html, re.S)
    title = clean(mt.group(1)) if mt else aid
    md = re.search(r"<span>(\d{4}-\d{2}-\d{2} [\d:]+)<label>", html)
    date = md.group(1) if md else ""
    mc = re.search(r'<div class="n-content">(.*?)<!-- end 文章内容 -->', html, re.S)
    if not mc:
        mc = re.search(r'<div class="n-content">(.*?)<div class="n-other">', html, re.S)
    body = clean(mc.group(1)) if mc else "(正文提取失败)"
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"# {title}\n\n")
        f.write(f"- 日期: {date}\n- 来源: 傲天 h5.aotian.com\n- 链接: {url}\n- 分类: 公告\n\n---\n\n{body}\n")
    print(f"OK {aid} {date} {title[:30]}", flush=True)
    time.sleep(0.7)
print("DONE")
