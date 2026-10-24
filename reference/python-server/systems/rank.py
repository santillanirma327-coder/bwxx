# 排行榜 (协议 15001/15005/15006)
#
# 语义来源(客户端 main.beautified.js 为准):
#   RankCtrl 进场连发 S15001×14 个榜单(page=1 num=1 预拉红点数据),
#   打开具体榜单 UI 时再发 S15001(type, page=1, num=100/200)。
#   RankModel.scmd15001Handler: is_worship==0 且 list 非空 -> 该榜显示膜拜红点。
#   S15005: 拉取今天已膜拜的榜单类型列表(客户端用来初始化红点, 命中的 type 不再亮红点)。
#   S15006 {type}: 膜拜该榜第一名。R15006 res=0 时客户端 showErrorMsg(msg), res=1 成功。
#   R15007 {from_name}: 推给被膜拜的榜首 "X膜拜了您！"。
#
# 局域网私服: 排行数据源是本地全部存档(store.all_roles(), 含离线玩家)。
# 有数据源的榜: 关卡榜(3)=hangup.cur_id, 战力榜(2)=武将 fc 总和。
# 其余榜(跑男/无尽/军团/竞技/赋税/快速/游历/远征/祈福/过关斩将/跨服*)对应系统
# 尚未实现, 回空列表(客户端显示"排行榜数据为空")。
import time

from save import store
import online
from systems import handle

# 客户端 RankConst.RankType (main.beautified.js 硬编码枚举)
RANK_TYPE = {
    'fc': 2, 'campagin': 3, 'runningMan': 4, 'endlessTrial': 5, 'guild': 6,
    'arena': 7, 'taxes': 8, 'warlords': 9, 'quick': 10, 'travel': 11,
    'expedition': 12, 'adventure': 13, 'propitious': 14, 'maoxian': 15,
    'fairyland': 16, 'heroTop': 17, 'kfHeroTop': 18, 'godAnimal': 19,
    'kfGodAnimal': 20, 'singCamp_wei': 21, 'singCamp_shu': 22,
    'singCamp_wu': 23, 'singCamp_qun': 24, 'ggzj': 25, 'ysyj': 26,
}

NUM_MAX = 100        # num 上限(客户端最大请求 200, 收敛到 100)
RANK_MAX = 255       # rank 字段是 uint8
WORSHIP_COIN = 50000  # 每次膜拜奖励铜钱(配置表无膜拜奖励表, 按贴近设定给铜钱)


# ============================ 榜单取值 ============================

def _fight_capacity(role):
    """战力榜: 全部武将 fc 总和 (fc 缺失时由 hero 模块现算)。"""
    from systems.hero import total_fc
    return total_fc(role)


def _campaign_stage(role):
    """关卡榜: 挂机当前待挑战关 (hangup.cur_id)。"""
    return int(role.get('hangup', {}).get('cur_id') or 0)


def _value_of(type_, role):
    """返回 (val1, desc); None 表示该榜无数据源 -> 空榜。"""
    if type_ == RANK_TYPE['fc']:
        return _fight_capacity(role), ''
    if type_ == RANK_TYPE['campagin']:
        stage = _campaign_stage(role)
        return stage, f'{stage}关'
    if type_ == RANK_TYPE['arena']:
        # 竞技榜: arena 模块的全服积分榜 (role['arena']['point'])
        pt = role.get('arena', {}).get('point')
        if pt is None:
            return None
        return int(pt), f'{int(pt)}分'
    return None


# ============================ 膜拜存档 ============================

def _today():
    return time.strftime('%Y-%m-%d')


def _worship_save(role):
    return role.setdefault('rank_worship', {'day': '', 'types': []})


def _worshipped_today(role):
    ws = _worship_save(role)
    return list(ws['types']) if ws['day'] == _today() else []


# ============================ 处理器 ============================

@handle(15001)
async def rank_query(s, d):
    """S15001 {type:int16, page:int8, num:int16} -> R15001 榜单分页 + 自我排名。"""
    if not s.role:
        return
    try:
        type_ = int(d.get('type') or 0)
        page = max(1, int(d.get('page') or 1))
        num = max(1, min(NUM_MAX, int(d.get('num') or 20)))
    except (TypeError, ValueError):
        type_, page, num = 0, 1, 20

    scored = []  # [(role, val1, desc)]
    for role in store.all_roles():
        v = _value_of(type_, role)
        if v is not None:
            scored.append((role, v[0], v[1]))
    scored.sort(key=lambda it: (-it[1], int(it[0].get('rid') or 0)))

    start = (page - 1) * num
    rows = []
    for i, (role, val1, desc) in enumerate(scored[start:start + num]):
        rank = start + i + 1
        if rank > RANK_MAX:
            break
        rows.append({
            'rank': rank,
            'id': int(role.get('rid') or 0),
            'role_id': int(role.get('rid') or 0),
            'name': str(role.get('name') or ''),
            'zone_id': 1,
            'platform': '',
            'lev': int(role.get('lev') or 1),
            'career': int(role.get('career') or 0),
            'sex': int(role.get('sex') or 1),
            'image': int(role.get('image') or 0),
            'looks': [],
            'val1': val1,
            'val2': 0,
            'val3': 0,
            'val4': 0,
            'desc': desc,
            'extra': [],
        })

    self_rank = 0
    self_val1 = 0
    my_rid = int(s.role.get('rid') or 0)
    for i, (role, val1, _desc) in enumerate(scored):
        if int(role.get('rid') or 0) == my_rid:
            self_rank = min(i + 1, 65535)
            self_val1 = val1
            break

    await s.send(15001, {
        'type': type_,
        'page': page,
        'num': num,
        'total': min(len(scored), 65535),
        'list': rows,
        'self_rank': self_rank,
        'self_val1': self_val1,
        'self_val2': 0,
        'self_val3': 0,
        'self_val4': 0,
        'desc': '',
        'is_worship': 1 if type_ in _worshipped_today(s.role) else 0,
    })


@handle(15005)
async def worship_list(s, d):
    """S15005 -> R15005 {type_list:[{type}]}: 今天已膜拜的榜单。"""
    if not s.role:
        return
    await s.send(15005, {
        'type_list': [{'type': t} for t in _worshipped_today(s.role)],
    })


@handle(15006)
async def worship(s, d):
    """S15006 {type} -> R15006: 膜拜榜首, 每榜每天一次, 奖励铜钱。

    被膜拜的榜首在线时推 R15007 通知(不含自己膜拜自己)。
    """
    if not s.role:
        return
    try:
        type_ = int(d.get('type') or 0)
    except (TypeError, ValueError):
        type_ = 0

    top = None
    top_val = 0
    for role in store.all_roles():
        v = _value_of(type_, role)
        if v is not None and (top is None or v[0] > top_val):
            top, top_val = role, v[0]
    if top is None:
        return await s.send(15006, {'res': 0, 'msg': '该排行榜暂无数据', 'type': type_})

    ws = _worship_save(s.role)
    today = _today()
    if ws['day'] != today:
        ws['day'] = today
        ws['types'] = []
    if type_ in ws['types']:
        return await s.send(15006, {'res': 0, 'msg': '今天已经膜拜过该榜单了', 'type': type_})
    ws['types'].append(type_)

    s.role['coin'] = int(s.role.get('coin') or 0) + WORSHIP_COIN
    s.save_role()
    await s.send(12001, {'attrs': [{'key': -2, 'val': s.role['coin']}]})
    await s.send(15006, {'res': 1, 'msg': '', 'type': type_})

    top_rid = int(top.get('rid') or 0)
    if top_rid and top_rid != int(s.role.get('rid') or 0):
        await online.push(top_rid, 15007, {'from_name': str(s.role.get('name') or '')})
