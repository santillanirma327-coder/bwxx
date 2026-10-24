# 攻城略地系统 (S319xx + S31881/31882 霸业之证 + S19410 攻城活跃任务)
#
# 按 2020-09-24/09-29 公告的 boss 城池版实现 (analysis/announcements/SUMMARY.md §1):
#   - 17 城 (kf_city_data.info: 4 大本营 + 4x1级 + 4x2级 + 4x3级 + 1x4级), 4 阵营 (魏1/蜀2/吴3/群4)
#   - 所有城池为 boss 城池: 阵营总伤害最高者占领; 无击杀榜 (31910 回空)
#   - 白天(8:00-22:00)行军布阵 status=1, 夜间战斗 status=2;
#     局域网简化: 把队伍派遣到非本方城池 (S31914) 立即触发一次攻击,
#     伤害 = 队伍战力 x 0.9~1.1, 累积到城池的阵营总伤害与个人伤害榜
#   - 每月 8/16/25 号 24:00 三次结算: 按当时排行榜快照存奖, 清空城池状态与排行榜;
#     奖励用 S31928 领取 (客户端 rd31928 只弹 msg, 领取入口语义为私服推断)
#
# 客户端语义 (main.beautified.js SiegeCtrl):
#   进场 sendMsg(): S31901{type=0} + S31881 + S31882 + S19410{activity_id=5401}
#   S31902{city_id,cli_flag} 城池详情 (cli_flag=1 打开, 0 刷新)
#   S31903{city_id,combat_seq} 对阵/战报分页 -> 空列表 (total_combat_seq=0 客户端走 EVT43)
#   S31904 城池阵营伤害榜 / S31905 城池个人伤害榜
#   S31908 阵营积分榜 / S31909 个人伤害榜 / S31910 击杀榜(已删除, 回空)
#   S31911{list[{type,pos_list,city_id}]} 保存攻城队伍 (type=41/42/43, 客户端 tName=队伍一/二/三)
#   S31912 我的攻城队伍列表; S31913 队伍可派遣城池; S31914 派遣队伍到城池 (=攻击)
#   S31916 城内玩家列表; S31917/31918 指挥者设置派遣门槛; S31919 指挥者标记城池
#   S31921 指挥者改公告; S31923 我在某城的队伍; S31925 我的队伍(选队进攻)
#   推送: R31920 指挥者变更 / R31922 城池刷新 / R31924 标记通知 (推给同阵营在线玩家)
#
# 存档:
#   全服 store.data['siege'] = {period, cities{cid:{owner,dmg,role_dmg,occupy_time,flags}},
#     members{rid:realm}, leaders{realm:rid}, score{realm:n}, today_add, today, dmg_rank{rid:n},
#     settled[快照], annoucement, min_lev, min_fc}
#   个人 role['siege'] = {emb{type:{city_id,pos{pos:hid}}}, act{...19410}, order{...战令}}
import random
import time

from save import store
import online
from gamedata import gd
from systems import handle
from systems.bag import add_item_to_role, add_currency_to_role, RES_ID_LABEL
from systems.hero import ensure_heroes, hero_to_proto
from systems.social import push_attrs

OPEN_LEV = 80            # 公告: 玩家等级 >=80 开启
REALMS = (1, 2, 3, 4)    # 魏/蜀/吴/群
ZONE_ID = 1              # 单服私服, zone_id 恒 1
EMB_TYPES = (41, 42, 43)             # 攻城队伍一/二/三
EMB_UNLOCK = {41: 80, 42: 120, 43: 160}  # 客户端 opEmb: 120 级 2 队, 160 级 3 队
MAX_POS = 6
CITY_SCORE = {1: 200, 2: 80, 3: 40, 4: 20}  # city_type -> 占领积分 (07-23 公告: 4级200/3级80/2级40/1级20)
DMG_JITTER = (0.9, 1.1)  # 战力换算伤害的随机浮动
ACTIVITY_ID = 5401       # activity_data: 攻城活跃任务

# 霸业之证 (siege_order_data 无等级奖励表 '3', 官服由服务端下发, 这里生成 50 级)
ORDER_ID = 1
ORDER_MAX_LEV = 50
ORDER_EXP_PER_LEV = 1000
ORDER_LEV_PRICE = 600    # siege_order_data['2'].lev_price
ORDER_ADV_GOLD = 19800   # 进阶卡 (charge_id 1305 霸业之证 198 元) 1:100 换算元宝
ORDER_ADV_LEV_UP = 10    # 购买进阶直升 10 级 (客户端文案「+直升10级」)

# S19410 攻城活跃任务 (配置表里没有 5401 的任务定义, 服务端自定义; base_id=47=军功伪道具)
ACT_TASKS = [
    {'id': 540101, 'name': '厉兵秣马:登录游戏', 'key': 'login', 'max': 1,
     'award': [{'base_id': 47, 'quantity': 100}]},
    {'id': 540102, 'name': '全军出击:攻城1次', 'key': 'combat', 'max': 1,
     'award': [{'base_id': 47, 'quantity': 100}]},
    {'id': 540103, 'name': '愈战愈勇:攻城3次', 'key': 'combat', 'max': 3,
     'award': [{'base_id': 47, 'quantity': 200}]},
    {'id': 540104, 'name': '行军布阵:派遣1次', 'key': 'embattle', 'max': 1,
     'award': [{'base_id': 47, 'quantity': 100}]},
    {'id': 540105, 'name': '开疆拓土:助阵营占领1座城', 'key': 'occupy', 'max': 1,
     'award': [{'base_id': 47, 'quantity': 300}]},
    {'id': 540106, 'name': '战功赫赫:累计造成10万伤害', 'key': 'dmg', 'max': 100000,
     'award': [{'base_id': 47, 'quantity': 500}]},
]
ACT_BOXES = [  # 完成N个任务的宝箱 (num=finish_num 门槛, 元宝伪道具 base_id=2)
    {'num': 2, 'award': [{'base_id': 2, 'quantity': 200}]},
    {'num': 4, 'award': [{'base_id': 2, 'quantity': 300}]},
    {'num': 6, 'award': [{'base_id': 2, 'quantity': 500}]},
]
TASK_LINK = 390  # 任务跳转 (攻城略地入口, 取自 siege_order_data 任务 link)

# 任务状态 (AcvConst.ETaskState / 战令通用)
ST_DOING, ST_FINISH, ST_GAIN = 0, 1, 2

DEFAULT_ANNOUCEMENT = '攻城略地,莫不降下!每月8/16/25日24点结算,阵营总伤害最高的阵营占领城池。'

_order_cfg_cache = None
_city_cfg_cache = None


def _now():
    return time.time()


# ============================ 配置 ============================

def _city_cfg():
    """kf_city_data.info -> {city_id: row}; 大本营初始归属按 city_id 1~4 -> 阵营 1~4。"""
    global _city_cfg_cache
    if _city_cfg_cache is None:
        try:
            info = gd.table('kf_city_data').get('info', {})
        except Exception:
            info = {}
        _city_cfg_cache = {int(k): v for k, v in info.items()}
    return _city_cfg_cache


def _city_ids():
    return sorted(_city_cfg()) or list(range(1, 18))


def _city_type(city_id):
    return int((_city_cfg().get(int(city_id)) or {}).get('city_type') or 0)


def _city_level(city_id):
    """config city_type: 0=大本营 1=4级城 2=3级 3=2级 4=1级 -> 等级 0~4。"""
    ctype = _city_type(city_id)
    return 0 if ctype == 0 else 5 - ctype


def _order_cfg():
    """siege_order_data: '2'=活动, '4'=每日+5日任务, '5'=赛季任务。取每组首套去重。"""
    global _order_cfg_cache
    if _order_cfg_cache is not None:
        return _order_cfg_cache
    daily, week, month, act = [], [], [], {}
    try:
        t = gd.table('siege_order_data')
        act = (t.get('2') or {}).get(str(ORDER_ID)) or {}
        seen = set()
        for k in sorted(t.get('4') or {}, key=lambda x: int(x)):
            row = t['4'][k]
            tid = int(row.get('task_id') or 0)
            title = str(row.get('title') or '')
            # 每日任务按天轮换多套 (task_id 1~5/11~15/...), 取首套
            if not tid or tid in seen or tid > 10:
                continue
            if '每日' in title:
                seen.add(tid)
                daily.append(row)
        seen = set()
        for k in sorted(t.get('4') or {}, key=lambda x: int(x)):
            row = t['4'][k]
            tid = int(row.get('task_id') or 0)
            # 5日任务同样多套轮换 (1001~1008/1021~1028/...), 取首套
            if (tid and 1001 <= tid <= 1010 and tid not in seen
                    and '5日' in str(row.get('title') or '')):
                seen.add(tid)
                week.append(row)
        for k in sorted(t.get('5') or {}, key=lambda x: int(x)):
            row = t['5'][k]
            if int(row.get('id') or 0) == ORDER_ID:
                month.append(row)
    except Exception:
        pass
    _order_cfg_cache = {'daily': daily, 'week': week, 'month': month, 'act': act}
    return _order_cfg_cache


def _lev_award(lev):
    """霸业之证等级奖励 (服务端生成): 普通=军功 50*lev, 进阶=元宝 20*lev。"""
    return {'lev': lev, 'exp': ORDER_EXP_PER_LEV, 'all_exp': ORDER_EXP_PER_LEV * lev,
            'award': [{'base_id': 47, 'quantity': 50 * lev}],
            'award2': [{'base_id': 2, 'quantity': 20 * lev}]}


# ============================ 赛季/结算 ============================

def _day0(y, m, d):
    return int(time.mktime((y, m, d, 0, 0, 0, 0, 0, -1)))


def _period(now=None):
    """当前结算周期 -> (key, settle_ts)。结算点: 每月 8/16/25 号 24:00 (=次日 0 点)。"""
    lt = time.localtime(_now() if now is None else now)
    y, m, d = lt.tm_year, lt.tm_mon, lt.tm_mday
    if d <= 8:
        return f'{y}-{m:02d}-1', _day0(y, m, 9)
    if d <= 16:
        return f'{y}-{m:02d}-2', _day0(y, m, 17)
    if d <= 25:
        return f'{y}-{m:02d}-3', _day0(y, m, 26)
    ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
    return f'{y}-{m:02d}-4', _day0(ny, nm, 9)


def _settle_ts_of(key):
    y, m, idx = key.split('-')
    y, m, idx = int(y), int(m), int(idx)
    day = {1: 9, 2: 17, 3: 26}[idx] if idx < 4 else None
    if day:
        return _day0(y, m, day)
    ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
    return _day0(ny, nm, 9)


def _new_cities():
    cities = {}
    for cid in _city_ids():
        owner = cid if cid in REALMS else 0  # 大本营 1~4 初始各归阵营 1~4
        cities[str(cid)] = {'owner': owner, 'dmg': {}, 'role_dmg': {},
                            'occupy_time': 0, 'flags': {}}
    return cities


def _settle(g):
    """结算当前周期: 快照排行榜存进 settled 供 S31928 领取, 清空城池状态与排行榜。"""
    score_rank = sorted(((r, int(g['score'].get(str(r)) or 0)) for r in REALMS),
                        key=lambda x: -x[1])
    dmg_rank = sorted(((int(k), int(v)) for k, v in g['dmg_rank'].items() if int(v) > 0),
                      key=lambda x: -x[1])
    g['settled'].append({
        'period': g['period'], 'settle_time': _settle_ts_of(g['period']),
        'score_rank': [[r, sc] for r, sc in score_rank],
        'dmg_rank': [[rid, dmg] for rid, dmg in dmg_rank],
        'claimed': [],
    })
    del g['settled'][:-3]
    g['cities'] = _new_cities()
    g['score'] = {}
    g['today_add'] = {}
    g['dmg_rank'] = {}


def _global():
    g = store.data.setdefault('siege', None)
    if g is None:
        g = {'period': _period()[0], 'cities': _new_cities(), 'members': {},
             'leaders': {}, 'score': {}, 'today_add': {}, 'today': _today(),
             'dmg_rank': {}, 'settled': [], 'annoucement': DEFAULT_ANNOUCEMENT,
             'min_lev': 0, 'min_fc': 0}
        store.data['siege'] = g
        store.save()
        return g
    g.setdefault('settled', [])
    g.setdefault('annoucement', DEFAULT_ANNOUCEMENT)
    g.setdefault('min_lev', 0)
    g.setdefault('min_fc', 0)
    if g.get('today') != _today():
        g['today'] = _today()
        g['today_add'] = {}
    cur = _period()[0]
    if g.get('period') != cur:
        _settle(g)
        g['period'] = cur
        store.save()
    return g


def _today():
    return time.strftime('%Y-%m-%d')


# ============================ 个人存档 ============================

def _role_siege(role):
    rs = role.setdefault('siege', {})
    rs.setdefault('emb', {})
    rs.setdefault('act', {})
    rs.setdefault('order', {})
    _roll_act(rs['act'])
    _roll_order(rs['order'])
    return rs


def _roll_act(act):
    if act.get('day') != _today():
        act['day'] = _today()
        act['p'] = {}
        act['claimed'] = []
        act['boxes'] = []
    act.setdefault('p', {})
    act.setdefault('claimed', [])
    act.setdefault('boxes', [])


def _iso_week():
    return time.strftime('%G-%V')


def _month_key():
    return time.strftime('%Y-%m')


def _roll_order(o):
    o.setdefault('lev', 1)
    o.setdefault('exp', 0)
    o.setdefault('is_adv', 0)
    o.setdefault('claimed_lev', [])
    o.setdefault('claimed_adv', [])
    o.setdefault('claimed_daily', [])
    o.setdefault('claimed_week', [])
    o.setdefault('claimed_month', [])
    if o.get('day') != _today():
        o['day'] = _today()
        o['daily'] = {}
        o['claimed_daily'] = []
    o.setdefault('daily', {})
    if o.get('week_key') != _iso_week():
        o['week_key'] = _iso_week()
        o['week'] = {}
        o['claimed_week'] = []
        o['reward_week'] = 0
    o.setdefault('week', {})
    o.setdefault('reward_week', 0)
    if o.get('month_key') != _month_key():
        o['month_key'] = _month_key()
        o['month'] = {}
        o['claimed_month'] = []
    o.setdefault('month', {})


# ============================ 进度追踪 ============================

def _track(role, ttype, n=1):
    """攻城行为 -> 19410 活跃任务 + 霸业之证 日/5日/赛季任务计数。"""
    rs = _role_siege(role)
    act, o = rs['act'], rs['order']
    if ttype == 'login':
        act['p']['login'] = 1
        o['daily']['login'] = 1
    elif ttype == 'combat':
        act['p']['combat'] = act['p'].get('combat', 0) + n
        o['daily']['combat'] = o['daily'].get('combat', 0) + n
        o['week']['combat_week'] = o['week'].get('combat_week', 0) + n
        o['month']['combat_month'] = o['month'].get('combat_month', 0) + n
    elif ttype == 'embattle':
        act['p']['embattle'] = 1
        for grp in ('daily', 'week', 'month'):
            o[grp]['embattle'] = o[grp].get('embattle', 0) + n
    elif ttype == 'exploit':
        for grp in ('daily', 'week', 'month'):
            o[grp]['gain_military_exploit'] = \
                o[grp].get('gain_military_exploit', 0) + n
    elif ttype == 'occupy':  # n = 城池等级
        act['p']['occupy'] = act['p'].get('occupy', 0) + 1
        o['daily']['realm_occupy'] = o['daily'].get('realm_occupy', 0) + 1
        if 1 <= n <= 3:
            key = f'occupy_week_lev_{n}'
            o['week'][key] = o['week'].get(key, 0) + 1
        if 1 <= n <= 4:
            key = f'occupy_month_lev_{n}'
            o['month'][key] = o['month'].get(key, 0) + 1


def _track_dmg(role, dmg):
    act = _role_siege(role)['act']
    act['p']['dmg'] = act['p'].get('dmg', 0) + int(dmg)


def _add_exp(o, n):
    o['exp'] = int(o['exp']) + int(n)
    while o['lev'] < ORDER_MAX_LEV and o['exp'] >= ORDER_EXP_PER_LEV:
        o['exp'] -= ORDER_EXP_PER_LEV
        o['lev'] += 1
    if o['lev'] >= ORDER_MAX_LEV:
        o['exp'] = min(o['exp'], ORDER_EXP_PER_LEV)


# ============================ 阵营/队伍 ============================

def _ensure_realm(g, role):
    """首次进入分配阵营: 取人数最少的阵营 (局域网宽松, 人少时各占不同阵营);
    阵营第一个成员成为指挥者。"""
    rid = int(role.get('rid') or 0)
    members = g['members']
    key = str(rid)
    if key in members:
        return members[key]
    counts = {r: 0 for r in REALMS}
    for r in members.values():
        counts[int(r)] = counts.get(int(r), 0) + 1
    realm = min(REALMS, key=lambda r: (counts[r], r))
    members[key] = realm
    if str(realm) not in g['leaders']:
        g['leaders'][str(realm)] = rid
    store.save()
    return realm


def _my_realm(g, role):
    return int(g['members'].get(str(int(role.get('rid') or 0))) or 0)


def _hero_fc(h):
    if h.get('fc'):
        return int(h['fc'])
    try:
        return int(hero_to_proto(h)['fc'])
    except Exception:
        return 0


def _small_hero(h):
    return {'id': int(h.get('id') or 0), 'base_id': int(h.get('base_id') or 0),
            'lev': int(h.get('lev') or 1), 'star': int(h.get('star') or 1),
            'skin_id': int(h.get('skin_id') or 0),
            'wake_lev': int(h.get('wake_lev') or 0),
            'dragon_vein_status': int(h.get('dragon_vein_status') or 0)}


def _team_view(role, team, owned):
    """攻城队伍 -> (hero_list, pos_list, fc)。"""
    pos_list, hero_list, fc = [], [], 0
    for pos, hid in sorted(((int(p), int(h)) for p, h in (team.get('pos') or {}).items()),
                           key=lambda x: x[0]):
        h = owned.get(hid)
        if not h or not 1 <= pos <= MAX_POS:
            continue
        pos_list.append({'pos': pos, 'id': hid})
        hero_list.append(_small_hero(h))
        fc += _hero_fc(h)
    return hero_list, pos_list, fc


def _teams(role):
    """{type: {'city_id': int, 'pos': {...}}} 只含已解锁且有阵容的队伍。"""
    rs = _role_siege(role)
    owned = {int(h['id']): h for h in ensure_heroes(role) if h and h.get('id')}
    out = {}
    for t in EMB_TYPES:
        team = rs['emb'].get(str(t))
        if not team:
            continue
        hero_list, pos_list, fc = _team_view(role, team, owned)
        out[t] = {'city_id': int(team.get('city_id') or 0),
                  'hero_list': hero_list, 'pos_list': pos_list, 'fc': fc}
    return out


def _city_role_num(city_id):
    """全城驻守队伍数 (所有玩家)。"""
    n = 0
    for r in store.all_roles():
        emb = (r.get('siege') or {}).get('emb') or {}
        for team in emb.values():
            if int(team.get('city_id') or 0) == city_id and team.get('pos'):
                n += 1
    return n


def _city_proto(g, cid, viewer_realm):
    c = g['cities'][str(cid)]
    statuses = []
    if c['dmg']:
        statuses.append({'city_status': 1})  # 交战中 (客户端仅按图标渲染)
    return {'city_id': cid, 'realm': int(c['owner']),
            'city_status_lists': statuses,
            'war_rest_time': 0,
            'occupation_type': int(c['owner']),
            'is_flag': int(c['flags'].get(str(viewer_realm)) or 0),
            'role_num': _city_role_num(cid),
            'is_hide': 0}


async def _broadcast_cities(g, city_ids=None):
    """R31922 城池刷新, 按观看者阵营逐人推 (is_flag 与阵营相关)。"""
    ids = city_ids or _city_ids()
    for rid_str, realm in list(g['members'].items()):
        rid = int(rid_str)
        if online.is_online(rid):
            await online.push(rid, 31922, {
                'city_list': [_city_proto(g, cid, int(realm)) for cid in ids]})


# ============================ 攻城 (伤害/占领) ============================

async def _attack(s, g, role, city_id):
    """队伍攻打 boss 城池: 伤害=队伍战力 x 0.9~1.1 累积到阵营总伤害;
    阵营总伤害最高者立即占领 (09-24 boss 城池版)。返回 (err_msg, dmg)。"""
    realm = _my_realm(g, role)
    city = g['cities'].get(str(city_id))
    if not city:
        return '城池不存在', 0
    if int(city['owner']) == realm:
        return '该城已在己方阵营掌控中', 0
    teams = _teams(role)
    team = next((t for t in teams.values() if t['city_id'] == city_id
                 and t['pos_list']), None)
    if not team:
        return '请先派遣队伍到该城池', 0
    dmg = max(1, int(team['fc'] * random.uniform(*DMG_JITTER)))
    rid = int(role.get('rid') or 0)
    city['dmg'][str(realm)] = int(city['dmg'].get(str(realm)) or 0) + dmg
    city['role_dmg'][str(rid)] = int(city['role_dmg'].get(str(rid)) or 0) + dmg
    g['dmg_rank'][str(rid)] = int(g['dmg_rank'].get(str(rid)) or 0) + dmg

    # 军功: 伤害每 1 万换 10 军功 (保底 10), 喂 19410/战令的获得军功任务
    exploit = max(10, dmg // 10000 * 10)
    add_currency_to_role(role, 'exploit', exploit)
    _track(role, 'combat')
    _track(role, 'exploit', exploit)
    _track_dmg(role, dmg)

    # 占领判定: 总伤害最高阵营
    top = max(((int(r), int(d)) for r, d in city['dmg'].items()),
              key=lambda x: x[1], default=(0, 0))
    if top[1] > 0 and top[0] != int(city['owner']):
        city['owner'] = top[0]
        city['occupy_time'] = int(_now())
        pts = CITY_SCORE.get(_city_type(city_id), 20)
        g['score'][str(top[0])] = int(g['score'].get(str(top[0])) or 0) + pts
        g['today_add'][str(top[0])] = int(g['today_add'].get(str(top[0])) or 0) + pts
        if top[0] == realm:
            _track(role, 'occupy', _city_level(city_id))
    store.save()
    await push_attrs(s, ['exploit'])
    await _broadcast_cities(g, [city_id])
    return '', dmg


# ============================ 发奖工具 ============================

def _grant_award_list(role, award):
    """[{base_id, quantity}] 发奖: 伪道具(资源)走货币字段, 其余进背包。"""
    changed = []
    for a in award or []:
        bid, qty = int(a.get('base_id') or 0), int(a.get('quantity') or 0)
        if not bid or qty <= 0:
            continue
        label = RES_ID_LABEL.get(bid)
        if label:
            add_currency_to_role(role, label, qty)
            if label not in changed:
                changed.append(label)
        else:
            add_item_to_role(role, bid, qty)
    return changed


def _grant_descriptors(role, raw):
    """配置表 {type,label,base_id,bind,num} 描述符发奖 (kf_city_data.rankInfo)。"""
    changed = []
    if not isinstance(raw, dict):
        return changed
    for desc in raw.values():
        if not isinstance(desc, dict):
            continue
        label = str(desc.get('label') or '')
        num = int(desc.get('num') or 0)
        if num <= 0:
            continue
        if label == 'item':
            add_item_to_role(role, int(desc.get('base_id') or 0), num,
                             int(desc.get('bind') or 1))
        elif label:
            add_currency_to_role(role, label, num)
            if label not in changed:
                changed.append(label)
    return changed


def _rank_awards(rank, rank_type):
    """kf_city_data.rankInfo: 取 rank 落在 [low,up] 区间的奖励档。"""
    try:
        cfg = gd.table('kf_city_data').get('rankInfo', {})
    except Exception:
        return []
    out = []
    for row in cfg.values():
        if int(row.get('rank_type') or 0) != rank_type:
            continue
        if int(row.get('low') or 0) <= rank <= int(row.get('up') or 0):
            out.append(row)
    return out


# ============================ S31901 主面板 ============================

@handle(31901)
async def siege_base(s, d):
    if not s.role:
        return
    role = s.role
    g = _global()
    lev = int(role.get('lev') or 1)
    realm = 0
    if lev >= OPEN_LEV:
        realm = _ensure_realm(g, role)
        _track(role, 'login')
        s.save_role()

    lt = time.localtime()
    open_time = _day0(lt.tm_year, lt.tm_mon, 1)
    end_time = _day0(lt.tm_year, lt.tm_mon, 26)  # 25 号 24:00
    hour = lt.tm_hour
    status = 1 if 8 <= hour < 22 else 2  # 1=行军布阵 2=夜间战斗
    day0 = _day0(lt.tm_year, lt.tm_mon, lt.tm_mday)
    battle_s_time = day0 + 22 * 3600 if hour < 22 else day0 + 86400 + 22 * 3600

    leader_rid = int(g['leaders'].get(str(realm)) or 0) if realm else 0
    leader = store.find_role_by_rid(leader_rid) if leader_rid else None
    teams = _teams(role)
    emb_cities = sorted({t['city_id'] for t in teams.values()
                         if t['city_id'] > 0 and t['pos_list']})
    reward_time = 0
    for snap in reversed(g['settled']):
        if int(role.get('rid') or 0) not in snap['claimed']:
            reward_time = int(snap['settle_time'])
            break

    await s.send(31901, {
        'status': status if lev >= OPEN_LEV else 0,
        'open_time': open_time, 'end_time': end_time,
        'city_list': [_city_proto(g, cid, realm) for cid in _city_ids()],
        'annoucement': str(g['annoucement']),
        'can_see': 1 if realm else 0,
        'is_embattle': 1 if any(t['pos_list'] for t in teams.values()) else 0,
        'is_leader': 1 if leader_rid == int(role.get('rid') or 0) and realm else 0,
        'leader_name': str(leader.get('name') or '') if leader else '',
        'leader_zid': ZONE_ID if leader else 0,
        'my_realm': realm,
        'battle_s_time': battle_s_time,
        'emb_city_lists': [{'city_id': c} for c in emb_cities],
        'reward_time': reward_time,
    })


# ============================ 城池详情/榜单 ============================

@handle(31902)
async def siege_city_info(s, d):
    """城池详情。cli_flag 原样回显 (1=打开界面, 0=刷新)。"""
    if not s.role:
        return
    g = _global()
    cid = int(d.get('city_id') or 0)
    city = g['cities'].get(str(cid))
    if not city:
        return
    realm = _my_realm(g, s.role)
    occ_time = int(_now()) - int(city['occupy_time']) if city['owner'] else 0
    await s.send(31902, {
        'city_id': cid, 'occupation_time': max(0, occ_time),
        'occupation_type': int(city['owner']), 'realm': int(city['owner']),
        'is_flag': int(city['flags'].get(str(realm)) or 0),
        'base_id': 0, 'cli_flag': int(d.get('cli_flag') or 0),
        'city_status': 1 if int(city['owner']) != realm else 0,
    })


@handle(31903)
async def siege_city_combat(s, d):
    """对阵/战报列表。局域网无异步战斗队列, 回空 (total_combat_seq=0 客户端走空态)。"""
    if not s.role:
        return
    g = _global()
    cid = int(d.get('city_id') or 0)
    city = g['cities'].get(str(cid)) or {}
    await s.send(31903, {
        'city_id': cid, 'total_combat_seq': 0,
        'combat_seq': int(d.get('combat_seq') or 0),
        'win_realm': int(city.get('owner') or 0),
        'realm_num_list': [], 'combating_list': [],
        'not_combattle_list': [], 'combat_list': [],
    })


def _city_dmg_rank(g, cid):
    city = g['cities'].get(str(cid)) or {}
    return city


@handle(31904)
async def siege_city_realm_rank(s, d):
    """城池内阵营伤害榜。"""
    if not s.role:
        return
    g = _global()
    cid = int(d.get('city_id') or 0)
    city = _city_dmg_rank(g, cid)
    realm = _my_realm(g, s.role)
    rid = int(s.role.get('rid') or 0)
    rows = []
    for r in REALMS:
        dmg = int(city.get('dmg', {}).get(str(r)) or 0)
        num = sum(1 for k in (city.get('role_dmg') or {})
                  if int(g['members'].get(k) or 0) == r)
        rows.append({'realm': r, 'dmg': dmg, 'role_num': num})
    rows.sort(key=lambda x: -x['dmg'])
    my_rank = 0
    for i, row in enumerate(rows):
        row['rank'] = i + 1
        if row['realm'] == realm:
            my_rank = i + 1
    await s.send(31904, {
        'city_id': cid, 'my_rank': my_rank, 'my_realm': realm,
        'my_dmg': int(city.get('role_dmg', {}).get(str(rid)) or 0),
        'my_role_num': next((r['role_num'] for r in rows if r['realm'] == realm), 0),
        'realm_list': [{'rank': r['rank'], 'realm': r['realm'], 'dmg': r['dmg'],
                        'role_num': r['role_num']} for r in rows],
    })


@handle(31905)
async def siege_city_role_rank(s, d):
    """城池内个人伤害榜 (前 50)。"""
    if not s.role:
        return
    g = _global()
    cid = int(d.get('city_id') or 0)
    city = _city_dmg_rank(g, cid)
    realm = _my_realm(g, s.role)
    rid = int(s.role.get('rid') or 0)
    entries = sorted(((int(k), int(v)) for k, v in (city.get('role_dmg') or {}).items()),
                     key=lambda x: -x[1])
    role_list, my_rank, my_dmg = [], 0, 0
    for i, (rrid, dmg) in enumerate(entries[:50]):
        r = store.find_role_by_rid(rrid)
        role_list.append({'rank': i + 1, 'role_id': rrid, 'dmg': dmg,
                          'name': str(r.get('name') or '') if r else '',
                          'realm': int(g['members'].get(str(rrid)) or 0),
                          'zone_id': ZONE_ID})
    for i, (rrid, dmg) in enumerate(entries):
        if rrid == rid:
            my_rank, my_dmg = i + 1, dmg
            break
    await s.send(31905, {
        'city_id': cid, 'my_rank': my_rank, 'my_role_id': rid, 'my_dmg': my_dmg,
        'my_name': str(s.role.get('name') or ''), 'my_realm': realm,
        'my_zone_id': ZONE_ID, 'role_list': role_list,
    })


@handle(31906)
async def siege_fight_detail(s, d):
    """对战详情。无真实战斗回放, 回空阵容 (客户端按空列表渲染)。"""
    if not s.role:
        return
    await s.send(31906, {'city_id': int(d.get('city_id') or 0),
                         'id': int(d.get('id') or 0),
                         'record_id': int(d.get('id') or 0), 'role_list': []})


@handle(31907)
async def siege_video_detail(s, d):
    """战报录像详情, 同上回空。"""
    if not s.role:
        return
    await s.send(31907, {'city_id': int(d.get('city_id') or 0),
                         'id': int(d.get('id') or 0), 'role_list': []})


@handle(31908)
async def siege_realm_rank(s, d):
    """阵营积分榜 (赛季内, 占领城池得分)。"""
    if not s.role:
        return
    g = _global()
    realm = _my_realm(g, s.role)
    occupy = {r: 0 for r in REALMS}
    for c in g['cities'].values():
        if int(c['owner']) in occupy:
            occupy[int(c['owner'])] += 1
    rows = [{'realm': r, 'occupy_num': occupy[r],
             'score': int(g['score'].get(str(r)) or 0),
             'today_add': int(g['today_add'].get(str(r)) or 0)} for r in REALMS]
    rows.sort(key=lambda x: (-x['score'], -x['occupy_num'], x['realm']))
    my = {'rank': 0, 'occupy_num': 0, 'score': 0, 'today_add': 0}
    for i, row in enumerate(rows):
        row['rank'] = i + 1
        if row['realm'] == realm:
            my = row
    await s.send(31908, {
        'my_rank': my['rank'], 'my_realm': realm,
        'my_occupy_num': my['occupy_num'], 'my_score': my['score'],
        'my_today_add': my['today_add'],
        'rank_list': [{'rank': r['rank'], 'realm': r['realm'],
                       'occupy_num': r['occupy_num'], 'score': r['score'],
                       'today_add': r['today_add']} for r in rows],
    })


@handle(31909)
async def siege_dmg_rank(s, d):
    """个人伤害榜 (赛季内总伤害, 前 50)。"""
    if not s.role:
        return
    g = _global()
    realm = _my_realm(g, s.role)
    rid = int(s.role.get('rid') or 0)
    entries = sorted(((int(k), int(v)) for k, v in g['dmg_rank'].items()),
                     key=lambda x: -x[1])
    role_list = []
    for i, (rrid, dmg) in enumerate(entries[:50]):
        r = store.find_role_by_rid(rrid)
        role_list.append({'rank': i + 1,
                          'realm': int(g['members'].get(str(rrid)) or 0),
                          'zone_id': ZONE_ID, 'dmg': dmg,
                          'name': str(r.get('name') or '') if r else ''})
    my_rank, my_dmg = 0, 0
    for i, (rrid, dmg) in enumerate(entries):
        if rrid == rid:
            my_rank, my_dmg = i + 1, dmg
            break
    await s.send(31909, {
        'my_rank': my_rank, 'my_realm': realm, 'my_zone_id': ZONE_ID,
        'my_dmg': my_dmg, 'my_name': str(s.role.get('name') or ''),
        'rank_list': role_list,
    })


@handle(31910)
async def siege_kill_rank(s, d):
    """击杀榜: 09-24 版已删除 (奖励并入积分榜/伤害榜), 回空。"""
    if not s.role:
        return
    g = _global()
    await s.send(31910, {
        'my_rank': 0, 'my_realm': _my_realm(g, s.role), 'my_zone_id': ZONE_ID,
        'my_kill_num': 0, 'my_name': str(s.role.get('name') or ''), 'rank_list': [],
    })


# ============================ 布阵/派遣 ============================

@handle(31911)
async def siege_save_embattle(s, d):
    """保存攻城队伍 {list[{type,pos_list,city_id}]}。type=41/42/43 按等级解锁。"""
    if not s.role:
        return
    role = s.role
    g = _global()
    rs = _role_siege(role)
    owned = {int(h['id']) for h in ensure_heroes(role) if h and h.get('id')}
    lev = int(role.get('lev') or 1)
    lst = d.get('list') or []
    if not lst:
        return await s.send(31911, {'res': 1, 'msg': ''})
    for item in lst:
        t = int(item.get('type') or 0)
        if t not in EMB_TYPES:
            return await s.send(31911, {'res': 0, 'msg': '队伍类型错误'})
        if lev < EMB_UNLOCK[t]:
            return await s.send(31911, {'res': 0, 'msg': f'{EMB_UNLOCK[t]}级解锁该队伍'})
        pos = {}
        for p in item.get('pos_list') or []:
            pi, hid = int(p.get('pos') or 0), int(p.get('id') or 0)
            if not 1 <= pi <= MAX_POS or pi in pos or hid in pos.values():
                continue
            if hid and hid not in owned:
                return await s.send(31911, {'res': 0, 'msg': '存在未拥有的武将'})
            if hid:
                pos[str(pi)] = hid
        team = rs['emb'].setdefault(str(t), {'city_id': 0, 'pos': {}})
        team['pos'] = pos
        cid = int(item.get('city_id') or 0)
        if cid in _city_ids():
            team['city_id'] = cid
    _track(role, 'embattle')
    s.save_role()
    await s.send(31911, {'res': 1, 'msg': '布阵成功'})


@handle(31912)
async def siege_embattle_list(s, d):
    """我的攻城队伍列表 (客户端 sSEmbUi / ComEmbattleCtrl 通用布阵)。"""
    if not s.role:
        return
    _global()
    lev = int(s.role.get('lev') or 1)
    teams = _teams(s.role)
    embattle_list = []
    for t in EMB_TYPES:
        team = teams.get(t, {'city_id': 0, 'hero_list': [], 'pos_list': [], 'fc': 0})
        embattle_list.append({'type': t, 'hero_list': team['hero_list'],
                              'pos_list': team['pos_list'], 'fc': team['fc'],
                              'city_id': team['city_id'],
                              'unlock_lev': EMB_UNLOCK[t]})
    await s.send(31912, {'embattle_list': embattle_list})


@handle(31913)
async def siege_emb_cities(s, d):
    """队伍可派遣的城池列表 (局域网宽松: 全部 17 城可选)。"""
    if not s.role:
        return
    g = _global()
    realm = _my_realm(g, s.role)
    t = int(d.get('type') or 0)
    lst = []
    for cid in _city_ids():
        city = g['cities'][str(cid)]
        num = sum(1 for r in store.all_roles()
                  for team in ((r.get('siege') or {}).get('emb') or {}).values()
                  if int(team.get('city_id') or 0) == cid and team.get('pos')
                  and int(g['members'].get(str(int(r.get('rid') or 0))) or 0) == realm)
        lst.append({'city_id': cid, 'emb_num': num,
                    'is_flag': int(city['flags'].get(str(realm)) or 0)})
    await s.send(31913, {'type': t, 'can_see': 1 if realm else 0,
                         'embattle_city_list': lst})


@handle(31914)
async def siege_assign(s, d):
    """派遣队伍到城池。非己方城池 = 攻城: 立即结算一次伤害 (boss 城池版)。"""
    if not s.role:
        return
    role = s.role
    g = _global()
    cid = int(d.get('city_id') or 0)
    t = int(d.get('type') or 0)

    async def fail(msg):
        await s.send(31914, {'res': 0, 'msg': msg, 'city_id': cid, 'type': t})

    if cid not in _city_ids():
        return await fail('城池不存在')
    if t not in EMB_TYPES:
        return await fail('队伍类型错误')
    lev = int(role.get('lev') or 1)
    if lev < EMB_UNLOCK[t]:
        return await fail(f'{EMB_UNLOCK[t]}级解锁该队伍')
    if lev < int(g['min_lev']):
        return await fail(f'指挥官要求等级不低于{g["min_lev"]}')
    realm = _my_realm(g, role)
    if not realm:
        return await fail('尚未加入阵营')
    rs = _role_siege(role)
    teams = _teams(role)
    team = teams.get(t)
    if not team or not team['pos_list']:
        return await fail('请先编辑队伍阵容')
    if team['fc'] < int(g['min_fc']):
        return await fail('队伍战力未达到指挥官要求')
    rs['emb'][str(t)]['city_id'] = cid
    _track(role, 'embattle')

    dmg = 0
    if int(g['cities'][str(cid)]['owner']) != realm:
        err, dmg = await _attack(s, g, role, cid)
        if err:
            return await fail(err)
    s.save_role()
    store.save()
    msg = '派遣成功' if not dmg else f'攻城成功,造成伤害{dmg}'
    await s.send(31914, {'res': 1, 'msg': msg, 'city_id': cid, 'type': t})


@handle(31916)
async def siege_city_roles(s, d):
    """城内玩家列表 (同战场可见)。"""
    if not s.role:
        return
    g = _global()
    cid = int(d.get('city_id') or 0)
    realm = _my_realm(g, s.role)
    role_list = []
    for r in store.all_roles():
        rid = int(r.get('rid') or 0)
        emb = (r.get('siege') or {}).get('emb') or {}
        fc = 0
        for team in emb.values():
            if int(team.get('city_id') or 0) == cid and team.get('pos'):
                owned = {int(h['id']): h for h in (r.get('heroes') or [])
                         if h and h.get('id')}
                _, _, fc = _team_view(r, team, owned)
                break
        if fc > 0:
            role_list.append({'id': rid, 'name': str(r.get('name') or ''),
                              'lev': int(r.get('lev') or 1), 'zone_id': ZONE_ID,
                              'fc': fc, 'looks': []})
    await s.send(31916, {'city_id': cid, 'role_list': role_list,
                         'can_see': 1 if realm else 0,
                         'min_lev': int(g['min_lev']), 'min_fc': int(g['min_fc'])})


# ============================ 指挥者 ============================

def _is_leader(g, role):
    realm = _my_realm(g, role)
    return realm and int(g['leaders'].get(str(realm)) or 0) == int(role.get('rid') or 0)


@handle(31917)
async def siege_limit_query(s, d):
    if not s.role:
        return
    g = _global()
    await s.send(31917, {'min_lev': int(g['min_lev']), 'min_fc': int(g['min_fc'])})


@handle(31918)
async def siege_limit_set(s, d):
    """指挥者设置派遣门槛 (最低等级/最低战力)。"""
    if not s.role:
        return
    g = _global()
    if not _is_leader(g, s.role):
        return await s.send(31918, {'res': 0, 'msg': '只有指挥官可以设置'})
    g['min_lev'] = max(0, int(d.get('min_lev') or 0))
    g['min_fc'] = max(0, int(d.get('min_fc') or 0))
    store.save()
    await s.send(31918, {'res': 1, 'msg': '设置成功'})


@handle(31919)
async def siege_flag(s, d):
    """指挥者标记城池; 按公告向阵营频道(在线成员)推 R31924 通知。"""
    if not s.role:
        return
    g = _global()
    cid = int(d.get('city_id') or 0)
    flag = 1 if int(d.get('flag') or 0) else 0
    if cid not in _city_ids():
        return await s.send(31919, {'res': 0, 'msg': '城池不存在',
                                    'city_id': cid, 'flag': flag})
    if not _is_leader(g, s.role):
        return await s.send(31919, {'res': 0, 'msg': '只有指挥官可以标记',
                                    'city_id': cid, 'flag': flag})
    realm = _my_realm(g, s.role)
    g['cities'][str(cid)]['flags'][str(realm)] = flag
    store.save()
    await s.send(31919, {'res': 1, 'msg': '', 'city_id': cid, 'flag': flag})
    city_name = str((_city_cfg().get(cid) or {}).get('city_name') or cid)
    action = '标记' if flag else '取消标记'
    notice = f'指挥官{action}了【{city_name}】,请盟友留意!'
    for rid_str, r in list(g['members'].items()):
        if int(r) == realm and online.is_online(int(rid_str)):
            await online.push(int(rid_str), 31924, {'city_id': cid,
                                                    'notice_msg': notice})


@handle(31921)
async def siege_announcement(s, d):
    """指挥者修改攻城公告。"""
    if not s.role:
        return
    g = _global()
    text = str(d.get('annoucement') or '')[:200]
    if not _is_leader(g, s.role):
        return await s.send(31921, {'res': 0, 'msg': '只有指挥官可以修改公告',
                                    'annoucement': str(g['annoucement'])})
    g['annoucement'] = text
    store.save()
    await s.send(31921, {'res': 1, 'msg': '', 'annoucement': text})


# ============================ 队伍查询 ============================

@handle(31923)
async def siege_my_team_at_city(s, d):
    """我在某城的队伍阵容 (客户端 sSwFightUi 展示)。"""
    if not s.role:
        return
    _global()
    cid = int(d.get('city_id') or 0)
    teams = _teams(s.role)
    team = next((t for t in teams.values() if t['city_id'] == cid), None)
    await s.send(31923, {'city_id': cid,
                         'hero_list': team['hero_list'] if team else [],
                         'pos_list': team['pos_list'] if team else []})


@handle(31925)
async def siege_my_teams(s, d):
    """我的攻城队伍列表 (选队进攻)。"""
    if not s.role:
        return
    _global()
    teams = _teams(s.role)
    lst = [{'city_id': t['city_id'], 'type': ty, 'fc': t['fc']}
           for ty, t in sorted(teams.items()) if t['pos_list']]
    await s.send(31925, {'city_emb_lists': lst})


# ============================ 结算领奖 ============================

@handle(31928)
async def siege_settle_reward(s, d):
    """领取结算奖励: 每月 8/16/25 号 24:00 结算快照, 按阵营积分排名(rank_type=1)
    与个人伤害排名(rank_type=2) 取 kf_city_data.rankInfo 奖励, 每期只能领一次。"""
    if not s.role:
        return
    role = s.role
    g = _global()
    rid = int(role.get('rid') or 0)
    snap = next((x for x in reversed(g['settled']) if rid not in x['claimed']), None)
    if not snap:
        return await s.send(31928, {'res': 0, 'msg': '暂无可领取的结算奖励'})
    realm = int(g['members'].get(str(rid)) or 0)
    my_dmg = next((dmg for rrid, dmg in snap['dmg_rank'] if rrid == rid), 0)
    realm_score = next((sc for r, sc in snap['score_rank'] if r == realm), 0)
    if not realm or (not my_dmg and not realm_score):
        return await s.send(31928, {'res': 0, 'msg': '上赛季未参与攻城,无奖励'})

    changed = []
    realm_rank = next((i + 1 for i, (r, _) in enumerate(snap['score_rank'])
                       if r == realm), 0)
    if realm_rank and realm_score > 0:
        for row in _rank_awards(realm_rank, 1):
            changed += _grant_descriptors(role, row.get('award'))
    if my_dmg > 0:
        dmg_rank = next((i + 1 for i, (rrid, _) in enumerate(snap['dmg_rank'])
                         if rrid == rid), 0)
        for row in _rank_awards(dmg_rank, 2):
            changed += _grant_descriptors(role, row.get('award'))
    snap['claimed'].append(rid)
    s.save_role()
    store.save()
    if changed:
        await push_attrs(s, changed)
    await s.send(31928, {'res': 1, 'msg': '结算奖励领取成功'})


# ============================ 霸业之证 (战令) ============================

def _order_task_view(o, cfg_list, progress, claimed):
    out = []
    for row in cfg_list:
        tid = int(row.get('task_id') or 0)
        target = int(row.get('value') or 1)
        val = min(int(progress.get(str(row.get('type') or '')) or 0), target)
        status = ST_GAIN if tid in claimed else (ST_FINISH if val >= target else ST_DOING)
        out.append({'id': tid, 'value': val, 'target_value': target,
                    'status': status, '_row': row})
    return out


def _order_views(role):
    o = _role_siege(role)['order']
    cfg = _order_cfg()
    return o, cfg, {
        'daily': _order_task_view(o, cfg['daily'], o['daily'], o['claimed_daily']),
        'week': _order_task_view(o, cfg['week'], o['week'], o['claimed_week']),
        'month': _order_task_view(o, cfg['month'], o['month'], o['claimed_month']),
    }


def _strip(view):
    return [{'id': t['id'], 'value': t['value'], 'target_value': t['target_value'],
             'status': t['status']} for t in view]


def _week_end_time():
    lt = time.localtime()
    days = (7 - lt.tm_wday) % 7 or 7
    return _day0(lt.tm_year, lt.tm_mon, lt.tm_mday) + days * 86400


def _daily_end_time():
    lt = time.localtime()
    return _day0(lt.tm_year, lt.tm_mon, lt.tm_mday) + 86400


def _order_times():
    lt = time.localtime()
    return _day0(lt.tm_year, lt.tm_mon, 1), _day0(lt.tm_year, lt.tm_mon, 26)


@handle(31881)
async def siege_order_info(s, d):
    """霸业之证信息: id/lev/exp + 服务端生成的 50 级等级奖励表。"""
    if not s.role:
        return
    _global()
    o = _role_siege(s.role)['order']
    start, end = _order_times()
    await s.send(31881, {
        'id': ORDER_ID, 'start_time': start, 'end_time': end, 'status': 1,
        'lev': int(o['lev']), 'exp': int(o['exp']), 'is_adv': int(o['is_adv']),
        'is_reward_week': int(o.get('reward_week') or 0),
        'week_end_time': _week_end_time(), 'daily_end_time': _daily_end_time(),
        'lev_award_list': [_lev_award(l) for l in range(1, ORDER_MAX_LEV + 1)],
    })


@handle(31882)
async def siege_order_tasks(s, d):
    """霸业之证任务: 每日/5日/赛季 (siege_order_data '4'/'5') + 等级领取状态。"""
    if not s.role:
        return
    _global()
    o, _, views = _order_views(s.role)
    lev_award = [{'lev': l,
                  'is_reward': 1 if l in o['claimed_lev'] else 0,
                  'is_adv_reward': 1 if l in o['claimed_adv'] else 0}
                 for l in range(1, ORDER_MAX_LEV + 1) if l <= int(o['lev'])]
    await s.send(31882, {
        'id': ORDER_ID, 'status': 1, 'lev': int(o['lev']),
        'is_adv': int(o['is_adv']), 'lev_award': lev_award,
        'week_tasks': _strip(views['week']),
        'month_tasks': _strip(views['month']),
        'daily_tasks': _strip(views['daily']),
    })


# 购买战令进阶: 客户端 SiegeZlAdvUi 无独立协议, 官方流程走 rechargeMoney(charge_id=1305)
# → GM「模拟后台充值」。复活服用 GM 指令「战令进阶」直接激活 (见 systems/social.py)。

@handle(31886)
async def siege_order_buy_lev(s, d):
    """元宝购买战令等级 (lev_price=600/级)。"""
    if not s.role:
        return
    role = s.role
    o = _role_siege(role)['order']
    num = max(0, int(d.get('num') or 0))
    if num <= 0 or int(o['lev']) >= ORDER_MAX_LEV:
        return await s.send(31886, {'res': 0, 'msg': '无法购买', 'num': num})
    num = min(num, ORDER_MAX_LEV - int(o['lev']))
    cost = num * ORDER_LEV_PRICE
    if int(role.get('gold') or 0) < cost:
        return await s.send(31886, {'res': 0, 'msg': '元宝不足', 'num': num})
    role['gold'] = int(role.get('gold') or 0) - cost
    o['lev'] = int(o['lev']) + num
    s.save_role()
    await push_attrs(s, ['gold'])
    await s.send(31886, {'res': 1, 'msg': '', 'num': num})


@handle(31887)
async def siege_order_week_reward(s, d):
    """领取每周霸业经验 (siege_order_data['2'].week_exp, 当前配置为 0)。"""
    if not s.role:
        return
    o = _role_siege(s.role)['order']
    if int(o.get('reward_week') or 0):
        return await s.send(31887, {'res': 0, 'msg': '本周已领取'})
    exp = int((_order_cfg()['act'] or {}).get('week_exp') or 0)
    if exp > 0:
        _add_exp(o, exp)
    o['reward_week'] = 1
    s.save_role()
    await s.send(31887, {'res': 1, 'msg': ''})


async def _do_claim_task(s, d, group, resp_cmd):
    """领取战令任务奖励 (exp)。group: daily/week/month。"""
    role = s.role
    o, _, views = _order_views(role)
    tid = int(d.get('id') or 0)
    task = next((t for t in views[group] if t['id'] == tid), None)
    if not task:
        return await s.send(resp_cmd, {'res': 0, 'msg': '任务不存在', 'id': tid})
    if task['status'] == ST_GAIN:
        return await s.send(resp_cmd, {'res': 0, 'msg': '奖励已领取', 'id': tid})
    if task['status'] != ST_FINISH:
        return await s.send(resp_cmd, {'res': 0, 'msg': '任务未完成', 'id': tid})
    exp = int(task['_row'].get('award') or 0)
    _add_exp(o, exp)
    claimed_key = {'daily': 'claimed_daily', 'week': 'claimed_week',
                   'month': 'claimed_month'}[group]
    o[claimed_key].append(tid)
    s.save_role()
    await s.send(resp_cmd, {'res': 1, 'msg': '', 'id': tid})
    # 客户端增量刷新: R31893 日 / R31884 周 / R31885 月
    _, _, views = _order_views(role)
    push_cmd = {'daily': 31893, 'week': 31884, 'month': 31885}[group]
    await s.send(push_cmd, {f'{group}_tasks': _strip(views[group])})


@handle(31890)
async def siege_order_claim_daily(s, d):
    if s.role:
        _global()
        await _do_claim_task(s, d, 'daily', 31890)


@handle(31891)
async def siege_order_claim_week(s, d):
    if s.role:
        _global()
        await _do_claim_task(s, d, 'week', 31891)


@handle(31892)
async def siege_order_claim_month(s, d):
    if s.role:
        _global()
        await _do_claim_task(s, d, 'month', 31892)


@handle(31889)
async def siege_order_lev_award(s, d):
    """领取战令等级奖励 (普通档; is_adv=1 时连同进阶档)。"""
    if not s.role:
        return
    _global()
    role = s.role
    o = _role_siege(role)['order']
    lev = int(d.get('lev') or 0)
    if not 1 <= lev <= ORDER_MAX_LEV or lev > int(o['lev']):
        return await s.send(31889, {'res': 0, 'msg': '等级未达到', 'lev': lev})
    awards = []
    if lev not in o['claimed_lev']:
        awards += _lev_award(lev)['award']
        o['claimed_lev'].append(lev)
    if int(o['is_adv']) and lev not in o['claimed_adv']:
        awards += _lev_award(lev)['award2']
        o['claimed_adv'].append(lev)
    if not awards:
        return await s.send(31889, {'res': 0, 'msg': '奖励已领取', 'lev': lev})
    changed = _grant_award_list(role, awards)
    s.save_role()
    if changed:
        await push_attrs(s, changed)
    await s.send(31889, {'res': 1, 'msg': '', 'lev': lev})
    # R31883 刷新等级奖励领取状态
    await s.send(31883, {'lev_award': [
        {'lev': l, 'is_reward': 1 if l in o['claimed_lev'] else 0,
         'is_adv_reward': 1 if l in o['claimed_adv'] else 0}
        for l in range(1, ORDER_MAX_LEV + 1) if l <= int(o['lev'])]})


@handle(31888)
async def siege_order_claim_all(s, d):
    """一键领取所有可领的战令任务经验 (私服扩展; 客户端只弹 msg)。"""
    if not s.role:
        return
    _global()
    role = s.role
    o, _, views = _order_views(role)
    total = 0
    for group, claimed_key in (('daily', 'claimed_daily'), ('week', 'claimed_week'),
                               ('month', 'claimed_month')):
        for task in views[group]:
            if task['status'] == ST_FINISH:
                total += int(task['_row'].get('award') or 0)
                o[claimed_key].append(task['id'])
    if total <= 0:
        return await s.send(31888, {'res': 0, 'msg': '没有可领取的奖励'})
    _add_exp(o, total)
    s.save_role()
    await s.send(31888, {'res': 1, 'msg': f'领取成功,霸业经验+{total}'})


# ============================ S19410 攻城活跃任务 ============================

def _act_view(role):
    act = _role_siege(role)['act']
    task_list = []
    for t in ACT_TASKS:
        prog = min(int(act['p'].get(t['key']) or 0), t['max'])
        if t['id'] in act['claimed']:
            status = ST_GAIN
        elif prog >= t['max']:
            status = ST_FINISH
        else:
            status = ST_DOING
        task_list.append({'id': t['id'], 'name': t['name'], 'progress': prog,
                          'max_progress': t['max'], 'status': status,
                          'award': t['award'], 'link': TASK_LINK})
    finish_num = len(act['claimed'])
    progress_list = []
    for box in ACT_BOXES:
        if box['num'] in act['boxes']:
            status = ST_GAIN
        elif finish_num >= box['num']:
            status = ST_FINISH
        else:
            status = ST_DOING
        progress_list.append({'num': box['num'], 'status': status,
                              'award': box['award']})
    return task_list, finish_num, progress_list


@handle(19410)
async def siege_activity(s, d):
    """攻城活跃任务面板 (activity_id=5401, 霸业之证配套)。"""
    if not s.role:
        return
    _global()
    act_id = int(d.get('activity_id') or 0)
    if act_id != ACTIVITY_ID:
        return
    start, end = _order_times()
    task_list, finish_num, progress_list = _act_view(s.role)
    await s.send(19410, {
        'activity_id': act_id, 'unique_id': 1,
        'start_time': start, 'end_time': end, 'status': 1, 'entrance': 0,
        'task_list': task_list,
        'finish_num': finish_num, 'finish_num_max': len(ACT_TASKS),
        'progress_list': progress_list,
    })


@handle(19412)
async def siege_activity_claim(s, d):
    """领取活跃任务奖励。"""
    if not s.role:
        return
    role = s.role
    _global()
    tid = int(d.get('id') or 0)
    task = next((t for t in ACT_TASKS if t['id'] == tid), None)
    if not task:
        return await s.send(19412, {'res': 0, 'msg': '任务不存在', 'id': tid})
    act = _role_siege(role)['act']
    if tid in act['claimed']:
        return await s.send(19412, {'res': 0, 'msg': '奖励已领取', 'id': tid})
    prog = int(act['p'].get(task['key']) or 0)
    if prog < task['max']:
        return await s.send(19412, {'res': 0, 'msg': '任务未完成', 'id': tid})
    changed = _grant_award_list(role, task['award'])
    act['claimed'].append(tid)
    s.save_role()
    if changed:
        await push_attrs(s, changed)
    await s.send(19412, {'res': 1, 'msg': '', 'id': tid})
    # R19411 任务状态刷新 + R19414 宝箱进度刷新
    await s.send(19411, {'id': tid, 'progress': min(prog, task['max']),
                         'status': ST_GAIN})
    _, finish_num, progress_list = _act_view(role)
    await s.send(19414, {'finish_num': finish_num,
                         'finish_num_max': len(ACT_TASKS),
                         'progress_list': progress_list})


@handle(19413)
async def siege_activity_box(s, d):
    """领取活跃宝箱 (完成 N 个任务)。"""
    if not s.role:
        return
    role = s.role
    _global()
    num = int(d.get('reward_num') or 0)
    box = next((b for b in ACT_BOXES if b['num'] == num), None)
    if not box:
        return await s.send(19413, {'res': 0, 'msg': '宝箱不存在', 'reward_num': num})
    act = _role_siege(role)['act']
    if num in act['boxes']:
        return await s.send(19413, {'res': 0, 'msg': '宝箱已领取', 'reward_num': num})
    if len(act['claimed']) < num:
        return await s.send(19413, {'res': 0, 'msg': '完成任务数不足',
                                    'reward_num': num})
    changed = _grant_award_list(role, box['award'])
    act['boxes'].append(num)
    s.save_role()
    if changed:
        await push_attrs(s, changed)
    await s.send(19413, {'res': 1, 'msg': '', 'reward_num': num})
