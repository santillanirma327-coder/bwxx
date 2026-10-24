# 布阵系统: 出战阵容查询/保存 (S14012/S14010) + 携手夺王(xsDw)辅助协议 (S14327~S14331)
#
# 客户端语义 (main.beautified.js EmbattleCtrl):
#   - 进场 reqDataBeforeEnter 发 S14012{type=base(1), sign=hangup(1)},
#     scmd14012Handler 用 pos_list 组建出战队伍, 空阵容 = 战斗没有队伍
#   - pos 为 1~6 (EmbattleConst.EMBATTLE_MAX_COUNT=6), 1 基
#   - 布阵界面点保存发 S14010{type, sign, list[{pos,id}]}, 只含自己的武将;
#     xsDw(39) 阵容走 S14331, id 可能是卡片 id 而非武将实例 id
#   - R14010/R14331 res==0 时客户端弹 msg, 否则按 sign 推进后续流程
#
# 存档: role['embattle'] = { str(sign): { str(pos): 武将实例id } }  (按场景 sign 各存一套)
from systems import handle

TYPE_BASE = 1    # EmbattleConst.embattleType.base
SIGN_HANGUP = 1  # EmbattleConst.embattleSecType.hangup
MAX_POS = 6      # EmbattleConst.EMBATTLE_MAX_COUNT


def _heroes(s):
    """武将列表。systems.hero 由并行模块提供; 未就绪时退回存档里的 heroes 分片。"""
    try:
        from systems.hero import ensure_heroes
    except ImportError:
        return s.role.get('heroes') or []
    return ensure_heroes(s.role) or []


def _owned_ids(heroes):
    return {int(h['id']) for h in heroes if h and h.get('id')}


def _embattle(s):
    return s.role.setdefault('embattle', {})


def _pos_list(formation, owned):
    """存档 {str(pos): id} -> [{pos, id}], 丢弃失效位置/已不存在的武将, 按 pos 排序。"""
    out = []
    for pos, hid in formation.items():
        pos, hid = int(pos), int(hid)
        if 1 <= pos <= MAX_POS and hid in owned:
            out.append({'pos': pos, 'id': hid})
    out.sort(key=lambda it: it['pos'])
    return out


def _auto_fill(s, sign, heroes):
    """空阵容时把已有武将按顺序自动上阵 (前 MAX_POS 个), 保证战斗有队伍。"""
    formation = {}
    for h in heroes:
        if len(formation) >= MAX_POS:
            break
        if h and h.get('id'):
            formation[str(len(formation) + 1)] = int(h['id'])
    if formation:
        _embattle(s)[str(sign)] = formation
        s.save_role()
    return formation


def get_embattle_heroes(s, sign=SIGN_HANGUP):
    """战斗阵容，与 S14012 一致；返回带站位的副本，不修改英雄存档。"""
    heroes = _heroes(s)
    owned = _owned_ids(heroes)
    formation = _embattle(s).get(str(sign)) or {}
    positions = _pos_list(formation, owned)
    if not positions:
        positions = _pos_list(_auto_fill(s, sign, heroes), owned)
    by_id = {int(hero['id']): hero for hero in heroes if hero and hero.get('id')}
    result, seen = [], set()
    for item in positions:
        if item['id'] not in seen:
            result.append({**by_id[item['id']], 'pos': item['pos']})
            seen.add(item['id'])
    return result


def _filter_save(lst, owned, check_owner):
    """校验客户端提交的阵容: pos 1~6, 武将须持有(可选), 不可重复上阵/占位。"""
    nxt = {}
    seen = set()
    for it in lst or []:
        pos, hid = int(it.get('pos') or 0), int(it.get('id') or 0)
        if not 1 <= pos <= MAX_POS or pos in nxt:
            continue
        if hid in seen or (check_owner and hid not in owned):
            continue
        nxt[pos] = hid
        seen.add(hid)
    return nxt


async def _save(s, cmd, sign, lst, check_owner):
    if not lst:
        # 客户端在模型为空时也会发空 list (一键上阵前的预提交), 当 no-op 处理
        return await s.send(cmd, {'res': 1, 'msg': '', 'sign': sign})
    nxt = _filter_save(lst, _owned_ids(_heroes(s)), check_owner)
    if not nxt:
        return await s.send(cmd, {'res': 0, 'msg': '至少上阵一个武将', 'sign': sign})
    _embattle(s)[str(sign)] = {str(p): h for p, h in nxt.items()}
    s.save_role()
    # 注意: 这里不再回 R14012 —— 客户端收到 14012 会切成战斗准备态,
    # 保存后应保持布阵编辑态 (参考朋友服务端 formation.ts 的教训)
    await s.send(cmd, {'res': 1, 'msg': '', 'sign': sign})


@handle(14012)
async def embattle_query(s, d):
    """拉布阵数据。无存档阵容时自动上阵已有武将并落盘。"""
    if not s.role:
        return
    etype = d.get('type')
    etype = TYPE_BASE if etype is None else int(etype)
    sign = d.get('sign')
    sign = SIGN_HANGUP if sign is None else int(sign)
    heroes = _heroes(s)
    owned = _owned_ids(heroes)
    pos_list = _pos_list(_embattle(s).get(str(sign)) or {}, owned)
    if not pos_list:
        pos_list = _pos_list(_auto_fill(s, sign, heroes), owned)
    await s.send(14012, {
        'type': etype, 'sign': sign,
        'pos_list': pos_list,
        'assist_list': [],  # 助战(好友支援)武将, 局域网私服暂无
        'hp_list': [],      # 连续战斗血量继承(无尽试炼), 空 = 全员满血
    })


@handle(14010)
async def embattle_save(s, d):
    """保存布阵 (客户端拖阵容后点保存)。"""
    if not s.role:
        return
    sign = d.get('sign')
    sign = SIGN_HANGUP if sign is None else int(sign)
    await _save(s, 14010, sign, d.get('list'), check_owner=True)


@handle(14327)
async def xsdw_card_list(s, d):
    """xsDw 卡片列表。该玩法未开放, 回空表 (客户端按空列表渲染即可)。"""
    await s.send(14327, {'list': []})


@handle(14328)
async def xsdw_set_card(s, d):
    await s.send(14328, {'res': 1, 'msg': ''})


@handle(14329)
async def xsdw_del_card(s, d):
    await s.send(14329, {'res': 1, 'msg': ''})


@handle(14331)
async def xsdw_save(s, d):
    """xsDw 保存阵容。id 可能是卡片 id, 不做持有校验。"""
    if not s.role:
        return
    sign = d.get('sign')
    sign = 0 if sign is None else int(sign)
    await _save(s, 14331, sign, d.get('list'), check_owner=False)
