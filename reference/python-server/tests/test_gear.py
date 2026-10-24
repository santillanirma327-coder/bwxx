# 养成进阶系统自测 (systems/gear.py): 战法 127xx / 兵法 211xx / 神兵 208xx
#   / 阁楼星天赋 128xx / 兵符秘境 1115x / 兵符战令 2092x
#
# FakeSession 直调协议处理器, 每条响应都过 proto.codec.Protocol().encode_packet('recv')
# 严格编码验证。覆盖: 各系统进场查询结构完整 + 一次升级/激活操作到账 + 失败分支。
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
from proto.codec import Protocol
from systems.bag import add_item_to_role

systems.load_all()

proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 60, 'career': 1, 'sex': 1}

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 响应必须能通过 recv 表严格编码
        self.sent.append((cmd, data))

    def save_role(self):
        pass


def run(cmd, s, d):
    """调用处理器, 返回期间发出的所有 (cmd, data)。"""
    s.sent.clear()
    asyncio.run(systems.HANDLERS[cmd](s, d))
    return list(s.sent)


def last(sent, cmd):
    return [d for c, d in sent if c == cmd][-1]


def bag_num(role, base_id):
    return sum(it['quantity'] for it in role.get('bag', {}).get('items', [])
               if it['base_id'] == base_id)


failures = []


def check(label, cond, extra=''):
    if cond:
        print(f'[OK] {label}')
    else:
        failures.append(label)
        print(f'[FAIL] {label} {extra}')


# ============================ 战法 127xx ============================

s = FakeSession()
r = last(run(12701, s, {}), 12701)
check('R12701 初始无已激活战法', r['tactics_list'] == [])
check('R12701 进度档 3 个品质', [p['color'] for p in r['progress_list']] == [4, 5, 6],
      str(r['progress_list']))
check('R12701 进度档字段完整', all(
    p['active_num'] == 0 and p['active_num_max'] > 0 and 'loss' in p
    for p in r['progress_list']))
check('R12701 橙色首档无消耗/红金首档有战法令消耗',
      r['progress_list'][0]['loss'] == [] and
      r['progress_list'][1]['loss'] == [{'base_id': 8000900, 'num': 30}],
      str(r['progress_list']))

# 等级不足 (open_lev=95)
r = last(run(12702, s, {'color': 4}), 12702)
check('S12702 等级不足拒绝', r['res'] == 0 and r['msg'], str(r))

s.role['lev'] = 200
r = last(run(12702, s, {'color': 4}), 12702)
first_tac = r['base_id']
check('S12702 橙色第1次激活成功', r['res'] == 1 and first_tac > 0, str(r))
r = last(run(12702, s, {'color': 4}), 12702)
check('S12702 橙色第2次激活成功', r['res'] == 1 and r['base_id'] != first_tac, str(r))
check('激活后 R12701 重推 2 条', len(last(run(12701, s, {}), 12701)['tactics_list']) == 2)

# 第3档需要 3 个资质9武将, 初始队伍不满足
r = last(run(12702, s, {'color': 4}), 12702)
check('S12702 第3档激活条件拦截', r['res'] == 0 and '资质9' in r['msg'], str(r))

hid = s.role['heroes'][0]['id']
r = last(run(12704, s, {'hero_id': hid}), 12704)
check('R12704 已激活战法 pos=0 可穿戴', len(r['list']) == 2 and
      all(x['pos'] == 0 and x['hero_name'] for x in r['list']), str(r['list']))

r = last(run(12703, s, {'hero_id': hid, 'pos': 2}), 12703)
check('S12703 2号位需10星解锁', r['res'] == 0 and r['msg'], str(r))

sent = run(12705, s, {'base_id': first_tac, 'hero_id': hid, 'pos': 1})
r = last(sent, 12705)
check('S12705 穿戴成功', r['res'] == 1 and r['pos'] == 1, str(r))
check('穿戴推 R20002 刷新武将', any(c == 20002 for c, _ in sent))
check('武将实体同步 tactics_list',
      s.role['heroes'][0]['tactics_list'] == [{'pos': 1, 'base_id': first_tac}],
      str(s.role['heroes'][0].get('tactics_list')))
r = last(run(12704, s, {'hero_id': hid}), 12704)
check('R12704 已穿戴 pos=1', any(x['base_id'] == first_tac and x['pos'] == 1
                                 for x in r['list']), str(r['list']))
r = last(run(12710, s, {}), 12710)
check('R12710 穿戴武将列表', r['list'] == [{'hero_id': hid}], str(r))

r = last(run(12706, s, {'src_hero_id': hid, 'src_pos': 1,
                        'tar_hero_id': hid, 'tar_pos': 2}), 12706)
check('S12706 互换成功', r['res'] == 1, str(r))
r = last(run(12704, s, {'hero_id': hid}), 12704)
check('互换后 pos=2', any(x['base_id'] == first_tac and x['pos'] == 2
                         for x in r['list']), str(r['list']))

r = last(run(12707, s, {'hero_id': hid, 'pos': 2}), 12707)
check('S12707 卸下成功', r['res'] == 1, str(r))
check('卸下后 R12710 为空', last(run(12710, s, {}), 12710)['list'] == [])

r = last(run(12708, s, {}), 12708)
check('R12708 图鉴 14 条均未集齐', len(r['book_list']) == 14 and
      all(b['status'] == 0 or b['status'] == 1 for b in r['book_list']), str(r['book_list'][:2]))
r = last(run(12709, s, {'base_id': 1}), 12709)
check('S12709 未集齐不可领取', r['res'] == 0 and r['msg'], str(r))

# ============================ 兵法 211xx ============================

s = FakeSession()
r = last(run(21101, s, {}), 21101)
check('R21101 初始只有兵法1 (0星0阶0级)',
      r['method_list'] == [{'id': 1, 'star': 0, 'step': 0, 'level': 0}], str(r))

r = last(run(21102, s, {'id': 2}), 21102)
check('S21102 未激活兵法拒绝', r['res'] == 0 and r['msg'], str(r))
r = last(run(21102, s, {'id': 1}), 21102)
check('S21102 无兵法残卷拒绝', r['res'] == 0 and r['msg'], str(r))

add_item_to_role(s.role, 1000140, 200000)
add_item_to_role(s.role, 1000141, 200000)  # 满级进阶档还要兵法秘籍
r = last(run(21102, s, {'id': 1}), 21102)
check('S21102 研习成功 level=1', r['res'] == 1 and r['level'] == 1 and
      r['star'] == 0 and r['step'] == 0, str(r))
check('研习扣残卷 450', bag_num(s.role, 1000140) == 200000 - 450,
      str(bag_num(s.role, 1000140)))

for _ in range(6):  # 再研习6次: level 满6 -> step 1
    r = last(run(21102, s, {'id': 1}), 21102)
check('满级进阶 step=1 level=0', r['res'] == 1 and r['step'] == 1 and r['level'] == 0, str(r))

for _ in range(63):  # 再升 9 个 step -> star 1
    r = last(run(21102, s, {'id': 1}), 21102)
check('满阶升星 star=1', r['res'] == 1 and r['star'] == 1 and
      r['step'] == 0 and r['level'] == 0, str(r))
r = last(run(21101, s, {}), 21101)
check('兵法1达1星后兵法2自动激活', [m['id'] for m in r['method_list']] == [1, 2],
      str(r['method_list']))

# ============================ 神兵·将星录 208xx ============================

s = FakeSession()
r = last(run(20800, s, {}), 20800)
check('R20800 四个组', [g['group_id'] for g in r['group_list']] == [1, 2, 3, 4], str(r))
check('R20800 初始空', all(g['soul_book_value'] == 0 and g['soul_list'] == [] and
                           g['skill_list'] == [] and g['collection_list'] == []
                           for g in r['group_list']) and r['attr_list'] == [])

r = last(run(20802, s, {'group_id': 1, 'soul_id': 1}), 20802)
check('S20802 无将星卡拒绝', r['res'] == 0 and r['msg'], str(r))

add_item_to_role(s.role, 3103010, 5)
sent = run(20802, s, {'group_id': 1, 'soul_id': 1})
r = last(sent, 20802)
check('S20802 激活将星成功', r['res'] == 1, str(r))
check('激活推 R20801', any(c == 20801 for c, _ in sent))
r = last(run(20800, s, {}), 20800)
g1 = r['group_list'][0]
check('将星0星入账 魂值1 属性+300生命',
      g1['soul_list'] == [{'soul_id': 1, 'star': 0}] and g1['soul_book_value'] == 1 and
      g1['attr_list'] == [{'key': 11, 'value': 300}] and
      r['attr_list'] == [{'key': 11, 'value': 300}], str(g1))
check('激活扣将星卡', bag_num(s.role, 3103010) == 4, str(bag_num(s.role, 3103010)))

r = last(run(20802, s, {'group_id': 1, 'soul_id': 1}), 20802)
check('S20802 重复激活拒绝', r['res'] == 0, str(r))
r = last(run(20803, s, {'group_id': 1, 'soul_id': 1}), 20803)
check('S20803 升星成功 star=1', r['res'] == 1, str(r))
g1 = last(run(20800, s, {}), 20800)['group_list'][0]
check('升星后属性+600生命', g1['soul_list'][0]['star'] == 1 and
      g1['attr_list'] == [{'key': 11, 'value': 600}], str(g1))

r = last(run(20804, s, {'group_id': 1, 'skill_id': 1}), 20804)
check('S20804 魂值不足拒绝', r['res'] == 0 and '魂值' in r['msg'], str(r))
r = last(run(20805, s, {'group_id': 1, 'skill_id': 1}), 20805)
check('S20805 未激活技能重置拒绝', r['res'] == 0, str(r))

r = last(run(20807, s, {'group_id': 1, 'soul_id': 1, 'type': 1}), 20807)
check('S20807 加入心愿单', r['res'] == 1 and
      last(run(20800, s, {}), 20800)['group_list'][0]['collection_list'] ==
      [{'soul_id': 1}], str(r))
r = last(run(20807, s, {'group_id': 1, 'soul_id': 1, 'type': 0}), 20807)
check('S20807 移出心愿单', r['res'] == 1 and
      last(run(20800, s, {}), 20800)['group_list'][0]['collection_list'] == [], str(r))

r = last(run(20806, s, {'group_id': 1}), 20806)
check('S20806 整组重生成功', r['res'] == 1, str(r))
g1 = last(run(20800, s, {}), 20800)['group_list'][0]
check('重生清空并返还 (star1 return x2)', g1['soul_list'] == [] and
      bag_num(s.role, 3103010) == 5, str(bag_num(s.role, 3103010)))

# ============================ 阁楼星天赋 128xx ============================

s = FakeSession()
r = last(run(12801, s, {}), 12801)
check('R12801 开启 + 4 座阁楼', r['is_open'] == 1 and
      [a['id'] for a in r['hero_attic_list']] == [1, 2, 3, 4], str(r['is_open']))
a1 = r['hero_attic_list'][0]
check('R12801 初始 0 星 4 条进度 max=150', a1['star'] == 0 and
      a1['progress_list'] == [{'type': t, 'val': 0, 'max': 150} for t in (1, 2, 3, 4)],
      str(a1))

r = last(run(12803, s, {'id': 1, 'times': 1}), 12803)
check('S12803 无武牌拒绝', r['res'] == 0 and r['msg'], str(r))
r = last(run(12804, s, {'id': 1}), 12804)
check('S12804 进度未满拒绝', r['res'] == 0 and r['msg'], str(r))

add_item_to_role(s.role, 8001001, 3000)
sent = run(12803, s, {'id': 1, 'times': 5})
r = last(sent, 12803)
check('S12803 培养5次成功', r['res'] == 1 and 5 <= len(r['add_list']) <= 10, str(r))
check('培养推 R12802', any(c == 12802 for c, _ in sent))
a1 = last(run(12801, s, {}), 12801)['hero_attic_list'][0]
check('进度到账', sum(p['val'] for p in a1['progress_list']) == len(r['add_list']),
      str(a1['progress_list']))

run(12803, s, {'id': 1, 'times': 600})  # 灌满 4x150
a1 = last(run(12801, s, {}), 12801)['hero_attic_list'][0]
check('四条进度灌满', all(p['val'] == p['max'] for p in a1['progress_list']),
      str(a1['progress_list']))
r = last(run(12804, s, {'id': 1}), 12804)
check('S12804 无武阁令拒绝', r['res'] == 0 and '武阁令' in r['msg'], str(r))

add_item_to_role(s.role, 8001002, 30)
sent = run(12804, s, {'id': 1})
r = last(sent, 12804)
check('S12804 升星成功', r['res'] == 1, str(r))
r2 = last(sent, 12802)
check('升星推 R12802 update_type=1 star=1 进度清零',
      r2['update_type'] == 1 and r2['hero_attic_list'][0]['star'] == 1 and
      all(p['val'] == 0 and p['max'] == 250 for p in r2['hero_attic_list'][0]['progress_list']),
      str(r2))

# ============================ 兵符秘境 1115x + 战令 2092x ============================

s = FakeSession()
r = last(run(11150, s, {}), 11150)
check('R11150 初始次数/楼层', r['fight_times'] == 2 and r['buy_times'] == 3 and
      r['cur_id'] == 1001 and r['week_score'] == 0 and 1 <= r['week_day'] <= 7, str(r))

r = last(run(11152, s, {'floor_id': 1001}), 11152)
check('R11152 楼层详情', r['res'] == 1 and '幽境' in r['floor_name'] and
      r['pre_id'] == 0 and r['next_id'] == 1002 and r['is_pass'] == 0, str(r))
r = last(run(11152, s, {'floor_id': 999999}), 11152)
check('R11152 不存在楼层', r['res'] == 0, str(r))

r = last(run(11151, s, {'floor_id': 1001}), 11151)
check('R11151 战斗未开放明确失败', r['res'] == 0 and r['msg'], str(r))

r = last(run(11153, s, {}), 11153)
check('S11153 无元宝拒绝', r['res'] == 0 and r['msg'], str(r))
s.role['gold'] = 100
r = last(run(11153, s, {}), 11153)
check('S11153 购买成功 次数+1 扣50元宝', r['res'] == 1 and r['fight_times'] == 3 and
      r['buy_times'] == 2 and s.role['gold'] == 50, str(r))

r = last(run(11156, s, {'list': [{'type': 46, 'pos_list': [{'pos': 1, 'id': 1},
                                                             {'pos': 2, 'id': 2}]}]}), 11156)
check('S11156 布阵保存', r['res'] == 1, str(r))
r = last(run(11157, s, {}), 11157)
check('S11157 布阵读取', r['list'] == [{'type': 46, 'pos_list': [
    {'pos': 1, 'id': 1}, {'pos': 2, 'id': 2}]}], str(r))

r = last(run(11154, s, {}), 11154)
check('R11154 空榜+自己积分', r['rank_list'] == [] and r['my_rank'] == 0 and
      r['my_score'] == 0, str(r))
r = last(run(11155, s, {'id': 1001, 'index': 1}), 11155)
check('R11155 战报翻页回显', r['res'] == 1 and r['id'] == 1001 and r['index'] == 1, str(r))

r = last(run(20920, s, {}), 20920)
check('R20920 战令开启', r['id'] == 1 and r['status'] == 1 and r['exp'] == 0 and
      r['is_adv'] == 0 and r['end_time'] > 0, str(r))
check('R20920 档位列表', len(r['count_award']) == 31 and
      r['count_award'][0] == {'exp': 0, 'is_reward': 0, 'is_adv_reward': 0},
      str(r['count_award'][:2]))

sent = run(20922, s, {'exp': 0})
r = last(sent, 20922)
check('S20922 领取0档成功', r['res'] == 1, str(r))
check('领取推 R20921 刷新状态', last(sent, 20921)['exp_award'][0]['is_reward'] == 1)
check('奖励到账 (88 x300)', bag_num(s.role, 88) == 300, str(bag_num(s.role, 88)))
r = last(run(20922, s, {'exp': 0}), 20922)
check('S20922 重复领取拒绝', r['res'] == 0 and r['msg'], str(r))
r = last(run(20922, s, {'exp': 3}), 20922)
check('S20922 历练值不足拒绝', r['res'] == 0 and r['msg'], str(r))

print()
if failures:
    print(f'{len(failures)} 项失败: {failures}')
    sys.exit(1)
print('全部通过')
