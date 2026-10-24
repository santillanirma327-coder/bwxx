# 福利模块自测: 签到(首签/重复拒签/次日可签/连签宝箱) -> 月卡每日领取 ->
#   在线奖励按档领取 -> 基金/特权/分享/礼包 冒烟
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_welfare.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

from proto.codec import Protocol

PROTO = Protocol()
OLD_DATE = '2000-01-01'  # 模拟「上次签到是很久以前」→ 次日可签


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1}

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


def bag_qty(s, base_id):
    return sum(i['quantity']
               for i in s.role.get('bag', {}).get('items') or []
               if i['base_id'] == base_id)


def gold(s):
    return int(s.role.get('gold') or 0)


def coin(s):
    return int(s.role.get('coin') or 0)


async def test_sign():
    print('[签到] 信息 -> 首签 -> 当日重复拒绝 -> 次日可签 -> 连签宝箱')
    s = FakeSession()

    await call(s, 30101)
    info = s.last(30101)
    check(info['is_sign'] == 0 and info['cont_days'] == 0 and info['acc_days'] == 0,
          'R30101 初始未签到, cont/acc 天数为 0')
    check(info['cont_cycle'] == 1 and info['acc_cycle'] == 1, '初始周期均为 1')

    await call(s, 30102)
    check(s.last(30102)['res'] == 1, 'R30102 首次签到 res=1')
    check(bag_qty(s, 1000050) == 100, '第 1 天奖励 进阶丹×100 已入包')
    info = s.last(30101)
    check(info['is_sign'] == 1 and info['acc_days'] == 1 and info['cont_days'] == 1,
          '签到后推送 R30101: is_sign=1, acc/cont=1')

    await call(s, 30102)
    check(s.last(30102)['res'] == 0, '当日重复签到 res=0 拒绝')
    check(bag_qty(s, 1000050) == 100, '重复签到未重复发奖')

    # 次日: 改存档日期模拟
    s.role['welfare']['sign']['last'] = OLD_DATE
    await call(s, 30101)
    check(s.last(30101)['is_sign'] == 0, '次日 R30101 is_sign=0 可签')
    await call(s, 30102)
    check(s.last(30102)['res'] == 1, '次日签到 res=1')
    check(bag_qty(s, 1000050) == 250, '第 2 天奖励 进阶丹×150 已入包 (共 250)')
    info = s.last(30101)
    check(info['acc_days'] == 2 and info['cont_days'] == 2, 'acc/cont 推进到 2')

    # 第三天签到后连签到 3, 可领连签宝箱 (sign_type 101 day=3)
    s.role['welfare']['sign']['last'] = OLD_DATE
    g0 = gold(s)
    await call(s, 30102)
    check(s.last(30101)['cont_days'] == 3, '连签第 3 天')
    check(gold(s) - g0 == 200, '第 3 天签到奖励 元宝×200')
    check(s.last(30101)['is_cont_award'] == 0, '3 天宝箱可领 (is_cont_award=0)')

    c0 = coin(s)
    await call(s, 30103)
    check(s.last(30103)['res'] == 1, 'S30103 连签宝箱领取 res=1')
    check(coin(s) - c0 == 500000, '宝箱奖励 铜钱×500000 (welfare_data[1] 101001)')
    check(s.last(30101)['is_cont_award'] == 1, '领取后 is_cont_award=1')
    await call(s, 30103)
    check(s.last(30103)['res'] == 0, '连签宝箱重复领取拒绝')

    # 充值加签: 复活服无充值, 恒拒绝
    await call(s, 30104)
    check(s.last(30104)['res'] == 0, 'S30104 充值加签拒绝 (复活服无充值)')


async def test_month_card():
    print('[月卡] 列表视为已激活 -> 每日领取 -> 次日再领')
    s = FakeSession()

    await call(s, 30105)
    cards = s.last(30105)['card_list']
    check(len(cards) == 2, 'R30105 两档月卡 (103001/103002)')
    check(all(c['buy_times'] > 0 and c['expire'] > int(time.time())
              for c in cards), '复活服月卡均视为已激活 (buy_times>0, expire=未来)')
    check(all(c['is_award'] == 0 for c in cards), '每日奖励均未领取')

    g0 = gold(s)
    await call(s, 30107, {'card_id': 103001})
    check(s.last(30107)['res'] == 1, 'S30107 月卡 103001 领取 res=1')
    check(gold(s) - g0 == 120, '每日奖励 元宝×120 (welfare_data[2] days_award)')
    attrs = s.last(12001)['attrs']
    check(any(a['key'] == -3 and a['val'] == gold(s) for a in attrs),
          'R12001 推送元宝属性')

    await call(s, 30107, {'card_id': 103001})
    check(s.last(30107)['res'] == 0, '当日重复领取拒绝')

    g0 = gold(s)
    await call(s, 30107, {'card_id': 103002})
    check(s.last(30107)['res'] == 1 and gold(s) - g0 == 200,
          '至尊月卡 103002 领取 元宝×200')

    # 次日再领
    for c in s.role['welfare']['month_card'].values():
        c['last'] = OLD_DATE
    await call(s, 30105)
    check(all(c['is_award'] == 0 for c in s.last(30105)['card_list']),
          '次日 R30105 is_award 归零')
    g0 = gold(s)
    await call(s, 30107, {'card_id': 103001})
    check(s.last(30107)['res'] == 1 and gold(s) - g0 == 120, '次日月卡可再领')

    await call(s, 30107, {'card_id': 999999})
    check(s.last(30107)['res'] == 0, '不存在的月卡拒绝')


async def test_online_gift():
    print('[在线奖励] 信息 -> 时长不足拒绝 -> 按档顺序领取')
    s = FakeSession()

    await call(s, 30110)
    info = s.last(30110)
    check(info['ol_gift_id'] == 100001 and info['reward_id_list'] == [],
          'R30110 初始指向第 1 档, 已领列表为空')
    check(info['login_time'] > 0, 'login_time 已记录')

    await call(s, 30111, {'ol_gift_id': 100001})
    check(s.last(30111)['res'] == 0, '在线不足 60s 领取拒绝')

    # 模拟在线 61s: 第 1 档 (累计 60s) 可领
    s.role['welfare']['ol']['login_time'] = int(time.time()) - 61
    g0 = gold(s)
    await call(s, 30111, {'ol_gift_id': 100001})
    check(s.last(30111)['res'] == 1, '第 1 档领取 res=1')
    check(gold(s) - g0 == 50, '第 1 档奖励 元宝×50 (伪道具 base_id=2 → 钱包)')
    await call(s, 30111, {'ol_gift_id': 100001})
    check(s.last(30111)['res'] == 0, '同档重复领取拒绝')

    # 跳档拒绝: 第 2 档未领, 直接领第 3 档
    s.role['welfare']['ol']['login_time'] = int(time.time()) - 400
    await call(s, 30111, {'ol_gift_id': 100003})
    check(s.last(30111)['res'] == 0, '跳档领取拒绝 (需按顺序)')

    c0 = coin(s)
    await call(s, 30111, {'ol_gift_id': 100002})
    check(s.last(30111)['res'] == 1 and coin(s) - c0 == 50000,
          '第 2 档 (累计 120s) 领取 铜钱×50000')
    h0 = int(s.role.get('hero_exp') or 0)
    await call(s, 30111, {'ol_gift_id': 100003})
    check(s.last(30111)['res'] == 1 and int(s.role.get('hero_exp') or 0) - h0 == 50000,
          '第 3 档 (累计 180s) 领取 武将经验×50000')

    await call(s, 30110)
    info = s.last(30110)
    check(info['ol_gift_id'] == 100004, 'R30110 指向下一未领档 100004')
    check([r['id'] for r in info['reward_id_list']] == [100001, 100002, 100003],
          '已领列表含 3 档')

    await call(s, 30111, {'ol_gift_id': 100004})
    check(s.last(30111)['res'] == 0, '第 4 档需累计 420s, 400s 不足拒绝')
    s.role['welfare']['ol']['login_time'] = int(time.time()) - 500
    await call(s, 30111, {'ol_gift_id': 100004})
    check(s.last(30111)['res'] == 1, '在线 500s 后第 4 档可领')


async def test_fund():
    print('[成长基金] 视为已购买 -> 达级领取 -> 重复拒绝')
    s = FakeSession()  # lev=50

    await call(s, 30112)
    data = s.last(30112)
    check(data['grade'] == 1 and len(data['fund_list']) == 6,
          'R30112 第 1 档基金 6 个档位')
    check(all(f['is_reach'] == 1 and f['is_reward'] == 0 for f in data['fund_list']),
          'lev=50 全部达级未领')

    g0 = gold(s)
    await call(s, 30114, {'fund_id': 1})
    r = s.last(30114)
    check(r['res'] == 1 and r['reward_all'] == 0, 'S30114 fund 1 领取 res=1')
    check(gold(s) - g0 == 300, '基金奖励 元宝×300')
    await call(s, 30114, {'fund_id': 1})
    check(s.last(30114)['res'] == 0, '重复领取拒绝')
    await call(s, 30114, {'fund_id': 7})
    check(s.last(30114)['res'] == 0, '非当前档基金 (type 2) 拒绝')

    # 领完当前档 → reward_all=1 且自动进下一档
    for fid in (2, 3, 4, 5, 6):
        await call(s, 30114, {'fund_id': fid})
    r = s.last(30114)
    check(r['res'] == 1 and r['reward_all'] == 1, '全部领完 reward_all=1')
    await call(s, 30112)
    check(s.last(30112)['grade'] == 2, '自动进入第 2 档基金')


async def test_gift_packs():
    print('[礼包] 30108 每日免费 -> 30116/30117 成长礼包(旧) -> 30118/30119 成长礼包(新)')
    s = FakeSession()

    await call(s, 30108)
    check(s.last(30108)['is_reward'] == 0, 'R30108 每日免费礼包未领')
    g0 = gold(s)
    await call(s, 30115)
    check(s.last(30115)['res'] == 1, 'S30115 每日免费礼包领取 res=1')
    check(gold(s) - g0 == 20, '发 1 元档礼包奖励 元宝×20')
    await call(s, 30115)
    check(s.last(30115)['res'] == 0, '当日重复领取拒绝')
    await call(s, 30108)
    check(s.last(30108)['is_reward'] == 1, 'R30108 is_reward=1')

    await call(s, 30116)
    check(s.last(30116)['end_time'] > int(time.time()), 'R30116 活动开放中')
    await call(s, 30117, {'gift_id': 0})
    check(s.last(30117)['res'] == 1, '成长礼包(旧) 免费礼包 gift_id=0 领取 res=1')
    check(coin(s) >= 200000, '免费礼包奖励到账 (铜钱×200000)')
    await call(s, 30117, {'gift_id': 0})
    check(s.last(30117)['res'] == 0, '免费礼包重复领取拒绝')
    await call(s, 30117, {'gift_id': 91})
    check(s.last(30117)['res'] == 0, '付费礼包走充值线, 30117 拒绝')

    await call(s, 30118)
    check(s.last(30118)['gift_list'] == [], 'R30118 初始已购列表为空')
    c0 = coin(s)
    await call(s, 30119, {'gift_id': 999800})
    check(s.last(30119)['res'] == 1, '成长礼包(新) 免费档 999800 领取 res=1')
    check(coin(s) - c0 >= 200000, '999800 奖励到账')
    await call(s, 30119, {'gift_id': 999800})
    check(s.last(30119)['res'] == 0, '免费档重复购买拒绝')

    s.role['gold'] = 1000
    g0 = gold(s)
    await call(s, 30119, {'gift_id': 999999})
    check(s.last(30119)['res'] == 1 and g0 - gold(s) == 600,
          '付费档 999999 扣元宝 600 (原价 6 元 × 100), 免充值门槛')
    s.role['gold'] = 0
    await call(s, 30119, {'gift_id': 999998})
    check(s.last(30119)['res'] == 0 and '元宝不足' in s.last(30119)['msg'],
          '元宝不足拒绝购买, 提示明确')


async def test_privilege_and_share():
    print('[特权/分享] 31001/31002 特权 -> 31006 分享流程')
    s = FakeSession()

    await call(s, 31001)
    check(s.last(31001)['privilege_list'] == [], 'R31001 初始无特权')
    await call(s, 31002, {'gift_id': 72})
    r = s.last(31002)
    check(r['res'] == 1 and r['expire_date'] > int(time.time()),
          '免费特权 72 (快速战斗) 直接激活 30 天')
    await call(s, 31001)
    check(any(p['gift_id'] == 72 for p in s.last(31001)['privilege_list']),
          'R31001 含已购特权 72')

    await call(s, 31002, {'gift_id': 101})
    check(s.last(31002)['res'] == 0, '元宝不足时特权 101 (官服 980 元宝 = 新服 9800) 拒绝')
    s.role['gold'] = 20000
    await call(s, 31002, {'gift_id': 101})
    r = s.last(31002)
    check(r['res'] == 1 and gold(s) == 10200, '特权 101 扣 9800 元宝激活 (官服 980 × 10)')
    check(r['expire_date'] == 2147483647, 'day=0 特权为永久 (int32 上限)')

    await call(s, 31006, {'type': 1})
    check(s.last(31006)['status'] == 0, '分享初始 status=0')
    await call(s, 31006, {'type': 3})
    check(s.last(31006)['res'] == 0, '未分享时领取拒绝')
    g0 = gold(s)
    await call(s, 31006, {'type': 2})
    check(s.last(31006)['status'] == 1, '分享上报后 status=1')
    await call(s, 31006, {'type': 3})
    check(s.last(31006)['res'] == 1 and gold(s) - g0 == 100,
          '领取分享奖励 元宝×100, status=2')
    await call(s, 31006, {'type': 3})
    check(s.last(31006)['res'] == 0, '分享奖励重复领取拒绝')


async def main():
    for cmd in (30101, 30102, 30103, 30104, 30105, 30107, 30108, 30110, 30111,
                30112, 30114, 30115, 30116, 30117, 30118, 30119,
                31001, 31002, 31006):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 19 个处理器全部注册')
    await test_sign()
    await test_month_card()
    await test_online_gift()
    await test_fund()
    await test_gift_packs()
    await test_privilege_and_share()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
