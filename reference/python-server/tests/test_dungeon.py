# 日常副本 + 远征(无尽试炼)系统自测:
#   5+1 种副本类型列表 / 总览 / 挑战胜利扣次数发奖励 / 次数耗尽拒绝 /
#   购买次数 / 扫荡校验 / 前置关卡校验 / pass_award 领取 / 次日重置 /
#   远征面板-进入-挑战推进 / 首通档位领取 / 助战派遣
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
from gamedata import gd
from proto.codec import Protocol

systems.load_all()
proto = Protocol()

BASE = gd.table('dungeon_data')['baseConfig']
TRIAL = gd.table('trial_data')['2']


def _bag_count(role, base_id):
    return sum(it['quantity'] for it in role.get('bag', {}).get('items', [])
               if it['base_id'] == base_id)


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


s = FakeSession()

# 1. 进场: S11004 × 6 种 type (2/5/3/6/4 + 75 级解锁的 7) + S11021 总览
EXPECT_LEN = {2: 9, 3: 9, 4: 9, 5: 9, 6: 9, 7: 40}
for t in (2, 5, 3, 6, 4, 7):
    run(11004, s, {'type': t})
    r = take(s, 11004)
    check(f'R11004 type={t} 关卡列表 {EXPECT_LEN[t]} 条',
          r['type'] == t and len(r['dungeon_list']) == EXPECT_LEN[t],
          f"got {len(r['dungeon_list'])}")
    check(f'R11004 type={t} 初始计数', r['enter_count'] == 0 and r['buy_count'] == 0
          and r['his_list'] == [] and r['today_pass'] == 0)
expect_limit = {2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 12}  # count + privilege_count
run(11004, s, {'type': 7})
r = take(s, 11004)
check('R11004 type=7 秘境剩余次数 12 (10+2)', r['pass_limit'] == 12, str(r['pass_limit']))

run(11021, s)
r = take(s, 11021)
check('R11021 总览 11 种类型', len(r['dungeon_list']) == 11, str(len(r['dungeon_list'])))
t2 = next(x for x in r['dungeon_list'] if x['type'] == 2)
check('R11021 type=2 初始状态', t2['enter_count'] == 0 and t2['pass'] == 0
      and t2['is_open'] == 1 and t2['pass_limit'] == 2, str(t2))

# 2. S11001 挑战金币副本 1020001: 胜利, 扣次数, 发掉落 (铜钱10万 + 进阶丹×10)
run(11001, s, {'dungeon_id': 1020001})
r = take(s, 11001)
check('R11001 挑战胜利 res=1', r['res'] == 1, str(r))
check('铜钱 +100000', s.role['coin'] == 100000, str(s.role['coin']))
check('进阶丹(1000050) ×10 入袋', _bag_count(s.role, 1000050) == 10)
g = take(s, 17021)
check('R17021 掉落提示', g['notice_type'] == 2 and
      {x['base_id'] for x in g['list']} == {4, 1000050}, str(g['list']))
r = take(s, 11021)  # 结算后自动重推总览
t2 = next(x for x in r['dungeon_list'] if x['type'] == 2)
check('总览 type=2 已用 1 次 / 通关 1 关', t2['enter_count'] == 1 and t2['pass'] == 1)

# 3. 再挑战一次成功, 第三次次数耗尽拒绝
run(11001, s, {'dungeon_id': 1020001})
check('第二次挑战成功', take(s, 11001)['res'] == 1)
take(s, 11021)
run(11001, s, {'dungeon_id': 1020001})
r = take(s, 11001)
check('次数耗尽拒绝 res=0', r['res'] == 0 and '次数' in r['msg'], str(r))
check('耗尽后铜钱不变', s.role['coin'] == 200000)

# 4. S11007 type=0 购买次数: 扣 50 元宝, 之后可再挑战
s.role['gold'] = 1000
run(11007, s, {'dungeon_type': 2, 'dungeon_id': 1020001, 'type': 0})
r = take(s, 11007)
check('R11007 购买成功', r['res'] == 1 and r['dungeon_type'] == 2 and r['type'] == 0)
check('扣元宝 50', s.role['gold'] == 950, str(s.role['gold']))
check('购买计数落盘', s.role['dungeon']['buy_count']['2'] == 1)
run(11001, s, {'dungeon_id': 1020001})
check('购买后可再挑战', take(s, 11001)['res'] == 1)
take(s, 11021)
run(11007, s, {'dungeon_type': 2, 'dungeon_id': 1020001, 'type': 1})
check('R11007 type=1 挑战前置确认放行', take(s, 11007)['res'] == 1)

# 5. S11005 扫荡: 已通关的可以扫, 未通关的拒绝 (先再买 1 次, 当前次数已耗尽)
run(11007, s, {'dungeon_type': 2, 'dungeon_id': 1020001, 'type': 0})
check('再购买一次成功', take(s, 11007)['res'] == 1)
run(11005, s, {'dungeon_id': 1020001})
check('扫荡已通关副本成功', take(s, 11005)['res'] == 1)
take(s, 11021)
run(11005, s, {'dungeon_id': 1020002})
r = take(s, 11005)
check('扫荡未通关副本拒绝', r['res'] == 0 and '通关' in r['msg'], str(r))

# 6. 前置关卡校验: 1020003 的前置 1020002 未通关
run(11001, s, {'dungeon_id': 1020003})
r = take(s, 11001)
check('前置未通关拒绝', r['res'] == 0 and '前置' in r['msg'], str(r))

# 7. his_list 只含已通关副本 (客户端 isPassDgn 按成员判定)
run(11004, s, {'type': 2})
r = take(s, 11004)
check('R11004 his_list 仅 1 条已通关记录', len(r['his_list']) == 1
      and r['his_list'][0]['dungeon_id'] == 1020001
      and r['his_list'][0]['count'] == 4, str(r['his_list']))
check('R11004 enter_count=4 buy_count=2', r['enter_count'] == 4
      and r['buy_count'] == 2 and r['pass_limit'] == 0, str(r))

# 8. S11006 领取 pass_award (过关斩将每 10 层一档, 1010010 有配置)
run(11006, s, {'dungeon_id': 1010010})
check('未通关领 pass_award 拒绝', take(s, 11006)['res'] == 0)
s.role['dungeon']['his']['1010010'] = {'count': 1, 'first_time': 1, 'is_pass_award': 0}
run(11006, s, {'dungeon_id': 1010010})
r = take(s, 11006)
check('领取 pass_award 成功', r['res'] == 1 and r['dungeon_id'] == 1010010)
check('pass_award 道具入袋', _bag_count(s.role, 5003010) == 1
      and _bag_count(s.role, 5003040) == 1)
check('is_pass_award 落盘', s.role['dungeon']['his']['1010010']['is_pass_award'] == 1)
run(11006, s, {'dungeon_id': 1010010})
check('重复领取拒绝', take(s, 11006)['res'] == 0)
s.role['dungeon']['his'].pop('1010010')  # 还原, 避免影响远征进度断言

# 9. 次日重置: 改存档日期戳, 次数/购买归零, 通关记录保留
s.role['dungeon']['day'] = '2000-01-01'
run(11004, s, {'type': 2})
r = take(s, 11004)
check('次日 enter_count/buy_count 归零', r['enter_count'] == 0 and r['buy_count'] == 0,
      str(r))
check('次日 his_list 保留', len(r['his_list']) == 1)
check('次日 pass_limit 恢复 2', r['pass_limit'] == 2)
run(11001, s, {'dungeon_id': 1020001})
check('次日可再挑战', take(s, 11001)['res'] == 1)
take(s, 11021)

# 10. 远征: S11030 面板 (sign=1 预取不弹, status=0)
run(11030, s, {'sign': 1})
r = take(s, 11030)
check('R11030 初始 start_id=1 max_id=1', r['start_id'] == 1 and r['max_id'] == 1, str(r))
check('R11030 预取 status=0 / 今日次数 2', r['status'] == 0 and r['today_max_count'] == 2)
check('R11030 初始列表为空', r['first_award_ids'] == [] and r['today_pass_ids'] == [])

# 11. S11033 进入: enter_id=1010001, 3 个增益, 武将快照非空
run(11033, s, {'assist_role_id': 0, 'assist_pos': 0})
r = take(s, 11033)
check('R11033 enter_id=1010001', r['enter_id'] == 1010001, str(r['enter_id']))
check('R11033 增益 3 个', [b['id'] for b in r['buff_list']] == [1, 2, 3])
check('R11033 武将快照非空且满血', len(r['hero_list']) >= 1
      and all(h['hp'] == h['hp_max'] for h in r['hero_list']), str(r['hero_list'][:1]))

# 12. S11031 挑战推进: 胜利, 发 trial_data 第 1 关奖励 (铜钱 2万 + 武将经验 3万)
coin0, hexp0 = s.role['coin'], s.role['hero_exp']
run(11031, s, {'assist_role_id': 0, 'assist_pos': 0, 'buff_id': 2})
r = take(s, 11031)
check('R11031 挑战胜利', r['res'] == 1 and r['is_win'] == 1 and r['buff_id'] == 2, str(r))
check('R11031 ids 回第 1 关 dungeon_id', r['ids'] == [{'id': 1010001}], str(r['ids']))
check('远征奖励入账', s.role['coin'] == coin0 + TRIAL['1']['award']['0']['num']
      and s.role['hero_exp'] == hexp0 + TRIAL['1']['award']['1']['num'])
r = take(s, 11030)  # 挑战后重推面板
check('推进后 start_id=2 / 今日剩余 1', r['start_id'] == 2 and r['today_max_count'] == 1)
check('today_pass_ids=[1]', [x['id'] for x in r['today_pass_ids']] == [1])
check('11004 type=1 进度同步', (s.role['dungeon']['his'].get('1010001') or {})
      .get('count') == 1)

# 13. S11034 战报回显 / 第二次挑战后次数耗尽
run(11034, s, {'id': 1010001})
r = take(s, 11034)
check('R11034 回显 id', r['res'] == 1 and r['id'] == 1010001)
run(11031, s, {'assist_role_id': 0, 'assist_pos': 0, 'buff_id': 1})
check('远征第二关胜利', take(s, 11031)['ids'] == [{'id': 1010002}])
take(s, 11030)
run(11031, s, {'assist_role_id': 0, 'assist_pos': 0, 'buff_id': 1})
r = take(s, 11031)
check('远征次数耗尽拒绝', r['res'] == 0 and '次数' in r['msg'], str(r))

# 14. S11032 首通档位: 未到第 5 关拒绝; 补通关记录后领取 (档位奖 武将经验 3万)
run(11032, s, {'id': 5})
r = take(s, 11032)
check('首通档位未达成拒绝', r['res'] == 0 and '5' in r['msg'], str(r))
import time as _time
for did in (1010003, 1010004, 1010005):
    s.role['dungeon']['his'][str(did)] = {'count': 1, 'first_time': int(_time.time()),
                                          'is_pass_award': 1}
hexp0 = s.role['hero_exp']
run(11032, s, {'id': 5})
r = take(s, 11032)
check('首通档位 5 领取成功', r['res'] == 1 and r['id'] == 5)
check('档位奖 hero_exp +30000 (伪道具13转货币)',
      s.role['hero_exp'] == hexp0 + 30000, str(s.role['hero_exp'] - hexp0))
check('et_awards 落盘', 5 in s.role['dungeon']['et_awards'])
run(11032, s, {'id': 5})
check('首通档位重复领取拒绝', take(s, 11032)['res'] == 0)
run(11030, s, {'sign': 0})
r = take(s, 11030)
check('sign=0 status=1 (弹面板)', r['status'] == 1)
check('first_award_ids 含 5 / start_id=6', [x['id'] for x in r['first_award_ids']] == [5]
      and r['start_id'] == 6, str(r))

# 15. S11035 中途退出
run(11035, s)
check('R11035 退出成功', take(s, 11035)['res'] == 1)

# 16. S14020 助战布阵 × 3 类型 + S14021 派遣
hid = s.role['heroes'][0]['id']
for t in (1, 2, 3):
    run(14020, s, {'type': t})
    r = take(s, 14020)
    check(f'R14020 type={t} 四列表为空', r['type'] == t and r['select_list'] == []
          and r['friend_list'] == [] and r['public_list'] == [] and r['use_list'] == [])
run(14021, s, {'type': 1, 'hero_id': hid})
r = take(s, 14021)
check('派遣武将成功', r['res'] == 1 and r['hero_id'] == hid, str(r))
run(14021, s, {'type': 1, 'hero_id': hid})
check('重复派遣拒绝', take(s, 14021)['res'] == 0)
run(14021, s, {'type': 1, 'hero_id': 999999})
check('派遣不存在的武将拒绝', take(s, 14021)['res'] == 0)
run(14020, s, {'type': 1})
r = take(s, 14020)
check('public_list 含已派遣武将', len(r['public_list']) == 1
      and r['public_list'][0]['id'] == hid
      and r['public_list'][0]['role_id'] == 1, str(r['public_list']))
run(14022, s, {'type': 1, 'role_id': 99})
check('选择他人支援拒绝 (局域网无他人)', take(s, 14022)['res'] == 0)
run(14023, s, {'type': 1, 'role_id': 99})
check('取消选择支援成功', take(s, 14023)['res'] == 1)

# 17. S11008 / S11015 / S11022 / S11020
run(11008, s)
check('R11008 is_active=1', take(s, 11008)['is_active'] == 1)
run(11015, s, {'dungeon_id': 1020001})
r = take(s, 11015)
check('R11015 空记录+自己战力', r['dungeon_id'] == 1020001
      and r['minfc_role_id'] == 0 and r['self_fc'] > 0, str(r))
run(11022, s, {'dungeon_id': 1080001})
check('R11022 同结构', take(s, 11022)['dungeon_id'] == 1080001)

print()
if failures:
    print(f'{len(failures)} 项失败: {failures}')
    sys.exit(1)
print('全部通过')
