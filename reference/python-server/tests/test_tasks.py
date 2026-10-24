# 任务/成就/七日登录/新手活动/七日目标 模块自测:
#   每日任务(列表/登录进度/领取/重复拒绝/活跃宝箱 1-based 下标/跨天重置) ->
#   成就(列表/按存档算进度/领取/重复拒绝) -> 七日登录(按注册日推进/领取) ->
#   新手活动(new_data 三任务/全部完成后额外奖励) -> 七日目标(任务/宝箱/礼包)
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_tasks.py
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

from gamedata import gd
from proto.codec import Protocol
from systems.tasks import report_daily

PROTO = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 30, 'career': 1, 'sex': 1}

    async def send(self, cmd, data):
        PROTO.encode_packet('recv', cmd, data)  # 每条响应必须可编码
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


def bag_qty(s, base_id):
    return sum(i['quantity']
               for i in (s.role.get('bag', {}) or {}).get('items') or []
               if i['base_id'] == base_id)


def gold(s):
    return int(s.role.get('gold') or 0)


def coin(s):
    return int(s.role.get('coin') or 0)


def _entry(lst, key, val):
    return next((e for e in lst if e[key] == val), None)


async def test_daily():
    print('[每日任务] 列表 -> 登录进度 -> 领取/重复拒绝 -> 活跃宝箱(1-based) -> 跨天重置')
    s = FakeSession()

    await call(s, 30501)
    info = s.last(30501)
    check(len(info['task_list']) == 16, 'R30501 任务列表 16 条 (daily_task_data#daily_task)')
    t1 = _entry(info['task_list'], 'task_id', 1)
    check(t1['progress'] == 1 and t1['status'] == 1, '任务1(日常登录) 拉面板即达标可领')
    check(info['max_active'] == 100 and info['active'] == 10,
          '活跃度 = 达标数×10 = 10/100')
    check(len(info['active_list']) == 4
          and all(b['status'] == 0 for b in info['active_list']),
          '4 个活跃度宝箱均不可领')

    g0, b0 = gold(s), bag_qty(s, 19)
    await call(s, 30503, {'task_id': 1})
    check(s.last(30503)['res'] == 1, 'S30503 领取任务1 res=1')
    check(gold(s) - g0 == 20, '任务1奖励 元宝×20 (伪道具 base_id=2 -> 钱包)')
    check(bag_qty(s, 19) - b0 == 5, '任务1奖励 item 19×5 已入包')
    await call(s, 30503, {'task_id': 1})
    check(s.last(30503)['res'] == 0, '重复领取拒绝')
    await call(s, 30503, {'task_id': 5})
    check(s.last(30503)['res'] == 0, '未完成任务领取拒绝')
    await call(s, 30503, {'task_id': 999})
    check(s.last(30503)['res'] == 0, '不存在的任务拒绝')

    # 玩法上报进度: report_daily 落存档 + R30502 推送
    await report_daily(s, 5, 5)  # 快速作战 5 次
    push = s.last(30502)
    check(push['task_id'] == 5 and push['progress'] == 5,
          'R30502 实时推送任务5进度 5')
    await call(s, 30501)
    info = s.last(30501)
    check(_entry(info['task_list'], 'task_id', 5)['status'] == 1,
          '任务5 达标自动转可领取')
    check(info['active'] == 20, '活跃度 20 (任务1已领 + 任务5达标)')
    check(info['active_list'][0]['status'] == 0, '活跃 20 < 25, 宝箱1 仍不可领')

    await call(s, 30504, {'index': 1})
    check(s.last(30504)['res'] == 0, '活跃度不足领取宝箱拒绝')
    await call(s, 30504, {'index': 9})
    check(s.last(30504)['res'] == 0, '越界宝箱下标拒绝')

    await report_daily(s, 3, 3)  # 酒肆招募 3 次 -> 活跃 30
    g0, c0 = gold(s), coin(s)
    await call(s, 30504, {'index': 1})
    check(s.last(30504)['res'] == 1 and s.last(30504)['index'] == 1,
          '宝箱1 (index=1, 1-based) 领取 res=1 且原样回 index')
    check(gold(s) - g0 == 20 and coin(s) - c0 == 10000,
          '宝箱1奖励 元宝×20 + 铜钱×10000')
    await call(s, 30504, {'index': 1})
    check(s.last(30504)['res'] == 0, '宝箱重复领取拒绝')
    await call(s, 30504, {'index': 2})
    check(s.last(30504)['res'] == 0, '活跃 30 < 50, 宝箱2 拒绝')
    await call(s, 30501)
    info = s.last(30501)
    check(info['active_list'][0]['status'] == 2 and info['active'] == 30,
          'R30501 宝箱1 status=2, 活跃度 30')
    check(not any(c == 30505 for c, _ in s.sent),
          '从未发送 R30505 (会把客户端活跃度刷成 0, 朋友踩过的坑)')

    # 跨天重置
    s.role['tasks']['daily']['day'] = '2000-01-01'
    await call(s, 30501)
    info = s.last(30501)
    t5 = _entry(info['task_list'], 'task_id', 5)
    check(t5['progress'] == 0 and t5['status'] == 0, '跨天后任务进度重置')
    check(info['active'] == 10
          and all(b['status'] == 0 for b in info['active_list']),
          '跨天后活跃度/宝箱重置 (仅登录任务达标)')


async def test_achieve():
    print('[成就] 列表 -> 按存档算进度 -> 领取到账 -> 重复/未达成拒绝')
    s = FakeSession()  # lev=30

    await call(s, 12501)
    lst = s.last(12501)['achieve_list']
    check(len(lst) == 397, 'R12501 成就列表 397 条 (achieve_data#achieve)')
    a101 = _entry(lst, 'id', 101)
    check(a101['progress'] == 30 and a101['status'] == 1,
          '成就101(主角等级10级) 按 lev=30 达标可领')

    g0 = gold(s)
    await call(s, 12503, {'id': 101})
    check(s.last(12503)['res'] == 1, 'S12503 领取成就101 res=1')
    check(gold(s) - g0 == 500, '成就101奖励 元宝×500')
    await call(s, 12503, {'id': 101})
    check(s.last(12503)['res'] == 0, '重复领取拒绝')

    # 未达成: 找一个 client_value>30 的等级成就
    rows = gd.table('achieve_data')['achieve']
    nid = next(r['id'] for r in rows.values()
               if r.get('type') == 1 and int(r.get('client_value') or 0) > 30)
    await call(s, 12503, {'id': nid})
    check(s.last(12503)['res'] == 0, f'未达成成就 {nid} (等级不足) 拒绝')
    await call(s, 12503, {'id': 999999})
    check(s.last(12503)['res'] == 0, '不存在的成就拒绝')

    # 武将类成就: 造 3 个 30 级 4 星武将
    base_id = int(next(iter(gd.table('hero_data')['heroBase'])))
    s.role['heroes'] = [{'base_id': base_id, 'lev': 30, 'star': 4, 'stage': 0,
                         'wake_lev': 0} for _ in range(3)]
    await call(s, 12501)
    lst = s.last(12501)['achieve_list']
    a401 = _entry(lst, 'id', 401)   # 1个武将达到30级
    check(a401['progress'] == 3 and a401['status'] == 1,
          '成就401(1个武将30级) progress=3 达标 (等级从 name 解析)')
    a1201 = _entry(lst, 'id', 1201)  # 获得10个4星武将
    check(a1201['progress'] == 3 and a1201['status'] == 0,
          '成就1201(10个4星武将) progress=3 未达标 (星级从 name 解析)')
    c0 = coin(s)
    await call(s, 12503, {'id': 401})
    check(s.last(12503)['res'] == 1 and coin(s) - c0 == 50000,
          '成就401领取 铜钱×50000')


async def test_seven_login():
    print('[七日登录] 按注册日推进 -> 领取 -> 重复/超前拒绝 -> 7 天封顶')
    s = FakeSession()  # 无 reg_time -> 视为今天注册

    await call(s, 30801)
    info = s.last(30801)
    check(info['day'] == 1 and info['day_list'] == [] and info['is_new'] == 0,
          'R30801 第 1 天, 无已领, is_new=0 (经典 7 天配置)')

    await call(s, 30802, {'day': 2})
    check(s.last(30802)['res'] == 0, '超前领取第 2 天拒绝')
    g0, b0 = gold(s), bag_qty(s, 1000050)
    await call(s, 30802, {'day': 1})
    check(s.last(30802)['res'] == 1, 'S30802 领取第 1 天 res=1')
    check(gold(s) - g0 == 200 and bag_qty(s, 1000050) - b0 == 100,
          '第 1 天奖励 元宝×200 + 进阶丹×100')
    await call(s, 30802, {'day': 1})
    check(s.last(30802)['res'] == 0, '重复领取拒绝')

    # 次日: 注册时间拨回昨天
    s.role['reg_time'] = int(time.time()) - 86400
    await call(s, 30801)
    info = s.last(30801)
    check(info['day'] == 2 and info['day_list'] == [{'day': 1}],
          '次日 R30801 day=2, day_list 含已领的第 1 天')
    await call(s, 30802, {'day': 2})
    check(s.last(30802)['res'] == 1, '第 2 天可领')

    # 注册 30 天: day 封顶 7
    s.role['reg_time'] = int(time.time()) - 30 * 86400
    await call(s, 30801)
    check(s.last(30801)['day'] == 7, '注册 30 天后 day 封顶 7')


async def test_mx_act():
    print('[新手活动] 三任务 -> 逐项领取 -> 全部完成后领额外奖励')
    s = FakeSession()
    now = int(time.time())

    await call(s, 31101)
    info = s.last(31101)
    check(len(info['task_list']) == 3, 'R31101 新手任务 3 条 (new_data)')
    check(info['finish_num'] == 0 and info['reward_extra'] == 0,
          '初始 finish_num=0 reward_extra=0')
    check(now < info['end_time'] <= now + 259200 + 5,
          'end_time = 注册时间 + 259200 (3 天)')
    t101 = _entry(info['task_list'], 'id', 101)  # 征战75关
    t102 = _entry(info['task_list'], 'id', 102)  # 次日登录
    t103 = _entry(info['task_list'], 'id', 103)  # 激活至尊月卡
    check(t101['progress'] == 0 and t101['status'] == 0, '任务101 征战 0/75')
    check(t102['progress'] == 1 and t102['status'] == 0, '任务102 登录 1/2')
    check(t103['progress'] == 0 and t103['status'] == 0, '任务103 月卡未激活')

    await call(s, 31104, {'id': 101})
    check(s.last(31104)['res'] == 0, '未完成领取拒绝')

    # 征战推进到 75 关
    s.role['hangup'] = {'cur_id': 76}
    await call(s, 31101)
    check(_entry(s.last(31101)['task_list'], 'id', 101)['status'] == 1,
          '征战 75 关后任务101 可领')
    b0 = bag_qty(s, 100020)
    await call(s, 31104, {'id': 101})
    check(s.last(31104)['res'] == 1, '领取任务101 res=1')
    check(bag_qty(s, 100020) - b0 == 50, '任务101奖励 item 100020×50 (front_ward)')
    check(s.last(31103)['finish_num'] == 1, 'R31103 推送 finish_num=1')
    await call(s, 31104, {'id': 101})
    check(s.last(31104)['res'] == 0, '重复领取拒绝')

    # 月卡任务 (复活服视为已激活, 写 welfare.month_card)
    s.role['welfare'] = {'month_card': {'103002': {'expire': now + 99999}}}
    b0 = bag_qty(s, 405100)
    await call(s, 31104, {'id': 103})
    check(s.last(31104)['res'] == 1 and bag_qty(s, 405100) - b0 == 50,
          '任务103(至尊月卡) 领取 res=1, item 405100×50')
    check(s.last(31103)['finish_num'] == 2, 'finish_num=2')

    await call(s, 31105)
    check(s.last(31105)['res'] == 0, '未集齐 3 任务, 额外奖励拒绝')

    # 次日登录 -> 任务102 达标
    s.role['reg_time'] = now - 86400
    await call(s, 31104, {'id': 102})
    check(s.last(31104)['res'] == 1, '次日任务102 可领')
    check(s.last(31103)['finish_num'] == 3, 'finish_num=3 集齐')

    b0 = bag_qty(s, 405020)
    await call(s, 31105)
    check(s.last(31105)['res'] == 1 and bag_qty(s, 405020) - b0 == 50,
          'S31105 额外奖励 res=1, item 405020×50 (extra_award)')
    await call(s, 31105)
    check(s.last(31105)['res'] == 0, '额外奖励重复领取拒绝')
    await call(s, 31101)
    info = s.last(31101)
    check(info['reward_extra'] == 1
          and all(t['status'] == 3 for t in info['task_list']),
          'R31101 全部 status=3, reward_extra=1')


async def test_goal():
    print('[七日目标] 30901 面板 -> 30904 任务领取(天数门) -> 30905 宝箱 -> 30906 礼包')
    s = FakeSession()  # lev=30, 今天注册

    await call(s, 30901)
    info = s.last(30901)
    check(info['day'] == 1 and info['finish_num'] == 0
          and info['treasure_list'] == [] and info['deprecate_task_list'] == [],
          'R30901 第 1 天, finish_num=0, 无已领宝箱')
    check(info['end_time'] > int(time.time()), 'end_time 在未来 (客户端保留入口)')
    check(len(info['day_list']) == 7, 'day_list 7 天')
    d1 = info['day_list'][0]
    check(len(d1['task_list']) == 14 and len(d1['gift_list']) == 3,
          '第 1 天 14 个任务 + 3 个礼包')
    t9 = _entry(d1['task_list'], 'task_id', 9)  # 主角等级达到10级
    check(t9['progress'] == 30 and t9['status'] == 1,
          '任务9(等级10) 按 lev=30 达标')
    check([g['remain_num'] for g in d1['gift_list']] == [1, 1, 1],
          '礼包 remain_num 均为 1')

    c0, b0 = coin(s), bag_qty(s, 1000080)
    await call(s, 30904, {'task_id': 9})
    check(s.last(30904)['res'] == 1, 'S30904 领取任务9 res=1')
    check(coin(s) - c0 == 20000 and bag_qty(s, 1000080) - b0 == 1,
          '任务9奖励 铜钱×20000 + item 1000080×1')
    check(s.last(30902)['finish_num'] == 1, 'R30902 推送 finish_num=1')
    await call(s, 30904, {'task_id': 9})
    check(s.last(30904)['res'] == 0, '重复领取拒绝')

    # 天数门: 第 2 天任务即使进度达标也不能提前领
    s.role['dungeon'] = {'his': {str(1010000 + i): {'count': 1}
                                 for i in range(1, 11)}}
    await call(s, 30901)
    t17 = _entry(s.last(30901)['day_list'][1]['task_list'], 'task_id', 17)
    check(t17['progress'] == 10 and t17['status'] == 1,
          '任务17(过关斩将10层) 按副本通关记录达标')
    await call(s, 30904, {'task_id': 17})
    check(s.last(30904)['res'] == 0, '第 2 天任务当天数门拒绝')
    s.role['reg_time'] = int(time.time()) - 86400
    await call(s, 30904, {'task_id': 17})
    check(s.last(30904)['res'] == 1, '第 2 天到来后可领')

    # 累计宝箱: finish_num=2 < 20 拒绝; 补足后可领
    await call(s, 30905, {'treasure_id': 1})
    check(s.last(30905)['res'] == 0, 'finish_num 不足领宝箱拒绝')
    goal_tasks = s.role['tasks']['goal']['tasks']
    for i in range(18):
        goal_tasks[str(9000 + i)] = {'progress': 1, 'status': 2}
    b0 = bag_qty(s, 1000160)
    await call(s, 30905, {'treasure_id': 1})
    check(s.last(30905)['res'] == 1 and bag_qty(s, 1000160) - b0 == 5,
          'finish_num=20 达标, 宝箱1 领取 item 1000160×5')
    await call(s, 30905, {'treasure_id': 1})
    check(s.last(30905)['res'] == 0, '宝箱重复领取拒绝')
    await call(s, 30901)
    check(s.last(30901)['treasure_list'] == [{'treasure_id': 1}],
          'R30901 treasure_list 含已领宝箱1')

    # 福利礼包: gift 1 免费, gift 2 付 150 元宝, 天数门 + 限购
    b0 = bag_qty(s, 1000050)
    await call(s, 30906, {'gift_id': 1})
    r = s.last(30906)
    check(r['res'] == 1 and r['remain_num'] == 0, 'gift 1 免费领取 res=1 remain=0')
    check(bag_qty(s, 1000050) - b0 == 20, 'gift 1 奖励 进阶丹×20')
    await call(s, 30906, {'gift_id': 1})
    check(s.last(30906)['res'] == 0, 'gift 1 限购 1 次, 重复购买拒绝')

    await call(s, 30906, {'gift_id': 2})
    check(s.last(30906)['res'] == 0, '元宝不足购买 gift 2 (150) 拒绝')
    s.role['gold'] = 1000
    b0 = bag_qty(s, 1000050)
    await call(s, 30906, {'gift_id': 2})
    check(s.last(30906)['res'] == 1 and gold(s) == 850,
          'gift 2 扣 150 元宝购买成功')
    check(bag_qty(s, 1000050) - b0 == 300, 'gift 2 奖励 进阶丹×300')

    # 礼包天数门: gift 4 是第 2 天 (当前 day=2, 可买); gift 7 是第 3 天 (拒)
    await call(s, 30906, {'gift_id': 4})
    check(s.last(30906)['res'] == 1, '第 2 天礼包 day=2 当天可买')
    await call(s, 30906, {'gift_id': 7})
    check(s.last(30906)['res'] == 0, '第 3 天礼包未到开启时间拒绝')


async def main():
    for cmd in (30501, 30503, 30504, 12501, 12503, 30801, 30802,
                31101, 31104, 31105, 30901, 30904, 30905, 30906):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 14 个处理器全部注册')
    await test_daily()
    await test_achieve()
    await test_seven_login()
    await test_mx_act()
    await test_goal()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
