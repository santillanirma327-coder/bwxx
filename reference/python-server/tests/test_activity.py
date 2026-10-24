# 限时活动群模块自测: 活动列表常开 -> 冲级领奖 -> 累计登录领奖 -> 周末礼包 ->
#   心愿寻宝(选心愿/免费抽/60抽保底心愿武将) -> 决胜马庄(免费抽/阶段奖拒绝) ->
#   魔将招募(选心愿/30抽保底魔将出卡) -> 累计消费(元宝抽累计+领奖) -> 20305 空态
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_activity.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import save as save_mod
save_mod.store.save = lambda: None  # 盘上 data/saves.json 不许动

import systems
systems.load_all()

from proto.codec import Protocol
from systems.bag import add_item_to_role
from systems.hero import hero_base

PROTO = Protocol()

PJ_ITEM = 1000400    # 点将令
JADE_ITEM = 1000380  # 天工原石
DEMON_LUBU = 506020  # 魔·吕布


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 70, 'career': 1, 'sex': 1,
                     'gold': 99999}

    async def send(self, cmd, data):
        PROTO.encode_packet('recv', cmd, data)  # 每条响应必须可编码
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


def gold(s):
    return int(s.role.get('gold') or 0)


def bag_qty(s, base_id):
    return sum(i['quantity'] for i in s.role.get('bag', {}).get('items') or []
               if i['base_id'] == base_id)


def hero_count(s, base_id):
    return sum(1 for h in s.role.get('heroes', []) if h['base_id'] == base_id)


async def test_activity_list():
    print('[活动总表] R19002 常开')
    s = FakeSession()
    await call(s, 19002)
    lst = s.last(19002)['activity_list']
    check(any(a['activity_id'] == 2 and a['status'] == 1 for a in lst),
          '冲级活动(activity_id=2)常开 status=1')
    now = int(time.time())
    check(all(a['end_time'] > now and a['start_time'] <= now for a in lst),
          '所有常开活动 start_time<=now<end_time')


async def test_up_level():
    print('[冲级有礼] R19011 -> S19012 领取 -> 重复拒绝')
    s = FakeSession()
    await call(s, 19011)
    info = s.last(19011)
    check(info['open'] == 1 and info['end_time'] > int(time.time()), 'R19011 open=1 未结束')
    lv15 = next(r for r in info['list'] if r['lev'] == 15)
    check(lv15['status'] == 2 and lv15['left'] > 0, 'lev70 角色 15 级档 status=2 可领')
    hi = max(r['lev'] for r in info['list'])
    check(hi == 55, '档位表共 6 档, 最高 55 级 (lev70 全部可达)')

    g0 = gold(s)
    await call(s, 19012, {'lev': 15})
    check(s.last(19012)['res'] == 1, 'R19012 领取 15 级档 res=1')
    check(gold(s) > g0, '15 级档元宝奖励已入账')
    await call(s, 19012, {'lev': 15})
    check(s.last(19012)['res'] == 0, '重复领取拒绝 res=0')
    await call(s, 19012, {'lev': 999})
    check(s.last(19012)['res'] == 0, '不存在档位拒绝 res=0')
    await call(s, 19011)
    check(next(r for r in s.last(19011)['list'] if r['lev'] == 15)['status'] == 1,
          '领取后 15 级档 status=1 已领')

    s2 = FakeSession()
    s2.role['lev'] = 10
    await call(s2, 19011)
    check(next(r for r in s2.last(19011)['list'] if r['lev'] == 15)['status'] == 0,
          'lev10 角色 15 级档未达成 status=0')
    await call(s2, 19012, {'lev': 15})
    check(s2.last(19012)['res'] == 0, '未达成领取拒绝 res=0')


async def test_acc_login():
    print('[累计登录] R19101 -> S19103 领取/拒绝')
    s = FakeSession()
    await call(s, 19101)
    info = s.last(19101)
    check(info['cycle'] == 1 and info['days'] == 1 and not info['reward_his'],
          '首日累计登录 days=1, 无领取记录')
    await call(s, 19101)
    check(s.last(19101)['days'] == 1, '当天重复查询不累加')

    rows = sorted(systems.activity._login_rows(), key=lambda r: r['day'])
    day1, last_row = rows[0], rows[-1]
    c0 = int(s.role.get('coin') or 0)
    await call(s, 19103, {'id': day1['id']})
    check(s.last(19103)['res'] == 1, '第 1 天奖励领取 res=1')
    check(int(s.role.get('coin') or 0) > c0, '第 1 天铜钱奖励入账')
    await call(s, 19103, {'id': day1['id']})
    check(s.last(19103)['res'] == 0, '重复领取拒绝')
    await call(s, 19103, {'id': last_row['id']})
    check(s.last(19103)['res'] == 0, f'天数不足拒绝 (day={last_row["day"]})')
    await call(s, 19101)
    check(any(h['id'] == day1['id'] for h in s.last(19101)['reward_his']),
          'R19101 reward_his 含已领 id')


async def test_weekend():
    print('[周末登录礼包] R31501 -> S31502')
    s = FakeSession()
    await call(s, 31501)
    info = s.last(31501)
    check(info['status'] == 1 and len(info['gift_list']) == 3,
          'R31501 status=1, 三个礼包(周六/日/一)')
    check(all(len(g['item_list']) == 2 for g in info['gift_list']), '每礼包 2 个奖励格子')
    claimable = next((g for g in info['gift_list'] if g['status'] == 1), None)
    if claimable:
        await call(s, 31502, {'id': claimable['id']})
        check(s.last(31502)['res'] == 1, f'今日礼包(id={claimable["id"]})领取 res=1')
        await call(s, 31502, {'id': claimable['id']})
        check(s.last(31502)['res'] == 0, '当日重复领取拒绝')
        await call(s, 31501)
        check(next(g for g in s.last(31501)['gift_list']
                   if g['id'] == claimable['id'])['status'] == 2, '领取后 status=2')
    else:
        await call(s, 31502, {'id': info['gift_list'][0]['id']})
        check(s.last(31502)['res'] == 0, '非当日礼包拒绝 res=0')


async def test_pjsets():
    print('[心愿寻宝] R30607 -> 选心愿 -> 免费抽 -> 60 抽保底心愿武将')
    s = FakeSession()
    await call(s, 30607)
    info = s.last(30607)
    check(info['term_id'] > 0 and info['end_time'] > int(time.time()), 'R30607 期数有效未结束')
    check(info['wish_show_list'], '心愿候选列表非空')
    check(info['left_free_times'] == 1 and info['remain_stage'] == 60,
          '初始免费次数=1, 保底计数 60')
    wish_bid = info['wish_show_list'][0]['base_id']
    check(hero_base(wish_bid) is not None, f'心愿候选 {wish_bid} 是真实武将')

    await call(s, 30608, {'base_id': wish_bid})
    check(s.last(30608)['res'] == 1, 'S30608 选心愿 res=1')
    await call(s, 30607)
    check(s.last(30607)['wish_item_bid'] == wish_bid, '心愿武将已保存')

    g0 = gold(s)
    await call(s, 30609, {'times': 1})
    r = s.last(30609)
    check(r['res'] == 1 and r['left_free_times'] == 0 and gold(s) == g0,
          '首次单抽用免费次数, 不扣元宝')

    add_item_to_role(s.role, PJ_ITEM, 70)  # 70 个点将令, 走道具抽
    for _ in range(60):
        await call(s, 30609, {'times': 1})
        if s.last(30609)['res'] != 1:
            break
    check(s.last(30609)['res'] == 1, '60 次道具抽全部成功')
    check(gold(s) == g0, '道具抽不扣元宝')
    check(bag_qty(s, PJ_ITEM) == 10, '消耗 60 个点将令, 剩 10')
    check(hero_count(s, wish_bid) >= 1, f'60 抽内必出心愿武将 {wish_bid} (官方 60 抽保底)')
    check(s.last(30609)['had_times'] >= 1, 'R30609 had_times 累计心愿获取次数')


async def test_charger():
    print('[决胜马庄] R30611 -> 免费抽 -> 阶段奖未达成拒绝')
    s = FakeSession()
    await call(s, 30611)
    info = s.last(30611)
    check(info['status'] == 1 and len(info['stage_list']) == 5
          and info['max_show_stage'] == 150, 'R30611 status=1, 5 档阶段奖, 上限 150')
    check(info['up_list'], '本期 UP 列表非空')
    check(info['left_free_times'] == 1, '初始免费次数=1')

    await call(s, 30612, {'times': 1})
    r = s.last(30612)
    check(r['res'] == 1 and r['cur_stage'] == 1 and r['left_free_times'] == 0,
          '免费单抽成功, cur_stage=1')
    await call(s, 30613, {'stage': 10})
    check(s.last(30613)['res'] == 0, '累计 1 抽领 10 抽档拒绝 res=0')

    add_item_to_role(s.role, 1000410, 10)  # 马庄令
    await call(s, 30612, {'times': 10})
    r = s.last(30612)
    check(r['res'] == 1 and r['cur_stage'] == 11, '道具十连成功, cur_stage=11')
    check(r['stage_list'][0]['status'] == 1, '10 抽档变为可领 status=1')
    await call(s, 30613, {'stage': 10})
    check(s.last(30613)['res'] == 1, '领取 10 抽阶段奖 res=1')
    check(s.last(30613)['stage_list'][0]['status'] == 2, '领取后 status=2')


async def test_demon_recruit():
    print('[魔将招募] R19305 -> 心愿库 -> 选魔将心愿 -> 30 抽保底出卡')
    s = FakeSession()
    await call(s, 19305)
    info = s.last(19305)
    check(info['status'] == 1 and info['unique_id'] > 0 and len(info['stage_list']) == 5,
          'R19305 status=1, unique_id 有效, 5 档阶段奖')

    await call(s, 19306)
    libs = s.last(19306)['wish_show_list']
    demon_lib = next((l for l in libs if l['lib_name'] == '魔将'), None)
    check(demon_lib is not None, '心愿库含「魔将」库')
    demon_bids = [i['base_id'] for i in demon_lib['items']]
    check(DEMON_LUBU in demon_bids, '魔将库含 魔·吕布(506020)')

    await call(s, 19307, {'wish_show_list': [{'lib_id': demon_lib['lib_id'],
                                              'base_id': DEMON_LUBU}]})
    check(s.last(19307)['res'] == 1, 'S19307 选魔·吕布为心愿 res=1')
    await call(s, 19306)
    dl = next(l for l in s.last(19306)['wish_show_list'] if l['lib_name'] == '魔将')
    check(next(i for i in dl['items'] if i['base_id'] == DEMON_LUBU)['is_wish'] == 1,
          '心愿标记 is_wish=1')

    add_item_to_role(s.role, JADE_ITEM, 40)  # 40 个天工原石
    s.sent.clear()
    for _ in range(30):
        await call(s, 19308, {'times': 1})
    r = s.last(19308)
    check(r['res'] == 1 and r['cur_stage'] == 30, '30 次单抽全部成功, cur_stage=30')
    check(hero_count(s, DEMON_LUBU) >= 1, '30 抽保底必出心愿魔将 魔·吕布')
    # 魔将可能随机提前出货(池子自带 ~5% 权重), 检查 30 次抽取的任一响应
    got_in_any = any(any(i['base_id'] == DEMON_LUBU for i in d.get('item_list', []))
                     for c, d in s.sent if c == 19308)
    check(got_in_any, '30 抽内有 R19308 item_list 含心愿魔将')
    await call(s, 19309, {'stage': 10})
    check(s.last(19309)['res'] == 1, '领 10 抽阶段奖 res=1')
    await call(s, 19309, {'stage': 10})
    check(s.last(19309)['res'] == 0, '重复领取拒绝')
    await call(s, 19310)
    check(s.last(19310)['first_red_status'] == 1, 'S19310 红点已读')


async def test_consume():
    print('[累计消费] 元宝抽累计 -> R19329 -> S19331 领奖')
    s = FakeSession()
    await call(s, 30607)
    await call(s, 30609, {'times': 1})  # 免费
    await call(s, 30609, {'times': 1})  # 无道具 -> 元宝 500
    check(s.last(30609)['res'] == 1, '无道具时走元宝抽')
    check(s.last(30609)['remain_gold_draw_num'] == 19, '每日元宝次数 20->19')
    check(s.last(19330)['total'] == 500, 'R19330 推送累计消费 500')

    await call(s, 19329)
    info = s.last(19329)
    check(info['status'] == 1 and info['total'] == 500, 'R19329 status=1 total=500')
    t1 = next(a for a in info['acc_list'] if a['task_id'] == 1)
    t6 = next(a for a in info['acc_list'] if a['task_id'] == 6)
    check(t1['status'] == 1 and t6['status'] == 0, '100 档可领, 10000 档未达成')
    g0 = gold(s)
    await call(s, 19331, {'task_id': 1})
    check(s.last(19331)['res'] == 1, '领取 100 档 res=1')
    check(gold(s) > g0, '100 档元宝返利入账')
    await call(s, 19331, {'task_id': 1})
    check(s.last(19331)['res'] == 0, '重复领取拒绝')
    await call(s, 19331, {'task_id': 6})
    check(s.last(19331)['res'] == 0, '未达成档位拒绝')


async def test_xs_fsn():
    print('[20305] 分享/召回空态')
    s = FakeSession()
    await call(s, 20305)
    check(s.last(20305)['is_open'] == 0, 'R20305 is_open=0 客户端隐藏入口')


async def main():
    import systems.activity  # noqa: F401  (供测试直查配置行)
    await test_activity_list()
    await test_up_level()
    await test_acc_login()
    await test_weekend()
    await test_pjsets()
    await test_charger()
    await test_demon_recruit()
    await test_consume()
    await test_xs_fsn()
    print('ALL PASS')


if __name__ == '__main__':
    asyncio.run(main())
