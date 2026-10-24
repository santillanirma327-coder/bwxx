# -*- coding: utf-8 -*-
"""Filter digest: remove boilerplate lines to shrink for reading."""
import re, os

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
text = open(os.path.join(BASE, "digest_all.txt"), encoding="utf-8").read()

drop_patterns = [
    r"^维护时间[:：].*$",
    r"^维护原因[:：].*$",
    r"^更新时间[:：].*$",
    r"^.*开服时间根据维护进度.*$",
    r"^【温馨提示】$",
    r"^1、维护公告仅为预览.*$",
    r"^2、本次版本更新.*累计条件.*$",
    r"^亲爱的主公.*$",
    r"^尊敬的玩家.*$",
    r"^.*为保证服务器的稳定运行.*$",
    r"^.*给各位主公更好的游戏体验.*$",
    r"^.*请各位主公相互转告.*$",
    r"^.*感谢大家的支持与理解.*$",
    r"^梦玩游戏——守护你的游戏梦.*$",
    r"^梦玩游戏官网.*$",
    r"^.*梦玩游戏微信公众号.*$",
    r"^.*梦玩游戏手游版权所有.*$",
    r"^\[图片:.*qrcode.*\]$",
    r"^\[图片:.*6048bbbf.*\]$",
    r"^扫一扫.*$",
    r"^.*祝大家征战愉快.*$",
    r"^.*维护期间将无法进入.*$",
    r"^.*游戏将于\d+月\d+.*对全区服进行更新维护.*$",
    r"^.*合理安排时间，享受健康生活.*$",
    r"^PS[:：].*图为开发中.*$",
    r"^注[:：].*以游戏内.*为准.*$",
]
for p in drop_patterns:
    text = re.sub(p, "", text, flags=re.M)
text = re.sub(r"\n{3,}", "\n\n", text)
out = os.path.join(BASE, "digest_filtered.txt")
open(out, "w", encoding="utf-8").write(text)
print(f"filtered size: {os.path.getsize(out)} bytes, {len(text)} chars")
