# -*- coding: utf-8 -*-
"""Crawl zixia announcements list pages for bwxxh (all types), save links list."""
import re, time, sys, json, urllib.request

BASE = "https://h.zixia.com/web_cont.php?g=bwxxh&job=gg&typeid={t}&page={p}"
TYPES = {0: "news", 1: "gonggao", 2: "gonglue", 4: "faq"}
OUT = "articles_zixia.json"

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    raw = urllib.request.urlopen(req, timeout=30).read()
    return raw.decode("gbk", errors="replace")

articles = {}  # id -> {id, title, type, url}
for t, tname in TYPES.items():
    page = 1
    while True:
        url = BASE.format(t=t, p=page)
        try:
            html = fetch(url)
        except Exception as e:
            print(f"fetch fail type={t} page={page}: {e}", flush=True)
            break
        # items: <a href="https://h.zixia.com/game-bwxxh/news152785"\n style="...">TITLE <span>MM-DD HH:MM:SS</span></a>
        items = re.findall(
            r'href="https://h\.zixia\.com/game-bwxxh/news(\d+)"\s*style="[^"]*">(.*?)\s*<span>([\d\-: ]+)</span>',
            html, re.S)
        if not items:
            break
        new = 0
        for nid, title, date in items:
            title = re.sub(r"<[^>]+>", "", title).strip()
            if nid not in articles:
                articles[nid] = {"id": nid, "title": title, "list_date": date.strip(),
                                 "type": t, "type_name": tname,
                                 "url": f"https://h.zixia.com/game-bwxxh/news{nid}"}
                new += 1
        print(f"type={t} page={page}: {len(items)} items, {new} new (total {len(articles)})", flush=True)
        if new == 0:
            break
        page += 1
        time.sleep(0.7)
        if page > 60:
            break

with open(OUT, "w", encoding="utf-8") as f:
    json.dump(list(articles.values()), f, ensure_ascii=False, indent=1)
print(f"DONE: {len(articles)} articles -> {OUT}")
