# 挂机主线(征战推图)系统: 协议段 141xx
#
# 客户端 HangupCtrl (main.beautified.js 16825 行起) 语义要点:
#   R14101 recvHangupBaseInfo: cur_id=待挑战关; reward_ids=[{id}] 已领里程碑(stage_id);
#     chapter_ids=[{chapter_id}] 已激活章; pass_all=1 表示全部通关(布尔, 不是计数);
#     need_to_active!=0 时客户端进入"激活下一章"流程(本服恒 0, 过关直接推进)。
#   R14102 recvChangllageResult: res=1 且 next_id != 当前关 -> 推进到 next_id;
#     res=0 视为战斗失败; 其他值弹错误 msg。
#   R14103 领挂机收益: 成功时客户端把 last_time 换成回响值, 收益展示走 R14106(type=1)。
#   R14106 updateGainView: type=1 挂机收益(要求挂机界面可见), 其余=快速作战;
#     res(uint32) 是收益时长秒数, list 是获得道具。
#   里程碑(S14104)与阶段额外奖励(S14109)的 id 都是 bossAwardData 行的 stage_id。
#
# 配置: main_guard_data = {stageData, chapterData, bossAwardData}
#   stageData[id]: pm_role_exp/pm_hero_exp/pm_coin/pm_info 为每分钟挂机产出,
#                  reward 为通关道具(描述符集群, 全为 label:item)。
# 数值规则(参考 default-workspace 逆向结论): 通关结算 = reward 描述符
#   + 四项 pm 产出 × min(20, 关卡号); 挂机领取按分钟结算, 不乘系数。
import time

from gamedata import gd
from systems import battle, handle
from systems.embattle import get_embattle_heroes
from systems.rewards import push_gain_popup

MAX_MINUTE = 720          # 挂机收益累计上限 12 小时
FREE_FAST_COUNT = 3       # 每日免费快速战斗次数(客户端文案: 特权激活后 3 次)
BUY_FAST_LIMIT = 8        # 每日可购买快速战斗次数
FAST_BATTLE_MINUTE = 120  # 快速战斗直接获得 120 分钟挂机收益
STAGE_FACTOR_MAX = 20     # 通关收益倍率上限

# item_data 里的货币道具 base_id
EXP_ITEM, GOLD_ITEM, COIN_ITEM, HERO_EXP_ITEM, TRAVEL_ITEM = 1, 2, 4, 13, 14
_CURRENCY_KEY = {EXP_ITEM: 'exp', GOLD_ITEM: 'gold', COIN_ITEM: 'coin',
                 HERO_EXP_ITEM: 'hero_exp', TRAVEL_ITEM: 'travel'}


def now_s():
    return int(time.time())


def _mg():
    return gd.table('main_guard_data')


def _stages():
    return _mg()['stageData']


def _chapters():
    return _mg()['chapterData']


def _boss_awards():
    return _mg()['bossAwardData']


def _max_stage():
    return max(int(k) for k in _stages())


def get_hangup(role):
    """挂机存档分片, 惰性初始化。新角色: 第 1 关未打, 挂机从此刻计时。"""
    return role.setdefault('hangup', {
        'cur_id': 1,
        'last_time': now_s(),
        'reward_ids': [],    # 已领取的里程碑 stage_id
        'his_ext_id': 0,     # 已领取的阶段额外奖励档(stage_id)
        'free_used': 0,      # 今日已用免费快速战斗
        'buy_used': 0,       # 今日已购买快速战斗
        'quick_day': '',     # 次数归属日期
    })


def _reset_quick_if_new_day(h):
    day = time.strftime('%Y%m%d')
    if h.get('quick_day') != day:
        h['quick_day'] = day
        h['free_used'] = 0
        h['buy_used'] = 0


def _is_pass_all(h):
    return h['cur_id'] > _max_stage()


def _reached_stage(h):
    """已通关的最高关卡 id。"""
    return _max_stage() if _is_pass_all(h) else h['cur_id'] - 1


def _income_stage_id(h):
    """挂机/快速战斗收益按哪一关的每分钟产出结算。"""
    return max(1, min(h['cur_id'] - 1, _max_stage()))


def _fast_cost(h):
    return 50 + h.get('buy_used', 0) * 20


def _grant_exp(role, num):
    """角色经验, 按 exp_data['1'][lev].exp 升级曲线自动升级。"""
    if num <= 0:
        return
    exp_tbl = gd.table('exp_data')['1']
    role['exp'] = role.get('exp', 0) + num
    lev = role.get('lev', 1)
    while True:
        row = exp_tbl.get(str(lev))
        if not row or role['exp'] < row['exp']:
            break
        role['exp'] -= row['exp']
        lev += 1
    role['lev'] = lev


def _grant_currency(role, base_id, num):
    if base_id == EXP_ITEM:
        _grant_exp(role, num)
    else:
        key = _CURRENCY_KEY[base_id]
        role[key] = role.get(key, 0) + num


def _grant_item(role, base_id, num):
    """非货币道具统一进背包模块的存储。"""
    if base_id in _CURRENCY_KEY:
        _grant_currency(role, base_id, num)
    else:
        from systems.bag import add_item_to_role
        add_item_to_role(role, base_id, num)


def _grant_desc_cluster(role, cluster):
    """发一串奖励描述符(全为 {type:gain, label:item, base_id, bind, num}),
    返回 [{base_id, bind, num}] 供 R14106 展示。"""
    granted = []
    if not isinstance(cluster, dict):
        return granted
    for desc in cluster.values():
        if not isinstance(desc, dict) or desc.get('label') != 'item':
            continue
        base_id = int(desc.get('base_id', 0))
        num = int(desc.get('num', 0))
        if base_id <= 0 or num <= 0:
            continue
        _grant_item(role, base_id, num)
        granted.append({'base_id': base_id, 'bind': int(desc.get('bind', 1)),
                        'num': num})
    return granted


def _grant_income(role, stage, minutes):
    """按 stage 的每分钟产出结算 minutes 分钟, 返回展示列表。"""
    gained = []
    for pm_key, base_id in (('pm_role_exp', EXP_ITEM), ('pm_hero_exp', HERO_EXP_ITEM),
                            ('pm_coin', COIN_ITEM), ('pm_info', TRAVEL_ITEM)):
        num = int(stage.get(pm_key, 0)) * minutes
        if num > 0:
            _grant_currency(role, base_id, num)
            gained.append({'base_id': base_id, 'bind': 1, 'num': num})
    return gained


async def _push_gain(s, gained, seconds, gtype):
    """R14106 收益结算面板: res=时长秒数, type=1 挂机收益 / 2 快速作战。"""
    await s.send(14106, {'list': gained, 'res': int(seconds), 'type': gtype})


async def push_hangup_base(s):
    """R14101 挂机基础数据。"""
    role = s.role
    h = get_hangup(role)
    _reset_quick_if_new_day(h)
    cur = h['cur_id']
    pass_all = 1 if _is_pass_all(h) else 0
    reached = _reached_stage(h)

    claimed = set(h['reward_ids'])
    unclaimed = [r for r in _boss_awards().values()
                 if int(r.get('stage_id', 0)) <= reached
                 and int(r.get('stage_id', 0)) not in claimed]
    reward_all = 1 if reached >= 1 and not unclaimed else 0

    chapter_ids = []
    for cid, ch in _chapters().items():
        first = ch.get('list', '').split(',')[0]
        if first and int(first) <= cur:
            chapter_ids.append({'chapter_id': int(cid)})
    chapter_ids.sort(key=lambda x: x['chapter_id'])

    await s.send(14101, {
        'cur_id': cur,
        'reward_ids': [{'id': sid} for sid in h['reward_ids']],
        'last_time': h['last_time'],
        'max_minute': MAX_MINUTE,
        'left_free_count': max(0, FREE_FAST_COUNT - h['free_used']),
        'left_buy_count': max(0, BUY_FAST_LIMIT - h['buy_used']),
        'is_active': 1,
        'next_cost': _fast_cost(h),
        'chapter_ids': chapter_ids,
        'need_to_active': 0,
        'pass_all': pass_all,
        'is_activity_open': 0,
        'reward_all': reward_all,
        'his_ext_id': h.get('his_ext_id', 0),
        'show_new_task': 0,
    })


@handle(14101)
async def hangup_base(s, d):
    await push_hangup_base(s)


@handle(14102)
async def challenge_stage(s, d):
    """挑战当前关卡: 生成普攻战报，保留 MVP 的通关奖励策略。"""
    role = s.role
    h = get_hangup(role)
    cur = h['cur_id']
    if _is_pass_all(h):
        return await s.send(14102, {'res': 2, 'msg': '全部关卡已挑战成功',
                                    'next_id': cur, 'pass_all': 1})
    stage = _stages().get(str(cur))
    if not stage:
        return await s.send(14102, {'res': 2, 'msg': '关卡不存在',
                                    'next_id': cur, 'pass_all': 0})
    need_lev = int(stage.get('lev_limit', 1))
    if role.get('lev', 1) < need_lev:
        return await s.send(14102, {'res': 2, 'msg': f'等级不足，需要 {need_lev} 级',
                                    'next_id': cur, 'pass_all': 0})

    our_heroes = get_embattle_heroes(s)
    enemy_units = battle.enemy_units_from_stage(cur)
    if not our_heroes or not enemy_units:
        return await s.send(14102, {'res': 2, 'msg': '战斗阵容配置缺失',
                                    'next_id': cur, 'pass_all': 0})
    chapter = _chapters().get(str(stage.get('chapter', 1)), {})
    scene_id = int(chapter.get('scene') or 101)
    record = battle.run_battle(s, our_heroes, enemy_units,
                               battle_type=1, stage_id=cur,
                               scene_id=scene_id, force_win=True)

    # 通关结算: 关卡 reward 道具 + 四项每分钟产出 × min(20, 关卡号)
    _grant_desc_cluster(role, stage.get('reward'))
    factor = max(1, min(STAGE_FACTOR_MAX, cur))
    _grant_income(role, stage, factor)

    h['cur_id'] = cur + 1
    s.save_role()
    await s.send(14102, {'res': 1, 'msg': '', 'next_id': h['cur_id'],
                         'pass_all': 1 if _is_pass_all(h) else 0})
    # 客户端需先收到挑战受理响应；type=1 为主线，type=3 为副本。
    await s.send(14002, record)
    await push_hangup_base(s)


@handle(14103)
async def claim_hangup(s, d):
    """领取挂机收益: (now - last_time) 分钟 × 当前关卡每分钟产出, 上限 12 小时。"""
    role = s.role
    h = get_hangup(role)
    now = now_s()
    elapsed = min(max(0, now - h['last_time']), MAX_MINUTE * 60)
    minutes = elapsed // 60
    if minutes < 1:
        return await s.send(14103, {'res': 0, 'msg': '挂机时间不足 1 分钟',
                                    'last_time': h['last_time']})

    stage = _stages().get(str(_income_stage_id(h)), {})
    gained = _grant_income(role, stage, minutes)
    h['last_time'] = now
    s.save_role()
    await s.send(14103, {'res': 1, 'msg': '', 'last_time': h['last_time']})
    await _push_gain(s, gained, elapsed, 1)
    await push_hangup_base(s)


@handle(14104)
async def claim_milestone(s, d):
    """领取通关里程碑奖励(bossAwardData, id = stage_id)。"""
    role = s.role
    h = get_hangup(role)
    sid = int(d.get('id', 0))
    row = next((r for r in _boss_awards().values()
                if int(r.get('stage_id', 0)) == sid), None)
    fail = {'res': 0, 'msg': '', 'id': sid, 'reward_all': 0}
    if not row:
        fail['msg'] = '奖励不存在'
        return await s.send(14104, fail)
    if sid in h['reward_ids']:
        fail['msg'] = '该奖励已领取'
        return await s.send(14104, fail)
    if sid > _reached_stage(h):
        fail['msg'] = '尚未通关该关卡'
        return await s.send(14104, fail)

    granted = _grant_desc_cluster(role, row.get('reward'))
    h['reward_ids'].append(sid)
    s.save_role()
    reached = _reached_stage(h)
    claimed = set(h['reward_ids'])
    reward_all = 1 if all(int(r.get('stage_id', 0)) > reached
                          or int(r.get('stage_id', 0)) in claimed
                          for r in _boss_awards().values()) else 0
    await s.send(14104, {'res': 1, 'msg': '', 'id': sid, 'reward_all': reward_all})
    await push_gain_popup(s, granted)
    await push_hangup_base(s)


@handle(14105)
async def fast_battle(s, d):
    """快速战斗: 直接获得 120 分钟当前关卡挂机收益。
    每日免费 3 次, 用完后花元宝购买(最多 8 次), 0 点重置。"""
    role = s.role
    h = get_hangup(role)
    _reset_quick_if_new_day(h)

    def resp(res, msg):
        return s.send(14105, {
            'res': res, 'msg': msg,
            'left_free_count': max(0, FREE_FAST_COUNT - h['free_used']),
            'left_buy_count': max(0, BUY_FAST_LIMIT - h['buy_used']),
            'next_cost': _fast_cost(h),
        })

    if h['free_used'] < FREE_FAST_COUNT:
        h['free_used'] += 1
    elif h['buy_used'] < BUY_FAST_LIMIT:
        cost = _fast_cost(h)
        if role.get('gold', 0) < cost:
            return await resp(0, '元宝不足')
        role['gold'] -= cost
        h['buy_used'] += 1
    else:
        return await resp(0, '今日快速战斗次数已用完')

    stage = _stages().get(str(_income_stage_id(h)), {})
    gained = _grant_income(role, stage, FAST_BATTLE_MINUTE)
    s.save_role()
    await resp(1, '')
    await _push_gain(s, gained, FAST_BATTLE_MINUTE * 60, 2)
    await push_hangup_base(s)


@handle(14108)
async def switch_chapter(s, d):
    """切换/激活章节: 跳到该章第一关(仅已解锁章节)。"""
    role = s.role
    h = get_hangup(role)
    cid = int(d.get('chapter_id', 0))
    ch = _chapters().get(str(cid))
    fail = {'res': 0, 'msg': '', 'chapter_id': cid, 'next_id': h['cur_id']}
    if not ch:
        fail['msg'] = '章节不存在'
        return await s.send(14108, fail)
    first = ch.get('list', '').split(',')[0]
    if not first:
        fail['msg'] = '章节配置缺失'
        return await s.send(14108, fail)
    first = int(first)
    if first > h['cur_id']:
        fail['msg'] = '尚未解锁该章节'
        return await s.send(14108, fail)
    h['cur_id'] = first
    s.save_role()
    await s.send(14108, {'res': 1, 'msg': '', 'chapter_id': cid, 'next_id': first})
    await push_hangup_base(s)


@handle(14109)
async def claim_ext_award(s, d):
    """领取阶段额外奖励(bossAwardData 中 show_sign=1 的档, 按 stage_id 升序逐档领)。"""
    role = s.role
    h = get_hangup(role)
    his = h.get('his_ext_id', 0)
    exts = sorted((r for r in _boss_awards().values() if r.get('show_sign') == 1),
                  key=lambda r: int(r.get('stage_id', 0)))
    nxt = next((r for r in exts if int(r.get('stage_id', 0)) > his), None)
    if not nxt:
        return await s.send(14109, {'res': 0, 'msg': '没有可领取的奖励', 'id': his})
    sid = int(nxt['stage_id'])
    if sid > _reached_stage(h):
        return await s.send(14109, {'res': 0, 'msg': f'通关第 {sid} 关后可领取',
                                    'id': his})
    granted = _grant_desc_cluster(role, nxt.get('reward'))
    granted += _grant_desc_cluster(role, nxt.get('reward_2'))
    h['his_ext_id'] = sid
    s.save_role()
    await s.send(14109, {'res': 1, 'msg': '', 'id': sid})
    await push_gain_popup(s, granted)


@handle(14120)
async def grow_task_list(s, d):
    """挂机成长任务列表: 未开放, 回空列表(R14101.show_new_task=0,
    客户端走 bossAwardData 的阶段奖励入口, 不依赖此列表)。"""
    await s.send(14120, {'end_time': now_s() + 86400, 'task_list': []})


@handle(14122)
async def claim_grow_task(s, d):
    """领取成长任务奖励: 任务列表为空, 任何 id 都领不到。"""
    await s.send(14122, {'res': 0, 'msg': '任务不存在或已领取',
                         'id': int(d.get('id', 0))})
