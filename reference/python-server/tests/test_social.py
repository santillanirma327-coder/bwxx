# 社交模块自测: 邮件列表(含欢迎邮件) -> 读邮件 -> 领附件 -> 聊天 -> GM 加元宝
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_social.py
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()


class FakeSession:
    account = 'tester'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 1, 'career': 1, 'sex': 1}

    async def send(self, cmd, data):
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


async def test_mail_flow():
    print('[邮件] 列表 -> 读 -> 领附件 -> 一键领取 -> 删除')
    s = FakeSession()

    await call(s, 16000)
    data = s.last(16000)
    check(data is not None, 'R16000 已回')
    check(len(data['mails']) == 1, '新角色自动收到 1 封欢迎邮件')
    mail = data['mails'][0]
    mid = mail['id']
    check(mail['status'] == 0 and mail['attach_status'] == 0, '欢迎邮件初始 未读/未领')
    check(mail['from_name'] and mail['to_name'] == 't', '收发件人字段正确')
    check(any(a['type'] == 2 and a['val'] == 8888 for a in mail['assets']),
          '附件含元宝伪道具 (type=2, 8888)')
    check(any(i['base_id'] == 1000050 and i['quantity'] == 10 for i in mail['items']),
          '附件含真实物品 进阶丹(1000050)×10, base_id 存在于 item_data')

    # 再拉一次不应重复发欢迎邮件
    await call(s, 16000)
    check(len(s.last(16000)['mails']) == 1, '重复拉列表不会重复发欢迎邮件')

    # 读邮件
    await call(s, 16002, {'ids': [{'id': mid}]})
    check(s.last(16002)['code'] == 1, 'R16002 code=1')
    check(s.last(16006)['ids'][0]['id'] == mid, 'R16006 推送已读 id')
    check(s.role['mail']['list'][0]['status'] == 1, '存档 status=1')

    # 领附件
    await call(s, 16004, {'id': mid})
    check(s.last(16004)['code'] == 1, 'R16004 code=1')
    check(s.last(16005)['id'] == mid, 'R16005 推送已领取 id')
    check(s.role.get('gold') == 8888, f"元宝已入账 8888 (实际 {s.role.get('gold')})")
    check(s.role.get('coin') == 1000000, '铜钱已入账 1000000')
    attrs = s.last(12001)['attrs']
    check(any(a['key'] == -3 and a['val'] == 8888 for a in attrs),
          'R12001 推送元宝属性 (key=-3)')
    check(any(a['key'] == -2 and a['val'] == 1000000 for a in attrs),
          'R12001 推送铜钱属性 (key=-2)')
    check(any(i['base_id'] == 1000050 and i['quantity'] == 10
              for i in s.role.get('bag', {}).get('items', [])), '物品附件进背包')
    m = s.role['mail']['list'][0]
    check(m['status'] == 1 and m['attach_status'] == 1, '存档 已读/已领')

    # 重复领取不再发奖励
    await call(s, 16004, {'id': mid})
    check(s.role['gold'] == 8888, '重复领取不重复入账')

    # 已领附件的邮件可删除
    await call(s, 16001, {'ids': [{'id': mid}]})
    check(s.last(16001)['code'] == 1, 'R16001 code=1')
    check(s.last(16003)['ids'][0]['id'] == mid, 'R16003 推送已删除 id')
    check(not s.role['mail']['list'], '存档邮件已删除')

    # 一键领取: GM 发一封测试邮件再 16007
    await call(s, 10110, {'cmd': '邮件发送测试'})
    await call(s, 16000)
    mails = s.last(16000)['mails']
    check(len(mails) == 1 and mails[0]['attach_status'] == 0, '测试邮件待领取')
    await call(s, 16007)
    check(s.last(16007)['error_code'] == 1, 'R16007 error_code=1 (客户端据此重拉列表)')
    check(s.role['gold'] == 8888 + 1000, '一键领取元宝入账')
    check(s.role['mail']['list'][0]['attach_status'] == 1, '一键领取后附件已领')

    # 未领附件的邮件禁止删除
    await call(s, 10110, {'cmd': '邮件发送测试'})
    new_id = s.role['mail']['list'][-1]['id']
    await call(s, 16001, {'ids': [{'id': new_id}]})
    check(any(m['id'] == new_id for m in s.role['mail']['list']),
          '有未领附件的邮件删除被拒')


async def test_chat():
    print('[聊天] 频道聊天 / 私聊 / 历史')
    s = FakeSession()

    await call(s, 10400, {'channel': 1, 'msg': '大家好'})
    data = s.last(10400)
    check(data is not None, 'R10400 已回')
    check(data['channel'] == 1 and data['msg'] == '大家好', '回显频道与内容')
    check(data['rid'] == 1 and data['name'] == 't' and data['classes'] == 1,
          '回包带发送者信息 (rid/name/classes)')

    long_msg = 'x' * 200
    await call(s, 10400, {'channel': 8, 'msg': long_msg})
    check(len(s.last(10400)['msg']) == 120, '超长消息截断到 120 字')

    s.sent.clear()
    await call(s, 10400, {'channel': 1, 'msg': '  \n  '})
    check(s.last(10400) is None, '纯空白消息被丢弃')

    await call(s, 10402, {'id': 999, 'platform': 'release', 'zone_id': 1, 'msg': '在吗'})
    data = s.last(10402)
    check(data is not None and data['t_id'] == 999, 'R10402 回显目标 id')
    check('对方不在线' in data['msg'], '单机阶段标注对方不在线')

    await call(s, 10413)
    check(s.last(10413) == {'arr1': [], 'arr2': []}, 'R10413 空历史')


async def test_gm():
    print('[GM] 指令列表 / 加元宝铜钱等级 / 物品 / 未实现指令')
    s = FakeSession()

    await call(s, 10100, {'match_str': ''})
    cmds = s.last(10100)['cmds']
    check(len(cmds) == 90, f'R10100 返回 gm_data 全部 90 条指令 (实际 {len(cmds)})')
    check(any(c['cmd'] == '获得非绑元宝 {param}' and c['example'] == '获得非绑元宝 1'
              for c in cmds), '指令含 cmd/desc/example, {param} 已展开')

    await call(s, 10100, {'match_str': '元宝'})
    check(0 < len(s.last(10100)['cmds']) < 90, 'match_str 过滤生效')

    await call(s, 10110, {'cmd': '获得非绑元宝 5000'})
    check('5000' in s.last(10110)['msg'], 'R10110 回执行结果')
    check(s.role['gold'] == 5000, '元宝入账')
    attrs = s.last(12001)['attrs']
    check(attrs == [{'key': -3, 'val': 5000}], 'R12001 推送 {key:-3, val:5000}')

    await call(s, 10110, {'cmd': '获得非绑铜钱 8888'})
    check(s.role['coin'] == 8888, '铜钱入账')
    check(s.last(12001)['attrs'] == [{'key': -2, 'val': 8888}], 'R12001 推送铜钱')

    await call(s, 10110, {'cmd': '设等级 60'})
    check(s.role['lev'] == 60, '等级已设')
    check(s.last(12001)['attrs'] == [{'key': -10, 'val': 60}], 'R12001 推送等级 key=-10')

    await call(s, 10110, {'cmd': '设VIP等级 6'})
    check(s.role['vip_lev'] == 6, 'VIP 已设')
    check(s.last(12001)['attrs'] == [{'key': -32, 'val': 6}], 'R12001 推送 VIP key=-32')

    await call(s, 10110, {'cmd': '获得物品 1000050 5'})
    check(any(i['base_id'] == 1000050 and i['quantity'] == 5
              for i in s.role['bag']['items']), '物品进背包')

    s.sent.clear()
    await call(s, 10110, {'cmd': '获得物品 999999999 1'})
    check('不存在' in s.last(10110)['msg'], '不存在的道具 id 被拒绝')

    await call(s, 10110, {'cmd': '一键全清元宝、铜钱'})
    check(s.role['gold'] == 0 and s.role['coin'] == 0, '一键乞丐清零')
    check(len(s.last(12001)['attrs']) == 2, '清零推两条属性')

    await call(s, 10110, {'cmd': '不存在的指令 1'})
    check('暂未实现' in s.last(10110)['msg'], '未实现指令有兜底提示')


async def test_gm_extended():
    print('[GM扩充] 武将 / 跳关 / 体力资源 / 次数重置 / 背包 / 满货币 / 满级')
    from gamedata import gd

    # 获得武将 {base_id} {星级}
    s = FakeSession()
    bid = int(next(iter(gd.table('hero_data')['heroBase'])))
    await call(s, 10110, {'cmd': f'获得武将 {bid} 5'})
    check('已发放' in s.last(10110)['msg'], '获得武将回执')
    heroes = s.role.get('heroes', [])
    check(len(heroes) == 1 and heroes[0]['base_id'] == bid and heroes[0]['star'] == 5,
          '武将入档 (base_id/星级正确)')
    r20002 = s.last(20002)
    check(r20002 is not None and r20002['flag'] == 1
          and r20002['list'][0]['base_id'] == bid, 'R20002 增量推送新武将')
    check(any(a['key'] == -21 for a in s.last(12001)['attrs']), 'push_fc 推送战力 key=-21')

    s.sent.clear()
    await call(s, 10110, {'cmd': '获得武将 999999999 5'})
    check('不存在' in s.last(10110)['msg'], '不存在的武将 id 被拒绝')

    # 获得全套武将 (激活全部武将): 1~5星×4阵营代表, 不超上限
    s = FakeSession()
    await call(s, 10110, {'cmd': '获得全套武将'})
    n = len(s.role['heroes'])
    check(0 < n <= 100, f'全套武将已发 {n} 个 (<=100)')
    stars = {h['star'] for h in s.role['heroes']}
    check(stars <= {1, 2, 3, 4, 5}, '全套武将星级都在 1~5')
    check(len(s.last(20002)['list']) == n, 'R20002 一次推全部新武将')

    # 跳关 {关卡id} -> cur_id 改动 + R14101 刷新
    s = FakeSession()
    stages = gd.table('main_guard_data')['stageData']
    target = int(sorted(int(k) for k in stages)[9])  # 第 10 关
    await call(s, 10110, {'cmd': f'跳关 {target}'})
    check(s.role['hangup']['cur_id'] == target, 'hangup.cur_id 已改')
    r14101 = s.last(14101)
    check(r14101 is not None and r14101['cur_id'] == target, 'R14101 推送新关卡')
    await call(s, 10110, {'cmd': '跳关 999999999'})
    check('不存在' in s.last(10110)['msg'], '不存在的关卡被拒绝')
    await call(s, 10110, {'cmd': '主线关卡重置'})
    check(s.role['hangup']['cur_id'] == 1, '主线关卡重置回第 1 关')

    # 获得体力 / 武将经验 / 将魂
    s = FakeSession()
    await call(s, 10110, {'cmd': '获得体力 200'})
    check(s.role['energy'] == 200, '体力入账')
    check(s.last(12001)['attrs'] == [{'key': -26, 'val': 200}], 'R12001 推体力 key=-26')
    await call(s, 10110, {'cmd': '获得武将经验 5000'})
    check(s.role['hero_exp'] == 5000, '武将经验入账')
    check(s.last(12001)['attrs'] == [{'key': -50, 'val': 5000}], 'R12001 推武将经验 key=-50')
    await call(s, 10110, {'cmd': '获得将魂 300'})
    check(s.role['hero_soul'] == 300, '将魂入账')
    check(s.last(12001)['attrs'] == [{'key': -45, 'val': 300}], 'R12001 推将魂 key=-45')

    # 获得全部货币 {n}
    s = FakeSession()
    await call(s, 10110, {'cmd': '获得全部货币 1000'})
    for f in ('gold', 'coin', 'hero_exp', 'hero_soul',
              'prestige', 'exploit', 'contribution', 'jade'):
        check(s.role.get(f) == 1000, f'{f} +1000')
    check(len(s.last(12001)['attrs']) == 8, 'R12001 一次推 8 条货币属性')

    # 重置副本次数 / 重置竞技场次数
    s = FakeSession()
    s.role['dungeon'] = {'today_pass': {'2': 3}, 'buy_count': {'2': 1},
                         'et_today': [1, 2], 'day': '2000-01-01', 'et_day': '2000-01-01'}
    await call(s, 10110, {'cmd': '重置副本次数'})
    dg = s.role['dungeon']
    check(dg['today_pass'] == {} and dg['buy_count'] == {} and dg['et_today'] == [],
          '副本当日计数已清')
    s.role['arena'] = {'day': '2000-01-01', 'free_count': 0, 'total_count': 5,
                       'buy_count': 2, 'cd_end': 999, 'claimed': [1]}
    await call(s, 10110, {'cmd': '重置竞技场次数'})
    a = s.role['arena']
    check(a['free_count'] == 5 and a['total_count'] == 0 and a['buy_count'] == 0
          and a['cd_end'] == 0 and a['claimed'] == [], '竞技场次数/CD 已重置')

    # 清空背包 / 背包填满测试道具
    s = FakeSession()
    await call(s, 10110, {'cmd': '获得物品 1000050 5'})
    check(len(s.role['bag']['items']) > 0, '先有物品')
    await call(s, 10110, {'cmd': '清空背包'})
    check(s.role['bag']['items'] == [], '背包已清空')
    r17002 = s.last(17002)
    check(r17002 is not None and r17002['items'], 'R17002 推送删除')
    await call(s, 10110, {'cmd': '背包填满测试道具'})
    check(len(s.role['bag']['items']) >= 5, '测试道具已入包')
    r17001 = s.last(17001)
    check(r17001 is not None and r17001['storagetype'] == 2 and r17001['items'],
          'R17001 推送入包道具')

    # 快速满级: 角色 100 + 武将全 100 级
    s = FakeSession()
    await call(s, 10110, {'cmd': f'获得武将 {bid} 3'})
    await call(s, 10110, {'cmd': f'获得武将 {bid} 3'})
    await call(s, 10110, {'cmd': '快速满级'})
    check(s.role['lev'] == 100, '角色 100 级')
    check(all(h['lev'] == 100 for h in s.role['heroes']), '武将全部 100 级')
    lev_pushes = [d for c, d in s.sent if c == 12001
                  and any(a['key'] == -10 for a in d['attrs'])]
    check(lev_pushes and lev_pushes[0]['attrs'][0]['val'] == 100, 'R12001 推等级 100')
    check(len(s.last(20002)['list']) == 2, 'R20002 推送全部满级武将')

    # 官方名别名: 激活武将 / 主线关卡跳关 / 竞技场重置 / 背包全清
    s = FakeSession()
    await call(s, 10110, {'cmd': f'激活武将 {bid}'})
    check(len(s.role.get('heroes', [])) == 1, '官方指令 激活武将 生效')
    await call(s, 10110, {'cmd': f'主线关卡跳关 {target}'})
    check(s.role['hangup']['cur_id'] == target, '官方指令 主线关卡跳关 生效')
    await call(s, 10110, {'cmd': '竞技场重置'})
    check(s.role['arena']['free_count'] == 5, '官方指令 竞技场重置 生效')
    await call(s, 10110, {'cmd': '获得物品 1000050 5'})
    await call(s, 10110, {'cmd': '背包全清'})
    check(s.role['bag']['items'] == [], '别名 背包全清 生效')


async def main():
    for cmd in (16000, 16001, 16002, 16004, 16007, 10400, 10402, 10413,
                10100, 10110, 10101):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 11 个处理器全部注册')
    await test_mail_flow()
    await test_chat()
    await test_gm()
    await test_gm_extended()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
