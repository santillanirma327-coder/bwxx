# 布阵系统自测: 拉布阵(自动上阵) -> R14012 结构可编码 -> 保存 -> 再拉确认生效
#
# systems.hero 由并行模块提供; 这里注入一个同接口的假模块,
# 保证 hero.py 存在与否都不影响本测试 (embattle 在调用时才 import systems.hero)。
import asyncio
import os
import sys
import types

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
from proto.codec import Protocol

systems.load_all()

fake_hero = types.ModuleType('systems.hero')


def ensure_heroes(role):
    heroes = role.setdefault('heroes', [])
    if not heroes:
        for i in range(1, 4):
            heroes.append({'id': i, 'base_id': 1000 + i, 'name': f'武将{i}',
                           'realm': 0, 'career': 1, 'lev': 1, 'stage': 0,
                           'star': 3, 'fc': 100 * i, 'skin_id': 0, 'wake_lev': 0})
    return heroes


fake_hero.ensure_heroes = ensure_heroes
sys.modules['systems.hero'] = fake_hero

proto = Protocol()


class FakeSession:
    account = 'tester'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 1, 'career': 1, 'sex': 1}

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 响应必须能通过 recv 表严格编码
        self.sent.append((cmd, data))

    def save_role(self):
        pass


def run(cmd, s, d):
    asyncio.run(systems.HANDLERS[cmd](s, d))
    return s.sent.pop()


failures = []


def check(label, cond, extra=''):
    if cond:
        print(f'[OK] {label}')
    else:
        failures.append(label)
        print(f'[FAIL] {label} {extra}')


# 1. 拉布阵: 无存档 -> 自动上阵 3 个初始武将到 pos 1..3
s = FakeSession()
_, r = run(14012, s, {'type': 1, 'sign': 1})
check('R14012 回显 type/sign', r['type'] == 1 and r['sign'] == 1)
check('自动上阵前 N 个武将', r['pos_list'] == [
    {'pos': 1, 'id': 1}, {'pos': 2, 'id': 2}, {'pos': 3, 'id': 3}], str(r['pos_list']))
check('assist_list/hp_list 为空', r['assist_list'] == [] and r['hp_list'] == [])
check('自动阵容已落盘', s.role['embattle']['1'] == {'1': 1, '2': 2, '3': 3})

# 2. 再拉: 用存档, 不重复自动上阵
s.role['heroes'].append({'id': 4, 'base_id': 1004})
_, r2 = run(14012, s, {'type': 1, 'sign': 1})
check('再拉保持已存阵容', r2['pos_list'] == r['pos_list'], str(r2['pos_list']))

# 3. 保存布阵: 拖成 {1号位: 武将3, 3号位: 武将1}
_, rs = run(14010, s, {'type': 1, 'sign': 1,
                       'list': [{'pos': 1, 'id': 3}, {'pos': 3, 'id': 1}]})
check('保存成功 res=1', rs['res'] == 1 and rs['sign'] == 1, str(rs))
check('存档更新', s.role['embattle']['1'] == {'1': 3, '3': 1}, str(s.role['embattle']))

# 4. 再拉确认生效
_, r3 = run(14012, s, {'type': 1, 'sign': 1})
check('保存后阵容生效', r3['pos_list'] == [{'pos': 1, 'id': 3}, {'pos': 3, 'id': 1}],
      str(r3['pos_list']))

# 5. 非法保存: 不存在的武将/重复上阵/越界 pos 被过滤; 全过滤掉则 res=0
_, rb = run(14010, s, {'type': 1, 'sign': 1, 'list': [{'pos': 9, 'id': 1}]})
check('越界 pos 拒绝 res=0', rb['res'] == 0 and rb['msg'], str(rb))
_, rb2 = run(14010, s, {'type': 1, 'sign': 1,
                        'list': [{'pos': 1, 'id': 999}, {'pos': 2, 'id': 2},
                                 {'pos': 3, 'id': 2}]})
check('过滤陌生/重复武将', rb2['res'] == 1 and
      s.role['embattle']['1'] == {'2': 2}, str(s.role['embattle']))

# 6. 其他 sign 场景独立存档, 首次拉取也自动上阵
_, r4 = run(14012, s, {'type': 6, 'sign': 0})
check('异场景独立自动上阵', r4['sign'] == 0 and len(r4['pos_list']) == 4 and
      r4['pos_list'][0] == {'pos': 1, 'id': 1}, str(r4['pos_list']))
check('原 hangup 阵容不受影响', s.role['embattle']['1'] == {'2': 2})

# 7. xsDw 辅助协议: 空包/成功包可编码
s2 = FakeSession()
_, c1 = run(14327, s2, {'type': 39})
check('R14327 空卡片表', c1 == {'list': []})
_, c2 = run(14328, s2, {'id': 1, 'copy_id': 100})
check('R14328 成功', c2 == {'res': 1, 'msg': ''})
_, c3 = run(14329, s2, {'id': 1})
check('R14329 成功', c3 == {'res': 1, 'msg': ''})
_, c4 = run(14331, s2, {'type': 39, 'sign': 22,
                        'list': [{'pos': 1, 'id': 50001}, {'pos': 2, 'id': 1}]})
check('R14331 保存(不校验持有)', c4['res'] == 1 and
      s2.role['embattle']['22'] == {'1': 50001, '2': 1}, str(s2.role.get('embattle')))

print()
if failures:
    print(f'{len(failures)} 项失败: {failures}')
    sys.exit(1)
print('全部通过')
