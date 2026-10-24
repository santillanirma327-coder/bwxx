# 武将系统自测: FakeSession 直调处理器, 不连真服务器。
# 覆盖: ensure_heroes 初始队伍 -> S20000 列表(编码验证) -> 详情 -> 升级 -> 进阶 -> 升星 -> 空列表协议。
# 运行: cd server && PYTHONIOENCODING=utf-8 python tests\test_hero.py
import asyncio
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
systems.load_all()

from proto.codec import Protocol
from systems import hero as hero_mod

proto = Protocol()


class FakeSession:
    account = 'tester'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 1, 'career': 1, 'sex': 1}
        self.saved = 0

    async def send(self, cmd, data):
        # 每条响应都按 recv 表真实编码一遍, 结构错了这里直接抛 ProtoError
        proto.encode_packet('recv', cmd, data)
        self.sent.append((cmd, data))

    def save_role(self):
        self.saved += 1

    def last(self, cmd):
        for c, d in reversed(self.sent):
            if c == cmd:
                return d
        raise AssertionError(f'未收到 R{cmd}, 已发: {[c for c, _ in self.sent]}')


def check(cond, msg):
    assert cond, msg
    print(f'  ok: {msg}')


async def main():
    s = FakeSession()

    print('1. ensure_heroes 发初始队伍')
    heroes = hero_mod.ensure_heroes(s.role)
    check(len(heroes) == 5, f'发放 5 个初始武将: {[h["base_id"] for h in heroes]}')
    ids = [h['id'] for h in heroes]
    check(len(set(ids)) == 5, f'id 唯一: {ids}')
    realms = set()
    for h in heroes:
        base = hero_mod.hero_base(h['base_id'])
        check(base is not None, f'base_id {h["base_id"]} 真实存在于 heroBase')
        realms.add(int(base['realm']))
        check(h['lev'] == 1 and h['star'] >= 1, f'{base["name"]} 初始 lev/star 合法')
    check(len(realms) >= 4, f'覆盖 {len(realms)} 个不同阵营: {sorted(realms)}')
    names = [hero_mod.hero_base(h['base_id'])['name'] for h in heroes]
    print(f'     初始队伍: {[(h["base_id"], n) for h, n in zip(heroes, names)]}')
    again = hero_mod.ensure_heroes(s.role)
    check(again is heroes and len(again) == 5, 'ensure_heroes 幂等, 不重复发放')

    print('2. S20000 武将列表')
    await systems.HANDLERS[20000](s, {})
    r = s.last(20000)
    check(len(r['list']) == 5, 'R20000 返回 5 个武将')
    check(r['max_num'] == 100 and r['buy_count'] == 0, 'max_num/buy_count 默认值')
    h0 = r['list'][0]
    for key in ('id', 'base_id', 'realm', 'career', 'name', 'lev', 'stage', 'star',
                'fc', 'field_list', 'lock_status', 'replace_status', 'arena_status',
                'attr_list', 'eqm_list', 'weapon_list', 'jinnang_list', 'seal_list',
                'skin_id', 'wake_lev', 'jade_list', 'horse_list',
                'dragon_vein_status', 'dragon_weapon_lev', 'dragon_eqm_list',
                'dragon_slot', 'soul_id', 'tactics_list', 'dragon_seal_list',
                'link_id', 'brave_soul_status', 'brave_soul_lev', 'rune_id', 'soul_list'):
        check(key in h0, f'R20000.list[0] 含字段 {key}')
    check(h0['fc'] > 0 and h0['name'], f'fc/name 有效: {h0["name"]} fc={h0["fc"]}')
    attr_keys = {a['key'] for a in h0['attr_list']}
    check({11, 13, 29, 30} <= attr_keys, f'attr_list 含 hp/dmg/双防: {sorted(attr_keys)}')

    print('3. S20001 武将详情')
    await systems.HANDLERS[20001](s, {'id': ids[0]})
    r = s.last(20001)
    check(r['id'] == ids[0] and r['base_id'] == heroes[0]['base_id'], 'R20001 详情一致')

    print('4. S20004 升级')
    hero = heroes[0]
    await systems.HANDLERS[20004](s, {'id': hero['id']})
    r = s.last(20004)
    check(r['res'] == 1 and r['lev'] == 2, f'升级成功 lev=2: {r}')
    check(hero['lev'] == 2, '存档 lev 已落')
    check(s.role.get('hero_exp') == 99999 - 12, f'扣 hero_exp 12 (career1 lev1): {s.role.get("hero_exp")}')
    upd = s.last(20002)
    check(upd['flag'] == 1 and upd['list'][0]['lev'] == 2, 'R20002 增量推送新等级')

    print('5. 等级上限拦截 (star1/stage0 上限 30)')
    hero['lev'] = 30
    await systems.HANDLERS[20004](s, {'id': hero['id']})
    r = s.last(20004)
    check(r['res'] == 0 and r['lev'] == 30, f'到顶拒绝: {r["msg"]}')

    print('6. S20005 进阶')
    await systems.HANDLERS[20005](s, {'id': hero['id']})
    r = s.last(20005)
    check(r['res'] == 1 and r['stage'] == 1, f'进阶成功 stage=1: {r}')
    base = hero_mod.hero_base(hero['base_id'])
    cap = min(hero['star'], int(base['max_star']), 6)
    if cap <= 1:
        await systems.HANDLERS[20005](s, {'id': hero['id']})
        r = s.last(20005)
        check(r['res'] == 0, f'到达阶上限(cap={cap})拒绝: {r["msg"]}')
    # 进阶后等级上限提升 (star1 stage1 -> 40), 可继续升级
    await systems.HANDLERS[20004](s, {'id': hero['id']})
    r = s.last(20004)
    check(r['res'] == 1 and r['lev'] == 31, '进阶后可继续升级 lev=31')

    print('7. S20008 面板进阶 (目标阶)')
    hero2 = heroes[1]
    hero2['lev'] = 30
    await systems.HANDLERS[20008](s, {'id': hero2['id'], 'stage': 1})
    r = s.last(20008)
    check(r['stage'] == 1 and len(r['attr_list']) >= 4, f'R20008 回目标阶+属性: stage={r["stage"]}')

    print('8. S20006 升星 (消耗材料武将)')
    target, material = heroes[2], heroes[3]
    old_len = len(s.role['heroes'])
    await systems.HANDLERS[20006](s, {
        'id': target['id'],
        'loss_list': [{'ids': [{'id': material['id']}], 'item_ids': []}],
    })
    r = s.last(20006)
    check(r['res'] == 1 and r['star'] == target['star'], f'升星成功 star={r["star"]}')
    check(len(s.role['heroes']) == old_len - 1, '材料武将已消耗')
    rm = s.last(20003)
    check(rm['ids'][0]['id'] == material['id'], 'R20003 推送移除材料武将')
    # 材料不存在 -> 拒绝
    await systems.HANDLERS[20006](s, {
        'id': target['id'],
        'loss_list': [{'ids': [{'id': 999999}], 'item_ids': []}],
    })
    r = s.last(20006)
    check(r['res'] == 0, f'材料无效拒绝: {r["msg"]}')

    print('9. S20009 升星预览 (不改存档)')
    star_before = target['star']
    await systems.HANDLERS[20009](s, {'id': target['id'], 'star': star_before + 1})
    r = s.last(20009)
    check(r['star'] == star_before + 1 and target['star'] == star_before, '预览不落存档')

    print('10. S20007 扩位 / S20901 / S20902 / S20063')
    await systems.HANDLERS[20007](s, {})
    r = s.last(20007)
    check(r['res'] == 1 and r['max_num'] == 101 and r['buy_count'] == 1, '扩位成功')
    await systems.HANDLERS[20901](s, {})
    check(s.last(20901)['rune_list'] == [], 'R20901 空符文列表')
    await systems.HANDLERS[20902](s, {})
    check(s.last(20902)['book_list'] == [], 'R20902 空图鉴列表')
    await systems.HANDLERS[20063](s, {})
    check(s.last(20063)['horse_book_list'] == [], 'R20063 空马书列表')

    print('11. 不存在的武将')
    await systems.HANDLERS[20004](s, {'id': 424242})
    check(s.last(20004)['res'] == 0, '升级不存在武将拒绝')
    check(s.saved > 0, f'save_role 被调用 {s.saved} 次')

    print()
    print('全部通过: 武将系统 (列表/详情/升级/进阶/升星/预览/扩位/空列表) 正常')


asyncio.run(main())
