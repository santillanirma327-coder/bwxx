# 背包系统自测: FakeSession 直调处理器, 不连真服务器
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_bag.py
import asyncio
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
from gamedata import gd
from proto.codec import Protocol

systems.load_all()
proto = Protocol()
ITEMS = gd.table('item_data')['get_data']

COIN_CARD = 1100030026   # 10万铜钱
GOLD_CARD = 1100040007   # 100元宝
HERO_EXP_BOX = 2000064   # 小武将经验包
COIN_GIFT = 2000065      # 大铜钱礼包
SWORD = 5001010          # 木剑 (可出售)
SELECT_BOX = 2000001     # 紫色锦囊自选箱 (select_items)
GIFT_BOX = 2000085       # 招募礼盒 (多档随机)


class FakeSession:
    account = 'tester'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 1, 'career': 1, 'sex': 1}
        self.saved = 0

    async def send(self, cmd, data):
        # 每个响应包都过一遍协议编码, 验证字段结构与 recv 表严格一致
        proto.encode_payload('recv', cmd, data)
        self.sent.append((cmd, data))

    def save_role(self):
        self.saved += 1

    def take(self, cmd):
        """取出并移除所有 cmd 响应。"""
        out = [d for c, d in self.sent if c == cmd]
        self.sent = [(c, d) for c, d in self.sent if c != cmd]
        return out


async def call(cmd, s, d):
    await systems.HANDLERS[cmd](s, d)


async def main():
    s = FakeSession()

    print('1. 初始背包 S17000 (storagetype=2 背包)')
    await call(17000, s, {'storagetype': 2})
    (r,) = s.take(17000)
    assert r['storagetype'] == 2 and r['volume'] > 0
    assert len(r['items']) == 6, f'初始道具数不对: {len(r["items"])}'
    ids = set()
    for it in r['items']:
        assert set(it) == {'id', 'old_id', 'pos', 'base_id', 'bind',
                           'quantity', 'lev', 'color', 'exattr'}
        assert str(it['base_id']) in ITEMS, f"base_id {it['base_id']} 不在物品表"
        assert it['id'] not in ids
        ids.add(it['id'])
    assert s.saved >= 1, '初始发放应落盘'
    by_base = {it['base_id']: it for it in r['items']}

    print('2. 神兽仓库 S17000 (storagetype=4, 应为空)')
    await call(17000, s, {'storagetype': 4})
    (r,) = s.take(17000)
    assert r['storagetype'] == 4 and r['items'] == []

    print('3. 使用铜钱卡 S17008: 扣数量 + 钱包加铜钱 + R17021 提示')
    card = by_base[COIN_CARD]
    await call(17008, s, {'id': card['id'], 'quantity': 1})
    (u,) = s.take(17001)
    assert u['storagetype'] == 2
    assert u['items'][0]['id'] == card['id'] and u['items'][0]['quantity'] == 2
    (rw,) = s.take(17021)
    assert rw['notice_type'] == 1
    assert {'base_id': 4, 'num': 100000} in rw['list'], rw['list']
    assert s.role.get('coin', 0) == 100000

    print('4. 扣光后走 R17002 删除推送')
    await call(17008, s, {'id': card['id'], 'quantity': 99})  # 超过持有量, 按剩余 2 扣
    assert not s.take(17001), '直接扣光不应有更新推送'
    (dl,) = s.take(17002)
    assert dl['items'] == [{'id': card['id']}]
    (rw,) = s.take(17021)
    assert {'base_id': 4, 'num': 200000} in rw['list']
    assert s.role.get('coin', 0) == 300000
    assert all(it['base_id'] != COIN_CARD for it in s.role['bag']['items'])

    print('5. 使用元宝卡: effect gold')
    gold_card = next(it for it in s.role['bag']['items'] if it['base_id'] == GOLD_CARD)
    await call(17008, s, {'id': gold_card['id'], 'quantity': 2})
    (rw,) = s.take(17021)
    assert {'base_id': 2, 'num': 200} in rw['list']
    assert s.role.get('gold', 0) == 200

    print('6. 使用礼包 S17008 (大铜钱礼包 -> item_gift_data.rule)')
    gift = next(it for it in s.role['bag']['items'] if it['base_id'] == COIN_GIFT)
    await call(17008, s, {'id': gift['id'], 'quantity': 1})
    (rw,) = s.take(17021)
    assert {'base_id': 4, 'num': 500000} in rw['list'], rw['list']
    assert s.role.get('coin', 0) == 300000 + 500000

    print('7. 多档随机礼包 (招募礼盒: 杜康/碎片 必得其一)')
    box = next(it for it in s.role['bag']['items'] if it['base_id'] == GIFT_BOX)
    await call(17008, s, {'id': box['id'], 'quantity': 1})
    (rw,) = s.take(17021)
    assert any(r['base_id'] in (1000080, 100020) for r in rw['list']), rw['list']
    assert any(it['base_id'] in (1000080, 100020) for it in s.role['bag']['items'])

    print('8. 不可使用的道具 (木剑 use_type=0): 不消耗也不发包')
    s.sent.clear()  # 前面步骤的 R17001/R17002 变更推送不在本步校验范围
    sword = next(it for it in s.role['bag']['items'] if it['base_id'] == SWORD)
    qty0 = sword['quantity']
    await call(17008, s, {'id': sword['id'], 'quantity': 1})
    assert sword['quantity'] == qty0 and not s.sent

    print('9. 出售 S17017: 木剑 x2 -> 500 铜钱, R17017 + 删除推送')
    await call(17017, s, {'type': 2, 'list': [{'id': sword['id'], 'quantity': 2}]})
    (r,) = s.take(17017)
    assert r['type'] == 2 and r['gold'] == 0
    assert r['id'] == [{'id': sword['id'], 'quantity': 2}]
    assert s.take(17002), '木剑扣光应有删除推送'
    assert s.role.get('coin', 0) == 800000 + 500
    # 不可出售的道具 (铜钱卡 can_sell=0) 已扣光, 用元宝卡试: 原样拒绝
    gold_card2 = next(it for it in s.role['bag']['items'] if it['base_id'] == GOLD_CARD)
    await call(17017, s, {'type': 2, 'list': [{'id': gold_card2['id'], 'quantity': 1}]})
    (r,) = s.take(17017)
    assert r['id'] == [] and gold_card2['quantity'] == 1

    print('10. 自选礼包 S17037: 塞一个紫色锦囊自选箱, 选 9030010')
    s.role['bag']['items'].append({'id': 900, 'base_id': SELECT_BOX, 'bind': 1,
                                   'quantity': 1, 'lev': 0, 'color': 0, 'exattr': []})
    await call(17037, s, {'id': 900, 'select_id': 9030010, 'num': 1})
    (r,) = s.take(17037)
    assert r['res'] == 1
    (rw,) = s.take(17021)
    assert {'base_id': 9030010, 'num': 1} in rw['list']
    (u,) = s.take(17001)
    assert u['items'][0]['base_id'] == 9030010  # 新档位道具入包推送
    (dl,) = s.take(17002)
    assert dl['items'] == [{'id': 900}]         # 箱子消耗删除推送
    assert any(it['base_id'] == 9030010 for it in s.role['bag']['items'])
    # 选不存在档位 -> res=0, 不消耗
    s.role['bag']['items'].append({'id': 901, 'base_id': SELECT_BOX, 'bind': 1,
                                   'quantity': 1, 'lev': 0, 'color': 0, 'exattr': []})
    await call(17037, s, {'id': 901, 'select_id': 999, 'num': 1})
    (r,) = s.take(17037)
    assert r['res'] == 0
    assert any(it['id'] == 901 for it in s.role['bag']['items'])

    print('11. 合成类协议回合理失败包 (不动背包)')
    await call(17051, s, {'id': 1, 'num': 1})
    (r,) = s.take(17051)
    assert r['res'] == 0 and r['ids'] == []
    await call(17055, s, {'pieces_bid': 100020, 'num': 1})
    (r,) = s.take(17055)
    assert r['res'] == 0 and r['msg']
    await call(17056, s, {'pieces_bid': 100020, 'num': 1})
    (r,) = s.take(17056)
    assert r['res'] == 0 and r['msg']

    print('12. 二次进场: 背包持久化, 不再重发初始道具')
    n = len(s.role['bag']['items'])
    await call(17000, s, {'storagetype': 2})
    (r,) = s.take(17000)
    assert len(r['items']) == n

    assert not s.sent, f'有未校验的响应包: {s.sent}'
    print()
    print('全部通过: 背包列表/使用/出售/自选礼包/合成失败兜底 均正常')


asyncio.run(main())
