# 挂机主线系统自测: 进场拉基础数据 -> 挑战推关 -> 领挂机收益(篡改 last_time)
#               -> 里程碑/章节切换/阶段奖励/快速战斗/成长任务
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import systems
from gamedata import gd
from proto.codec import Protocol

systems.load_all()
proto = Protocol()

STAGES = gd.table('main_guard_data')['stageData']


def _bag_count(role, base_id):
    return sum(it['quantity'] for it in role.get('bag', {}).get('items', [])
               if it['base_id'] == base_id)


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

# 1. 进场: S14101 基础数据 + S14120 成长任务
run(14101, s)
r = take(s, 14101)
check('R14101 新角色 cur_id=1', r['cur_id'] == 1, str(r['cur_id']))
check('R14101 last_time 接近当前时间', abs(r['last_time'] - int(time.time())) < 5)
check('R14101 max_minute=720', r['max_minute'] == 720)
check('R14101 快速战斗初始次数', r['left_free_count'] == 3 and r['left_buy_count'] == 8)
check('R14101 第 1 章已激活', {'chapter_id': 1} in r['chapter_ids'])
check('R14101 初始标记位', r['pass_all'] == 0 and r['need_to_active'] == 0
      and r['is_active'] == 1 and r['show_new_task'] == 0 and r['reward_all'] == 0)
check('R14101 里程碑/扩展初始为空', r['reward_ids'] == [] and r['his_ext_id'] == 0)
check('挂机分片已初始化', s.role['hangup']['cur_id'] == 1)

run(14120, s)
r = take(s, 14120)
check('R14120 空任务列表', r['task_list'] == [] and r['end_time'] > int(time.time()))

# 2. S14102 挑战第 1 关: 直接胜利, cur_id 前进, 发 reward + pm×1 收益
st1 = STAGES['1']
run(14102, s)
r = take(s, 14102)
check('R14102 推关成功 next_id=2', r['res'] == 1 and r['next_id'] == 2
      and r['pass_all'] == 0, str(r))
check('推关后 cur_id=2', s.role['hangup']['cur_id'] == 2)
rw = {int(v['base_id']): int(v['num']) for v in st1['reward'].values()}
check('通关发 reward 经验(道具1)', s.role.get('exp_total', 0) == 0 and
      s.role['lev'] >= 1)  # 经验走升级流程, 下面单独核对总量
# 经验 = reward 里 base_id=1 的 200 + pm_role_exp 10×1 = 210, 1 级升 2 级需 120
check('经验结算并升级', s.role['lev'] == 2 and s.role['exp'] == 210 - 120,
      f"lev={s.role['lev']} exp={s.role.get('exp')}")
check('铜钱 = reward 2000 + pm_coin 200×1', s.role['coin'] == rw[4] + st1['pm_coin'])
check('武将经验 = reward 10 + pm_hero_exp 25', s.role['hero_exp'] == rw[13] + st1['pm_hero_exp'])
check('游历值 = reward 100 + pm_info 10', s.role['travel'] == rw[14] + st1['pm_info'])
r = take(s, 14101)  # 推关后重推基础数据
check('推关后 R14101 cur_id=2', r['cur_id'] == 2)

# 3. 等级不足时拒绝挑战: 把 lev 改回 1 打第 80 关(lev_limit>1)
s.role['hangup']['cur_id'] = 80
s.role['lev'] = 1
run(14102, s)
r = take(s, 14102)
check('等级不足拒绝(res=2, 不推进)', r['res'] == 2 and r['next_id'] == 80, str(r))
check('拒绝后 cur_id 不变', s.role['hangup']['cur_id'] == 80)
s.role['hangup']['cur_id'] = 2  # 还原
s.role['lev'] = 2

# 4. S14103 领挂机收益: 篡改 last_time 为 1 小时前, 按第 1 关产出 ×60 分钟结算
h = s.role['hangup']
h['last_time'] = int(time.time()) - 3600
coin0, hero0, tvl0, lev0, exp0 = s.role['coin'], s.role['hero_exp'], s.role['travel'], s.role['lev'], s.role['exp']
run(14103, s)
r = take(s, 14103)
check('R14103 领取成功', r['res'] == 1 and abs(r['last_time'] - int(time.time())) < 5)
g = take(s, 14106)
check('R14106 type=1 挂机收益', g['type'] == 1)
check('R14106 res≈3600 秒', 3500 <= g['res'] <= 3600, str(g['res']))
gmap = {x['base_id']: x['num'] for x in g['list']}
check('R14106 经验=10×60', gmap.get(1) == st1['pm_role_exp'] * 60, str(gmap))
check('R14106 铜钱=200×60', gmap.get(4) == st1['pm_coin'] * 60)
check('R14106 武将经验=25×60', gmap.get(13) == st1['pm_hero_exp'] * 60)
check('R14106 游历=10×60', gmap.get(14) == st1['pm_info'] * 60)
check('铜钱入账', s.role['coin'] == coin0 + st1['pm_coin'] * 60)
check('武将经验入账', s.role['hero_exp'] == hero0 + st1['pm_hero_exp'] * 60)
check('游历入账', s.role['travel'] == tvl0 + st1['pm_info'] * 60)
exp_gain = st1['pm_role_exp'] * 60  # 600, 2 级升 3 级需 360, 3 级需 720
check('挂机经验入账并升级', (s.role['lev'], s.role['exp']) == (3, exp0 + exp_gain - 360),
      f"lev={s.role['lev']} exp={s.role['exp']}")
check('last_time 已更新', abs(h['last_time'] - int(time.time())) < 5)
r = take(s, 14101)
check('领取后 R14101 last_time 同步', abs(r['last_time'] - int(time.time())) < 5)

# 5. 收益不足 1 分钟: 立即再领 -> res=0, last_time 不变
run(14103, s)
r = take(s, 14103)
check('不足 1 分钟拒绝', r['res'] == 0 and r['last_time'] == h['last_time'])

# 6. 收益上限: last_time 改到 24 小时前, 只结算 720 分钟
h['last_time'] = int(time.time()) - 86400
coin0 = s.role['coin']
run(14103, s)
r = take(s, 14103)
check('24h 领取成功', r['res'] == 1)
check('收益按 720 分钟封顶', s.role['coin'] == coin0 + st1['pm_coin'] * 720,
      str(s.role['coin'] - coin0))
take(s, 14106)
take(s, 14101)

# 7. S14104 里程碑: 已过第 1 关, 领 stage_id=1 的 bossAward
run(14104, s, {'id': 1})
r = take(s, 14104)
check('R14104 领取里程碑 1', r['res'] == 1 and r['id'] == 1, str(r))
check('里程碑已记录', 1 in s.role['hangup']['reward_ids'])
check('里程碑道具入袋', _bag_count(s.role, 5001010) >= 1
      and _bag_count(s.role, 5001040) == 1, str(s.role.get('bag')))
take(s, 14101)
run(14104, s, {'id': 1})
r = take(s, 14104)
check('重复领取拒绝', r['res'] == 0)
run(14104, s, {'id': 999})
r = take(s, 14104)
check('未通关关卡里程碑拒绝', r['res'] == 0 and r['msg'])

# 8. S14109 阶段额外奖励: 第一档 stage_id=20, 未达成拒绝
run(14109, s)
r = take(s, 14109)
check('阶段奖励未达成拒绝', r['res'] == 0 and '20' in r['msg'], str(r))
s.role['hangup']['cur_id'] = 21  # 模拟已通关 20
s.role['lev'] = 99
run(14109, s)
r = take(s, 14109)
check('阶段奖励领取成功 id=20', r['res'] == 1 and r['id'] == 20, str(r))
check('his_ext_id 推进到 20', s.role['hangup']['his_ext_id'] == 20)
check('reward_2 道具入袋', _bag_count(s.role, 1000080) == 10, str(_bag_count(s.role, 1000080)))

# 9. S14108 章节切换: 回第 1 章成功, 去未解锁的第 60 章拒绝
run(14108, s, {'chapter_id': 1})
r = take(s, 14108)
check('切回第 1 章', r['res'] == 1 and r['next_id'] == 1, str(r))
take(s, 14101)
check('cur_id 回到 1', s.role['hangup']['cur_id'] == 1)
run(14108, s, {'chapter_id': 60})
r = take(s, 14108)
check('未解锁章节拒绝', r['res'] == 0 and r['next_id'] == 1)
run(14108, s, {'chapter_id': 999})
r = take(s, 14108)
check('不存在章节拒绝', r['res'] == 0)
s.role['hangup']['cur_id'] = 21  # 还原
take(s, 14101) if any(c == 14101 for c, _ in s.sent) else None

# 10. S14105 快速战斗: 免费 3 次, 发 120 分钟收益, 次数递减
s.role['hangup']['cur_id'] = 21
for i in range(3):
    coin0 = s.role['coin']
    run(14105, s)
    r = take(s, 14105)
    check(f'快速战斗第 {i + 1} 次免费成功', r['res'] == 1
          and r['left_free_count'] == 2 - i, str(r))
    g = take(s, 14106)
    st20 = STAGES['20']
    check(f'快速战斗第 {i + 1} 次 type=2/res=7200', g['type'] == 2 and g['res'] == 7200)
    check(f'快速战斗第 {i + 1} 次收益=第20关×120',
          s.role['coin'] == coin0 + st20['pm_coin'] * 120)
    take(s, 14101)
run(14105, s)  # 第 4 次: 免费用完, 元宝 0 -> 失败
r = take(s, 14105)
check('元宝不足拒绝购买', r['res'] == 0 and r['left_free_count'] == 0, str(r))
s.role['gold'] = 10000
run(14105, s)  # 购买 1 次
r = take(s, 14105)
check('元宝购买成功', r['res'] == 1 and r['left_buy_count'] == 7, str(r))
check('扣元宝 50', s.role['gold'] == 10000 - 50)
take(s, 14106); take(s, 14101)

# 11. S14122 成长任务领取: 任务列表为空, 回失败
run(14122, s, {'id': 1})
r = take(s, 14122)
check('R14122 空任务回失败', r['res'] == 0 and r['id'] == 1)

print()
if failures:
    print(f'{len(failures)} 项失败: {failures}')
    sys.exit(1)
print('全部通过')
