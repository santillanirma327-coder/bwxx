# 杂项系统自测: 设置读写往返 / 问卷关闭 / 主城提示/应用宝/红包 / 录像点赞 /
#   地宫激活-驻留-下将-冷却-解锁-升级 / 秘境进场-结算-遗物-首领-推进-战令 /
#   幻境翻格-战斗-传送门-天眼-重置-商店
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
from gamedata import gd
from proto.codec import Protocol

systems.load_all()
proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 80, 'career': 1, 'sex': 1,
                     'coin': 0, 'hero_exp': 0, 'gold': 0}

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 响应必须能通过 recv 表严格编码
        self.sent.append((cmd, data))

    def save_role(self):
        pass


def run(cmd, s, d=None):
    asyncio.run(systems.HANDLERS[cmd](s, d or {}))


def take(s, cmd):
    for i, (c, data) in enumerate(s.sent):
        if c == cmd:
            return s.sent.pop(i)[1]
    raise AssertionError(f'未收到 R{cmd}, 已发: {[c for c, _ in s.sent]}')


failures = []


def check(label, cond, extra=''):
    if cond:
        print(f'[OK] {label}')
    else:
        failures.append(label)
        print(f'[FAIL] {label} {extra}')


def bag_count(role, base_id):
    return sum(it['quantity'] for it in role.get('bag', {}).get('items', [])
               if it['base_id'] == base_id)


# ============ 1. 设置: 读写往返 ============
s = FakeSession()
run(11101, s)
check('R11101 无存默认空串', take(s, 11101)['content'] == '')
run(11102, s, {'content': '{"music":0,"sound":1}'})
r = take(s, 11102)
check('R11102 保存成功', r['res'] == 1 and r['code'] == 0)
run(11101, s)
check('R11101 读回保存内容', take(s, 11101)['content'] == '{"music":0,"sound":1}')

# ============ 2. 问卷: 关闭态 ============
run(11141, s)
r = take(s, 11141)
check('R11141 问卷关闭', r['open'] == 0 and r['status'] == 0
      and r['start_time'] == 0 and r['end_time'] == 0, str(r))

# ============ 3. 主城 ============
run(11203, s)
check('R11203 提示列表为空', take(s, 11203)['type_list'] == [])
n0 = len(s.sent)
run(11204, s, {'type': 1})
check('S11204 无响应 (协议表无 R11204)', len(s.sent) == n0)
run(31005, s, {'type': 1})
r = take(s, 31005)
check('R31005 应用宝无礼包', r['type'] == 1 and r['res'] == 1
      and r['status'] == 0, str(r))
run(19229, s, {'activity_id': 3701})
r = take(s, 19229)
check('R19229 红包未开启 (status=2)', r['activity_id'] == 3701
      and r['status'] == 2 and r['is_show'] == 0, str(r))
run(19230, s)
check('R19230 领红包失败', take(s, 19230)['res'] == 0)

# ============ 4. 录像点赞 ============
run(14046, s)
check('R14046 剩余点赞 0', take(s, 14046)['like_num'] == 0)

# ============ 5. 地宫: 激活-驻留-升级-下将-冷却-解锁 ============
s = FakeSession()
run(12601, s)
r = take(s, 12601)
check('R12601 初始未激活/1 槽/330 级', r['active_status'] == 1
      and r['slot_num'] == 1 and r['dragon_level'] == 330
      and r['max_dragon_level'] == 330 and r['envoy_list'] == []
      and r['slot_hero_list'] == [], str(r))

run(12604, s)
check('R12604 激活成功', take(s, 12604)['res'] == 1)
r = take(s, 12601)  # 激活后重推
heroes = s.role['heroes']
check('激活后使者=等级最高武将 (5 初始)', r['active_status'] == 2
      and r['slot_num'] == 7 and len(r['envoy_list']) == len(heroes) == 5
      and r['slot_hero_list'][0]['put_lev'] == 330, str(r['envoy_list']))
run(12604, s)
check('重复激活拒绝', take(s, 12604)['res'] == 0)

# 驻留: 1-6 是使者槽拒绝, 7 号槽放入非使者武将
from systems.hero import add_hero
add_hero(s.role, heroes[0]['base_id'])  # 补 2 个武将 (使者 6 席, 7 将必有非使者)
add_hero(s.role, heroes[1]['base_id'])
run(12601, s)
envoy_ids = {e['hero_id'] for e in take(s, 12601)['envoy_list']}
free_hero = next(h for h in s.role['heroes'] if h['id'] not in envoy_ids)
run(12606, s, {'index': 1, 'hero_id': free_hero['id']})
check('使者槽驻留拒绝', take(s, 12606)['res'] == 0)
run(12606, s, {'index': 7, 'hero_id': free_hero['id']})
r = take(s, 12606)
check('R12606 驻留成功', r['res'] == 1 and r['index'] == 7
      and r['hero_id'] == free_hero['id'], str(r))
r = take(s, 12603)  # 驻留后推槽位列表
slot7 = next(x for x in r['slot_hero_list'] if x['index'] == 7)
check('R12603 7 号槽驻留武将', slot7['hero_id'] == free_hero['id']
      and slot7['put_lev'] == 330 and slot7['cd'] == 0, str(slot7))
run(12606, s, {'index': 7, 'hero_id': free_hero['id']})
check('重复驻留拒绝', take(s, 12606)['res'] == 0)

# 升级龙脉 (330→331: 扣武将经验+铜钱; 上限 = 330 + 5×觉醒武将数)
s.role['heroes'][0]['wake_lev'] = 1  # 觉醒 1 个 → 上限 335
upd = gd.table('dragon_vein_data')['update']['330']['upgrade_loss']
s.role['hero_exp'] = upd['0']['num']
s.role['coin'] = upd['1']['num']
run(12605, s)
r = take(s, 12605)
check('R12605 升级成功 331', r['res'] == 1 and r['dragon_level'] == 331, str(r))
check('升级扣光武将经验/铜钱', s.role['hero_exp'] == 0 and s.role['coin'] == 0)
take(s, 12603)
run(12605, s)
check('资源不足升级拒绝', take(s, 12605)['res'] == 0)

# 下将 → 槽位进冷却 → 元宝清冷却
run(12607, s, {'index': 7})
check('R12607 下将成功', take(s, 12607)['res'] == 1)
r = take(s, 12603)
slot7 = next(x for x in r['slot_hero_list'] if x['index'] == 7)
check('下将后槽位冷却中', slot7['hero_id'] == 0 and slot7['cd'] > 0, str(slot7))
run(12606, s, {'index': 7, 'hero_id': free_hero['id']})
check('冷却中驻留拒绝', take(s, 12606)['res'] == 0)
s.role['gold'] = 1000
run(12609, s, {'index': 7})
check('R12609 清冷却成功 (扣 200 元宝)', take(s, 12609)['res'] == 1
      and s.role['gold'] == 800, str(s.role['gold']))
take(s, 12603)
run(12606, s, {'index': 7, 'hero_id': free_hero['id']})
check('清冷却后可再驻留', take(s, 12606)['res'] == 1)
take(s, 12603)

# 解锁槽位 (slotExtend 第 1 档: 龙魂 1000420×100)
from systems.bag import add_item_to_role
add_item_to_role(s.role, 1000420, 100)
run(12608, s, {'index': 8})
check('R12608 解锁成功', take(s, 12608)['res'] == 1)
r = take(s, 12603)
run(12601, s)
r = take(s, 12601)
check('解锁后 slot_num=8 / unlock=1 / 龙魂扣光', r['slot_num'] == 8
      and r['player_unlock_num'] == 1 and bag_count(s.role, 1000420) == 0,
      str(r['slot_num']))
s.role['gold'] = 0  # 第 2 档需龙魂×150 或元宝×300, 都不够才拒绝
run(12608, s, {'index': 9})
check('龙魂元宝都不足解锁拒绝', take(s, 12608)['res'] == 0)

# ============ 6. 秘境: 进场-战斗结算-遗物-首领-推进-战令 ============
s = FakeSession()
run(20201, s)
r = take(s, 20201)
check('R20201 第 1 层开放/事件非空', r['layer'] == 1
      and r['is_activity_open'] == 1 and len(r['event_list']) > 0
      and r['reset_time'] > 0, str(len(r['event_list'])))
check('R20201 遗物/租赁为空, boss 宝箱未领', r['relic_list'] == []
      and r['rent_list'] == [] and r['boos_reward'][0]['status'] == 0
      and len(r['boos_reward'][0]['item_list']) > 0)
ev_cfg = gd.table('maze_data')['maze_event_data']
ev_pos = {int(e['index']): e for e in r['event_list']}
fight_pos = next(p for p, e in ev_pos.items()
                 if int(ev_cfg[str(e['event_id'])]['type']) == 1)
boss_pos = next(p for p, e in ev_pos.items()
                if int(ev_cfg[str(e['event_id'])]['type']) == 8)

run(20203, s, {'index': fight_pos})
r = take(s, 20203)
check('R20203 移动回显', r['res'] == 1 and r['index'] == fight_pos)
run(20206, s, {'index': fight_pos})
r = take(s, 20206)
check('R20206 敌方信息', r['index'] == fight_pos
      and len(r['enemy_hero_list']) == 2 and r['role_fc'] > 0
      and all(h['hp'] == h['hp_max'] for h in r['enemy_hero_list']))
run(20202, s, {'index': fight_pos, 'op_type': 1, 'arg_list': []})
check('R20202 开战标记已选', take(s, 20202)['res'] == 1)
take(s, 20208)
coin0, bag7_0 = s.role['coin'], bag_count(s.role, 7)
run(20205, s, {'index': fight_pos})
check('R20205 结算成功', take(s, 20205)['res'] == 1)
r = take(s, 20208)
ev = r['event_list'][0]
check('战斗后转待选遗物 (status=2, 3 个遗物)', ev['index'] == fight_pos
      and ev['status'] == 2 and len(ev['relic_list']) == 3, str(ev))
award = ev_cfg[str(ev_pos[fight_pos]['event_id'])]['award']
check('事件奖励入账 (秘境币+铜钱)', bag_count(s.role, 7) == bag7_0 + 50
      and s.role['coin'] == coin0 + 30000, str(s.role['coin']))
take(s, 20209)  # 结算时的遗物背包推送 (仍为空)

run(20212, s, {'index': fight_pos, 'relic_index': 1})
check('R20212 选遗物成功', take(s, 20212)['res'] == 1)
r = take(s, 20208)
check('选遗物后事件完成 (status=3)', r['event_list'][0]['status'] == 3)
r = take(s, 20209)
check('遗物入包', len(r['relic_list']) == 1 and r['relic_list'][0]['num'] == 1,
      str(r['relic_list']))
run(20205, s, {'index': fight_pos})
check('重复结算拒绝', take(s, 20205)['res'] == 0)

# 酒馆租赁
pub_pos = next((p for p, e in ev_pos.items()
                if int(ev_cfg[str(e['event_id'])]['type']) == 3), None)
check('第 1 层有酒馆事件', pub_pos is not None)
run(20210, s, {'index': pub_pos})
r = take(s, 20210)
check('R20210 酒馆刷 4 个武将', len(r['hero_list']) == 4, str(len(r['hero_list'])))
rent_hid = r['hero_list'][0]['id']
run(20202, s, {'index': pub_pos, 'op_type': 3,
               'arg_list': [{'arg': rent_hid}]})
check('R20202 租赁成功', take(s, 20202)['res'] == 1)
r = take(s, 20211)
check('R20211 租赁列表含该武将', len(r['rent_list']) == 1
      and r['rent_list'][0]['id'] == rent_hid)
run(20217, s)
r = take(s, 20217)
check('R20217 血量列表满血 (自有+租赁)', len(r['hp_list']) == 6
      and all(h['hp'] == 10000 for h in r['hp_list']), str(len(r['hp_list'])))

# 首领 → 领宝箱 → 进第 2 层
gold0 = s.role['gold']
run(20205, s, {'index': boss_pos})
check('首领结算成功', take(s, 20205)['res'] == 1)
r = take(s, 20208)
check('首领也出遗物 (status=2)', r['event_list'][0]['status'] == 2)
run(20212, s, {'index': boss_pos, 'relic_index': 1})
check('首领遗物选择成功', take(s, 20212)['res'] == 1)
take(s, 20208)
take(s, 20209)
run(20219, s)
check('R20219 领首领宝箱成功', take(s, 20219)['res'] == 1)
check('首领奖励入账 (元宝+50)', s.role['gold'] == gold0 + 50, str(s.role['gold']))
r = take(s, 20201)  # 推进后重推
check('进入第 2 层, 事件重新生成', r['layer'] == 2 and r['is_diff'] == 0
      and all(e['status'] == 0 for e in r['event_list']))
run(20220, s)
check('R20220 本轮未通关', take(s, 20220)['is_pass'] == 0)

# 秘境战令
run(20230, s)
r = take(s, 20230)
check('R20230 战令开放 (80≥75) / 经验累计 20', r['id'] == 1
      and r['status'] == 1 and r['exp'] == 20 and r['is_adv'] == 0
      and len(r['count_award']) > 0, str(r['exp']))
run(20232, s, {'exp': 0})  # 第一档 value=0
check('R20232 领 0 档成功', take(s, 20232)['res'] == 1)
run(20232, s, {'exp': 0})
check('重复领取拒绝', take(s, 20232)['res'] == 0)
run(20232, s, {'exp': 999999})
check('不存在档位拒绝', take(s, 20232)['res'] == 0)

# ============ 7. 幻境探索: 选难度/奖励-翻格-战斗-传送门-天眼-商店 ============
s = FakeSession()
run(20601, s)
r = take(s, 20601)
check('R20601 25 格/开放/初始数值', len(r['event_list']) == 25
      and r['is_activity_open'] == 1 and r['layer'] == 1
      and r['eyes_num'] == 2 and r['end_time'] > 0, str(len(r['event_list'])))
check('R20601 奖励三选一/宝箱预览', len(r['award_type']) == 3
      and len(r['next_award_list']) == 1)
types = {}
for e in r['event_list']:
    types[e['event_type']] = types.get(e['event_type'], 0) + 1
check('格子分布 (门1/普通4/精英5…)', types.get(6) == 1 and types.get(1) == 4
      and types.get(5) == 2 and types.get(2) == 6, str(types))
gate_idx = next(e['index'] for e in r['event_list'] if e['event_type'] == 6)
check('传送门初始可见 (status=2)',
      next(e for e in r['event_list'] if e['index'] == gate_idx)['status'] == 2)

run(20603, s, {'diff': 1})
r = take(s, 20603)
check('R20603 选困难难度', r['res'] == 1 and r['diff'] == 1)
take(s, 20606)
take(s, 20602)
run(20604, s, {'select_award': 1})
r = take(s, 20604)
check('R20604 选通关奖励', r['res'] == 1 and r['select_award'] == 1)

cells = s.role['elr']['cells']
money_idx = next(i + 1 for i, c in enumerate(cells)
                 if c['event_type'] == 4 and c['status'] == 1)
fight_idx = next(i + 1 for i, c in enumerate(cells)
                 if c['event_type'] == 1 and c['status'] == 1)
run(20605, s, {'index': money_idx, 'op_type': 1})
r = take(s, 20605)
check('翻卦币格成功', r['res'] == 1 and r['index'] == money_idx)
r = take(s, 20606)
check('翻格后 status=4', r['event_list'][0]['index'] == money_idx
      and r['event_list'][0]['status'] == 4)
r = take(s, 20602)
check('卦币 +20', r['trigrams_money'] == 20, str(r))

run(20605, s, {'index': fight_idx, 'op_type': 1})
check('翻战斗格成功', take(s, 20605)['res'] == 1)
r = take(s, 20606)
check('战斗格翻开后待战 (status=3)', r['event_list'][0]['status'] == 3)
take(s, 20602)
run(20608, s, {'index': fight_idx})
r = take(s, 20608)
check('R20608 敌方信息+奖励预览', r['index'] == fight_idx
      and len(r['enemy_hero_list']) == 2 and len(r['award_list']) == 1)
run(20605, s, {'index': fight_idx, 'op_type': 2})
check('战斗结算成功', take(s, 20605)['res'] == 1)
r = take(s, 20606)
check('战斗格完成后 status=4', r['event_list'][0]['status'] == 4)
r = take(s, 20602)
check('战斗得卦币 30 + 卦灵 1', r['trigrams_money'] == 50
      and r['gualing_num'] == 1, str(r))
run(20605, s, {'index': fight_idx, 'op_type': 2})
check('重复战斗结算拒绝', take(s, 20605)['res'] == 0)

run(20607, s)
check('R20607 天眼透视成功', take(s, 20607)['res'] == 1)
r = take(s, 20602)
check('天眼 -1', r['eyes_num'] == 1, str(r))
take(s, 20606)

# 传送门进下一层 (选了 award_sel=1 → 发龙魂 1000420×50)
run(20605, s, {'index': gate_idx, 'op_type': 3})
check('传送门进下一层', take(s, 20605)['res'] == 1)
r = take(s, 20606)
check('第 2 层格子重生成', r['layer'] == 2 and len(r['event_list']) == 25)
take(s, 20602)
check('通关奖励龙魂入袋', bag_count(s.role, 1000420) == 50,
      str(bag_count(s.role, 1000420)))

# 商店: 卦币购买
run(20612, s)
r = take(s, 20612)
check('R20612 商店 3 档/开放', r['status'] == 1 and len(r['buy_list']) == 3
      and all(b['cost_bid'] == 80 and b['had_num'] == 0 for b in r['buy_list']))
s.role['elr']['money'] = 1000
run(20613, s, {'shop_id': 1, 'num': 1})
r = take(s, 20613)
check('R20613 购买成功 (回已购总数)', r['res'] == 1 and r['num'] == 1, str(r))
check('扣卦币 100 / 进阶丹+10', s.role['elr']['money'] == 900
      and bag_count(s.role, 1000050) == 10)
run(20613, s, {'shop_id': 99, 'num': 1})
check('不存在商品拒绝', take(s, 20613)['res'] == 0)

run(20610, s)
r = take(s, 20610)
check('R20610 排行只有自己', r['my_rank'] == 1 and r['my_layer'] == 1
      and len(r['rank_list']) == 1 and r['rank_list'][0]['name'] == 't', str(r))
run(20611, s)
r = take(s, 20611)
check('R20611 排行奖励档位', r['my_rank'] == 1 and len(r['rank_list']) == 10
      and r['rank_list'][0]['rank_min'] == 1, str(len(r['rank_list'])))
run(20614, s)
r = take(s, 20614)
check('R20614 卦象属性空态', r['base_attr'] == [] and r['ext_attr'] == [])
run(20615, s)
check('R20615 空包', take(s, 20615) == {})

# 重置回第一层 (消耗 item 79)
run(20609, s, {'reset_type': 2})
check('无道具重置拒绝', take(s, 20609)['res'] == 0)
add_item_to_role(s.role, 79, 1)
run(20609, s, {'reset_type': 2})
check('R20609 重置回第一层', take(s, 20609)['res'] == 1)
r = take(s, 20601)
check('重置后 layer=1 / 道具扣掉', r['layer'] == 1
      and r['reset_layer_num'] == 0, str(r['layer']))

print()
if failures:
    print(f'{len(failures)} 项失败: {failures}')
    sys.exit(1)
print('全部通过')
