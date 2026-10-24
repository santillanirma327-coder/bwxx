# 竞技场系统 (协议段 14201~14208 + S12090 对手详情)
#
# 客户端语义 (main.beautified.js ArenaCtrl 为准):
#   S14201 -> R14201 基础信息: point/pos/enemy_list/log_list/total_count/end_time/
#             target_awards/free_count/log_read_st (recvBaseInfo 逐字段消费)
#   S14202 {order,id} -> R14202 {res,msg,order,id}: 挑战。res==0(fail) 弹 msg;
#             成功后另推 R14206 挑战结果(recvChnlgeInfo 存 _chanllInfo) + R14201 刷新
#   S14203 -> R14203 {res,msg} + R14204 {enemy_list}: 换一批对手 (recvEmyLs)
#   S14205 {num} -> R14205 {res,msg,num,status}: 领取挑战次数目标奖励
#             (clkAwrdBox -> reqGainAward; EAwardStatus doing=0/have=1/canGain=2)
#             num=0 为私服扩展: 元宝购买 1 次挑战次数 (官服走商城买演武令 1000110)
#   S14208: 战报红点已读 (reqRsRcrdSt), 协议无 R14208, 只落存档
#   R14207 {}: 有新战报推送 (recvRcrdRedSt 置红点), 被打时推给在线防守方
#   S12090 {order} -> R12090: 对手详情 (recvEmyDetail, 展示 hero_list/pos_list)
#
# 数据结构:
#   全服 store.data['arena'] = {'rank': [rid,...](下标0=第1名), 'next_record_id': n}
#   个人 role['arena'] = {point, day, free_count, buy_count, total_count, cd_end,
#                         claimed[], enemies[](当前对手快照), logs[], log_read_st, seed}
# 结算: 双方武将 fc 总和 x 随机浮动 0.9~1.1, 高者胜; 胜负均推 R14002 (type=7)
# 客户端收到战报即进战斗场景播放, 播完按 R14206 弹结算。
import random
import logging
import time

from save import store
import online
from systems import battle, handle
from systems.bag import add_item_to_role, add_currency_to_role
from systems.embattle import get_embattle_heroes
from systems.hero import ensure_heroes, hero_to_proto
from systems.social import push_attrs

ARENA_OPEN_LEV = 8        # 客户端 opAnUi: 8 级开启
BASE_POINT = 1000         # 初始竞技积分
FREE_COUNT = 5            # 每日免费挑战次数
ENEMY_COUNT = 3           # 对手列表人数 (客户端 updateList 只渲染前 3 个)
LOG_MAX = 20              # 战报保留条数
CD_SECONDS = 60           # 挑战冷却
BUY_GOLD_COST = 20        # 元宝购买 1 次挑战次数的价格
POINT_WIN = 12            # 挑战胜利积分
POINT_LOSE = -8           # 挑战失败积分
DEF_POINT_LOSE = -6       # 被打且守擂失败 (defFail) 积分
PRESTIGE_WIN = 10         # 胜利声望
PRESTIGE_LOSE = 2
PRESTIGE_ITEM_ID = 6      # Client item_data.get_data id; role attribute key remains -46.
ROBOT_ID_BASE = 9000000000  # 机器人 id 段, 远离真实 rid (100000 起)

# 战报 result (客户端 ArenaConst.EFightResultType)
R_ATK_WIN, R_ATK_LOSE, R_DEF_WIN, R_DEF_LOSE = 1, 2, 3, 4
# 战报红点 log_read_st (客户端 ArenaConst.ERecordStatus)
ST_WAIT, ST_SEE, ST_NONE = 0, 1, 2
# 目标奖励状态 (客户端 ArenaConst.EAwardStatus)
AW_DOING, AW_HAVE, AW_CAN = 0, 1, 2

ROBOT_NAMES = [
    '关羽', '张飞', '赵云', '马超', '黄忠', '吕布', '貂蝉', '典韦',
    '许褚', '夏侯惇', '张辽', '徐晃', '周瑜', '陆逊', '吕蒙', '甘宁',
    '太史慈', '孙策', '黄月英', '甄姬',
]

# R12090 hero_list 必需字段的零值模板 (recv 14201 段 schema 逐一对应)
_MIN_HERO = {
    'id': 0, 'base_id': 0, 'realm': 0, 'career': 0, 'name': '', 'lev': 1,
    'stage': 0, 'star': 1, 'fc': 0, 'attr_list': [], 'eqm_list': [],
    'weapon_list': [], 'jinnang_list': [], 'seal_list': [], 'skin_id': 0,
    'wake_lev': 0, 'jade_list': [], 'horse_list': [], 'dragon_vein_status': 0,
    'dragon_weapon_lev': 0, 'dragon_eqm_list': [], 'dragon_slot': 0,
    'tactics_list': [], 'dragon_seal_list': [], 'brave_soul_status': 0,
    'brave_soul_lev': 0, 'rune_id': 0, 'soul_list': [],
}


def _today():
    return time.strftime('%Y-%m-%d')


def _season_end():
    """赛季结束时间: 下周一 00:00 (本地时区), 客户端只拿它做倒计时显示。"""
    lt = time.localtime()
    days = (7 - lt.tm_wday) % 7 or 7
    base = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1))
    return int(base + days * 86400)


# ============================ 存档 ============================

def _global():
    return store.data.setdefault('arena', {'rank': [], 'next_record_id': 1})


def _role_arena(role):
    """个人竞技存档; 跨天时重置免费次数/今日挑战数/目标奖励领取记录。"""
    a = role.setdefault('arena', {})
    a.setdefault('point', BASE_POINT)
    a.setdefault('buy_count', 0)
    a.setdefault('cd_end', 0)
    a.setdefault('claimed', [])
    a.setdefault('enemies', [])
    a.setdefault('logs', [])
    a.setdefault('log_read_st', ST_NONE)
    a.setdefault('seed', 1)
    if a.get('day') != _today():
        a['day'] = _today()
        a['free_count'] = FREE_COUNT
        a['total_count'] = 0
        a['claimed'] = []
    return a


def _ensure_rank(role):
    """把玩家挂进全服排名榜末尾; 返回是否有变更 (供调用方决定要不要落盘)。"""
    g = _global()
    rid = int(role.get('rid') or 0)
    if rid and rid not in g['rank']:
        g['rank'].append(rid)
        return True
    return False


def _pos_of(rid):
    try:
        return _global()['rank'].index(int(rid)) + 1
    except ValueError:
        return len(_global()['rank']) + 1


# ============================ 战力 ============================

def _hero_fc(h):
    """武将 fc: 优先用存档里的 fc, 没有则按属性公式现算 (hero 模块)。"""
    if h.get('fc'):
        return int(h['fc'])
    try:
        return int(hero_to_proto(h)['fc'])
    except Exception:
        return 0


def _fight_capacity(role):
    return sum(_hero_fc(h) for h in ensure_heroes(role))


# ============================ 对手列表 ============================

def _real_enemy_entries(role):
    """真实玩家对手: 全服排名榜上自己前后的玩家 (前 2 名 + 后 1 名)。"""
    my_rid = int(role.get('rid') or 0)
    for r in store.all_roles():
        if int(r.get('rid') or 0) != my_rid:
            _ensure_rank(r)
    rank = _global()['rank']
    try:
        idx = rank.index(my_rid)
    except ValueError:
        idx = len(rank)
    picks = [i for i in (idx - 2, idx - 1, idx + 1)
             if 0 <= i < len(rank) and i != idx]
    out = []
    for i in picks:
        r = store.find_role_by_rid(rank[i])
        if not r:
            continue
        ra = _role_arena(r)
        out.append({
            'order': 0, 'id': int(r.get('rid') or 0), 'is_robot': 0,
            'name': str(r.get('name') or ''), 'image': int(r.get('image') or 0),
            'lev': int(r.get('lev') or 1), 'point': int(ra['point']),
            'fc': max(1, _fight_capacity(r)), 'looks': [],
        })
    return out


def _robot_entries(role, a, need):
    """机器人补齐: 三国人物名, 战力在玩家战力附近浮动 (0.7~1.25 倍),
    同一 seed 下名单稳定, S14203 换一批时 seed+1 整体换人。"""
    my_fc = max(100, _fight_capacity(role))
    my_lev = int(role.get('lev') or 1)
    out = []
    for slot in range(need):
        rng = random.Random(f'{role.get("rid")}:{a["seed"]}:{slot}')
        out.append({
            'order': 0, 'id': ROBOT_ID_BASE + slot, 'is_robot': 1,
            'name': rng.choice(ROBOT_NAMES), 'image': 0,
            'lev': max(1, my_lev + rng.randint(-3, 2)),
            'point': max(0, int(a['point']) + rng.randint(-30, 30)),
            'fc': max(1, int(my_fc * rng.uniform(0.7, 1.25))),
            'looks': [],
        })
    return out


def _enemy_list(role, a):
    """当前对手快照; 空则生成 (真人 + 机器人补齐到 ENEMY_COUNT, 按战力升序编号)。"""
    if not a['enemies']:
        reals = _real_enemy_entries(role)
        enemies = reals + _robot_entries(role, a, max(0, ENEMY_COUNT - len(reals)))
        enemies.sort(key=lambda e: e['fc'])
        for i, e in enumerate(enemies):
            e['order'] = i + 1
        a['enemies'] = enemies
    return a['enemies']


# ============================ 协议组装 ============================

def _target_awards(a):
    """挑战次数目标奖励 (arena_data.targetreward, key=今日挑战次数)。"""
    try:
        from gamedata import gd
        cfg = gd.table('arena_data').get('targetreward', {})
    except Exception:
        cfg = {}
    out = []
    for key in sorted(cfg, key=lambda k: int(k)):
        num = int(key)
        st = AW_DOING
        if int(a.get('total_count') or 0) >= num:
            st = AW_HAVE if num in a['claimed'] else AW_CAN
        out.append({'num': num, 'status': st})
    return out


def _base_info(role):
    a = _role_arena(role)
    enemies = _enemy_list(role, a)
    return {
        'point': int(a['point']),
        'pos': _pos_of(role.get('rid')),
        'enemy_list': enemies,
        'log_list': a['logs'],
        'total_count': int(a.get('total_count') or 0),
        'end_time': _season_end(),
        'target_awards': _target_awards(a),
        'free_count': int(a['free_count']),
        'log_read_st': int(a['log_read_st']),
    }


def _log_entry(result, atk_role, atk_point, atk_change,
               foe, foe_point, foe_change, record_id, now):
    """战报记录。s_*=挑战者(攻方), t_*=被打者(守方); result 从观察者视角取值。"""
    return {
        'result': result,
        's_role_id': int(atk_role.get('rid') or 0),
        's_name': str(atk_role.get('name') or ''),
        's_image': int(atk_role.get('image') or 0),
        's_lev': str(atk_role.get('lev') or 1),
        's_point': int(atk_point),
        's_point_change': int(atk_change),
        's_looks': [],
        't_is_robot': int(foe.get('is_robot') or 0),
        't_role_id': int(foe.get('id') or 0),
        't_name': str(foe.get('name') or ''),
        't_image': int(foe.get('image') or 0),
        't_lev': int(foe.get('lev') or 1),
        't_point': int(foe_point),
        't_point_change': int(foe_change),
        't_looks': [],
        'record_id': int(record_id),
        'time': int(now),
    }


def _push_log(a, entry):
    a['logs'].insert(0, entry)
    del a['logs'][LOG_MAX:]
    a['log_read_st'] = ST_WAIT


def _hero_detail(h):
    out = dict(_MIN_HERO)
    try:
        proto = hero_to_proto(h)
        out.update({k: v for k, v in proto.items() if k in out})
    except Exception:
        pass
    out['id'] = int(h.get('id') or 0)
    out['base_id'] = int(h.get('base_id') or 0)
    if not out['fc']:
        out['fc'] = _hero_fc(h)
    return out


def _defense_pos_list(role):
    """防守阵容: 竞技场布阵 (embattle type=arena(6) 用 sign=none(0) 存档),
    没有布阵时按战力取前 6 自动上阵。"""
    heroes = ensure_heroes(role)
    owned = {int(h['id']): h for h in heroes if h and h.get('id')}
    formation = (role.get('embattle') or {}).get('0') or {}
    pos_list = []
    for pos, hid in formation.items():
        try:
            pos, hid = int(pos), int(hid)
        except (TypeError, ValueError):
            continue
        if 1 <= pos <= 6 and hid in owned:
            pos_list.append({'pos': pos, 'id': hid})
    if not pos_list:
        top = sorted(owned.values(), key=lambda h: -_hero_fc(h))[:6]
        pos_list = [{'pos': i + 1, 'id': int(h['id'])} for i, h in enumerate(top)]
    pos_list.sort(key=lambda it: it['pos'])
    return pos_list, owned


# ============================ 处理器 ============================

def _foe_heroes(foe, def_role):
    """对手上阵武将 (供战斗引擎): 真人取防守布阵; 机器人按对手等级从 5 星池
    合成假阵容 (仅决定战报里的演员, 引擎会按我方数值收敛敌方强度)。"""
    if def_role is not None:
        pos_list, owned = _defense_pos_list(def_role)
        return [dict(owned[p['id']], pos=p['pos']) for p in pos_list]
    from gamedata import gd
    pool = sorted(int(b) for b, cfg in gd.table('hero_data')['heroBase'].items()
                  if isinstance(cfg, dict) and int(cfg.get('star') or 0) >= 5)
    if not pool:
        return []
    rng = random.Random(f'arena-robot:{foe["id"]}')
    lev = int(foe.get('lev') or 1)
    return [{'base_id': pool[rng.randrange(len(pool))], 'pos': i + 1, 'lev': lev}
            for i in range(6)]


async def _push_battle(s, foe, def_role, win=True):
    """Both outcomes need R14002: R14206 only caches the result in the client.

    Keep the existing FC settlement authoritative, as in the hard-stage replay.
    The MVP replay still uses converged enemy attributes.
    """
    try:
        ours = get_embattle_heroes(s)
        foes = _foe_heroes(foe, def_role)
        if not ours or not foes:
            return
        record = battle.run_battle(s, ours, foes, 7, 0, scene_id=101,
                                   force_win=win)
        record['result'] = 1 if win else 2
        await s.send(14002, record)
    except Exception:
        logging.getLogger('bwxx').exception('Arena replay failed: opponent=%s', foe.get('id'))

@handle(14201)
async def arena_base_info(s, d):
    if not s.role:
        return
    if int(s.role.get('lev') or 1) < ARENA_OPEN_LEV:
        return
    rank = _global()['rank']
    before = list(rank)
    _ensure_rank(s.role)
    info = _base_info(s.role)  # 生成对手列表时会把所有玩家挂上排名榜
    if rank != before:
        s.save_role()
    await s.send(14201, info)


@handle(14202)
async def arena_challenge(s, d):
    """挑战对手。简化结算: 双方阵容 fc 总和 x 0.9~1.1 浮动, 高者胜。"""
    if not s.role:
        return
    role = s.role
    a = _role_arena(role)
    try:
        order = int(d.get('order') or 0)
        oid = int(d.get('id') or 0)
    except (TypeError, ValueError):
        order, oid = 0, 0

    async def fail(msg):
        await s.send(14202, {'res': 0, 'msg': msg, 'order': order, 'id': oid})

    foe = next((e for e in a['enemies']
                if int(e['order']) == order and int(e['id']) == oid), None)
    if not foe:
        return await fail('对手已刷新，请重新选择')
    now = time.time()
    if now < float(a['cd_end']):
        return await fail('挑战冷却中，请稍候')
    if a['free_count'] > 0:
        a['free_count'] -= 1
    elif a['buy_count'] > 0:
        a['buy_count'] -= 1
    else:
        return await fail('挑战次数不足')
    a['cd_end'] = now + CD_SECONDS
    a['total_count'] = int(a.get('total_count') or 0) + 1

    g = _global()
    record_id = g['next_record_id']
    g['next_record_id'] += 1

    my_roll = max(1, _fight_capacity(role)) * random.uniform(0.9, 1.1)
    foe_roll = max(1, int(foe['fc'])) * random.uniform(0.9, 1.1)
    win = my_roll >= foe_roll

    def_role = None
    def_a = None
    if not foe.get('is_robot'):
        def_role = store.find_role_by_rid(int(foe['id']))
        if def_role is not None:
            def_a = _role_arena(def_role)

    if win:
        s_change = POINT_WIN
        a['point'] = int(a['point']) + POINT_WIN
        t_change = DEF_POINT_LOSE
        if def_a is not None:
            def_a['point'] = max(0, int(def_a['point']) + DEF_POINT_LOSE)
            foe['point'] = def_a['point']
            # 对手名次更高则交换排名
            rank = g['rank']
            my_rid, def_rid = int(role['rid']), int(def_role['rid'])
            if my_rid in rank and def_rid in rank \
                    and rank.index(def_rid) < rank.index(my_rid):
                rank[rank.index(my_rid)], rank[rank.index(def_rid)] = \
                    def_rid, my_rid
        else:
            foe['point'] = max(0, int(foe.get('point') or 0) + DEF_POINT_LOSE)
    else:
        s_change = POINT_LOSE
        a['point'] = max(0, int(a['point']) + POINT_LOSE)
        t_change = 0

    prestige = PRESTIGE_WIN if win else PRESTIGE_LOSE
    add_currency_to_role(role, 'prestige', prestige)

    t_point = int(def_a['point']) if def_a is not None else int(foe.get('point') or 0)
    entry = _log_entry(R_ATK_WIN if win else R_ATK_LOSE, role, a['point'],
                       s_change, foe, t_point, t_change, record_id, now)
    _push_log(a, entry)
    if def_a is not None:
        _push_log(def_a, dict(entry, result=R_DEF_LOSE if win else R_DEF_WIN))
        # 被打通知: 在线防守方推红点 + 刷新后的基础信息
        if online.is_online(int(def_role['rid'])):
            await online.push(int(def_role['rid']), 14207, {})
            await online.push(int(def_role['rid']), 14201, _base_info(def_role))

    s.save_role()
    await s.send(14202, {'res': 1, 'msg': '', 'order': order, 'id': oid})
    await s.send(14206, {
        's_role_id': entry['s_role_id'], 's_name': entry['s_name'],
        's_image': entry['s_image'], 's_lev': entry['s_lev'],
        's_point': entry['s_point'], 's_point_change': entry['s_point_change'],
        's_looks': [],
        't_role_id': entry['t_role_id'], 't_name': entry['t_name'],
        't_image': entry['t_image'], 't_lev': entry['t_lev'],
        't_point': entry['t_point'], 't_point_change': entry['t_point_change'],
        't_looks': [],
        'award': [{'base_id': PRESTIGE_ITEM_ID, 'bind': 0, 'num': prestige}],
    })
    # R14206 must precede the replay so the end panel has settlement data.
    await _push_battle(s, foe, def_role, win)
    await s.send(14201, _base_info(role))


@handle(14203)
async def arena_refresh(s, d):
    """换一批对手: seed+1 重新生成快照, 回 R14203 + R14204 对手列表。"""
    if not s.role:
        return
    a = _role_arena(s.role)
    a['seed'] = int(a.get('seed') or 1) + 1
    a['enemies'] = []
    enemies = _enemy_list(s.role, a)
    s.save_role()
    await s.send(14203, {'res': 1, 'msg': ''})
    await s.send(14204, {'enemy_list': enemies})


@handle(14205)
async def arena_gain_award(s, d):
    """领取挑战次数目标奖励; num=0 为私服扩展: 元宝购买 1 次挑战次数。"""
    if not s.role:
        return
    role = s.role
    a = _role_arena(role)
    try:
        num = int(d.get('num') or 0)
    except (TypeError, ValueError):
        num = 0

    if num == 0:
        gold = int(role.get('gold') or 0)
        if gold < BUY_GOLD_COST:
            return await s.send(14205, {'res': 0, 'msg': '元宝不足',
                                        'num': 0, 'status': 0})
        role['gold'] = gold - BUY_GOLD_COST
        a['buy_count'] = int(a.get('buy_count') or 0) + 1
        s.save_role()
        await push_attrs(s, ['gold'])
        return await s.send(14205, {'res': 1, 'msg': '', 'num': 0, 'status': 0})

    try:
        from gamedata import gd
        cfg = gd.table('arena_data').get('targetreward', {}).get(str(num))
    except Exception:
        cfg = None
    if not cfg:
        return await s.send(14205, {'res': 0, 'msg': '奖励不存在',
                                    'num': num, 'status': 0})
    if num in a['claimed']:
        return await s.send(14205, {'res': 0, 'msg': '奖励已领取',
                                    'num': num, 'status': AW_HAVE})
    if int(a.get('total_count') or 0) < num:
        return await s.send(14205, {'res': 0, 'msg': '挑战次数不足',
                                    'num': num, 'status': AW_DOING})

    changed = []
    for desc in (cfg.get('award') or {}).values():
        if not isinstance(desc, dict):
            continue
        label = desc.get('label')
        cnt = int(desc.get('num') or 0)
        if cnt <= 0:
            continue
        if label == 'item':
            add_item_to_role(role, int(desc.get('base_id') or 0), cnt,
                             int(desc.get('bind') or 1))
        elif label:
            add_currency_to_role(role, str(label), cnt)
            if label not in changed:
                changed.append(str(label))
    a['claimed'].append(num)
    s.save_role()
    if changed:
        await push_attrs(s, changed)
    await s.send(14205, {'res': 1, 'msg': '', 'num': num, 'status': AW_HAVE})


@handle(14208)
async def arena_read_logs(s, d):
    """战报已读 (消红点)。协议没有 R14208, 客户端本地已置 see, 这里只落存档。"""
    if not s.role:
        return
    a = _role_arena(s.role)
    if a['log_read_st'] != ST_SEE:
        a['log_read_st'] = ST_SEE
        s.save_role()


@handle(12090)
async def arena_enemy_detail(s, d):
    """对手详情: order 指向当前对手快照; 真人给真实阵容, 机器人给空阵容。"""
    if not s.role:
        return
    a = _role_arena(s.role)
    try:
        order = int(d.get('order') or 0)
    except (TypeError, ValueError):
        order = 0
    foe = next((e for e in a['enemies'] if int(e['order']) == order), None)
    if not foe:
        return

    data = {
        'rid': int(foe['id']), 'zone_id': 1, 'name': str(foe['name']),
        'sex': 1, 'classes': 1, 'image': int(foe.get('image') or 0),
        'platform': 'release', 'lev': int(foe.get('lev') or 1),
        'fc': int(foe.get('fc') or 0), 'guild_name': '', 'vip': 0,
        'point': int(foe.get('point') or 0),
        'hero_list': [], 'pos_list': [], 'looks': [],
    }
    if not foe.get('is_robot'):
        def_role = store.find_role_by_rid(int(foe['id']))
        if def_role is not None:
            def_a = _role_arena(def_role)
            pos_list, owned = _defense_pos_list(def_role)
            data.update({
                'name': str(def_role.get('name') or ''),
                'sex': int(def_role.get('sex') or 1),
                'classes': int(def_role.get('career') or 1),
                'image': int(def_role.get('image') or 0),
                'lev': int(def_role.get('lev') or 1),
                'fc': _fight_capacity(def_role),
                'vip': int(def_role.get('vip_lev') or 0),
                'point': int(def_a['point']),
                'hero_list': [_hero_detail(owned[p['id']]) for p in pos_list],
                'pos_list': pos_list,
            })
    await s.send(12090, data)
