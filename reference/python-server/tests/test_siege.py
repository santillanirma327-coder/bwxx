# 攻城略地模块自测: 主面板 -> 阵营分配 -> 布阵/派遣 -> 攻城伤害累积 -> 占领判定 ->
# 标记/公告 -> 战令(31881/31882/领取/买级) -> 活跃任务(19410/19412/19413) -> 结算领奖(31928)
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_siege.py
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
from systems import siege

proto = Protocol()


def _default_role():
    return {
        'rid': 1, 'name': 't', 'lev': 80, 'career': 1, 'sex': 1,
        'heroes': [{'id': 1, 'fc': 50000}, {'id': 2, 'fc': 30000}],
    }


MAIN_ROLE = _default_role()  # rid=1 共享主角色, 挂进 store 以便指挥者名字等反查


class FakeSession:
    account = 't'

    def __init__(self, role=None):
        self.sent = []
        self.role = role or MAIN_ROLE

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


def add_fake_role(rid, name, fc, lev=80):
    role = {'rid': rid, 'name': name, 'lev': lev, 'career': 1, 'sex': 1,
            'heroes': [{'id': 1, 'fc': fc}]}
    store.data['accounts'][f'fake_{rid}'] = {'role': role}
    return role


def deploy_payload(city_id, etype=41):
    return {'list': [{'type': etype, 'city_id': city_id,
                      'pos_list': [{'pos': 1, 'id': 1}, {'pos': 2, 'id': 2}]}]}


async def test_main_panel():
    print('[主面板] S31901 -> 17 城 4 阵营 + 自动分配阵营')
    s = FakeSession()
    await call(s, 31901, {'type': 0})
    d = s.last(31901)
    check(d is not None, 'R31901 已回')
    check(d['status'] in (1, 2), f"阶段 status=1布阵/2战斗 (实际 {d['status']})")
    check(d['open_time'] > 0 and d['end_time'] > d['open_time'], '赛季起止时间有效')
    check(len(d['city_list']) == 17, '17 座城池')
    base = {c['city_id']: c['realm'] for c in d['city_list'] if c['city_id'] <= 4}
    check(base == {1: 1, 2: 2, 3: 3, 4: 4}, '4 大本营初始各归魏蜀吴群')
    check(all(c['realm'] == 0 for c in d['city_list'] if c['city_id'] > 4),
          '其余城初始无归属')
    check(d['my_realm'] == 1, '首个玩家自动分配阵营 1(魏)')
    check(d['is_leader'] == 1 and d['leader_name'] == 't', '阵营首个成员成为指挥者')
    check(d['can_see'] == 1 and d['is_embattle'] == 0, 'can_see=1 / 尚未布阵')
    check(isinstance(d['annoucement'], str) and d['annoucement'], '默认公告')
    check(d['battle_s_time'] > time.time() - 86400, '战斗开始时间有效')

    # 第二个玩家分到不同阵营
    r2 = add_fake_role(2, '老二', 60000)
    s2 = FakeSession(r2)
    s2.account = 'fake_2'
    await call(s2, 31901, {'type': 0})
    check(s2.last(31901)['my_realm'] == 2, '第二个玩家自动分配阵营 2(蜀)')


async def test_embattle_and_attack():
    print('[布阵+攻城] S31911 布阵 -> S31914 派遣攻城 -> 伤害累积/占领')
    s = FakeSession()
    await call(s, 31901, {'type': 0})
    g = store.data['siege']

    await call(s, 31911, deploy_payload(0))  # 布阵不指定城
    r = s.last(31911)
    check(r['res'] == 1, 'R31911 布阵成功')

    await call(s, 31912)
    d = s.last(31912)
    check(len(d['embattle_list']) == 3, 'R31912 三支队伍槽位')
    t1 = d['embattle_list'][0]
    check(t1['type'] == 41 and t1['fc'] == 80000 and len(t1['pos_list']) == 2,
          f"队伍一 fc=80000 (实际 {t1['fc']})")
    check(d['embattle_list'][1]['unlock_lev'] == 120, '队伍二 120 级解锁')

    await call(s, 31901, {'type': 0})
    check(s.last(31901)['is_embattle'] == 1, '布阵后 is_embattle=1')

    # 派遣到 5 号城 (洛阳 4 级城) -> 触发攻城
    await call(s, 31914, {'city_id': 5, 'type': 41})
    r = s.last(31914)
    check(r['res'] == 1 and '伤害' in r['msg'], f"R31914 攻城成功 (msg={r['msg']})")

    city = g['cities']['5']
    dmg = int(city['dmg'].get('1') or 0)
    check(72000 <= dmg <= 88000, f'阵营1伤害累积 = 战力80000x浮动 (实际 {dmg})')
    check(int(city['role_dmg'].get('1') or 0) == dmg, '个人伤害同步累积')
    check(int(city['owner']) == 1, '伤害最高阵营(1)占领洛阳')
    check(int(g['dmg_rank'].get('1') or 0) == dmg, '个人伤害榜累积')
    check(int(g['score'].get('1') or 0) == 200, '占领 4 级城阵营积分 +200')
    check(s.role.get('exploit', 0) > 0, '获得军功')

    await call(s, 31901, {'type': 0})
    c5 = next(c for c in s.last(31901)['city_list'] if c['city_id'] == 5)
    check(c5['realm'] == 1 and c5['occupation_type'] == 1, '主面板洛阳归属阵营 1')
    check(any(c['city_id'] == 5 for c in s.last(31901)['emb_city_lists']),
          'emb_city_lists 含派遣城池')

    # 重复派遣到己方已占城 = 驻防, 不再产生伤害
    dmg0 = int(g['cities']['5']['dmg'].get('1') or 0)
    await call(s, 31914, {'city_id': 5, 'type': 41})
    r = s.last(31914)
    check(r['res'] == 1 and '派遣' in r['msg'], '己方掌控的城派遣=驻防不攻城')
    check(int(g['cities']['5']['dmg'].get('1') or 0) == dmg0, '驻防不累积伤害')


async def test_occupation_contest():
    print('[占领争夺] 敌对阵营更高伤害 -> 城池易主')
    g = store.data['siege']
    r2 = store.find_role_by_rid(2)  # 阵营 2, 单将 fc=60000
    s2 = FakeSession(r2)
    await call(s2, 31911, {'list': [{'type': 41, 'city_id': 0,
                                     'pos_list': [{'pos': 1, 'id': 1}]}]})
    # 多次派遣攻打同一城, 总伤害超过阵营 1
    for _ in range(3):
        await call(s2, 31914, {'city_id': 5, 'type': 41})
        if int(g['cities']['5']['owner']) == 2:
            break
    city = g['cities']['5']
    d2 = int(city['dmg'].get('2') or 0)
    check(d2 > 0, f'阵营2伤害累积 (实际 {d2})')
    if d2 > int(city['dmg'].get('1') or 0):
        check(int(city['owner']) == 2, '伤害反超后城池易主阵营 2')
    else:
        check(int(city['owner']) == 1, '伤害未超则归属不变')
    # 榜单独元
    s = FakeSession()
    await call(s, 31904, {'city_id': 5})
    d = s.last(31904)
    check(len(d['realm_list']) == 4 and d['my_realm'] == 1, 'R31904 四阵营榜')
    top = d['realm_list'][0]
    check(top['rank'] == 1 and top['dmg'] >= d['realm_list'][-1]['dmg'],
          '阵营榜按伤害降序')
    await call(s, 31905, {'city_id': 5})
    d = s.last(31905)
    check(d['my_rank'] >= 1 and d['my_dmg'] > 0 and len(d['role_list']) >= 2,
          'R31905 个人榜含自己名次与伤害')


async def test_ranks_and_detail():
    print('[排行/详情] S31902/S31903/S31908/S31909/S31910')
    s = FakeSession()
    await call(s, 31902, {'city_id': 5, 'cli_flag': 1})
    d = s.last(31902)
    check(d['city_id'] == 5 and d['cli_flag'] == 1 and d['realm'] in (1, 2),
          'R31902 城池详情回显归属')
    await call(s, 31903, {'city_id': 5, 'combat_seq': 1})
    check(s.last(31903)['total_combat_seq'] == 0, 'R31903 空对阵列表')
    await call(s, 31908)
    d = s.last(31908)
    check(len(d['rank_list']) == 4 and d['my_rank'] >= 1 and d['my_score'] > 0,
          f"R31908 阵营积分榜 (我方分数 {d['my_score']})")
    await call(s, 31909)
    d = s.last(31909)
    check(d['my_rank'] >= 1 and d['my_dmg'] > 0, 'R31909 个人伤害榜含自己')
    check(len(d['rank_list']) == 2, '榜上有两名攻击者')
    await call(s, 31910)
    check(s.last(31910)['rank_list'] == [], 'R31910 击杀榜已删除回空')


async def test_leader_ops():
    print('[指挥者] S31919 标记 + R31924 通知 / S31921 公告 / S31918 门槛')
    s = FakeSession()          # 阵营1 指挥者
    r2 = store.find_role_by_rid(2)
    s2 = FakeSession(r2)       # 阵营2 非指挥者(老二是阵营2第一个成员, 也是指挥者)
    await call(s, 31919, {'city_id': 6, 'flag': 1})
    r = s.last(31919)
    check(r['res'] == 1 and r['city_id'] == 6 and r['flag'] == 1, '标记成功')

    await call(s, 31901, {'type': 0})
    c6 = next(c for c in s.last(31901)['city_list'] if c['city_id'] == 6)
    check(c6['is_flag'] == 1, '主面板显示本方标记')
    # 标记是各阵营独立的: 阵营2 看不到阵营1 的标记
    await call(s2, 31901, {'type': 0})
    c6 = next(c for c in s2.last(31901)['city_list'] if c['city_id'] == 6)
    check(c6['is_flag'] == 0, '其他阵营看不到我方标记')

    await call(s, 31921, {'annoucement': '今晚集中打洛阳'})
    check(s.last(31921)['res'] == 1, '指挥者改公告成功')
    await call(s, 31918, {'min_lev': 80, 'min_fc': 1000})
    check(s.last(31918)['res'] == 1, '指挥者设置门槛成功')
    await call(s, 31917)
    check(s.last(31917)['min_lev'] == 80 and s.last(31917)['min_fc'] == 1000,
          'R31917 门槛回读')
    # 恢复默认, 避免影响其他用例
    await call(s, 31918, {'min_lev': 0, 'min_fc': 0})


async def test_order():
    print('[霸业之证] S31881/S31882 + 任务领奖/等级领奖/买级')
    s = FakeSession()
    s.role['gold'] = 10000
    await call(s, 31901, {'type': 0})  # login 任务 +1

    await call(s, 31881)
    d = s.last(31881)
    check(d['id'] == 1 and d['status'] == 1 and d['lev'] == 1, 'R31881 战令 1 级')
    check(len(d['lev_award_list']) == 50, '50 级等级奖励表')
    check(d['lev_award_list'][0]['exp'] == 1000, '每级 1000 经验')

    await call(s, 31882)
    d = s.last(31882)
    check(len(d['daily_tasks']) == 5 and len(d['week_tasks']) == 8
          and len(d['month_tasks']) == 9,
          f"日5/周8/赛季9 任务 (实际 {len(d['daily_tasks'])}/"
          f"{len(d['week_tasks'])}/{len(d['month_tasks'])})")
    login = next(t for t in d['daily_tasks'] if t['id'] == 1)
    check(login['status'] == 1 and login['value'] == 1, '登录任务可领取')

    await call(s, 31890, {'id': 1})  # 领登录任务 exp=200
    check(s.last(31890)['res'] == 1, 'R31890 领取成功')
    check(s.last(31893) is not None, 'R31893 刷新每日任务')
    o = s.role['siege']['order']
    check(o['exp'] == 200, f"霸业经验 +200 (实际 {o['exp']})")
    await call(s, 31890, {'id': 1})
    check(s.last(31890)['res'] == 0, '重复领取被拒')

    # 买 2 级: 600/级
    await call(s, 31886, {'num': 2})
    check(s.last(31886)['res'] == 1 and o['lev'] == 3, '元宝买 2 级成功')
    check(s.role['gold'] == 10000 - 1200, '扣 1200 元宝')

    # 买进阶: 无独立协议 (客户端走充值线), 由 GM 指令「战令进阶」激活, 直升 10 级
    from systems.social import _gm_exec
    lev0 = o['lev']
    await _gm_exec(s, '战令进阶')
    check(o['is_adv'] == 1, 'GM 战令进阶 is_adv 已激活')
    check(o['lev'] == min(50, lev0 + 10), f'直升 10 级 ({lev0} -> {o["lev"]})')
    msg = await _gm_exec(s, '战令进阶')
    check('已激活' in msg, '重复购买进阶被拒')

    # 领 1 级等级奖励 (军功 50)
    before = s.role.get('exploit', 0)
    await call(s, 31889, {'lev': 1})
    check(s.last(31889)['res'] == 1, 'R31889 等级奖励领取成功')
    check(s.role.get('exploit', 0) == before + 50, '军功 +50 入账')
    check(s.last(31883) is not None, 'R31883 刷新等级奖励状态')
    await call(s, 31889, {'lev': 1})
    check(s.last(31889)['res'] == 0, '等级奖励重复领取被拒')
    await call(s, 31889, {'lev': 20})
    check(s.last(31889)['res'] == 0, '未达到等级领取被拒 (进阶直升后 20 级仍未达)')

    await call(s, 31887)
    check(s.last(31887)['res'] == 1, 'R31887 每周奖励领取')
    # 一键领取: 前面攻城/布阵已积累进度, 有可领任务
    exp0 = o['exp'] + (o['lev'] - 1) * 1000
    await call(s, 31888)
    check(s.last(31888)['res'] == 1, 'R31888 一键领取成功')
    exp1 = o['exp'] + (o['lev'] - 1) * 1000
    check(exp1 > exp0, f'一键领取霸业经验增加 ({exp0} -> {exp1})')
    await call(s, 31888)
    check(s.last(31888)['res'] == 0, 'R31888 无可领时提示')


async def test_activity():
    print('[活跃任务] S19410/S19412/S19413')
    s = FakeSession()
    await call(s, 31901, {'type': 0})  # login 进度
    await call(s, 19410, {'activity_id': 5401})
    d = s.last(19410)
    check(d['activity_id'] == 5401 and d['status'] == 1, 'R19410 活动开启')
    check(len(d['task_list']) == 6 and d['finish_num_max'] == 6, '6 个活跃任务')
    login = next(t for t in d['task_list'] if t['id'] == 540101)
    check(login['status'] == 1 and login['progress'] == 1, '登录任务可领取')
    check(len(d['progress_list']) == 3, '3 档活跃宝箱')

    await call(s, 19412, {'id': 540101})
    check(s.last(19412)['res'] == 1, 'R19412 领取成功')
    check(s.last(19411)['status'] == 2, 'R19411 推送任务已领取')
    check(s.role.get('exploit', 0) >= 100, '军功奖励入账')

    # 累计伤害 75997 < 10万, 任务未完成
    await call(s, 19412, {'id': 540106})
    check(s.last(19412)['res'] == 0, '未完成任务领取被拒')

    # 宝箱需 finish_num 达标: 目前只完成 1 个任务
    await call(s, 19413, {'reward_num': 2})
    check(s.last(19413)['res'] == 0, '宝箱条件不足被拒')
    # 手动补满 2 个已领任务后领宝箱
    act = s.role['siege']['act']
    act['claimed'] = [540101, 540102]
    gold0 = s.role.get('gold', 0)
    await call(s, 19413, {'reward_num': 2})
    check(s.last(19413)['res'] == 1, '宝箱领取成功')
    check(s.role.get('gold', 0) == gold0 + 200, '宝箱元宝 +200')
    await call(s, 19413, {'reward_num': 2})
    check(s.last(19413)['res'] == 0, '宝箱重复领取被拒')


async def test_settlement():
    print('[结算] 每月 8/16/25 24:00 -> S31928 领取结算奖励')
    g = store.data['siege']
    # 把周期标记为 40 天前 -> 下一次访问触发结算清空
    old_key = siege._period(time.time() - 40 * 86400)[0]
    g['period'] = old_key

    s = FakeSession()
    await call(s, 31901, {'type': 0})
    g = store.data['siege']
    check(g['period'] != old_key, '跨周期后自动结算')
    check(len(g['settled']) == 1, '生成 1 期结算快照')
    c5 = g['cities']['5']
    check(int(c5['owner']) == 0 and not c5['dmg'], '城池状态与伤害榜已清空')
    check(not g['score'], '阵营积分榜已清空')

    # 主面板提示有可领结算奖励
    check(s.last(31901)['reward_time'] > 0, 'R31901 reward_time 提示可领奖')

    bag0 = len(s.role.get('bag', {}).get('items', [])) + s.role.get('gold', 0) \
        + s.role.get('coin', 0)
    await call(s, 31928)
    r = s.last(31928)
    check(r['res'] == 1, 'S31928 结算奖励领取成功')
    bag1 = len(s.role.get('bag', {}).get('items', [])) + s.role.get('gold', 0) \
        + s.role.get('coin', 0)
    check(bag1 > bag0, '排名奖励实际入账')
    await call(s, 31928)
    check(s.last(31928)['res'] == 0, '重复领取被拒')
    await call(s, 31901, {'type': 0})
    check(s.last(31901)['reward_time'] == 0, '领奖后 reward_time 清零')


async def main():
    cmds = [31901, 31902, 31903, 31904, 31905, 31906, 31907, 31908, 31909, 31910,
            31911, 31912, 31913, 31914, 31916, 31917, 31918, 31919, 31921, 31923,
            31925, 31928, 31881, 31882, 31886, 31887, 31888, 31889, 31890, 31891,
            31892, 19410, 19412, 19413]
    for cmd in cmds:
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print(f'[注册] {len(cmds)} 个处理器全部注册')

    old_accounts = store.data['accounts']
    old_siege = store.data.get('siege')
    old_save = store.save
    store.save = lambda: None  # 绝不写盘
    try:
        store.data['accounts'] = {'t': {'role': MAIN_ROLE}}
        store.data.pop('siege', None)

        await test_main_panel()
        await test_embattle_and_attack()
        await test_occupation_contest()
        await test_ranks_and_detail()
        await test_leader_ops()
        await test_order()
        await test_activity()
        await test_settlement()
    finally:
        store.save = old_save
        store.data['accounts'] = old_accounts
        if old_siege is None:
            store.data.pop('siege', None)
        else:
            store.data['siege'] = old_siege
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
