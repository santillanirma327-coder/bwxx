# 好友+军团模块自测 (systems/social2.py)
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_social2.py
#
# 用 FakeSession 直调处理器; 每条响应都过 proto.codec 编码验证。
# 往 store.data['accounts'] 塞假玩家 + 补丁 store.save 为 no-op, 全程不碰盘上 saves.json,
# 结束后恢复 store.data / online.ONLINE。
import asyncio
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import online
from proto.codec import Protocol
from save import store
import systems

systems.load_all()

PROTO = Protocol()

# 真实武将 base_id (hero_to_proto 需要查 hero_data 配置)
REAL_HERO_BID = int(next(iter(__import__('gamedata').gd.table('hero_data')['heroBase'])))


class FakeSession:
    def __init__(self, account, role):
        self.account = account
        self.role = role
        self.sent = []

    async def send(self, cmd, data):
        PROTO.encode_packet('recv', cmd, data)  # 编码验证: 缺字段/类型错直接抛
        self.sent.append((cmd, data))

    def save_role(self):
        pass

    def last(self, cmd):
        for c, data in reversed(self.sent):
            if c == cmd:
                return data
        return None


async def call(s, cmd, d=None):
    await systems.HANDLERS[cmd](s, d or {})


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print('  ok -', msg)


def make_role(rid, name, lev=50, gold=1000):
    return {'rid': rid, 'name': name, 'career': 1, 'sex': 1, 'lev': lev,
            'gold': gold, 'coin': 100000, 'contribution': 500, 'vip_lev': 0,
            'reg_time': 1700000000,
            'heroes': [{'id': 1, 'base_id': REAL_HERO_BID, 'lev': 10,
                        'star': 3, 'stage': 0, 'fc': 1000}]}


# ============================ 好友 ============================

async def test_friend_flow(sa, sb, sc):
    print('[好友] 搜索 -> 申请 -> 同意 -> 互见 -> 体力 -> 拉黑 -> 删除')
    A, B, C = sa.role, sb.role, sc.role

    # 签名 + 入口信息
    await call(sa, 11803, {'signature': '局域网第一'})
    check(sa.last(11803)['result'] == 1, 'R11803 设置签名 result=1')
    await call(sa, 11800)
    check(sa.last(11800)['signature'] == '局域网第一'
          and sa.last(11800)['max_num'] == 100, 'R11800 签名/上限正确')

    # C 按名字搜 A
    await call(sc, 11808, {'name': '甲'})
    hit = sc.last(11808)
    check(hit['id'] == A['rid'] and hit['name'] == '甲', 'R11808 按名字搜到甲')
    await call(sc, 11808, {'name': '不存在的人'})
    check(sc.last(11808)['id'] == 0, 'R11808 搜不到回全零')

    # A 向 B 发申请, B 在线收到 R11809 推送
    await call(sa, 11804, {'id': B['rid'], 'platform': 'release', 'zone_id': 1})
    check(sa.last(11804)['res'] == 1, 'R11804 申请发送成功')
    push = sb.last(11809)
    check(push is not None and push['id'] == A['rid'] and push['name'] == '甲',
          '在线的 B 收到 R11809 新申请推送')
    await call(sa, 11804, {'id': B['rid'], 'platform': 'release', 'zone_id': 1})
    check(sa.last(11804)['res'] == 1, '重复申请幂等 res=1')
    check(len(B['friend_reqs']) == 1, '申请列表不重复')

    # B 拉申请列表
    await call(sb, 11811)
    reqs = sb.last(11811)['friend_request']
    check(len(reqs) == 1 and reqs[0]['id'] == A['rid'], 'R11811 申请列表含甲')

    # B 拒绝 C 的申请(不存在) -> 幂等; 然后同意 A
    await call(sb, 11805, {'flag': 1, 'name': '甲', 'id': A['rid'],
                           'platform': 'release', 'zone_id': 1})
    check(sb.last(11805) is not None, 'R11805 已回(空包)')
    check(not B['friend_reqs'], '同意后申请已清除')
    add_push = sa.last(11802)
    check(add_push is not None and add_push['type'] == 1
          and add_push['attrs'][0]['id'] == B['rid'], 'A 收到 R11802 type=1(add) 增量推送')

    # 双方好友列表互见
    await call(sa, 11801)
    la = sa.last(11801)
    check(len(la['list']) == 1 and la['list'][0]['id'] == B['rid']
          and la['list'][0]['type'] == 0, 'A 的 R11801 好友列表含乙(type=0)')
    check(la['list'][0]['online'] == 1, '乙在线状态 online=1')
    await call(sb, 11801)
    lb = sb.last(11801)
    check(len(lb['list']) == 1 and lb['list'][0]['id'] == A['rid']
          and lb['list'][0]['signature'] == '局域网第一',
          'B 的 R11801 好友列表含甲(带签名)')

    # 体力互赠: A 送 B -> B 收到 R11814 -> B 领取
    await call(sa, 11812, {'ids': [{'id': B['rid']}]})
    g = sa.last(11812)
    check(g['res'] == 1 and g['ids'][0]['id'] == B['rid']
          and g['energy_give_count'] == 1, 'R11812 赠送成功 give_count=1')
    check(sb.last(11814)['id'] == A['rid'], 'B 收到 R11814 可领取推送')
    await call(sb, 11801)
    check(sb.last(11801)['list'][0]['energy_accept_status'] == 2,
          'B 列表里甲 energy_accept_status=2(可领取)')
    await call(sb, 11813, {'ids': [{'id': A['rid']}]})
    a13 = sb.last(11813)
    check(a13['res'] == 1 and a13['energy_accept_count'] == 1, 'R11813 领取成功')
    check(B.get('energy') == 5, '领取 +5 体力入账')
    check(B['friends'][0]['intimacy'] == 1 and A['friends'][0]['intimacy'] == 1,
          '每日首次互动双方好友度+1')
    await call(sa, 11801)
    check(sa.last(11801)['list'][0]['energy_give_status'] == 1,
          'A 列表里乙 energy_give_status=1(已赠送)')
    # 当天重复赠送被拒
    await call(sa, 11812, {'ids': [{'id': B['rid']}]})
    check(sa.last(11812)['ids'] == [], '当天重复赠送不再生效')

    # 切磋(未开放) + 查看阵容
    await call(sa, 14030, {'id': B['rid']})
    check(sa.last(14030)['res'] == 0, 'R14030 切磋回 res=0 提示')
    await call(sa, 12064, {'role_id': B['rid'], 'type': 0})
    v = sa.last(12064)
    check(v['rid'] == B['rid'] and len(v['hero_list']) == 1
          and v['pos_list'][0]['id'] == 1, 'R12064 阵容快照(武将+自动上阵)')

    # 拉黑 -> 解除拉黑 -> 删除
    await call(sa, 11806, {'id': B['rid'], 'platform': 'release', 'zone_id': 1})
    check(sa.last(11806)['flag'] == 1, 'R11806 拉黑 flag=1')
    await call(sa, 11801)
    check(sa.last(11801)['list'][0]['type'] == 1, '拉黑后列表 type=1(黑名单)')
    await call(sa, 11806, {'id': B['rid'], 'platform': 'release', 'zone_id': 1})
    await call(sa, 11801)
    check(sa.last(11801)['list'][0]['type'] == 0, '再次 11806 解除拉黑')
    await call(sa, 11807, {'id': B['rid'], 'platform': 'release', 'zone_id': 1})
    check(sa.last(11807)['flag'] == 1, 'R11807 解除关系 flag=1')
    del_push = sb.last(11802)
    check(del_push is not None and del_push['type'] == 3
          and del_push['attrs'][0]['id'] == A['rid'], 'B 收到 R11802 type=3(delete)')
    await call(sa, 11801)
    await call(sb, 11801)
    check(sa.last(11801)['list'] == [] and sb.last(11801)['list'] == [],
          '双方好友列表互删后为空')

    # 推荐列表: C 无好友, 应看到甲乙
    await call(sc, 11810, {'type': 2})
    rec = sc.last(11810)
    check(rec['type'] == 2 and {r['name'] for r in rec['attrs']} >= {'甲', '乙'},
          'R11810 推荐列表含甲乙(echo type=2)')


# ============================ 军团 ============================

async def test_guild_flow(sa, sb, sc):
    print('[军团] 空态 -> 创建 -> 申请 -> 批准 -> 双方可见 -> 管理 -> 退团/解散')
    A, B, C = sa.role, sb.role, sc.role

    # 未加入军团的 C: 6 连发空态
    await call(sc, 18000)
    check(sc.last(18000)['guild_id'] == 0 and sc.last(18000)['lev'] == 1,
          'R18000 空态 guild_id=0 (lev=1 防客户端配置越界)')
    await call(sc, 18025)
    check(sc.last(18025) == {'lev': 0, 'exp': 0, 'events': [],
                             'daily_exp': 0, 'week_exp': 0}, 'R18025 空态')
    await call(sc, 18030)
    check(len(sc.last(18030)['list']) == 4, 'R18030 技能空态(4 系)')
    await call(sc, 18035)
    check(sc.last(18035)['fate_type'] == 0 and sc.last(18035)['fate_num'] == 0,
          'R18035 祭祀空态')
    await call(sc, 18040)
    check(sc.last(18040)['max_count'] == 0 and sc.last(18040)['list'] == [],
          'R18040 互助空态(未入团 max_count=0)')
    await call(sc, 18052)
    check(sc.last(18052)['max_count'] == 0, 'R18052 BOSS 空态')

    # A 创建军团 (join_type=2 审批制)
    await call(sa, 18003, {'name': '桃园结义', 'board': '欢迎', 'join_type': 2,
                           'need_lev': 1, 'flag_id': 1, 'banner': '桃园'})
    check(sa.last(18003)['res'] == 1, 'R18003 创建成功')
    check(A['gold'] == 900, '创建扣 100 元宝 (guild_data#cfg.1)')
    gid = A['guild_id']
    check(gid >= 1001, f'角色存档写入 guild_id={gid}')
    g = store.data['guilds']['list'][str(gid)]
    check(g['name'] == '桃园结义' and g['leader_id'] == A['rid'], '军团存档正确')
    a12003 = sa.last(12003)
    check(a12003 and {'key': -36, 'val': gid} in a12003['attrs'],
          '创建后推 R12003 guild_id(int64 包)')
    # 重名被拒
    await call(sb, 18003, {'name': '桃园结义', 'board': '', 'join_type': 1,
                           'need_lev': 1, 'flag_id': 1, 'banner': '桃园'})
    check(sb.last(18003)['res'] == 0, '重名创建被拒')

    # 军团列表/搜索
    await call(sc, 18006)
    gl = sc.last(18006)['guild_list']
    check(len(gl) == 1 and gl[0]['name'] == '桃园结义'
          and gl[0]['leader_name'] == '甲' and gl[0]['mem_num'] == 1,
          'R18006 全服军团列表')
    await call(sc, 18002, {'name': '桃园'})
    check(len(sc.last(18002)['guild_list']) == 1, 'R18002 按名字搜索命中')
    await call(sc, 18002, {'name': '不存在'})
    check(sc.last(18002)['guild_list'] == [], 'R18002 搜索无结果')

    # B 申请加入(审批制) -> A 拉申请列表 -> 批准
    await call(sb, 18004, {'id': gid})
    check(sb.last(18004)['res'] == 1 and B.get('guild_id') in (None, 0),
          '审批制申请: res=1 但尚未入团')
    await call(sc, 18014)
    check(sc.last(18014)['list'] == [], '无军团/无权限者 R18014 为空')
    await call(sa, 18014)
    al = sa.last(18014)['list']
    check(len(al) == 1 and al[0]['role_id'] == B['rid'], '团长 R18014 看到乙的申请')
    await call(sa, 18015, {'role_id': B['rid'], 'type': 1})
    check(sa.last(18015)['res'] == 1, 'R18015 批准 res=1')
    check(B['guild_id'] == gid, '批准后 B 已入团')
    b12003 = sb.last(12003)
    check(b12003 and {'key': -36, 'val': gid} in b12003['attrs'],
          'B 收到 R12003 入团属性推送')
    mpush = sa.last(18010)
    check(mpush is not None and mpush['flag'] == 1
          and mpush['members'][0]['role_id'] == B['rid'],
          'A 收到 R18010 flag=1 新成员推送')

    # 双方军团信息可见
    await call(sa, 18000)
    ia = sa.last(18000)
    check(ia['guild_id'] == gid and ia['mem_num'] == 2 and ia['post'] == 100
          and ia['max_mem_num'] == 20, 'A 的 R18000: 2人/上限20/团长post=100')
    await call(sb, 18000)
    ib = sb.last(18000)
    check(ib['guild_id'] == gid and ib['post'] == 10, 'B 的 R18000: 团员post=10')
    await call(sa, 18001)
    mems = sa.last(18001)['members']
    check(len(mems) == 2 and mems[0]['post'] == 100
          and mems[0]['status'] == 1, 'R18001 成员列表(团长在前/在线)')

    # 公告 / 加入设置 / 任免 / 军团邮件
    await call(sb, 18012, {'content': '团员改公告'})
    check(sb.last(18012)['res'] == 0, '团员改公告被拒')
    await call(sa, 18012, {'content': '今晚八点军团副本'})
    check(sa.last(18012)['res'] == 1
          and g['board'] == '今晚八点军团副本', '团长改公告成功')
    await call(sa, 18013, {'type': 1, 'lev': 10})
    check(sa.last(18013)['res'] == 1 and g['join_type'] == 1
          and g['join_lev'] == 10, '加入设置改为直接加入/10级')
    await call(sa, 18008, {'role_id': B['rid'], 'post': 60})
    check(sa.last(18008)['res'] == 1
          and g['members'][str(B['rid'])]['post'] == 60, '任命乙为长老')
    check({'key': -38, 'val': 60} in sb.last(12003)['attrs'],
          'B 收到 R12003 职位推送 guild_job=60')
    b_mails = len(B.get('mail', {}).get('list', []))
    await call(sa, 18048, {'title': '军团通知', 'content': '明早团战'})
    check(sa.last(18048)['res'] == 1
          and len(B['mail']['list']) == b_mails + 1, 'R18048 军团邮件送达成员邮箱')

    # 祭祀: B 捐 coin 档 -> 贡献/军团经验/祭祀点
    await call(sb, 18036, {'type': 1})
    check(sb.last(18036)['res'] == 1, 'R18036 祭祀成功')
    check(B['coin'] == 80000 and B['contribution'] == 600,
          '祭祀扣铜钱2万 +贡献100 (guild_fete_data#1.1)')
    check(g['exp'] == 50 and g['fete_num'] == 50, '军团经验/祭祀点 +50')
    check(sa.last(18027) == {'lev': 1, 'exp': 50}, '全团在线成员收到 R18027 经验推送')
    await call(sb, 18036, {'type': 2})
    check(sb.last(18036)['res'] == 0, '每日只能祭祀一次')
    await call(sb, 18035)
    check(sb.last(18035)['fate_type'] == 1 and sb.last(18035)['fate_num'] == 50,
          'R18035 fate_type/fate_num 正确')
    await call(sb, 18037, {'num': 1000})
    check(sb.last(18037)['res'] == 0, '祭祀点不足领累计奖励被拒')

    # 军团技能: B 升级 1 系 (铜钱+贡献)
    await call(sb, 18031, {'career': 1})
    check(sb.last(18031)['res'] == 1, 'R18031 技能升级成功')
    check(B['gskill']['1']['1'] == 1, '技能位1升到1级')
    check(B['coin'] == 80000 - 6000 and B['contribution'] == 600 - 10,
          '技能消耗铜钱6000+贡献10 (guild_skill_data#2)')
    await call(sb, 18032, {'career': 1})
    check(sb.last(18032)['res'] == 1 and B['gskill']['1'] == {},
          'R18032 重置清零并返还')

    # C 直接加入(join_type 已改为 1)
    await call(sc, 18004, {'id': gid})
    check(sc.last(18004)['res'] == 1 and C['guild_id'] == gid, '直接加入型立即入团')

    # B 退团
    await call(sb, 18005)
    check(sb.last(18005)['res'] == 1 and B['guild_id'] == 0, 'B 退团成功')
    dp = sa.last(18010)
    check(dp is not None and dp['flag'] == 2
          and dp['members'][0]['role_id'] == B['rid'],
          'A 收到 R18010 flag=2 成员移除推送')
    check({'key': -36, 'val': 0} in sb.last(12003)['attrs'],
          'B 收到 R12003 guild_id=0')
    await call(sa, 18001)
    check(len(sa.last(18001)['members']) == 2, '退团后成员列表剩 2 人')

    # 团长退出 = 解散
    await call(sa, 18005)
    check(sa.last(18005)['res'] == 1, '团长退出(解散)res=1')
    check(str(gid) not in store.data['guilds']['list'], '军团已从存档删除')
    check(A['guild_id'] == 0 and C['guild_id'] == 0, '全员 guild_id 清零')
    check({'key': -36, 'val': 0} in sc.last(12003)['attrs'],
          '其他在线成员收到解散属性推送')


async def test_guild_gates(sa, sc):
    print('[军团] 门槛校验: 等级/元宝/已在军团')
    A, C = sa.role, sc.role
    A['lev'] = 17
    await call(sa, 18003, {'name': '低等级团', 'board': '', 'join_type': 1,
                           'need_lev': 1, 'flag_id': 1, 'banner': '低等'})
    check(sa.last(18003)['res'] == 0 and 'guild_id' not in A or not A.get('guild_id'),
          '等级不足 18 创建被拒 (guild_data#cfg.2)')
    A['lev'] = 50
    A['gold'] = 50
    await call(sa, 18003, {'name': '穷军团', 'board': '', 'join_type': 1,
                           'need_lev': 1, 'flag_id': 1, 'banner': '穷'})
    check(sa.last(18003)['res'] == 0 and not A.get('guild_id'), '元宝不足创建被拒')
    A['gold'] = 1000
    # 未实现玩法的失败应答可编码
    for cmd in (18026, 18041, 18042, 18043, 18044, 18046, 18047,
                18053, 18054, 18055, 18056, 18057):
        await call(sc, cmd, {'id': 1, 'pos': 1, 'base_id': 1, 'type': 0, 'num': 1})
    check(sc.last(18053)['res'] == 0, '军团副本挑战回 res=0 暂未开放')
    check(sc.last(18047) == {'my_list': [], 'other_list': []},
          'R18047 互助记录空态')
    # S11809 静默: 不应有任何回包
    sc.sent.clear()
    await call(sc, 11809)
    check(sc.sent == [], 'S11809 不回包 (R11809 是纯推送)')


async def main():
    for cmd in (11800, 11801, 11803, 11804, 11805, 11806, 11807, 11808, 11809,
                11810, 11811, 11812, 11813, 14030, 12064,
                18000, 18001, 18002, 18003, 18004, 18005, 18006, 18008, 18009,
                18012, 18013, 18014, 18015, 18019, 18020, 18021, 18025, 18026,
                18030, 18031, 18032, 18035, 18036, 18037, 18040, 18041, 18042,
                18043, 18044, 18046, 18047, 18048, 18050, 18051, 18052, 18053,
                18054, 18055, 18056, 18057):
        assert cmd in systems.HANDLERS, f'处理器未注册: {cmd}'
    print('[注册] 52 个处理器全部注册')

    # 备份内存存档 + 补丁落盘, 全程不碰 saves.json
    saved_data = store.data
    saved_save = store.save
    store.save = lambda: None
    store.data = {'accounts': {}, 'next_rid': 900100}
    saved_online = dict(online.ONLINE)
    try:
        ra = make_role(900001, '甲')
        rb = make_role(900002, '乙')
        rc = make_role(900003, '丙')
        store.data['accounts'] = {'a': {'role': ra}, 'b': {'role': rb},
                                  'c': {'role': rc}}
        sa, sb, sc = FakeSession('a', ra), FakeSession('b', rb), FakeSession('c', rc)
        for r, s in ((ra, sa), (rb, sb), (rc, sc)):
            online.register(r['rid'], s)

        await test_friend_flow(sa, sb, sc)
        await test_guild_flow(sa, sb, sc)
        await test_guild_gates(sa, sc)
    finally:
        online.ONLINE.clear()
        online.ONLINE.update(saved_online)
        store.data = saved_data
        store.save = saved_save
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
