# -*- coding: utf-8 -*-
"""BFS crawl 9game news articles about 霸王雄心 starting from known article."""
import re, time, json, os, html as htmlmod, urllib.request

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
ARTDIR = os.path.join(BASE, "9game")
os.makedirs(ARTDIR, exist_ok=True)

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"})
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

queue = ["4726166"]
seen = set()
meta = []
while queue and len(seen) < 300:
    nid = queue.pop(0)
    if nid in seen:
        continue
    seen.add(nid)
    url = f"https://www.9game.cn/news/{nid}.html"
    try:
        html = fetch(url)
    except Exception as e:
        print(f"FAIL {nid}: {e}", flush=True); time.sleep(0.7); continue
    mt = re.search(r"<h1>(.*?)</h1>", html, re.S)
    title = clean(mt.group(1)) if mt else ""
    if "霸王雄心" not in title and "霸王雄心" not in html[:8000]:
        print(f"skip {nid}: {title[:30]}", flush=True)
        continue
    md = re.search(r"发表时间[:：]\s*([\d\-: ]+)", html)
    date = md.group(1).strip() if md else ""
    mc = re.search(r'<div class="post-content">(.*?)<div class="context-con">', html, re.S)
    body = clean(mc.group(1)) if mc else "(正文提取失败)"
    path = os.path.join(ARTDIR, f"9g_{nid}.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"# {title}\n\n")
        f.write(f"- 日期: {date}\n- 来源: 九游 www.9game.cn\n- 链接: {url}\n- 分类: 公告\n\n---\n\n{body}\n")
    meta.append({"id": nid, "title": title, "date": date, "url": url})
    print(f"OK {nid} {date} {title[:40]}", flush=True)
    # discover related links
    for link, ltitle in re.findall(r'href="(?:https://www\.9game\.cn)?/news/(\d+)\.html"[^>]*title="([^"]*)"', html):
        if "霸王雄心" in ltitle and link not in seen and link not in queue:
            queue.append(link)
    time.sleep(0.8)

with open(os.path.join(BASE, "articles_9game.json"), "w", encoding="utf-8") as f:
    json.dump(meta, f, ensure_ascii=False, indent=1)
print(f"DONE total={len(meta)} seen={len(seen)}")
