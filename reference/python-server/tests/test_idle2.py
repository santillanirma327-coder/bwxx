# idle2 模块自测: 游历派遣(30201~30205) / 赋税征收(30701/30702) / 寻宝(30601~30604)
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_idle2.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

from proto.codec import Protocol

PROTO = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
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


def bag_qty(s, base_id):
    return sum(i['quantity']
               for i in (s.role.get('bag') or {}).get('items') or []
               if i['base_id'] == base_id)


def gold(s):
    return int(s.role.get('gold') or 0)


def coin(s):
    return int(s.role.get('coin') or 0)


async def test_travel():
    print('[游历派遣] 列表 -> 派遣 -> 倒计时 -> 收获 -> 刷新 -> 一键收获')
    s = FakeSession()
    s.role['travel'] = 22000  # 游历值上限 (TravelConst.MAX_TRAVEL_VALUE)

    await call(s, 30201)
    info = s.last(30201)
    check(len(info['event_list']) == 4, 'R30201 初始 4 个游历事件')
    check(all(e['finish_time'] == 0 for e in info['event_list']),
          '初始事件均未派遣 (finish_time=0)')
    check(all(len(e['cond_list']) >= 1 and len(e['item_list']) >= 1
              for e in info['event_list']), '每个事件有条件与奖励')
    check(info['left_ref_times'] == 2 and info['is_activity_open'] == 0,
          '每日 2 次免费刷新, 活动关闭(全价)')
    check(info['exe_id_list'] == [], '初始无游历中的武将')

    # 派遣: 武将数必须等于 rare.number (travel_data[1])
    from systems.idle2 import _travel_rare
    ev = info['event_list'][0]
    number = int(_travel_rare()[str(
        next(e for e in s.role['idle2']['travel']['events']
             if e['id'] == ev['id'])['rare_id'])].get('number') or 1)
    await call(s, 30202, {'id': ev['id'], 'hero_id_list': [{'id': 1}]})
    check(s.last(30202)['res'] == (1 if number == 1 else 0),
          '武将数不符时拒绝派遣' if number != 1 else '武将数恰好时接受派遣')

    from systems.hero import ensure_heroes
    heroes = ensure_heroes(s.role)
    hero_ids = [h['id'] for h in heroes[:number]]
    t0 = int(time.time())
    await call(s, 30202, {'id': ev['id'],
                          'hero_id_list': [{'id': h} for h in hero_ids]})
    r = s.last(30202)
    check(r['res'] == 1 and r['id'] == ev['id'], '派遣成功 res=1')
    check(r['finish_time'] > t0, 'finish_time 为未来时间戳 (倒计时)')
    check(int(s.role['travel']) == 22000 - 2000, '派遣扣游历值 travel_value=2000')
    check(len(r['hero_id_list']) == number, 'R30202 回显派遣武将')

    await call(s, 30201)
    info = s.last(30201)
    check([h['id'] for h in info['exe_id_list']] == sorted(hero_ids),
          'R30201 exe_id_list 为游历中的武将 id')

    # 重复派遣 / 武将占用 拒绝
    await call(s, 30202, {'id': ev['id'],
                          'hero_id_list': [{'id': h} for h in hero_ids]})
    check(s.last(30202)['res'] == 0, '重复派遣拒绝')

    # 未完成时收获拒绝
    await call(s, 30203, {'id': ev['id']})
    check(s.last(30203)['res'] == 0, '倒计时未结束收获拒绝')

    # 拨快时间 -> 收获
    for e in s.role['idle2']['travel']['events']:
        if e['id'] == ev['id']:
            e['finish_time'] = int(time.time()) - 1
    coin0, exp0 = coin(s), int(s.role.get('hero_exp') or 0)
    await call(s, 30203, {'id': ev['id']})
    check(s.last(30203)['res'] == 1, 'R30203 收获成功')
    check(coin(s) > coin0 and int(s.role.get('hero_exp') or 0) > exp0,
          '收获发铜钱+武将经验')
    await call(s, 30201)
    info = s.last(30201)
    check(all(e['id'] != ev['id'] for e in info['event_list']),
          '已收获事件移出列表并补新事件')
    check(len(info['event_list']) == 4, '收获后列表补足 4 个')

    # 一键收获: 先派遣一个并拨快
    ev2 = info['event_list'][0]
    n2 = next(e for e in s.role['idle2']['travel']['events']
              if e['id'] == ev2['id'])
    num2 = int(_travel_rare()[str(n2['rare_id'])].get('number') or 1)
    free_heroes = [h['id'] for h in heroes if h['id'] not in [
        x['id'] for x in info['exe_id_list']]]
    await call(s, 30202, {'id': ev2['id'],
                          'hero_id_list': [{'id': h} for h in free_heroes[:num2]]})
    check(s.last(30202)['res'] == 1, '派遣第二个事件')
    n2['finish_time'] = int(time.time()) - 1
    await call(s, 30205)
    r = s.last(30205)
    check(r['res'] == 1 and r['finish_list'] == [{'id': ev2['id']}],
          'S30205 一键收获返回 finish_list')

    # 刷新: 免费 2 次 -> 之后扣元宝 30
    await call(s, 30204)
    r = s.last(30204)
    check(r['res'] == 1 and r['left_ref_times'] == 1, '第一次免费刷新')
    check(all('accept_time' in e for e in r['event_list']),
          'R30204 event_list 带 accept_time 字段')
    await call(s, 30204)
    check(s.last(30204)['left_ref_times'] == 0, '第二次免费刷新后次数归零')
    g0 = gold(s)
    await call(s, 30204)
    check(s.last(30204)['res'] == 1 and gold(s) == g0 - 30,
          '免费次数用完后刷新扣 30 元宝')

    # 不存在的事件: msg 特判 (客户端静默)
    await call(s, 30203, {'id': 999})
    check(s.last(30203)['msg'] == '事件不存在', '不存在事件返回「事件不存在」')


async def test_tax():
    print('[赋税征收] 信息 -> 免费征收 -> 元宝强征 -> 次数耗尽')
    s = FakeSession()

    await call(s, 30701)
    info = s.last(30701)
    check([t['type'] for t in info['tax_list']] == [1, 2, 3],
          'R30701 三个征收类型')
    check(all(t['left_times'] == 1 for t in info['tax_list']),
          '每时段各 1 次 (tax_data[1].add_times)')
    check(info['left_refresh_time'] > int(time.time()),
          'left_refresh_time 为未来刷新时间戳 (0/9/19 点)')

    c0 = coin(s)
    await call(s, 30702, {'type': 1})
    r = s.last(30702)
    check(r['res'] == 1 and r['left_times'] == 0, '免费征收成功, 次数归零')
    check(coin(s) - c0 == 43800, '50 级免费征收得铜钱 43800 (tax_data[2])')

    await call(s, 30702, {'type': 1})
    check(s.last(30702)['res'] == 0, '次数耗尽拒绝')

    g0, c0 = gold(s), coin(s)
    await call(s, 30702, {'type': 2})
    r = s.last(30702)
    check(r['res'] == 1 and gold(s) == g0 - 20, '元宝强征 type2 扣 20 元宝')
    check(coin(s) - c0 == 87600, '50 级 type2 得铜钱 87600')

    g0, c0 = gold(s), coin(s)
    await call(s, 30702, {'type': 3})
    check(s.last(30702)['res'] == 1 and gold(s) == g0 - 50, 'type3 扣 50 元宝')
    check(coin(s) - c0 == 219000, '50 级 type3 得铜钱 219000')

    # 元宝不足拒绝
    s.role['gold'] = 0
    s.role['idle2']['tax']['period'] = 0  # 伪造新周期重置次数
    await call(s, 30702, {'type': 3})
    check(s.last(30702)['res'] == 0, '元宝不足时强征拒绝')
    s.role['gold'] = 99999

    await call(s, 30701)
    check(s.last(30701)['tax_list'][2]['left_times'] == 1,
          '周期重置后次数恢复 (S30701 重拉)')


async def test_xunb():
    print('[寻宝] 信息 -> 单抽/连抽出货进背包 -> 幸运值领奖 -> 刷新转盘')
    s = FakeSession()

    await call(s, 30601)
    info = s.last(30601)
    check(info['luck_val'] == 0 and info['advance_luck_val'] == 0,
          '初始幸运值均为 0')
    check(len(info['treasure_list']) == 2
          and all(len(t['item_list']) == 8 for t in info['treasure_list']),
          '两个转盘各 8 格')
    check(all(i['is_reward'] == 1 for t in info['treasure_list']
              for i in t['item_list']), '初始 8 格全部可抽 (is_reward=1)')
    check(info['left_luck_time'] == 0 and info['left_advance_time'] == 0,
          '初始免费刷新可用 (时间戳=0)')

    # 藏宝图不足拒绝
    await call(s, 30602, {'type': 1, 'num_type': 1})
    check(s.last(30602)['res'] == 0, '无幸运藏宝图时单抽拒绝')

    from systems.bag import add_item_to_role
    add_item_to_role(s.role, 1000100, 30, 1)  # 幸运藏宝图
    add_item_to_role(s.role, 1000090, 15, 1)  # 高级藏宝图

    # 单抽
    await call(s, 30602, {'type': 1, 'num_type': 1})
    r = s.last(30602)
    check(r['res'] == 1 and len(r['item_list']) == 1, '单抽成功出 1 个')
    check(1 <= r['item_list'][0]['box_index'] <= 8, 'box_index 在 1~8')
    check(r['stop_base_id'] == r['item_list'][-1]['box_index'],
          'stop_base_id = 最后抽中的 box_index')
    check(r['luck'] == 10 and info is not None, '单抽 +10 幸运值')
    check(bag_qty(s, 1000100) == 29, '单抽扣 1 张幸运藏宝图')
    check(int(s.role.get('explore') or 0) == 10, '单抽 +10 寻宝积分 explore')

    # 连抽 15 次 (普通 times=15, 扣 12 张)
    await call(s, 30602, {'type': 1, 'num_type': 2})
    r = s.last(30602)
    check(r['res'] == 1 and len(r['item_list']) == 15, '连抽 15 次出 15 个')
    check(r['luck'] == 160, '幸运值累计 10+150=160')
    check(bag_qty(s, 1000100) == 17, '连抽扣 12 张幸运藏宝图')

    # 出货进背包/钱包: 抽到的每个 base_id 都有对应入账
    got0 = bag_qty(s, 1000050)
    await call(s, 30602, {'type': 2, 'num_type': 1})
    r = s.last(30602)
    check(r['res'] == 1, '高级寻宝单抽成功')
    check(int(s.role['idle2']['xunb']['adv_luck']) == 10, '高级寻宝累 advance_luck_val')
    entry = r['item_list'][0]
    from systems.bag import RES_ID_LABEL
    if entry['base_id'] in RES_ID_LABEL:
        check(int(s.role.get(RES_ID_LABEL[entry['base_id']]) or 0) > 0,
              '抽中资源进钱包')
    else:
        check(bag_qty(s, entry['base_id']) >= 1, '抽中道具进背包')

    # 幸运值领奖: 档位 1 (type1, 100 点)
    s.role['idle2']['xunb']['luck'] = 160
    await call(s, 30603, {'luck_id': 1})
    r = s.last(30603)
    check(r['res'] == 1 and r['luck'] == 160
          and {'luck_id': 1} in r['luck_list'], '领取幸运档位 1 (演武令x2)')
    check(bag_qty(s, 1000110) >= 2, '档位奖励演武令进背包')
    await call(s, 30603, {'luck_id': 1})
    check(s.last(30603)['res'] == 0, '重复领取拒绝')
    await call(s, 30603, {'luck_id': 3})  # 500 点档, 当前 160
    check(s.last(30603)['res'] == 0, '幸运值不足的档位拒绝')

    # 领最高档 (id=5, 1000 点): 幸运值清零, 该类型档位重置
    s.role['idle2']['xunb']['luck'] = 1000
    await call(s, 30603, {'luck_id': 5})
    r = s.last(30603)
    check(r['res'] == 1 and r['luck'] == 0, '领 1000 点幸运大礼包后幸运值清零')
    check(all(x['luck_id'] not in (1, 2, 3, 4, 5) for x in r['luck_list']),
          '清零后 type1 档位全部重置可再领')
    check(bag_qty(s, 2000006) >= 1, '幸运寻宝礼包进背包')

    # 刷新转盘: 首次免费 -> 之后 30 元宝
    await call(s, 30604, {'type': 1})
    r = s.last(30604)
    check(r['res'] == 1 and len(r['item_list']) == 8, '免费刷新转盘出 8 格')
    check(r['next_time'] > int(time.time()), '免费刷新后 next_time=次日 0 点')
    await call(s, 30601)
    check(s.last(30601)['left_luck_time'] == r['next_time'],
          'R30601 回读 left_luck_time 一致')
    g0 = gold(s)
    await call(s, 30604, {'type': 1})
    r = s.last(30604)
    check(r['res'] == 1 and gold(s) == g0 - 30, '再次刷新扣 30 元宝')
    check(r['next_time'] == s.role['idle2']['xunb']['next_free']['1'],
          '付费刷新不改变下次免费时间')

    # 跨天重置
    s.role['idle2']['xunb']['day'] = '2000-01-01'
    await call(s, 30601)
    info = s.last(30601)
    check(info['left_luck_time'] == 0, '跨天后免费刷新重置')
    check(all(i['is_reward'] == 1 for t in info['treasure_list']
              for i in t['item_list']), '跨天后转盘重置全部可抽')


async def main():
    for cmd in (30201, 30202, 30203, 30204, 30205,
                30701, 30702, 30601, 30602, 30603, 30604):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 11 个处理器全部注册')
    await test_travel()
    await test_tax()
    await test_xunb()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
