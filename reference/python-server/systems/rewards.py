# 领奖弹窗公共函数 (R17021 notice_type=1)
#
# 客户端 scmd17021 语义 (main.beautified.js):
#   notice_type==1 (或 9): 弹「获得奖励」汇总面板 (showAwGUi) —— 领奖类操作用这个
#   notice_type==2: 逐项飘字「获得」提示 —— 挂机产出/战斗掉落等静默场景保持用这个
#   notice_type==5: 抽奖奖励汇总 (招募特效结束后展示), 招募/寻宝专用, 不要动
#
# 协议 17021: {notice_type: int8, list: [{base_id: int32, num: int32}]}
#   (协议里没有 bind 字段, 任务书里的 item_list/bind 写法与实际协议不符, 以协议表为准)
from systems.bag import RES_ITEM_ID


def gain_icons(raw):
    """gain 描述符集群 -> R17021 展示列表 [{base_id, num}] (同 base_id 合并)。
    资源类 (label=coin/gold/hero_exp/...) 映射成 item_data group=17 的伪道具 id,
    客户端用它显示图标; label=item 直接用道具 base_id。"""
    merged = {}
    descs = raw.values() if isinstance(raw, dict) else []
    for d in descs:
        if not isinstance(d, dict) or d.get('type') not in (None, 'gain'):
            continue
        num = int(d.get('num') or 0)
        if num <= 0:
            continue
        label = d.get('label')
        if label == 'item':
            base_id = int(d.get('base_id') or 0)
        else:
            base_id = RES_ITEM_ID.get(label, 0)
        if base_id:
            merged[base_id] = merged.get(base_id, 0) + num
    return [{'base_id': k, 'num': v} for k, v in merged.items()]


async def push_gain_popup(s, items):
    """推送领奖弹窗 (R17021 notice_type=1)。
    items: [{'base_id': int, 'num': int}], 空列表不推。"""
    if not items:
        return
    await s.send(17021, {'notice_type': 1, 'list': [
        {'base_id': int(it['base_id']), 'num': int(it['num'])}
        for it in items if int(it.get('num') or 0) > 0]})
