# 招募系统自测: 30401 基础信息 / 30402 抽将(免费/道具/元宝/十连/保底/积分)
# + 30301-30305 将军府招贤纳士与武将置换
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_recruit.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

from gamedata import gd
from proto.codec import Protocol
from systems.bag import role_bag, add_item_to_role

proto = Protocol()

FREE_CD = 86400
WAR_WINE, FAMOUS_WINE = 1000070, 1000080
ZHAOXIAN, ZHIHUAN = 1000120, 1000130


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
                     'gold': 99999}

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 每条响应必须可按 recv 表编码
        self.sent.append((cmd, data))

    def save_role(self):
        pass

    def last(self, cmd):
        for c, data in reversed(self.sent):
            if c == cmd:
                return data
        return None

    def all(self, cmd):
        return [data for c, data in self.sent if c == cmd]


async def call(s, cmd, d=None):
    fn = systems.HANDLERS[cmd]
    await fn(s, d or {})


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print('  ok -', msg)


def count_item(role, base_id):
    return sum(it['quantity'] for it in role_bag(role)['items']
               if it['base_id'] == base_id)


def hero_star(base_id):
    return int(gd.table('hero_data')['heroBase'][str(base_id)]['star'])


async def test_info():
    print('[30401] 招募基础信息')
    s = FakeSession()
    add_item_to_role(s.role, WAR_WINE, 7)
    add_item_to_role(s.role, FAMOUS_WINE, 3)
    await call(s, 30401)
    r = s.last(30401)
    check(r is not None, 'R30401 已回')
    check(r['free_war'] == 1 and r['free_famous'] == 1, '初始免费抽各 1 次')
    check(r['next_war_time'] == 0 and r['next_famous_time'] == 0, '冷却剩余 0')
    check(r['war_item_count'] == 7 and r['famous_item_count'] == 3,
          '道具抽次数 = 背包十年杜康/百年杜康数量')
    check(r['flag'] == 0 and r['init_left_times'] == 30, '保底: flag=0, 30 抽内必得 5 星')

    # 冷却中
    s.role['recruit'] = {'war_free_at': int(time.time()), 'famous_free_at': 0, 'pity': 5}
    await call(s, 30401)
    r = s.last(30401)
    check(r['free_war'] == 0 and 0 < r['next_war_time'] <= FREE_CD, '冷却中: free_war=0 + 剩余秒数')
    check(r['init_left_times'] == 25, '保底计数随 pity 递减 (30-5=25)')


async def test_free_draw():
    print('[30402] 免费抽 + 冷却中拒绝')
    s = FakeSession()
    await call(s, 30402, {'type': 1, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 1 and len(r['change_list']) == 1, '战将免费单抽成功')
    bid = r['change_list'][0]['base_id']
    check(str(bid) in gd.table('hero_data')['heroBase'], f'抽中武将 {bid} 真实存在于 heroBase')
    check(len(s.role['heroes']) == 1, '武将已进 role.heroes')
    check(s.all(20002), '推了 R20002 新武将')
    check(0 < r['next_war_time'] <= FREE_CD, '免费抽后进入冷却')

    # 冷却中且无道具 -> 拒绝
    n = len(s.role['heroes'])
    await call(s, 30402, {'type': 1, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 0 and len(s.role['heroes']) == n, '冷却中无道具: 拒绝且不发武将')

    # 名将免费抽
    await call(s, 30402, {'type': 3, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 1 and hero_star(r['change_list'][0]['base_id']) >= 3,
          '名将免费单抽成功, 卡池 3 星起步')
    check(r['next_famous_time'] > 0, '名将免费抽后进入冷却')


async def test_item_and_gold_draw():
    print('[30402] 道具抽 / 元宝抽 / 十连')
    s = FakeSession()
    s.role['recruit'] = {'war_free_at': int(time.time()),
                         'famous_free_at': int(time.time()), 'pity': 0}
    add_item_to_role(s.role, WAR_WINE, 2)
    await call(s, 30402, {'type': 1, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 1 and count_item(s.role, WAR_WINE) == 1, '战将道具抽: 扣 1 十年杜康')
    check(s.all(17001) or s.all(17002), '推了背包变更')

    # 名将道具十连
    add_item_to_role(s.role, FAMOUS_WINE, 10)
    gold0 = s.role['gold']
    await call(s, 30402, {'type': 3, 'times': 10})
    r = s.last(30402)
    check(r['res'] == 1 and len(r['change_list']) == 10, '名将十连: 出 10 张卡')
    check(count_item(s.role, FAMOUS_WINE) == 0 and s.role['gold'] == gold0,
          '十连优先扣 10 百年杜康, 不动元宝')
    check(s.role['recruit']['pity'] <= 10, '保底计数累计中')

    # 元宝单抽 (无道具)
    gold0 = s.role['gold']
    await call(s, 30402, {'type': 3, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 1 and s.role['gold'] == gold0 - 220, '名将元宝单抽: 扣 220 元宝')
    check(s.all(12001), '推了 R12001 元宝变更')

    # 元宝十连
    await call(s, 30402, {'type': 3, 'times': 10})
    check(s.role['gold'] == gold0 - 220 - 2000, '名将元宝十连: 扣 2000 元宝')

    # 元宝不足拒绝
    s.role['gold'] = 100
    n = len(s.role['heroes'])
    await call(s, 30402, {'type': 3, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 0 and len(s.role['heroes']) == n and s.role['gold'] == 100,
          '元宝不足: 拒绝, 不扣钱不发卡')


async def test_friend_and_point():
    print('[30402] 友情招募 / 积分招募')
    s = FakeSession()
    s.role['energy'] = 1500
    await call(s, 30402, {'type': 2, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 1 and s.role['energy'] == 1400, '友情单抽: 扣 100 友情点')
    check(hero_star(r['change_list'][0]['base_id']) >= 2, '友情卡池 2 星起步')
    await call(s, 30402, {'type': 2, 'times': 10})
    check(s.role['energy'] == 400, '友情十连: 扣 1000 友情点')
    s.role['energy'] = 50
    await call(s, 30402, {'type': 2, 'times': 1})
    check(s.last(30402)['res'] == 0, '友情点不足: 拒绝')

    # 积分招募: 名将抽攒积分, 1000 分换随机 5 星
    s2 = FakeSession()
    s2.role['recruit'] = {'war_free_at': 0, 'famous_free_at': int(time.time()), 'pity': 0}
    await call(s2, 30402, {'type': 4, 'times': 1})
    check(s2.last(30402)['res'] == 0, '积分不足: 拒绝')
    s2.role['call_score'] = 1000
    await call(s2, 30402, {'type': 4, 'times': 1})
    r = s2.last(30402)
    check(r['res'] == 1 and hero_star(r['change_list'][0]['base_id']) == 5,
          '积分招募: 必得 5 星')
    check(s2.role['call_score'] == 0, '扣 1000 招募积分')


async def test_pity_and_full():
    print('[30402] 名将保底 / 背包满')
    s = FakeSession()
    s.role['recruit'] = {'war_free_at': 0, 'famous_free_at': int(time.time()),
                         'pity': 29}  # 第 30 抽保底
    gold0 = s.role['gold']
    await call(s, 30402, {'type': 3, 'times': 1})
    r = s.last(30402)
    check(r['res'] == 1 and hero_star(r['change_list'][0]['base_id']) == 5,
          '第 30 抽保底必出 5 星')
    check(s.role['recruit']['pity'] == 0, '出 5 星后保底清零')
    check(r['init_left_times'] == 30, '保底计数重置为 30')

    # 背包满
    s2 = FakeSession()
    s2.role['heroes'] = [{'id': i + 1, 'base_id': 10101, 'lev': 1, 'star': 1, 'stage': 0}
                         for i in range(100)]
    await call(s2, 30402, {'type': 1, 'times': 1})
    r = s2.last(30402)
    check(r['res'] == 0 and r['msg'] == '武将背包剩余空间不足',
          '背包满: 拒绝且文案触发客户端扩充提示')


async def test_duplicate_hero():
    print('[30402] 重复武将处理 (无转化, 各自独立成升星材料)')
    s = FakeSession()
    s.role['hero_max_num'] = 10000  # 本case 不考虑背包上限
    add_item_to_role(s.role, WAR_WINE, 1000)
    # 反复抽, 直到出现重复 base_id (卡池仅 100 将, 几十抽内必撞)
    seen = {}
    dup_found = False
    for _ in range(20):
        await call(s, 30402, {'type': 1, 'times': 10})
        for c in s.last(30402)['change_list']:
            if c['base_id'] in seen:
                dup_found = True
            seen[c['base_id']] = seen.get(c['base_id'], 0) + 1
    check(dup_found, '60 发十连内出现重复武将')
    total = sum(seen.values())
    check(len(s.role['heroes']) == total, '重复武将不转碎片: 每张卡都是独立武将实体')


async def test_gnrl_summon():
    print('[30301] 将军府招贤纳士')
    s = FakeSession()
    await call(s, 30301, {'realm_id': 1, 'times': 1})
    check(s.last(30301)['res'] == 0, '无招贤令: 拒绝')

    add_item_to_role(s.role, ZHAOXIAN, 11)
    jade0 = int(s.role.get('jade', 0))
    await call(s, 30301, {'realm_id': 2, 'times': 1})
    r = s.last(30301)
    check(r['res'] == 1 and r['realm_id'] == 2, '单抽成功')
    check(count_item(s.role, ZHAOXIAN) == 10, '扣 1 招贤令')
    check(int(s.role.get('jade', 0)) == jade0 + 1, '必得 1 玉璧 (进 role.jade)')
    rw = s.last(17021)
    check(rw is not None and rw['notice_type'] == 5, '奖励走 R17021 notice_type=5')
    rwmap = {x['base_id']: x['num'] for x in rw['list']}
    check(rwmap.get(ZHIHUAN) == 20 and rwmap.get(18) == 1,
          '固定奖: 20 置换玉 + 1 玉璧(图标18)')
    frag = [b for b in rwmap if b not in (ZHIHUAN, 18)]
    check(len(frag) == 1, '随机奖: sheet5 抽 1 条碎片')
    sheet5 = gd.table('general_data')['5']
    row = [v for v in sheet5.values()
           if v['realm'] == 2 and v['item_id'] == frag[0] and v['number'] == rwmap[frag[0]]]
    check(bool(row), f'碎片 {frag[0]}x{rwmap[frag[0]]} 来自 sheet5 蜀国池')

    await call(s, 30301, {'realm_id': 1, 'times': 10})
    r = s.last(30301)
    check(r['res'] == 1 and count_item(s.role, ZHAOXIAN) == 0, '十连: 扣 10 招贤令')
    check(int(s.role.get('jade', 0)) == jade0 + 1 + 10, '十连必得 10 玉璧')
    check(s.last(30301) is not None and s.all(17021)[-1]['notice_type'] == 5, '十连奖励推送')

    await call(s, 30301, {'realm_id': 9, 'times': 1})
    check(s.last(30301)['res'] == 0, '非法国家: 拒绝')


def _make_swap_hero(s):
    """造一个 4 星魏将, 返回 hero id。"""
    from systems.hero import add_hero
    for bid, b in gd.table('hero_data')['heroBase'].items():
        if int(b.get('realm', 0)) == 1 and int(b.get('star', 0)) == 4 and not b.get('is_hidden'):
            h = add_hero(s.role, int(bid), 4)
            return h['id'], int(bid)
    raise AssertionError('heroBase 没有 4 星魏将')


async def test_gnrl_swap():
    print('[30302-30305] 武将置换')
    s = FakeSession()
    hid, old_bid = _make_swap_hero(s)

    await call(s, 30302)
    check(s.last(30302)['change_list'] == [], '初始无置换中武将')

    # 置换玉不足
    await call(s, 30303, {'id': hid})
    check(s.last(30303)['res'] == 0, '无置换玉: 拒绝')

    add_item_to_role(s.role, ZHIHUAN, 30)
    await call(s, 30303, {'id': hid})
    r = s.last(30303)
    check(r['res'] == 1 and r['id'] == hid and r['base_id'] != old_bid, '开始置换: 随机新武将')
    nb = gd.table('hero_data')['heroBase'][str(r['base_id'])]
    check(int(nb['realm']) == 1 and int(nb['star']) == 4, '新武将同国同星 (魏/4星)')
    check(count_item(s.role, ZHIHUAN) == 10, '扣 20 置换玉 (general_data sheet6)')

    # 查询恢复
    await call(s, 30302)
    cl = s.last(30302)['change_list']
    check(cl == [{'id': hid, 'base_id': r['base_id']}], '30302 能查到置换中状态')

    # 置换进行中不允许再开
    hid2, _ = _make_swap_hero(s)
    await call(s, 30303, {'id': hid2})
    check(s.last(30303)['res'] == 0, '已有置换进行中: 拒绝第二个')

    # 取消
    await call(s, 30305, {'id': hid})
    check(s.last(30305)['res'] == 1, '取消置换成功')
    await call(s, 30302)
    check(s.last(30302)['change_list'] == [], '取消后无置换中武将')
    hero = [h for h in s.role['heroes'] if h['id'] == hid][0]
    check(hero['base_id'] == old_bid, '取消后原武将不变')

    # 重新置换并保存 (取消后剩 10 置换玉, 补 20 再置换)
    add_item_to_role(s.role, ZHIHUAN, 20)
    await call(s, 30303, {'id': hid})
    r = s.last(30303)
    check(r['res'] == 1 and count_item(s.role, ZHIHUAN) == 10, '再次置换: 再扣 20 置换玉')
    new_bid = r['base_id']
    await call(s, 30304, {'id': hid})
    check(s.last(30304)['res'] == 1, '保存置换成功')
    hero = [h for h in s.role['heroes'] if h['id'] == hid][0]
    check(hero['base_id'] == new_bid, '保存后 base_id 已换成新武将 (等级/装备继承)')
    check(s.all(20002), '推了 R20002 同步新 base_id')

    # 低星武将不能置换
    from systems.hero import add_hero
    low = add_hero(s.role, 10101, 1)
    await call(s, 30303, {'id': low['id']})
    check(s.last(30303)['res'] == 0, '非 4/5 星武将: 拒绝置换')


async def main():
    for cmd in (30401, 30402, 30301, 30302, 30303, 30304, 30305):
        assert cmd in systems.HANDLERS, f'S{cmd} 未注册'
    await test_info()
    await test_free_draw()
    await test_item_and_gold_draw()
    await test_friend_and_point()
    await test_pity_and_full()
    await test_duplicate_hero()
    await test_gnrl_summon()
    await test_gnrl_swap()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
