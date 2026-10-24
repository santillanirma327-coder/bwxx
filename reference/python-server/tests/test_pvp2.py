# pvp2 模块自测: 群雄逐鹿 (状态/排行/竞猜/膜拜/布阵) + 演武场 (对手/挑战结算/领奖/
# 膜拜/布阵) + 过关斩将跑男 (普通关推进/宝箱, 困难挑战/扫荡/购买/布阵)
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_pvp2.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

import online
from gamedata import gd
from proto.codec import Protocol
from save import store
from systems.bag import add_item_to_role

proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self, role=None):
        self.sent = []
        self.role = role or {
            'rid': 1, 'name': 't', 'lev': 60, 'career': 1, 'sex': 1,
            'heroes': [{'id': 1, 'base_id': 105010, 'fc': 200000000},
                       {'id': 2, 'base_id': 105020, 'fc': 200000000}],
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


def add_fake_role(rid, name, fc, dzr_point=None):
    role = {'rid': rid, 'name': name, 'lev': 60, 'career': 1, 'sex': 1,
            'heroes': [{'id': 1, 'base_id': 105010, 'fc': fc}]}
    if dzr_point is not None:
        role['dzr'] = {'point': dzr_point}
    store.data['accounts'][f'fake_{rid}'] = {'role': role}
    return role


# ============================ 群雄逐鹿 ============================

async def test_warlords_status():
    print('[群雄逐鹿] S14241 状态 -> 常开')
    s = FakeSession()
    await call(s, 14241)
    d = s.last(14241)
    check(d is not None and d['status'] == 1, 'R14241 status=1 (开启中)')
    check(d['battle_status'] == 1 and d['battle_loop'] == 1, 'battle_status=1 竞猜阶段')
    check(d['end_time'] > time.time(), 'end_time 在未来 (当天/次日 21:00)')


async def test_warlords_rank_worship():
    print('[群雄逐鹿] S14246 排行 (真实玩家按战力) + S14247 膜拜')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    await call(s, 14246)
    d = s.last(14246)
    check(d['is_recent_record'] == 1, 'is_recent_record=1 (不弹上届战报窗)')
    top = d['top_list']
    check(len(top) == 3, f'排行榜 3 名真实玩家 (实际 {len(top)})')
    check(top[0]['role_id'] == 3 and top[0]['fc'] == 10 ** 9, '第一名是战力最高的 rid=3')
    check(d['rank'] == 2, f"我的名次第 2 (实际 {d['rank']})")
    check(all(t['is_worship'] == 0 for t in top), '初始均未膜拜')

    coin0 = int(s.role.get('coin') or 0)
    await call(s, 14247, {'pos': 1})
    r = s.last(14247)
    check(r['res'] == 1 and r['pos'] == 1, 'R14247 res=1 膜拜成功')
    check(int(s.role.get('coin') or 0) == coin0 + 20000, '膜拜奖励铜钱 +20000')
    attrs = s.last(12001)['attrs']
    check(any(x['key'] == -2 for x in attrs), 'R12001 推送铜钱变化')

    await call(s, 14247, {'pos': 1})
    check(s.last(14247)['res'] == 0, '同一名次重复膜拜被拒')

    await call(s, 14246)
    top = s.last(14246)['top_list']
    check(top[0]['worship'] == 1 and top[0]['is_worship'] == 1,
          '膜拜数+1 且 is_worship=1 (客户端消红点)')
    check(s.last(14246)['worship'] == 0, '自己被膜拜数仍为 0')

    await call(s, 14247, {'pos': 99})
    check(s.last(14247)['res'] == 0, '膜拜不存在的名次被拒')


async def test_warlords_embattle():
    print('[群雄逐鹿] S14253 保存阵容 -> S14242 is_join')
    s = FakeSession()
    await call(s, 14242)
    check(s.last(14242)['is_join'] == 0, '未报名 is_join=0')
    await call(s, 14253, {'list': [{'pos': 1, 'id': 1}, {'pos': 2, 'id': 2}]})
    check(s.last(14253)['res'] == 1, 'R14253 res=1 保存成功')
    check(s.role['warlords']['emb'] == {'1': 1, '2': 2}, '阵容落存档')
    await call(s, 14242)
    check(s.last(14242)['is_join'] == 1, '报名后 is_join=1')
    await call(s, 14253, {'list': [{'pos': 1, 'id': 999}]})
    check(s.last(14253)['res'] == 0, '未持有武将被拒')
    await call(s, 14249)
    d = s.last(14249)
    check(d['join'] == 1 and d['rank'] == 2, 'R14249 战绩 join=1 rank=2')


async def test_warlords_guess():
    print('[群雄逐鹿] S14243 竞猜对阵 -> S14245 下注开奖 -> S14254 记录')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    await call(s, 14243)
    d = s.last(14243)
    check(d['guess_coin'] == 100, '竞猜币初始 100')
    pair = d['list']
    check(len(pair) == 2, '竞猜对阵 2 人 (战力榜前 2)')
    check(pair[0]['role_id'] == 3 and pair[1]['role_id'] == 1,
          '对阵 = rid=3 (1亿战力) vs 我')
    check(pair[0]['hero_list'] and 'fc' in pair[0]['hero_list'][0],
          '对阵条目带完整武将列表')
    check(d['guess_tar_id'] == 0, '今日未下注 guess_tar_id=0')

    await call(s, 14245, {'id': 3, 'num': 40})  # 押 1 亿战力方, 必胜
    r = s.last(14245)
    check(r['res'] == 1 and r['guess_coin'] == 120, 'R14245 猜对净赚 0.5 倍 (100->120)')
    check(s.last(14252)['coin'] == 20, 'R14252 推送竞猜币变化 +20')

    await call(s, 14245, {'id': 3, 'num': 10})
    check(s.last(14245)['res'] == 0, '每轮只能下注一次')

    await call(s, 14243)
    check(s.last(14243)['guess_tar_id'] == 3, '下注后 guess_tar_id=3 (消红点)')

    await call(s, 14254)
    lst = s.last(14254)['list']
    check(len(lst) == 1 and lst[0]['id1'] == 3 and lst[0]['id2'] == 1,
          'R14254 竞猜记录 1 条')
    check(lst[0]['guess_coin1'] == 40 and lst[0]['res1'] == 1
          and lst[0]['old_coin'] == 100 and lst[0]['new_coin'] == 120
          and lst[0]['result'] == 1, '记录字段完整 (下注方/结果/币变动)')

    await call(s, 14249)
    check(s.last(14249)['win'] == 1, 'R14249 win=1 (猜对次数)')


async def test_warlords_empty():
    print('[群雄逐鹿] S14244/S14248 空赛程/录像不崩')
    s = FakeSession()
    await call(s, 14244)
    check(s.last(14244)['list'] == [], 'R14244 32 强赛程回空')
    await call(s, 14248, {'stage': 1, 'role_id': 3})
    check(s.last(14248)['his_list'] == [], 'R14248 战绩录像回空')


# ============================ 演武场 ============================

async def test_dzr_base():
    print('[演武场] S31801 基础信息: 真人+机器人对手')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    await call(s, 31801)
    d = s.last(31801)
    check(d is not None and d['point'] == 1000, 'R31801 初始积分 1000 (配置 base_score)')
    check(d['status'] == 1, '开放日 (测试把 week_days 放开)')
    check(d['my_rank_lev'] == 2, f"积分榜第 2 (rid3=1100 > 我=1000 > rid2=900; 实际 {d['my_rank_lev']})")
    check(d['history_top_pos'] == 2, 'history_top_pos 记录历史最高')
    enemies = d['enemy_list']
    check(len(enemies) == 3, '对手列表 3 人 (配置 enemy_num)')
    reals = [e for e in enemies if e['is_robot'] == 0]
    robots = [e for e in enemies if e['is_robot'] == 1]
    check({e['id'] for e in reals} == {2, 3}, '真人对手为积分榜前后玩家')
    check(len(robots) == 1 and '远征机器人' in robots[0]['name'],
          f"机器人补齐且用 unit_data 机器人名 (实际 {robots[0]['name']})")
    check(all(e['fc'] > 0 and e['index'] > 0 for e in enemies), '对手带战力/编号')
    check(len(d['target_awards']) > 0, '目标奖励档位 (kf_multiarena targetreward)')
    check(all(t['status'] == 0 for t in d['target_awards']), '初始全部未达成')
    check(d['log_read_st'] == 2 and d['total_num'] == 0, '初始无战报/0 次挑战')


async def test_dzr_challenge():
    print('[演武场] S31802 挑战: 胜利结算 + 被打方推送 + R31816/R31821')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    add_item_to_role(s.role, 1000110, 10)  # 演武令
    def_session = FakeSession(store.find_role_by_rid(2))
    online.register(2, def_session)
    try:
        await call(s, 31801)
        foe = next(e for e in s.last(31801)['enemy_list'] if e['id'] == 2)

        await call(s, 31802, {'order': foe['index'], 'id': foe['id']})
        r = s.last(31802)
        check(r['res'] == 1 and r['order'] == foe['index'], 'R31802 res=1 挑战受理')

        r3 = s.last(31803)
        check(r3['all_result'] == 1 and r3['s_point_change'] == 12,
              'R31803 all_result=1 攻方胜, 积分 +12')
        check(r3['t_role_id'] == 2 and r3['t_point_change'] == -6,
              '守方 rid=2 积分 -6')
        check(r3['award'] == [{'base_id': 72, 'num': 50}],
              '胜利奖励龙战币 72x50 (配置 battle_award)')
        check(any(i['base_id'] == 72 and i['quantity'] == 50
                  for i in s.role['bag']['items']), '龙战币入背包')
        z = s.role['dzr']
        check(z['point'] == 1012 and z['total_num'] == 1, '积分 1000->1012, 今日已挑战 1')
        check(sum(i['quantity'] for i in s.role['bag']['items'] if i['base_id'] == 1000110) == 7,
              '扣演武令 x3 (10->7)')
        check(s.last(31816)['total_num'] == 1, 'R31816 推送次数')
        check(s.last(31821)['point'] == 1012, 'R31821 推送积分/段位')
        check(s.last(31801)['total_num'] == 1, '重推 R31801 刷新')
        check(z['logs'][0]['atk_win'] == 1 and z['logs'][0]['def']['rid'] == 2,
              '攻方战报落档')
        def_z = store.find_role_by_rid(2)['dzr']
        check(def_z['point'] == 894 and def_z['logs'][0]['atk_win'] == 1,
              '守方积分 900->894 且战报落档')
        check(def_session.last(31807) is not None, '在线守方收到 R31807 红点推送')

        # 失败局: 挑战 rid=3 (1 亿战力) 必败
        s.role['dzr']['enemies'] = []  # 强制重新生成快照
        await call(s, 31801)
        foe3 = next(e for e in s.last(31801)['enemy_list'] if e['id'] == 3)
        await call(s, 31802, {'order': foe3['index'], 'id': foe3['id']})
        r3 = s.last(31803)
        check(r3['all_result'] == -1 and r3['s_point_change'] == -8,
              '失败 all_result=-1 积分 -8')
        check(s.role['dzr']['point'] == 1004, '积分 1012->1004')
        check(r3['award'] == [], '失败无奖励')

        # 次数目标奖励
        await call(s, 31806, {'num': 1})
        r6 = s.last(31806)
        check(r6['res'] == 1 and r6['status'] == 1, 'R31806 领取 1 次挑战奖励成功')
        check(sum(i['quantity'] for i in s.role['bag']['items'] if i['base_id'] == 72) == 150,
              '目标奖励龙战币 +100 入包')
        await call(s, 31806, {'num': 1})
        check(s.last(31806)['res'] == 0, '重复领取被拒')

        # 演武令耗尽拒绝
        s.role['bag']['items'] = [i for i in s.role['bag']['items'] if i['base_id'] != 1000110]
        await call(s, 31802, {'order': foe3['index'], 'id': foe3['id']})
        check('不足' in s.last(31802)['msg'], '演武令不足被拒')
    finally:
        online.unregister(2, def_session)


async def test_dzr_refresh_and_logs():
    print('[演武场] S31804 换一批 + S31809 战报 + S31808 已读')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    await call(s, 31801)
    old_seed = s.role['dzr']['seed']
    await call(s, 31804)
    check(s.last(31804)['res'] == 1, 'R31804 res=1')
    d5 = s.last(31805)
    check(d5 is not None and len(d5['enemy_list']) == 3, 'R31805 推送新对手列表')
    check(s.role['dzr']['seed'] == old_seed + 1, 'seed+1 对手整体更换')

    s.role['dzr']['logs'].insert(0, {
        'id': 1, 'time': int(time.time()), 'atk_win': 1,
        'atk': {'rid': 1, 'name': 't', 'lev': 60, 'point': 1012, 'change': 12},
        'def': {'rid': 2, 'name': '老二', 'lev': 60, 'point': 894, 'change': 6,
                'is_robot': 0},
    })
    await call(s, 31809)
    lst = s.last(31809)['list']
    check(len(lst) == 1 and lst[0]['result'] == 1, 'R31809 战报 result=1 攻胜')
    check(lst[0]['role_list'][0]['role_id'] == 1
          and lst[0]['role_list'][1]['result'] == 2, 'role_list[0]=攻方 [1]=守方(败)')

    s.role['dzr']['log_read_st'] = 0
    await call(s, 31808)
    check(s.role['dzr']['log_read_st'] == 1, 'S31808 已读消红点 (无响应包)')

    await call(s, 31810, {'id': 1})
    check(s.last(31810)['his_list'] == [], 'R31810 录像回空不崩')


async def test_dzr_thumb_and_rank():
    print('[演武场] S31811 前三名 + S31812 膜拜 + S31813 排行榜')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    await call(s, 31801)
    await call(s, 31811)
    top = s.last(31811)['top_rank_list']
    check(len(top) == 3 and top[0]['id'] == 3, 'R31811 榜首 rid=3')
    check(all(t['is_thumb'] == 0 for t in top), '初始未膜拜')

    await call(s, 31812, {'rank': 1, 'id': 3})
    check(s.last(31812)['res'] == 1, 'R31812 膜拜成功')
    check(any(i['base_id'] == 72 and i['quantity'] == 50
              for i in s.role['bag']['items']), '膜拜奖励龙战币 x50 (worship_gain)')
    await call(s, 31811)
    top = s.last(31811)['top_rank_list']
    check(top[0]['thumb_num'] == 1 and top[0]['is_thumb'] == 1, '膜拜数+1 已膜拜')
    await call(s, 31812, {'rank': 1, 'id': 3})
    check(s.last(31812)['res'] == 0, '重复膜拜被拒')

    await call(s, 31813)
    d = s.last(31813)
    check(d['my_rank'] == 2 and d['my_point'] == 1000, 'R31813 我的名次/积分')
    check(len(d['rank_list']) == 3 and d['rank_list'][0]['id'] == 3,
          '积分榜按 point 降序')


async def test_dzr_embattle():
    print('[演武场] S31815 保存布阵 -> S31814/S31820 查询 + S31817 隐藏 + S31819 预览')
    s = FakeSession()
    store.data['accounts']['me'] = {'role': s.role}
    await call(s, 31815, {'type': 1, 'list': [
        {'type': 26, 'pos_list': [{'pos': 1, 'id': 1}], 'is_hide': 0},
        {'type': 27, 'pos_list': [{'pos': 1, 'id': 2}], 'is_hide': 1},
    ]})
    check(s.last(31815)['res'] == 1, 'R31815 res=1 保存成功')
    await call(s, 31814, {'type': 1})
    lst = s.last(31814)['list']
    check(len(lst) == 3 and lst[0]['pos_list'] == [{'pos': 1, 'id': 1}],
          'R31814 进攻三队, 一队 1 个位置')
    check(lst[1]['is_hide'] == 1, 'is_hide 随布阵保存')
    await call(s, 31820, {'type': 1})
    emb = s.last(31820)['embattle_list']
    check(len(emb) == 3 and emb[0]['s_hero_list'][0]['base_id'] == 105010,
          'R31820 队伍明细带武将摘要')
    check(emb[0]['fc'] == 200000000, '队伍战力 = 队员 fc 之和')

    await call(s, 31817, {'type1': 26, 'type2': 0})
    check(s.last(31817)['res'] == 1 and s.role['dzr']['hide'] == [26],
          'S31817 隐藏队伍落档')

    await call(s, 31801)
    foe = next(e for e in s.last(31801)['enemy_list'] if e['is_robot'] == 1)
    await call(s, 31819, {'order': foe['index'], 'id': foe['id']})
    d = s.last(31819)
    check(d['combat_list'][0]['is_atk'] == 1
          and len(d['combat_list'][0]['embattle_list']) == 3, 'R31819 攻方自己三队')
    check(d['combat_list'][1]['is_atk'] == 0
          and len(d['combat_list'][1]['embattle_list']) == 3, 'R31819 机器人守方三队')
    check(d['combat_list'][0]['embattle_list'][0]['s_hero_list'][0]['id'] == 1,
          '攻方一队用的是保存的布阵')


# ============================ 过关斩将 / 跑男 ============================

async def test_rgman_normal():
    print('[跑男] S11301 普通面板 -> 推进 -> S11302 敌阵 -> S11308 宝箱 -> S11306 扫荡')
    s = FakeSession()
    await call(s, 11301, {'is_hard': 0})
    d = s.last(11301)
    check(d['is_hard'] == 0 and d['id'] == 1010001, 'R11301 当前关 1010001')
    check(len(d['list']) == 1200, f"普通关卡 1200 层 (实际 {len(d['list'])})")
    check(d['list'][0]['is_pass'] == 0 and d['list'][0]['hero_base_id'] == 105060,
          '第 1 层未通关, boss=夏侯惇 (unit 101001)')
    check(len(d['draw_list']) == 120
          and all(x['status'] == 0 for x in d['draw_list']), '宝箱 120 档全未达成')
    check(d['free_complete_times'] == 2, '免费完成 2 次 (typeConfig count)')

    # 模拟通关第 1 层 (实际战斗走 dungeon 的 S11001, 这里直接写共享 his)
    from systems import dungeon as dgmod
    dg = dgmod._dg(s.role)
    dg['his']['1010001'] = {'count': 1, 'first_time': int(time.time()),
                            'is_pass_award': 1}
    dg['his']['1010010'] = {'count': 1, 'first_time': int(time.time()),
                            'is_pass_award': 0}
    await call(s, 11301, {'is_hard': 0})
    d = s.last(11301)
    check(d['id'] == 1010002, '通关后推进到 1010002')
    check(d['list'][0]['is_pass'] == 1, '第 1 层 is_pass=1')
    box = next(x for x in d['draw_list'] if x['id'] == 1010010)
    check(box['status'] == 1, '第 10 层宝箱可领 (status=1)')

    await call(s, 11302, {'is_hard': 0, 'id': 1010002})
    d2 = s.last(11302)
    check(d2['res'] == 1 and len(d2['enemy_index_list']) == 1, 'R11302 单组敌人')
    check(len(d2['enemy_index_list'][0]['enemy_list']) == 6
          and d2['enemy_index_list'][0]['enemy_list'][0]['pos'] == 1,
          '敌方 6 人阵容 (unit_data)')

    await call(s, 11308, {'is_hard': 0, 'id': 1010010})
    check(s.last(11308)['res'] == 1, 'R11308 普通宝箱领取成功')
    check(s.role['dungeon']['his']['1010010']['is_pass_award'] == 1,
          '领取状态与 S11006 共享')
    await call(s, 11308, {'is_hard': 0, 'id': 1010010})
    check(s.last(11308)['res'] == 0, '重复领取被拒')

    await call(s, 11306, {'is_hard': 0, 'id': 1010001})
    r6 = s.last(11306)
    check(r6['res'] == 1 and r6['free_complete_times'] == 1,
          'S11306 扫荡上一关成功, 免费次数 2->1')
    check(s.role['dungeon']['his']['1010001']['count'] == 2, '扫荡计入通关次数')


async def test_rgman_hard():
    print('[过关斩将] S11301 困难面板 -> S11304 双队挑战 -> S11308 宝箱')
    s = FakeSession()
    await call(s, 11301, {'is_hard': 1})
    d = s.last(11301)
    check(d['is_hard'] == 1 and d['id'] == 1 and len(d['list']) == 1200,
          '困难模式 1200 关, 当前第 1 关')
    check(len(d['draw_list']) == 120, '困难宝箱 120 档 (hard_tower sheet3)')
    check(d['free_complete_times'] == 2, '困难每日免费 2 次')

    await call(s, 11304, {'id': 2})
    check(s.last(11304)['res'] == 0, '跳关挑战被拒')

    await call(s, 11304, {'id': 1})  # 我方 2x2亿 vs fc_1 8.8 千万/fc_2 7.1 千万: 必胜
    r4 = s.last(11304)
    check(r4['res'] == 1 and r4['is_all_win'] == 1, 'R11304 两战全胜')
    check(len(r4['index_list']) == 2
          and all(x['is_win'] == 1 for x in r4['index_list']), '双场战报 is_win=1')
    check(r4['index_list'][0]['s_hero_list'] and r4['index_list'][0]['t_hero_list'],
          '战报带双方阵容')
    check(any(rw['base_id'] == 1000151 and rw['quantity'] == 110
              for rw in r4['reward']), '通关奖+首通奖合并 (1000151 x110)')
    rgm = s.role['rgman']
    check(rgm['hard_pass'] == 1 and rgm['free_used'] == 1, '通关落档, 扣 1 次免费次数')

    await call(s, 11301, {'is_hard': 1})
    d = s.last(11301)
    check(d['id'] == 2 and d['free_complete_times'] == 1, '推进到第 2 关')
    box = next(x for x in d['draw_list'] if x['id'] == 10)
    check(box['status'] == 0, '第 10 关宝箱未达成')

    rgm['hard_pass'] = 10  # 模拟连过 10 关
    await call(s, 11308, {'is_hard': 1, 'id': 10})
    check(s.last(11308)['res'] == 1, '困难宝箱领取成功')
    check(any(i['base_id'] == 9070020 for i in s.role['bag']['items']),
          '宝箱道具 9070020 入包')
    await call(s, 11308, {'is_hard': 1, 'id': 10})
    check(s.last(11308)['res'] == 0, '重复领取被拒')

    await call(s, 11302, {'is_hard': 1, 'id': 11})
    d2 = s.last(11302)
    check(len(d2['enemy_index_list']) == 2, 'R11302 困难双组敌人')
    check(d2['enemy_index_list'][0]['enemy_list'][0]['base_id'] > 0, '合成敌方阵容')


async def test_rgman_hard_buy_sweep_emb():
    print('[过关斩将] S11307 购买次数 + S11306 困难扫荡 + S11309/S11310 布阵 + S11311')
    s = FakeSession()
    s.role['gold'] = 100
    s.role['rgman'] = {'hard_pass': 10, 'day': time.strftime('%Y-%m-%d'),
                       'free_used': 2, 'buy': 0, 'buy_used': 0, 'draws': [],
                       'emb': {}}

    await call(s, 11306, {'is_hard': 1, 'id': 10})
    check('不足' in s.last(11306)['msg'], '免费次数耗尽扫荡被拒')

    await call(s, 11307, {'is_hard': 1, 'buy_type': 0})
    r7 = s.last(11307)
    check(r7['res'] == 1 and r7['buy_complete_times'] == 1, 'R11307 购买 1 次成功')
    check(s.role['gold'] == 80, '扣 20 元宝 (hard_tower sheet4 第 1 档)')
    attrs = s.last(12001)['attrs']
    check(any(x['key'] == -3 and x['val'] == 80 for x in attrs), 'R12001 推送元宝')

    await call(s, 11306, {'is_hard': 1, 'id': 10})
    r6 = s.last(11306)
    check(r6['res'] == 1 and r6['buy_complete_times'] == 0,
          '困难扫荡成功, 消耗购买次数')
    check(any(i['base_id'] == 1000151 and i['quantity'] == 10
              for i in s.role['bag']['items']), '扫荡发关卡奖 1000151 x10')
    await call(s, 11306, {'is_hard': 1, 'id': 9})
    check(s.last(11306)['res'] == 0, '次数耗尽再扫被拒')

    await call(s, 11309, {'list': [
        {'type': 44, 'pos_list': [{'pos': 1, 'id': 1}]},
        {'type': 45, 'pos_list': [{'pos': 1, 'id': 2}]},
    ]})
    check(s.last(11309)['res'] == 1, 'R11309 双队布阵保存')
    await call(s, 11310)
    lst = s.last(11310)['list']
    check(lst[0]['pos_list'] == [{'pos': 1, 'id': 1}]
          and lst[1]['pos_list'] == [{'pos': 1, 'id': 2}], 'R11310 回读双队布阵')

    await call(s, 11311)
    check(s.last(11311)['status'] == 1, 'R11311 status=1 (困难模式开启)')

    await call(s, 11303, {'is_hard': 1, 'id': 1})
    d3 = s.last(11303)
    check(d3['res'] == 1 and d3['self_fc'] > 0 and d3['minfc_role_id'] == 0,
          'R11303 最低战力记录回空 + 自己战力')
    await call(s, 11305, {'id': 1, 'index': 2})
    check(s.last(11305)['index'] == 2, 'R11305 回显分场序号')
    await call(s, 11312, {'id': 1, 'index': 1})
    check(s.last(11312)['res'] == 1, 'R11312 录像请求回 res=1')
    await call(s, 11313)
    check(True, 'S11313 静默不崩')


async def main():
    for cmd in (14241, 14242, 14243, 14244, 14245, 14246, 14247, 14248, 14249,
                14253, 14254, 31801, 31802, 31804, 31806, 31808, 31809, 31810,
                31811, 31812, 31813, 31814, 31815, 31817, 31819, 31820,
                11301, 11302, 11303, 11304, 11305, 11306, 11307, 11308, 11309,
                11310, 11311, 11312, 11313):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 39 个处理器全部注册')

    # 演武场开放日配置 [2,4,6]: 测试期间内存里放开为每天 (不动盘上配置)
    km = gd.table('kf_multiarena_data')
    old_week_days = km['key']['kf_multiarena_week_days']['val']
    km['key']['kf_multiarena_week_days']['val'] = '[1,2,3,4,5,6,7]'

    # 内存里整组换成假玩家 (不动盘上的 saves.json), 测试完恢复
    old_accounts = store.data['accounts']
    old_warlords = store.data.get('warlords')
    old_dzr = store.data.get('dzr')
    old_save = store.save
    store.save = lambda: None  # 测试期间禁止落盘
    try:
        store.data['accounts'] = {}
        add_fake_role(2, '老二', 500, dzr_point=900)
        add_fake_role(3, '老三', 10 ** 9, dzr_point=1100)

        await test_warlords_status()
        store.data['warlords'] = {'worship': {}, 'pair_day': '', 'pair': []}
        await test_warlords_rank_worship()
        store.data['warlords'] = {'worship': {}, 'pair_day': '', 'pair': []}
        await test_warlords_embattle()
        store.data['warlords'] = {'worship': {}, 'pair_day': '', 'pair': []}
        await test_warlords_guess()
        await test_warlords_empty()

        store.data['dzr'] = {'next_log_id': 1, 'thumbs': {}}
        await test_dzr_base()
        store.data['dzr'] = {'next_log_id': 1, 'thumbs': {}}
        store.find_role_by_rid(2)['dzr'] = {'point': 900}
        store.find_role_by_rid(3)['dzr'] = {'point': 1100}
        await test_dzr_challenge()
        store.data['dzr'] = {'next_log_id': 1, 'thumbs': {}}
        store.find_role_by_rid(2)['dzr'] = {'point': 900}
        store.find_role_by_rid(3)['dzr'] = {'point': 1100}
        await test_dzr_refresh_and_logs()
        store.data['dzr'] = {'next_log_id': 1, 'thumbs': {}}
        await test_dzr_thumb_and_rank()
        await test_dzr_embattle()

        await test_rgman_normal()
        await test_rgman_hard()
        await test_rgman_hard_buy_sweep_emb()
    finally:
        store.save = old_save
        km['key']['kf_multiarena_week_days']['val'] = old_week_days
        store.data['accounts'] = old_accounts
        if old_warlords is None:
            store.data.pop('warlords', None)
        else:
            store.data['warlords'] = old_warlords
        if old_dzr is None:
            store.data.pop('dzr', None)
        else:
            store.data['dzr'] = old_dzr
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
