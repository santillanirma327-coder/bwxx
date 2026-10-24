# 排行榜模块自测: 战力榜/关卡榜排序、空榜、分页、膜拜(15005/15006)
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_rank.py
# 注意: 测试直接改 store.data 内存值并在结束时还原, 不落盘、不污染真实存档。
import asyncio
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()
from proto.codec import Protocol
from save import store

proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
                     'coin': 0}

    async def send(self, cmd, data):
        self.sent.append((cmd, data))

    def save_role(self):
        pass

    def last(self, cmd):
        for c, data in reversed(self.sent):
            if c == cmd:
                return data
        return None


async def call(s, cmd, d=None):
    fn = systems.HANDLERS[cmd]
    await fn(s, d or {})


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print('  ok -', msg)


def enc_ok(cmd, data):
    """每条响应必须能被 recv 协议编码(int64/looks 子结构等全部过一遍)。"""
    proto.encode_packet('recv', cmd, data)


FAKE_ACCOUNTS = {
    'acc_a': {'role': {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
                       'coin': 0,
                       'heroes': [{'fc': 100}, {'fc': 300}],
                       'hangup': {'cur_id': 30}}},
    'acc_b': {'role': {'rid': 2, 'name': '吕布', 'lev': 60, 'career': 2,
                       'sex': 1,
                       'heroes': [{'fc': 900}],
                       'hangup': {'cur_id': 55}}},
    'acc_c': {'role': {'rid': 3, 'name': '貂蝉', 'lev': 40, 'career': 3,
                       'sex': 2,
                       'heroes': [],
                       'hangup': {'cur_id': 10}}},
}


async def test_fc_rank(s):
    print('[战力榜] type=2 按武将 fc 总和降序')
    await call(s, 15001, {'type': 2, 'page': 1, 'num': 10})
    d = s.last(15001)
    enc_ok(15001, d)
    check(d['type'] == 2 and d['page'] == 1 and d['num'] == 10, '回包透传 type/page/num')
    check(d['total'] == 3, f"total=3 (实际 {d['total']})")
    vals = [(r['name'], r['val1']) for r in d['list']]
    check(vals == [('吕布', 900), ('t', 400), ('貂蝉', 0)],
          f'按 fc 总和降序 (实际 {vals})')
    check([r['rank'] for r in d['list']] == [1, 2, 3], 'rank 从 1 递增')
    row = d['list'][0]
    check(row['role_id'] == 2 and row['id'] == 2 and row['lev'] == 60
          and row['career'] == 2 and row['zone_id'] == 1
          and row['looks'] == [] and row['extra'] == [],
          '行字段齐全 (role_id/lev/career/zone_id/looks/extra)')
    check(d['self_rank'] == 2 and d['self_val1'] == 400, '自我排名=第2, self_val1=400')
    check(d['is_worship'] == 0, '未膜拜 is_worship=0')


async def test_campaign_rank(s):
    print('[关卡榜] type=3 按 hangup.cur_id 降序')
    await call(s, 15001, {'type': 3, 'page': 1, 'num': 10})
    d = s.last(15001)
    enc_ok(15001, d)
    vals = [(r['name'], r['val1'], r['desc']) for r in d['list']]
    check(vals == [('吕布', 55, '55关'), ('t', 30, '30关'), ('貂蝉', 10, '10关')],
          f'按 cur_id 降序且 desc 带关卡描述 (实际 {vals})')
    check(d['self_rank'] == 2 and d['self_val1'] == 30, '自我排名=第2, self_val1=30')


async def test_empty_rank(s):
    print('[空榜] 无数据源的榜(type=4/6/18)回空列表不崩')
    for t in (4, 6, 18, 20, 25):
        await call(s, 15001, {'type': t, 'page': 1, 'num': 1})
        d = s.last(15001)
        enc_ok(15001, d)
        check(d['total'] == 0 and d['list'] == [] and d['self_rank'] == 0,
              f'type={t} 空榜 total=0 list=[] self_rank=0')


async def test_pagination(s):
    print('[分页] page=2 num=1 取第二名')
    await call(s, 15001, {'type': 2, 'page': 2, 'num': 1})
    d = s.last(15001)
    enc_ok(15001, d)
    check(d['total'] == 3 and len(d['list']) == 1, 'total 仍为 3, 本页 1 条')
    check(d['list'][0]['rank'] == 2 and d['list'][0]['name'] == 't',
          'page=2 num=1 返回第 2 名')
    await call(s, 15001, {'type': 2, 'page': 9, 'num': 10})
    d = s.last(15001)
    enc_ok(15001, d)
    check(d['list'] == [] and d['total'] == 3, '越界页回空列表, total 不变')


async def test_worship(s):
    print('[膜拜] S15006 每日一次 + S15005 已膜拜列表 + R15001 is_worship')
    before = int(s.role.get('coin') or 0)
    await call(s, 15006, {'type': 2})
    d = s.last(15006)
    enc_ok(15006, d)
    check(d['res'] == 1 and d['type'] == 2, '首次膜拜 res=1')
    check(int(s.role.get('coin') or 0) > before, '膜拜奖励铜钱入账')
    check(s.last(12001) is not None, '推 R12001 属性包')

    await call(s, 15006, {'type': 2})
    d = s.last(15006)
    enc_ok(15006, d)
    check(d['res'] == 0 and '已经膜拜' in d['msg'], '同榜重复膜拜被拒')

    await call(s, 15005)
    d = s.last(15005)
    enc_ok(15005, d)
    check([t['type'] for t in d['type_list']] == [2], 'S15005 回今天已膜拜的 type=2')

    await call(s, 15001, {'type': 2, 'page': 1, 'num': 1})
    check(s.last(15001)['is_worship'] == 1, 'R15001 is_worship=1 (红点熄灭)')

    await call(s, 15006, {'type': 4})
    d = s.last(15006)
    enc_ok(15006, d)
    check(d['res'] == 0 and '暂无数据' in d['msg'], '空榜不可膜拜')


async def main():
    for cmd in (15001, 15005, 15006):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 15001/15005/15006 全部注册')

    backup = copy.deepcopy(store.data)
    try:
        store.data['accounts'] = copy.deepcopy(FAKE_ACCOUNTS)
        s = FakeSession()
        await test_fc_rank(s)
        await test_campaign_rank(s)
        await test_empty_rank(s)
        await test_pagination(s)
        await test_worship(s)
    finally:
        store.data = backup  # 只还原内存, 不落盘
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
