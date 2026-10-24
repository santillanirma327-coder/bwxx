# 竞技场模块自测: 基础信息(真人+机器人) -> 挑战胜利交换排名 -> 失败不变 ->
# 被打在线推送 -> 次数耗尽 -> 冷却 -> 换一批 -> 目标奖励/元宝购买 -> 对手详情
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_arena.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

import online
from proto.codec import Protocol
from save import store
from systems.arena import ROBOT_NAMES

proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self, role=None):
        self.sent = []
        self.role = role or {
            'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
            'heroes': [{'id': 1, 'fc': 1000}, {'id': 2, 'fc': 1000}],
        }

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 每条响应过一遍编码校验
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


def add_fake_role(rid, name, fc):
    role = {'rid': rid, 'name': name, 'lev': 50, 'career': 1, 'sex': 1,
            'heroes': [{'id': 1, 'fc': fc}]}
    store.data['accounts'][f'fake_{rid}'] = {'role': role}
    return role


def clear_cd(role):
    role['arena']['cd_end'] = 0


def find_enemy(info, rid):
    return next((e for e in info['enemy_list'] if e['id'] == rid), None)


async def test_base_info():
    print('[基础信息] S14201 -> R14201 真人+机器人对手')
    s = FakeSession()
    await call(s, 14201)
    data = s.last(14201)
    check(data is not None, 'R14201 已回')
    check(data['point'] == 1000 and data['free_count'] == 5, '初始积分 1000 / 免费 5 次')
    check(data['pos'] == 3, f"后进榜排名第 3 (实际 {data['pos']})")
    enemies = data['enemy_list']
    check(len(enemies) == 3, '对手列表 3 人')
    reals = [e for e in enemies if e['is_robot'] == 0]
    robots = [e for e in enemies if e['is_robot'] == 1]
    check(len(reals) == 2 and {e['id'] for e in reals} == {2, 3},
          '真人对手为排名前后两名玩家')
    check(len(robots) == 1 and robots[0]['name'] in ROBOT_NAMES,
          f"机器人补齐且用三国人物名 (实际 {robots[0]['name']})")
    check(all(e['fc'] > 0 and e['order'] > 0 for e in enemies), '对手带战力/编号')
    check(len(data['target_awards']) == 7, '目标奖励 7 档 (arena_data.targetreward)')
    check(all(t['status'] == 0 for t in data['target_awards']), '初始全部未达成')
    check(data['log_list'] == [] and data['log_read_st'] == 2, '初始无战报/无红点')


async def test_challenge_win():
    print('[挑战胜利] 交换排名 + 积分 + 战报 + 被打方在线推送')
    store.data['arena']['rank'] = [2, 1, 3]  # 防守方 rid=2 排第 1, 攻击方 rid=1 排第 2
    s = FakeSession()
    def_session = FakeSession(store.find_role_by_rid(2))
    online.register(2, def_session)
    try:
        await call(s, 14201)
        foe = find_enemy(s.last(14201), 2)
        check(foe is not None and foe['is_robot'] == 0, '对手列表里有排名第 1 的真人 rid=2')

        await call(s, 14202, {'order': foe['order'], 'id': foe['id']})
        r = s.last(14202)
        check(r['res'] == 1 and r['order'] == foe['order'], 'R14202 res=1 挑战受理')

        info = s.last(14206)
        check(info is not None and info['s_point_change'] == 12,
              'R14206 挑战结果: 胜方积分 +12')
        check(info['award'][0]['base_id'] == 6 and info['award'][0]['num'] == 10,
              'R14206 附带声望奖励 (base_id=6 x10)')

        a = s.role['arena']
        check(a['point'] == 1012, '攻击方积分 1000 -> 1012')
        check(a['free_count'] == 4 and a['total_count'] == 1, '扣 1 次免费次数/今日已挑战 1')
        check(a['cd_end'] > time.time(), '挑战后进入冷却')
        check(s.role.get('prestige') == 10, '声望 +10 入账')

        rank = store.data['arena']['rank']
        check(rank.index(1) < rank.index(2), f'胜利后与排名更高者交换名次 (实际 {rank})')

        log = a['logs'][0]
        check(log['result'] == 1 and log['t_role_id'] == 2 and log['record_id'] > 0,
              '攻击方战报 result=1(攻胜) 带战报 id')
        def_a = store.find_role_by_rid(2)['arena']
        check(def_a['logs'][0]['result'] == 4, '防守方战报 result=4(守擂失败)')
        check(def_a['point'] == 994, '防守方积分 1000 -> 994')
        check(def_a['log_read_st'] == 0, '防守方战报红点置为未读')

        check(def_session.last(14207) is not None, '在线防守方收到 R14207 新战报推送')
        check(def_session.last(14201) is not None, '在线防守方收到刷新后的 R14201')
    finally:
        online.unregister(2, def_session)


async def test_challenge_lose():
    print('[挑战失败] 排名不变 + 积分扣减')
    store.data['arena']['rank'] = [3, 1, 2]  # 攻击方 rid=1 第 2, 强敌 rid=3 第 1
    s = FakeSession()  # 总战力 2000, rid=3 战力 999999 必败
    await call(s, 14201)
    foe = find_enemy(s.last(14201), 3)
    check(foe is not None, '对手列表里有排名第 1 的强敌 rid=3')
    clear_cd(s.role)
    s.role['arena']['free_count'] = 5

    await call(s, 14202, {'order': foe['order'], 'id': foe['id']})
    check(s.last(14202)['res'] == 1, 'R14202 res=1 挑战受理')
    check(s.last(14206)['s_point_change'] == -8, 'R14206: 败方积分 -8')
    a = s.role['arena']
    check(a['point'] == 1000 - 8, '攻击方积分 -8')
    check(a['logs'][0]['result'] == 2, '攻击方战报 result=2(攻败)')
    check(store.data['arena']['rank'] == [3, 1, 2], '失败排名不变')
    check(store.find_role_by_rid(3)['arena']['logs'][0]['result'] == 3,
          '防守方战报 result=3(守擂成功)')


async def test_count_and_cd():
    print('[次数/冷却] 次数耗尽拒绝 + 冷却中拒绝')
    s = FakeSession()
    await call(s, 14201)
    foe = s.last(14201)['enemy_list'][0]
    a = s.role['arena']

    a['free_count'] = 0
    a['buy_count'] = 0
    clear_cd(s.role)
    await call(s, 14202, {'order': foe['order'], 'id': foe['id']})
    r = s.last(14202)
    check(r['res'] == 0 and '次数不足' in r['msg'], '次数耗尽被拒绝')

    a['free_count'] = 1
    a['cd_end'] = time.time() + 60
    await call(s, 14202, {'order': foe['order'], 'id': foe['id']})
    r = s.last(14202)
    check(r['res'] == 0 and '冷却' in r['msg'], '冷却中被拒绝')
    check(a['free_count'] == 1, '冷却拒绝不扣次数')


async def test_refresh():
    print('[换一批] S14203 -> R14203 + R14204')
    s = FakeSession()
    await call(s, 14201)
    old_seed = s.role['arena']['seed']
    await call(s, 14203)
    check(s.last(14203)['res'] == 1, 'R14203 res=1')
    new_list = s.last(14204)
    check(new_list is not None and len(new_list['enemy_list']) == 3,
          'R14204 推送新对手列表')
    check(s.role['arena']['seed'] == old_seed + 1, 'seed+1 对手整体更换')


async def test_award_and_buy():
    print('[目标奖励/购买] S14205 领奖 + num=0 元宝买次数')
    s = FakeSession()
    s.role['gold'] = 100
    await call(s, 14201)
    a = s.role['arena']

    await call(s, 14205, {'num': 10})
    check(s.last(14205)['res'] == 0, '挑战次数不够时领奖被拒')

    a['total_count'] = 10
    await call(s, 14205, {'num': 10})
    r = s.last(14205)
    check(r['res'] == 1 and r['num'] == 10 and r['status'] == 1, '领奖成功 status=1(已领取)')
    check(any(i['base_id'] == 1000160 and i['quantity'] == 5
              for i in s.role['bag']['items']), '奖励道具 1000160×5 进背包')

    await call(s, 14205, {'num': 10})
    check(s.last(14205)['res'] == 0, '重复领取被拒')

    await call(s, 14205, {'num': 999})
    check(s.last(14205)['res'] == 0, '不存在的奖励档位被拒')

    await call(s, 14205, {'num': 0})
    r = s.last(14205)
    check(r['res'] == 1, '元宝购买 1 次挑战成功')
    check(s.role['gold'] == 80 and a['buy_count'] == 1, '扣 20 元宝, 购买次数+1')
    attrs = s.last(12001)['attrs']
    check(any(x['key'] == -3 and x['val'] == 80 for x in attrs), 'R12001 推送元宝变化')

    s.role['gold'] = 0
    await call(s, 14205, {'num': 0})
    check(s.last(14205)['res'] == 0, '元宝不足购买被拒')


async def test_enemy_detail():
    print('[对手详情] S12090 真人阵容 / 机器人空阵容')
    s = FakeSession()
    await call(s, 14201)
    enemies = s.last(14201)['enemy_list']
    real = next(e for e in enemies if e['is_robot'] == 0)
    robot = next(e for e in enemies if e['is_robot'] == 1)

    await call(s, 12090, {'order': real['order']})
    d = s.last(12090)
    check(d is not None and d['rid'] == real['id'], 'R12090 返回真人详情')
    check(len(d['pos_list']) > 0 and len(d['hero_list']) == len(d['pos_list']),
          '真人详情带防守阵容 hero_list/pos_list')

    await call(s, 12090, {'order': robot['order']})
    d = s.last(12090)
    check(d is not None and d['hero_list'] == [] and d['fc'] == robot['fc'],
          '机器人详情空阵容不崩客户端')


async def test_read_logs():
    print('[战报已读] S14208 消红点')
    s = FakeSession()
    await call(s, 14201)
    s.role['arena']['log_read_st'] = 0
    await call(s, 14208)
    check(s.role['arena']['log_read_st'] == 1, '已读后 log_read_st=1')


async def main():
    for cmd in (14201, 14202, 14203, 14205, 14208, 12090):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 6 个处理器全部注册')

    # 内存里整组换成假玩家 (不动盘上的 saves.json), 测试完恢复
    old_accounts = store.data['accounts']
    old_arena = store.data.get('arena')
    try:
        store.data['accounts'] = {}
        add_fake_role(2, '老二', 100)      # 弱: 必败
        add_fake_role(3, '老三', 999999)   # 强: 必胜
        store.data['arena'] = {'rank': [2, 3], 'next_record_id': 1}

        await test_base_info()
        store.data['arena'] = {'rank': [2, 3], 'next_record_id': 1}
        await test_challenge_win()
        store.data['arena'] = {'rank': [2, 3], 'next_record_id': 1}
        await test_challenge_lose()
        store.data['arena'] = {'rank': [2, 3], 'next_record_id': 1}
        await test_count_and_cd()
        await test_refresh()
        await test_award_and_buy()
        await test_enemy_detail()
        await test_read_logs()
    finally:
        store.data['accounts'] = old_accounts
        if old_arena is None:
            store.data.pop('arena', None)
        else:
            store.data['arena'] = old_arena
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
