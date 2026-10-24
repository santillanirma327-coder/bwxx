# VIP/充值/基金 模块自测: VIP 页 -> VIP 任务/礼包/激活 -> 首充/超值礼包 -> 限时礼包
#   -> 限时首充活动 -> 特惠页 -> 基金领取
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_recharge.py
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

from gamedata import gd
from proto.codec import Protocol

proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
                     'gold': 999999, 'coin': 999999}

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 每条响应必须能通过 recv 表严格编码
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


def bag_count(s, base_id):
    return sum(it['quantity'] for it in s.role.get('bag', {}).get('items', [])
               if it['base_id'] == base_id)


async def test_vip_page():
    print('[VIP] 12401 VIP 页数据')
    s = FakeSession()
    await call(s, 12401)
    data = s.last(12401)
    check(data is not None, 'R12401 已回')
    check(data['vip_lv'] == 10, '复活服 VIP 默认满级 10')
    lv_cfg = gd.table('vip_data')['1']['10']
    expect_ids = [int(x) for x in lv_cfg['task_list'].split(',')]
    got_ids = [t['task_id'] for t in data['task_list']]
    check(got_ids == expect_ids, 'task_list 覆盖当前等级全部未领任务')
    check(all(t['status'] == 1 for t in data['task_list']), '复活服任务全部可领取 (status=1)')
    tasks = gd.table('vip_data')['3']
    for t in data['task_list']:
        check(t['progress'] == int(tasks[str(t['task_id'])]['client_value']),
              f'任务 {t["task_id"]} 进度拉满')
    check(data['buy_list'] == [], '未购 VIP 礼包时 buy_list 为空')


async def test_vip_task_claim():
    print('[VIP] 12403 任务领奖 / 12405 激活')
    s = FakeSession()
    await call(s, 12401)
    tid = s.last(12401)['task_list'][0]['task_id']
    award = gd.table('vip_data')['3'][str(tid)]['award']['0']
    gold0 = s.role['gold']
    await call(s, 12403, {'task_id': tid})
    r = s.last(12403)
    check(r['res'] == 1 and r['task_id'] == tid, '领取成功 res=1')
    check(s.role['gold'] == gold0 + int(award['num']), f'元宝到账 +{award["num"]}')
    check(s.last(17021) is not None, 'R17021 获得提示已推')
    check(s.last(12001) is not None, 'R12001 属性已推')
    await call(s, 12403, {'task_id': tid})
    check(s.last(12403)['res'] == 0, '重复领取被拒')
    await call(s, 12401)
    check(all(t['task_id'] != tid for t in s.last(12401)['task_list']),
          '已领任务不再下发 (客户端计为已完成)')
    # 激活: 必须逐级
    await call(s, 12405, {'vip_lev': 12})
    check(s.last(12405)['res'] == 0, '跳级激活被拒')
    await call(s, 12405, {'vip_lev': 11})
    r = s.last(12405)
    check(r['res'] == 1 and r['vip_lev'] == 11, '免费激活 VIP11')
    check(s.role['vip_lev'] == 11, '存档 vip_lev 已更新')
    await call(s, 12401)
    check(s.last(12401)['vip_lv'] == 11, 'VIP 页刷新为 11')


async def test_vip_gift_free():
    print('[VIP] 12404 VIP 礼包元宝购买 (RMB 面值 × 100)')
    s = FakeSession()
    coin0, hexp0 = s.role['coin'], s.role.get('hero_exp', 0)
    gold0 = s.role['gold']
    await call(s, 12404, {'gift_id': 1})
    r = s.last(12404)
    check(r['res'] == 1 and r['gift_id'] == 1, 'VIP1 礼包元宝购买成功')
    loss_num = int(gd.table('vip_data')['4']['1']['loss']['0']['num'])
    gold_cost = loss_num * 10
    check(s.role['gold'] == gold0 - gold_cost,
          f'扣元宝 {gold_cost} (官服价 {loss_num} × 10, 人民币价不变)')
    check(s.role['coin'] == coin0 + 200000, '铜钱(伪道具4) +200000 进钱包')
    check(s.role.get('hero_exp', 0) == hexp0 + 100000, '武将经验(伪道具13) +100000 进钱包')
    check(bag_count(s, 1000100) == 2, '幸运藏宝图(1000100) ×2 进背包')
    await call(s, 12404, {'gift_id': 1})
    check(s.last(12404)['res'] == 0, '重复购买被拒')
    # 元宝不足拒绝
    s2 = FakeSession()
    s2.role['gold'] = gold_cost - 1
    await call(s2, 12404, {'gift_id': 1})
    check(s2.last(12404)['res'] == 0 and '元宝不足' in s2.last(12404)['msg'],
          '元宝不足拒绝购买, 提示明确')
    await call(s, 12401)
    check(any(g['gift_id'] == 1 for g in s.last(12401)['buy_list']),
          '已购 gift_id 进 R12401 buy_list')


async def test_first_charge():
    print('[充值] 12406 / 12301 / 12302 首充与超值礼包')
    s = FakeSession()
    await call(s, 12406)
    gifts = s.last(12406)['reward_list']
    products = gd.table('charge_data')['product']
    check(len(gifts) > 0, 'R12406 充值礼包全部标记可领')
    check(all(int(products[str(g['id'])]['gift']) > 0 for g in gifts),
          '标记的 id 均为有赠送元宝的充值商品')

    await call(s, 12301)
    data = s.last(12301)
    check(data['reward_his'] == [] and data['is_reward_dfc'] == 0, '初始首充状态为空/未领')

    # 超值 6 元系列 (type1: award_id 1,2,3) 按顺序元宝购买 (6 元 = 600 元宝)
    gold0 = s.role['gold']
    await call(s, 12302, {'type': 1, 'reward_id': 2})
    check(s.last(12302)['res'] == 0, '跳档领取被拒 (须先领第 1 档)')
    await call(s, 12302, {'type': 1, 'reward_id': 1})
    r = s.last(12302)
    check(r['res'] == 1 and r['reward_id'] == 1, '首充第 1 档领取成功')
    check(s.role['gold'] == gold0 - 600, '扣元宝 600 (6 元 × 100)')
    check(bag_count(s, 205010) == 50, '赵云碎片(205010) ×50 进背包')
    check(bag_count(s, 1000080) == 1, '百年杜康(1000080) ×1 进背包')
    await call(s, 12302, {'type': 1, 'reward_id': 1})
    check(s.last(12302)['res'] == 0, '重复领取被拒')
    await call(s, 12302, {'type': 1, 'reward_id': 2})
    check(s.last(12302)['res'] == 1, '第 2 档顺序领取成功')
    check(s.role['gold'] == gold0 - 600 - 600, '第 2 档同在 6 元组 (又扢 600)')
    await call(s, 12301)
    his = [h['reward_id'] for h in s.last(12301)['reward_his']]
    check(his == [1, 2], 'reward_his 记录已领档位')

    # 元宝不足拒绝 (先领档 4 前置: 直接构造 reward_his)
    s.role['recharge']['reward_his'] = [1, 2, 3]
    s.role['gold'] = 5000
    await call(s, 12302, {'type': 2, 'reward_id': 4})
    r = s.last(12302)
    check(r['res'] == 0 and '元宝不足' in r['msg'], '元宝不足拒绝购买, 提示明确')
    check(4 not in s.role['recharge']['reward_his'], '拒绝后不计入已领档位')
    check(s.role['gold'] == 5000, '拒绝后元宝不变')

    # 每日首充 (type3: award_id 7)
    await call(s, 12302, {'type': 3, 'reward_id': 7})
    check(s.last(12302)['res'] == 1, '每日首充免费领取成功')
    await call(s, 12302, {'type': 3, 'reward_id': 7})
    check(s.last(12302)['res'] == 0, '当日重复领取被拒')
    await call(s, 12301)
    check(s.last(12301)['is_reward_dfc'] == 1, 'is_reward_dfc 置为已领')


async def test_limit_gift():
    print('[充值] 12310 / 12311 限时礼包')
    s = FakeSession()
    await call(s, 12310)
    data = s.last(12310)
    check(data['is_show'] == 1 and data['status'] == 2, '限时礼包开放且可领取 (status=act)')
    check(len(data['list']) > 0 and data['end_time'] > 0, '奖励列表与倒计时有效')
    gold0, coin0 = s.role['gold'], s.role['coin']
    await call(s, 12311)
    check(s.last(12311)['res'] == 1, '元宝购买成功 (30 元 = 3000 元宝)')
    cfg = gd.table('charge_time_limit_gift_data')['1']['1']
    check(s.role['gold'] == gold0 - 3000 + 300 and s.role['coin'] == coin0 + 2000000,
          '扣 3000 元宝 + 第 1 档奖励(元宝300/铜钱200万)到账')
    await call(s, 12310)
    check(s.last(12310)['record_id'] != data['record_id'], '领取后切换到下一档礼包')

    await call(s, 12390)
    check(s.last(12390)['stat_list'] == [], 'R12390 次数统计回空表可编码')

    await call(s, 19328)
    sp = s.last(19328)
    check(sp['stutas'] == 1 and sp['end_time'] > 0, '特惠活动开放')
    check(len(sp['show_list']) > 0 and sp['show_list'][0]['items'], '特惠礼包展示列表有效')
    check(any(g['buy_num'] == 1 for g in sp['show_list']), '已领礼包限购数已扣')


async def test_first_charge_act():
    print('[充值] 19420 / 19421 限时首充活动')
    s = FakeSession()
    await call(s, 19420, {'activity_id': 5501})
    data = s.last(19420)
    check(data['status'] == 1, '活动 status=1 (否则客户端删入口)')
    check(len(data['list']) == 2, '两组充值档位 (6元/100元)')
    check(data['list'][0]['need_charge'] == 6 and data['list'][1]['need_charge'] == 100,
          '档位金额与 charge_first_acc_data 一致')
    ids = [r['reward_id'] for g in data['list'] for r in g['reward_list']]
    check(ids == [1, 2, 3, 4, 5, 6], '奖励档位 1-6 全量下发')
    check(all(r['status'] == 2 for g in data['list'] for r in g['reward_list']),
          '复活服全部档位可领 (status=2)')

    await call(s, 19421, {'type': 2, 'id': 4})
    r = s.last(19421)
    check(r['res'] == 1 and r['type'] == 2 and r['id'] == 4, '100 元组第 1 档领取成功')
    check(bag_count(s, 5011010) == 1, '档位奖励(5011010)进背包')
    await call(s, 19421, {'type': 2, 'id': 4})
    check(s.last(19421)['res'] == 0, '重复领取被拒')
    await call(s, 19420, {'activity_id': 5501})
    st = {r['reward_id']: r['status'] for g in s.last(19420)['list'] for r in g['reward_list']}
    check(st[4] == 3 and st[1] == 2, '已领档位 status=3, 未领保持 2')
    # 与 12301 共用 reward_his
    await call(s, 12301)
    check(4 in [h['reward_id'] for h in s.last(12301)['reward_his']],
          '19421 领取记录同步进 R12301 reward_his')


async def test_fund():
    print('[基金] 12303 / 12304 充值基金')
    s = FakeSession()
    await call(s, 12303)
    data = s.last(12303)
    check(data['status'] == 2, '基金活动常驻 (status=2)')
    fids = sorted(f['id'] for f in data['fund_list'])
    check(fids == [81, 82], '128/328 两档基金直接激活')
    check(all(f['fund_status'] == 1 and f['day'] == 30 for f in data['fund_list']),
          '基金已激活且天数拉满, 所有档位可领')
    check(any(c['id'] == 103002 for c in data['card_list']), '基金卡标记已购')

    gold0 = s.role['gold']
    await call(s, 12304, {'reward_id': 1})
    r = s.last(12304)
    check(r['res'] == 1 and r['reward_id'] == 1, '基金 day1 档位领取成功')
    check(s.role['gold'] == gold0 + 400, '基金奖励 元宝(伪道具2)×400 到账')
    await call(s, 12304, {'reward_id': 1})
    check(s.last(12304)['res'] == 0, '重复领取被拒')
    await call(s, 12304, {'reward_id': 31})  # fund 82 的 day1
    check(s.last(12304)['res'] == 1, '另一档基金也可领')
    await call(s, 12303)
    f81 = next(f for f in s.last(12303)['fund_list'] if f['id'] == 81)
    check(any(h['reward_id'] == 1 for h in f81['reward_his']), '领取记录回显在 fund_list')


async def main():
    for cmd in (12401, 12403, 12404, 12405, 12406, 12301, 12302, 12303, 12304,
                12310, 12311, 12390, 19328, 19420, 19421):
        assert cmd in systems.HANDLERS, f'协议未注册: {cmd}'
    print('协议注册齐全:', 15, '条')
    await test_vip_page()
    await test_vip_task_claim()
    await test_vip_gift_free()
    await test_first_charge()
    await test_limit_gift()
    await test_first_charge_act()
    await test_fund()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
