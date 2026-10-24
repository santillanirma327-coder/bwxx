# 社交第二弹: 好友(118xx/14030/12064) + 军团(180xx)
#
# 语义来源(客户端 main.beautified.js 为准, FriendCtrl / GuildCtrl):
#   好友:
#     S11800 -> R11800 好友系统入口信息(签名/粉丝/魅力/上限)
#     S11801 -> R11801 好友列表(list[].type: 0=好友 1=黑名单, FriendConst.friendRelationType)
#     S11803 {signature} -> R11803 设置签名
#     S11804 {id} -> R11804 发送好友申请; 对方在线推 R11809(新申请通知)
#     S11805 {flag,id} -> R11805 处理申请 flag: 1=同意 0=拒绝(FrAppListIRdr/FrApplyUi 全部同意=1)
#       同意后双方向在线者推 R11802 type=1(add); R11802 type: 1=add 2=update 3=delete
#     S11806 {id} -> R11806 拉黑/解除拉黑(切换 list[].type 0<->1)
#     S11807 {id} -> R11807 解除关系(双向删除), 对方在线推 R11802 type=3
#     S11808 {name} -> R11808 按名字精确搜索玩家
#     S11809 -> 不回包 (R11809 是纯推送, 客户端 scmd11809Handler 会把空包当成新申请)
#     S11810 {type} -> R11810 推荐好友列表(添加好友页, send11810Msg(2))
#     S11811 -> R11811 申请列表
#     S11812 {ids} -> R11812 赠送体力; 对方在线推 R11814{id}(可领取红点)
#     S11813 {ids} -> R11813 领取体力(每份 +5 energy)
#     S14030 {id} -> R14030 切磋: 战斗系统未接, 回 res=0 提示(客户端成功会进战斗场景)
#     S12064 {role_id,type} -> R12064 查看玩家阵容快照(真正的"查看阵容"协议, RoleCtrl.on12064)
#   军团(存 store.data['guilds'] 全服共享):
#     S18000 -> R18000 军团信息(未加入回 guild_id=0 空态; lev 必须>=1 否则客户端 gGdCfg4(0) 崩)
#     S18001 -> R18001 成员列表 / S18002 {name} 搜索 / S18006 全服军团列表
#     S18003 {name,board,join_type,need_lev,flag_id,banner} -> 创建(join_type: 1=不要验证直加 2=需审批)
#     S18004 {id} -> 申请加入(join_type==1 立即入团, 否则进审批列表)
#     S18005 -> 退团(团长=解散) / S18008 任免 / S18009 踢人 / S18021 转让团长
#     S18012 公告 / S18013 加入设置 / S18019 改名 / S18020 招募
#     S18014 -> R18014 申请列表 / S18015 {role_id,type} 审批 type: 1=同意 0=拒绝(GdApproveItem)
#     S18025 活跃(空态) / S18030~18032 军团技能 / S18035~18037 祭祀(军团福利)
#     S18040~18047 互助(空态/未开放) / S18048 军团邮件 / S18050~18057 副本BOSS(空态/未开放)
#   成员变更推 R18010 {flag: 1=add/update 2=remove};
#   入团/退团同步 roleData 用 R12003(guild_id=-36/guild_job=-38, 必须 int64 包,
#   客户端 isEqualNum 是 int64 类方法) + R12002(guild_name=-37, string 包)。
import time

from gamedata import gd
from save import store
import online
from systems import handle
from systems.bag import add_currency_to_role
from systems.social import push_attrs, _new_mail
from systems.hero import ensure_heroes, hero_to_proto

PLATFORM = 'release'
ZONE_ID = 1
FRIEND_MAX = 100          # FriendConst.FRIEND_MAX_NUM
ENERGY_MAX = 100          # FriendConst.GET_VIGOR_MAX_NUM (每日领取上限)
ENERGY_GAIN = 5           # 每领取一份好友体力 +5
APPLY_MAX = 100           # 待处理申请上限

REL_FRIEND, REL_BLACK = 0, 1       # FriendConst.friendRelationType
FT_ADD, FT_UPDATE, FT_DEL = 1, 2, 3  # FriendConst.friendType (R11802.type)

POST_MEMBER, POST_ELDER, POST_SCOUT, POST_LEADER = 10, 60, 80, 100  # GuildConst.Positions

# R12001/2/3 属性键 (AttrNameConst)
A_GUILD_ID, A_GUILD_NAME, A_GUILD_JOB = -36, -37, -38
A_COIN, A_GOLD, A_CONTRIB, A_ENERGY = -2, -3, -49, -26


def _now():
    return int(time.time())


def _today():
    return time.strftime('%Y-%m-%d')


def _rid(role):
    return int(role.get('rid') or 0)


def _fc(role):
    """战力: 全部武将 fc 总和 (与 rank 榜一致)。"""
    return sum(int(h.get('fc') or 0) for h in role.get('heroes') or [])


def _cfg(table, sheet, key):
    try:
        return gd.table(table)[sheet].get(str(key)) or {}
    except Exception:
        return {}


def _guild_const(idx, default=0):
    try:
        return int(gd.table('guild_data')['cfg'][str(idx)]['val'])
    except Exception:
        return default


# ============================ 玩家摘要 (好友/申请/推荐/搜索共用) ============================

def _view(role, rel_type=0, intimacy=0, give_st=0, acc_st=0):
    """超集字典: 各协议只取自己 schema 里的字段, 多余键被 codec 忽略。"""
    on = online.is_online(_rid(role))
    fc = _fc(role)
    return {
        'id': _rid(role), 'platform': PLATFORM, 'zone_id': ZONE_ID,
        'type': rel_type, 'intimacy': int(intimacy),
        'name': str(role.get('name') or ''),
        'online': 1 if on else 0,
        'sex': int(role.get('sex') or 1), 'classes': int(role.get('career') or 1),
        'lev': int(role.get('lev') or 1), 'fc': fc, 'total_fc': fc,
        'face': int(role.get('face') or 0), 'glamor': int(role.get('glamor') or 0),
        'signature': str(role.get('signature') or ''),
        'city': str(role.get('city') or ''),
        'online_time': _now() if on else int(
            role.get('last_seen') or role.get('reg_time') or _now()),
        'guild': _guild_name_of(role), 'looks': [],
        'offline_push': 0, 'tx_figure': 0,
        'energy_give_status': give_st, 'energy_accept_status': acc_st,
    }


# ============================ 好友存档 ============================

def _friends(role):
    return role.setdefault('friends', [])


def _friend_entry(role, rid):
    for fr in _friends(role):
        if fr['rid'] == rid:
            return fr
    return None


def _reqs(role):
    return role.setdefault('friend_reqs', [])


def _fenergy(role):
    """体力赠送存档, 跨天重置。give=我送过谁 accept=我领过谁 recv=谁送我待领取。"""
    fe = role.setdefault('fenergy', {'day': '', 'give': [], 'accept': [], 'recv': []})
    if fe['day'] != _today():
        fe['day'] = _today()
        fe['give'], fe['accept'], fe['recv'] = [], [], []
    return fe


def _touch_intimacy(role_a, role_b):
    """每日首次互动双方好友度 +1。"""
    ea, eb = _friend_entry(role_a, _rid(role_b)), _friend_entry(role_b, _rid(role_a))
    if not ea or not eb:
        return
    if ea.get('int_day') != _today():
        ea['int_day'] = eb['int_day'] = _today()
        ea['intimacy'] = int(ea.get('intimacy') or 0) + 1
        eb['intimacy'] = int(eb.get('intimacy') or 0) + 1


def _energy_status(me, fid):
    fe = _fenergy(me)
    give_st = 1 if fid in fe['give'] else 0
    if fid in fe['accept']:
        acc_st = 1
    elif fid in fe['recv']:
        acc_st = 2
    else:
        acc_st = 0
    return give_st, acc_st


def _ids_of(d):
    out = []
    for it in d.get('ids') or []:
        try:
            out.append(int(it['id'] if isinstance(it, dict) else it))
        except (KeyError, TypeError, ValueError):
            pass
    return out


# ============================ 好友协议 ============================

@handle(11800)
async def friend_entry_info(s, d):
    if not s.role:
        return
    await s.send(11800, {
        'signature': str(s.role.get('signature') or ''), 'fans': 0,
        'glamor': int(s.role.get('glamor') or 0), 'offline_push': 0,
        'max_num': FRIEND_MAX,
    })


@handle(11801)
async def friend_list(s, d):
    if not s.role:
        return
    fe = _fenergy(s.role)
    lst = []
    for fr in _friends(s.role):
        target = store.find_role_by_rid(fr['rid'])
        if not target:
            continue
        give_st, acc_st = _energy_status(s.role, fr['rid'])
        lst.append(_view(target, fr.get('type', REL_FRIEND),
                         fr.get('intimacy', 0), give_st, acc_st))
    await s.send(11801, {'list': lst,
                         'energy_give_count': len(fe['give']),
                         'energy_accept_count': len(fe['accept'])})


@handle(11803)
async def friend_set_signature(s, d):
    if not s.role:
        return
    sig = ''.join(c if c not in '\r\n' else ' ' for c in str(d.get('signature') or ''))
    s.role['signature'] = sig[:60]
    s.save_role()
    await s.send(11803, {'result': 1, 'msg': ''})


@handle(11804)
async def friend_apply(s, d):
    """发送好友申请 -> R11804 {res, code, id}; 对方在线推 R11809。"""
    if not s.role:
        return
    try:
        tid = int(d.get('id') or 0)
    except (TypeError, ValueError):
        tid = 0
    target = store.find_role_by_rid(tid)
    if not target or tid == _rid(s.role):
        return await s.send(11804, {'res': 0, 'code': 0, 'id': tid})
    if _friend_entry(s.role, tid):
        return await s.send(11804, {'res': 0, 'code': 0, 'id': tid})
    if len([f for f in _friends(s.role) if f.get('type') == REL_FRIEND]) >= FRIEND_MAX:
        return await s.send(11804, {'res': 0, 'code': 0, 'id': tid})
    reqs = _reqs(target)
    if not any(r['rid'] == _rid(s.role) for r in reqs):
        if len(reqs) < APPLY_MAX:
            reqs.append({'rid': _rid(s.role), 'time': _now()})
        store.save()
    await s.send(11804, {'res': 1, 'code': 0, 'id': tid})
    await online.push(tid, 11809, _view(s.role))


@handle(11805)
async def friend_apply_handle(s, d):
    """处理申请: flag=1 同意 / 0 拒绝。同意后双方互加并推 R11802 add。"""
    if not s.role:
        return
    try:
        tid = int(d.get('id') or 0)
        flag = int(d.get('flag') or 0)
    except (TypeError, ValueError):
        return await s.send(11805, {})
    reqs = _reqs(s.role)
    req = next((r for r in reqs if r['rid'] == tid), None)
    if req:
        reqs.remove(req)
    target = store.find_role_by_rid(tid)
    if flag == 1 and target and not _friend_entry(s.role, tid):
        _friends(s.role).append({'rid': tid, 'type': REL_FRIEND,
                                 'intimacy': 0, 'int_day': ''})
        _friends(target).append({'rid': _rid(s.role), 'type': REL_FRIEND,
                                 'intimacy': 0, 'int_day': ''})
        store.save()
        # 双方列表增量: 我这里加对方, 对方(在线)那里加我
        await s.send(11802, {'type': FT_ADD, 'attrs': [_view(target)]})
        await online.push(tid, 11802, {'type': FT_ADD, 'attrs': [_view(s.role)]})
    else:
        store.save()
    await s.send(11805, {})


@handle(11806)
async def friend_black(s, d):
    """拉黑/解除拉黑: 切换我列表里该条的 type (0 好友 <-> 1 黑名单)。"""
    if not s.role:
        return
    try:
        tid = int(d.get('id') or 0)
    except (TypeError, ValueError):
        tid = 0
    fr = _friend_entry(s.role, tid)
    target = store.find_role_by_rid(tid)
    if not fr or not target:
        return await s.send(11806, {'flag': 0})
    fr['type'] = REL_BLACK if fr.get('type', REL_FRIEND) == REL_FRIEND else REL_FRIEND
    s.save_role()
    await s.send(11806, {'flag': 1})
    give_st, acc_st = _energy_status(s.role, tid)
    await s.send(11802, {'type': FT_UPDATE,
                         'attrs': [_view(target, fr['type'], fr.get('intimacy', 0),
                                         give_st, acc_st)]})


@handle(11807)
async def friend_delete(s, d):
    """解除关系: 双向删除, 对方在线推 R11802 delete。"""
    if not s.role:
        return
    try:
        tid = int(d.get('id') or 0)
    except (TypeError, ValueError):
        tid = 0
    fr = _friend_entry(s.role, tid)
    target = store.find_role_by_rid(tid)
    if not fr or not target:
        return await s.send(11807, {'flag': 0, 'msg': '好友不存在'})
    _friends(s.role).remove(fr)
    other = _friend_entry(target, _rid(s.role))
    if other:
        _friends(target).remove(other)
    store.save()
    await s.send(11807, {'flag': 1, 'msg': ''})
    await s.send(11802, {'type': FT_DEL, 'attrs': [_view(target)]})
    await online.push(tid, 11802, {'type': FT_DEL, 'attrs': [_view(s.role)]})


@handle(11808)
async def friend_search(s, d):
    """按名字精确搜索 -> R11808 单个玩家摘要 (未找到全零)。"""
    if not s.role:
        return
    name = str(d.get('name') or '').strip()
    target = store.find_role_by_name(name) if name else None
    if not target or _rid(target) == _rid(s.role):
        target = None
    v = _view(target) if target else {
        'id': 0, 'platform': '', 'zone_id': 0, 'name': '', 'sex': 0, 'classes': 0,
        'lev': 0, 'fc': 0, 'guild': '', 'online': 0, 'looks': [],
    }
    await s.send(11808, v)


@handle(11809)
async def friend_apply_notice(s, d):
    """S11809 不回包: R11809 是纯推送(新申请通知), 客户端会把任何回包当成新申请。"""
    return


@handle(11810)
async def friend_recommend(s, d):
    """推荐列表(添加好友页): 非好友的非本人玩家, 等级降序, 上限 20。"""
    if not s.role:
        return
    try:
        type_ = int(d.get('type') or 0)
    except (TypeError, ValueError):
        type_ = 0
    known = {fr['rid'] for fr in _friends(s.role)}
    known.add(_rid(s.role))
    pool = [r for r in store.all_roles() if _rid(r) not in known]
    pool.sort(key=lambda r: (-int(r.get('lev') or 1), _rid(r)))
    await s.send(11810, {'type': type_, 'attrs': [_view(r) for r in pool[:20]]})


@handle(11811)
async def friend_apply_list(s, d):
    if not s.role:
        return
    out = []
    for r in _reqs(s.role):
        target = store.find_role_by_rid(r['rid'])
        if target:
            out.append(_view(target))
    await s.send(11811, {'friend_request': out})


@handle(11812)
async def friend_energy_give(s, d):
    """赠送体力: 记入双方存档, 对方在线推 R11814 (客户端据此亮可领取红点)。"""
    if not s.role:
        return
    fe = _fenergy(s.role)
    ok = []
    for tid in _ids_of(d):
        fr = _friend_entry(s.role, tid)
        target = store.find_role_by_rid(tid)
        if not fr or fr.get('type') != REL_FRIEND or not target:
            continue
        if tid in fe['give'] or len(fe['give']) >= ENERGY_MAX:
            continue
        fe['give'].append(tid)
        tfe = _fenergy(target)
        if _rid(s.role) not in tfe['accept'] and _rid(s.role) not in tfe['recv']:
            tfe['recv'].append(_rid(s.role))
        _touch_intimacy(s.role, target)
        ok.append({'id': tid})
        await online.push(tid, 11814, {'id': _rid(s.role)})
    if ok:
        store.save()
    await s.send(11812, {'res': 1, 'code': 0, 'ids': ok,
                         'energy_give_count': len(fe['give'])})


@handle(11813)
async def friend_energy_accept(s, d):
    """领取体力: 每份 +5 energy, 推 R12001 energy(-26)。"""
    if not s.role:
        return
    fe = _fenergy(s.role)
    ok = []
    gain = 0
    for tid in _ids_of(d):
        if tid not in fe['recv'] or len(fe['accept']) >= ENERGY_MAX:
            continue
        fe['recv'].remove(tid)
        fe['accept'].append(tid)
        target = store.find_role_by_rid(tid)
        if target:
            _touch_intimacy(s.role, target)
        gain += ENERGY_GAIN
        ok.append({'id': tid})
    if ok:
        add_currency_to_role(s.role, 'energy', gain)
        store.save()
        await s.send(12001, {'attrs': [
            {'key': A_ENERGY, 'val': int(s.role.get('energy') or 0)}]})
    await s.send(11813, {'res': 1, 'code': 0, 'ids': ok,
                         'energy_accept_count': len(fe['accept'])})


@handle(14030)
async def friend_qiecuo(s, d):
    """切磋: 客户端成功(res=1)会进战斗场景等战斗数据, 战斗系统未接, 回失败提示。"""
    if not s.role:
        return
    target = store.find_role_by_rid(int(d.get('id') or 0))
    if not target:
        return await s.send(14030, {'res': 0, 'msg': '玩家不存在', 'record_id': 0})
    await s.send(14030, {'res': 0, 'msg': '切磋功能暂未开放', 'record_id': 0})


def _equip_view(items):
    """装备/宝物列表规整为 R12064 的 {id, base_id, pos, exattr[]} 形状。"""
    out = []
    for it in items or []:
        if not isinstance(it, dict):
            continue
        exattr = []
        for ex in it.get('exattr') or []:
            if isinstance(ex, dict):
                exattr.append({'type': int(ex.get('type') or 0),
                               'target': int(ex.get('target') or 0),
                               'value': int(ex.get('value') or 0),
                               'desc': str(ex.get('desc') or '')})
        out.append({'id': int(it.get('id') or 0), 'base_id': int(it.get('base_id') or 0),
                    'pos': int(it.get('pos') or 0), 'exattr': exattr})
    return out


def _hero_view(hero):
    p = hero_to_proto(hero)
    return {
        'id': p['id'], 'base_id': p['base_id'], 'realm': p['realm'],
        'career': p['career'], 'name': p['name'], 'lev': p['lev'],
        'stage': p['stage'], 'star': p['star'], 'fc': p['fc'],
        'attr_list': p['attr_list'],
        'eqm_list': _equip_view(p['eqm_list']),
        'weapon_list': _equip_view(p['weapon_list']),
        'jinnang_list': _equip_view(p['jinnang_list']),
        'seal_list': _equip_view(p['seal_list']),
        'skin_id': p['skin_id'], 'wake_lev': p['wake_lev'],
        'jade_list': _equip_view(p['jade_list']),
        'horse_list': _equip_view(p['horse_list']),
        'dragon_vein_status': p['dragon_vein_status'],
        'dragon_weapon_lev': p['dragon_weapon_lev'],
        'dragon_eqm_list': _equip_view(p['dragon_eqm_list']),
        'dragon_slot': p['dragon_slot'],
        'tactics_list': p['tactics_list'],
        'dragon_seal_list': p['dragon_seal_list'],
        'brave_soul_status': p['brave_soul_status'],
        'brave_soul_lev': p['brave_soul_lev'],
        'rune_id': p['rune_id'], 'soul_list': p['soul_list'],
    }


@handle(12064)
async def role_view(s, d):
    """查看玩家阵容 (RoleCtrl.on12064): 武将快照 + 挂机阵容 pos_list + 军团技能等级。"""
    if not s.role:
        return
    try:
        tid = int(d.get('role_id') or 0)
        type_ = int(d.get('type') or 0)
    except (TypeError, ValueError):
        tid, type_ = 0, 0
    target = store.find_role_by_rid(tid)
    if not target:
        return
    heroes = ensure_heroes(target)
    owned = {int(h['id']) for h in heroes}
    formation = (target.get('embattle') or {}).get('1') or {}
    pos_list = []
    for pos, hid in formation.items():
        try:
            pos, hid = int(pos), int(hid)
        except (TypeError, ValueError):
            continue
        if 1 <= pos <= 6 and hid in owned:
            pos_list.append({'pos': pos, 'id': hid})
    if not pos_list:  # 未布阵: 取前 6 个武将兜底 (与 embattle 自动上阵一致)
        for i, h in enumerate(heroes[:6]):
            pos_list.append({'pos': i + 1, 'id': int(h['id'])})
    pos_list.sort(key=lambda it: it['pos'])
    gskill = target.get('gskill') or {}
    skill_list = []
    for career in (1, 2, 3, 4):
        poss = gskill.get(str(career)) or {}
        lev = sum(int(v or 0) for v in poss.values())
        skill_list.append({'career': career, 'lev': lev})
    await s.send(12064, {
        'rid': tid, 'zone_id': ZONE_ID, 'name': str(target.get('name') or ''),
        'sex': int(target.get('sex') or 1), 'classes': int(target.get('career') or 1),
        'platform': PLATFORM, 'lev': int(target.get('lev') or 1), 'fc': _fc(target),
        'guild_name': _guild_name_of(target), 'vip': int(target.get('vip_lev') or 0),
        'hero_list': [_hero_view(h) for h in heroes],
        'looks': [], 'pos_list': pos_list, 'guild_skill_list': skill_list,
        'ga_list': [], 'kfdan_level': 0, 'type': type_,
    })


# ============================ 军团存档 ============================

def _guilds():
    return store.data.setdefault('guilds', {'next_id': 1001, 'list': {}})


def _guild(gid):
    try:
        return _guilds()['list'].get(str(int(gid or 0)))
    except (TypeError, ValueError):
        return None


def _guild_name_of(role):
    g = _guild(role.get('guild_id')) if role else None
    return str(g['name']) if g else ''


def _max_mem(g):
    return int(_cfg('guild_data', '4', g['lev']).get('member_num') or 20)


def _guild_fc(g):
    total = 0
    for mrid in g['members']:
        role = store.find_role_by_rid(int(mrid))
        if role:
            total += _fc(role)
    return total


def _member_of(g, rid):
    return g['members'].get(str(int(rid)))


def _my_guild(s):
    if not s.role:
        return None
    return _guild(s.role.get('guild_id'))


def _my_post(s, g):
    m = _member_of(g, _rid(s.role)) if g and s.role else None
    return int(m['post']) if m else 0


def _daily_value(m):
    if m.get('dv_day') != _today():
        return 0
    return int(m.get('daily_value') or 0)


def _member_view(g, m):
    role = store.find_role_by_rid(m['rid']) or {}
    on = online.is_online(m['rid'])
    return {
        'role_id': m['rid'], 'name': str(role.get('name') or ''),
        'sex': int(role.get('sex') or 1), 'career': int(role.get('career') or 1),
        'lev': int(role.get('lev') or 1), 'post': int(m['post']),
        'enter_time': int(m.get('enter_time') or _now()),
        'last_login': _now() if on else int(
            role.get('last_seen') or m.get('enter_time') or _now()),
        'status': 1 if on else 0,
        'value': int(m.get('value') or 0), 'daily_value': _daily_value(m),
        'fc': _fc(role), 'active_lev': 0, 'looks': [],
    }


def _guild_brief(g, viewer_rid=0):
    leader = store.find_role_by_rid(g['leader_id']) or {}
    return {
        'guild_id': g['id'], 'name': str(g['name']), 'lev': int(g['lev']),
        'board': str(g.get('board') or ''),
        'leader_name': str(leader.get('name') or ''), 'leader_id': int(g['leader_id']),
        'leader_lev': int(leader.get('lev') or 1),
        'mem_num': len(g['members']), 'max_mem_num': _max_mem(g),
        'in_apply': 1 if any(a['rid'] == viewer_rid for a in g['applies']) else 0,
        'join_type': int(g['join_type']), 'join_lev': int(g['join_lev']),
        'fc': _guild_fc(g), 'flag_id': int(g.get('flag_id') or 1),
        'banner': str(g.get('banner') or ''),
    }


async def _sync_guild_attrs(rid, g, post):
    """同步 roleData 军团字段。guild_id/guild_job 必须走 R12003(int64),
    客户端 GuildCtrl.updateAttr 用 int64 的 isEqualNum 判断; guild_name 走 R12002(string)。"""
    gid = int(g['id']) if g else 0
    name = str(g['name']) if g else ''
    await online.push(rid, 12003, {'attrs': [
        {'key': A_GUILD_ID, 'val': gid}, {'key': A_GUILD_JOB, 'val': int(post)}]})
    await online.push(rid, 12002, {'attrs': [{'key': A_GUILD_NAME, 'val': name}]})


async def _push_member_change(g, flag, views):
    """R18010 成员变更推送: flag=1 新增/更新, flag=2 移除。发给全团在线成员。"""
    data = {'flag': flag, 'members': views}
    for mrid in list(g['members']):
        await online.push(int(mrid), 18010, data)


def _add_member(g, role, post=POST_MEMBER):
    g['members'][str(_rid(role))] = {
        'rid': _rid(role), 'post': post, 'enter_time': _now(),
        'value': 0, 'daily_value': 0, 'dv_day': '',
    }
    role['guild_id'] = g['id']


def _remove_member(g, rid):
    m = g['members'].pop(str(int(rid)), None)
    role = store.find_role_by_rid(int(rid))
    if role:
        role['guild_id'] = 0
    return m


# ============================ 军团: 信息/列表 ============================

@handle(18000)
async def guild_info(s, d):
    """军团信息。未加入: guild_id=0 空态 (lev=1 防止客户端 gGdCfg4(0) 取不到配置崩溃)。
    已加入: 顺便推 R12003/R12002 同步 roleData (R12011 里 guild_id 是硬编码 0)。"""
    if not s.role:
        return
    g = _my_guild(s)
    if not g:
        return await s.send(18000, {
            'guild_id': 0, 'name': '', 'lev': 1, 'exp': 0, 'board': '',
            'leader_name': '', 'leader_id': 0, 'leader_lev': 0,
            'mem_num': 0, 'max_mem_num': _max_mem({'lev': 1}),
            'create_time': 0, 'post': 0, 'join_type': 1, 'join_lev': 0,
            'fc': 0, 'flag_id': 1, 'banner': '', 'recruit_count': 0,
            'mail_count': 0, 'rename_cost': _guild_const(5, 1000),
        })
    post = _my_post(s, g)
    await _sync_guild_attrs(_rid(s.role), g, post)
    leader = store.find_role_by_rid(g['leader_id']) or {}
    await s.send(18000, {
        'guild_id': g['id'], 'name': str(g['name']), 'lev': int(g['lev']),
        'exp': int(g['exp']), 'board': str(g.get('board') or ''),
        'leader_name': str(leader.get('name') or ''), 'leader_id': int(g['leader_id']),
        'leader_lev': int(leader.get('lev') or 1),
        'mem_num': len(g['members']), 'max_mem_num': _max_mem(g),
        'create_time': int(g['create_time']), 'post': post,
        'join_type': int(g['join_type']), 'join_lev': int(g['join_lev']),
        'fc': _guild_fc(g), 'flag_id': int(g.get('flag_id') or 1),
        'banner': str(g.get('banner') or ''),
        'recruit_count': int(g.get('recruit_count') or 0), 'mail_count': 0,
        'rename_cost': _guild_const(5, 1000),
    })


@handle(18001)
async def guild_members(s, d):
    if not s.role:
        return
    g = _my_guild(s)
    mems = []
    if g:
        mems = [_member_view(g, m) for m in g['members'].values()]
        mems.sort(key=lambda m: (-m['post'], m['enter_time']))
    await s.send(18001, {'members': mems})


@handle(18002)
async def guild_search(s, d):
    """按名字搜索军团 (包含匹配)。"""
    if not s.role:
        return
    name = str(d.get('name') or '').strip()
    out = [_guild_brief(g, _rid(s.role)) for g in _guilds()['list'].values()
           if name and name in str(g['name'])]
    await s.send(18002, {'guild_list': out})


@handle(18006)
async def guild_list(s, d):
    """全服军团列表, 战力降序, 上限 50。"""
    if not s.role:
        return
    gs = sorted((_guild_brief(g, _rid(s.role)) for g in _guilds()['list'].values()),
                key=lambda b: (-b['fc'], b['guild_id']))
    await s.send(18006, {'guild_list': gs[:50]})


# ============================ 军团: 创建/加入/退出 ============================

@handle(18003)
async def guild_create(s, d):
    if not s.role:
        return
    role = s.role
    if _my_guild(s):
        return await s.send(18003, {'res': 0, 'msg': '你已有军团'})
    name = str(d.get('name') or '').strip()
    if len(name) < 2:
        return await s.send(18003, {'res': 0, 'msg': '军团名字至少2个字'})
    if len(name) > 12:
        return await s.send(18003, {'res': 0, 'msg': '军团名字太长'})
    if any(str(g['name']) == name for g in _guilds()['list'].values()):
        return await s.send(18003, {'res': 0, 'msg': '军团名称已存在'})
    need_lev = _guild_const(2, 18)
    if int(role.get('lev') or 1) < need_lev:
        return await s.send(18003, {'res': 0, 'msg': f'需要 {need_lev} 级才能创建军团'})
    cost = _guild_const(1, 100)
    if int(role.get('gold') or 0) < cost:
        return await s.send(18003, {'res': 0, 'msg': f'元宝不足 (需要 {cost})'})
    add_currency_to_role(role, 'gold', -cost)
    guilds = _guilds()
    gid = int(guilds['next_id'])
    guilds['next_id'] = gid + 1
    g = {
        'id': gid, 'name': name, 'lev': 1, 'exp': 0,
        'board': str(d.get('board') or ''), 'leader_id': _rid(role),
        'create_time': _now(),
        'join_type': 2 if int(d.get('join_type') or 1) == 2 else 1,
        'join_lev': max(1, min(60, int(d.get('need_lev') or 1))),
        'flag_id': int(d.get('flag_id') or 1), 'banner': str(d.get('banner') or ''),
        'members': {}, 'applies': [],
        'recruit_count': 0, 'fete_num': 0, 'dungeon_cur': 1,
    }
    guilds['list'][str(gid)] = g
    _add_member(g, role, POST_LEADER)
    store.save()
    await push_attrs(s, ['gold'])
    await s.send(18003, {'res': 1, 'msg': ''})
    await _sync_guild_attrs(_rid(role), g, POST_LEADER)


@handle(18004)
async def guild_apply(s, d):
    """申请加入: join_type==1(不要验证)立即入团, ==2(需验证)进审批列表。"""
    if not s.role:
        return
    try:
        gid = int(d.get('id') or 0)
    except (TypeError, ValueError):
        gid = 0
    g = _guild(gid)
    if not g:
        return await s.send(18004, {'res': 0, 'msg': '军团不存在'})
    if _my_guild(s):
        return await s.send(18004, {'res': 0, 'msg': '你已有军团'})
    if int(s.role.get('lev') or 1) < int(g['join_lev']):
        return await s.send(18004, {'res': 0, 'msg': f"需要 {g['join_lev']} 级才能加入"})
    if len(g['members']) >= _max_mem(g):
        return await s.send(18004, {'res': 0, 'msg': '军团人数已满'})
    if int(g['join_type']) == 1:
        _add_member(g, s.role)
        store.save()
        await s.send(18004, {'res': 1, 'msg': '成功加入军团'})
        await _sync_guild_attrs(_rid(s.role), g, POST_MEMBER)
        m = _member_of(g, _rid(s.role))
        await _push_member_change(g, 1, [_member_view(g, m)])
        return
    if not any(a['rid'] == _rid(s.role) for a in g['applies']):
        g['applies'].append({'rid': _rid(s.role), 'time': _now()})
        store.save()
    await s.send(18004, {'res': 1, 'msg': '申请已发送，请等待审核'})


@handle(18005)
async def guild_quit(s, d):
    """退出军团; 团长退出 = 解散 (客户端 GuildInfoSkin 团长按钮文案就是"解散")。"""
    if not s.role:
        return
    g = _my_guild(s)
    if not g:
        return await s.send(18005, {'res': 0, 'msg': '尚未加入军团'})
    my_rid = _rid(s.role)
    if _my_post(s, g) == POST_LEADER:
        view = _member_view(g, _member_of(g, my_rid))
        others = [int(m) for m in g['members'] if int(m) != my_rid]
        for mrid in others:
            _remove_member(g, mrid)
        _remove_member(g, my_rid)
        del _guilds()['list'][str(g['id'])]
        store.save()
        await s.send(18005, {'res': 1, 'msg': '军团已解散'})
        await _sync_guild_attrs(my_rid, None, 0)
        for mrid in others:
            await _sync_guild_attrs(mrid, None, 0)
            await online.push(mrid, 18010, {'flag': 2, 'members': [view]})
        return
    view = _member_view(g, _member_of(g, my_rid))
    _remove_member(g, my_rid)
    store.save()
    await s.send(18005, {'res': 1, 'msg': '已退出军团'})
    await _sync_guild_attrs(my_rid, None, 0)
    await _push_member_change(g, 2, [view])


# ============================ 军团: 管理 ============================

@handle(18008)
async def guild_set_post(s, d):
    """任免职位: 团长/副团长可操作, 不能动团长, 不能任命团长(转让走 18021)。"""
    if not s.role:
        return
    try:
        tid, post = int(d.get('role_id') or 0), int(d.get('post') or 0)
    except (TypeError, ValueError):
        return await s.send(18008, {'res': 0, 'msg': '参数错误'})
    g = _my_guild(s)
    my_post = _my_post(s, g)
    m = _member_of(g, tid) if g else None
    if not g or not m:
        return await s.send(18008, {'res': 0, 'msg': '成员不存在'})
    if my_post < POST_SCOUT or my_post <= int(m['post']) or post not in (
            POST_MEMBER, POST_ELDER, POST_SCOUT):
        return await s.send(18008, {'res': 0, 'msg': '没有权限'})
    m['post'] = post
    store.save()
    await s.send(18008, {'res': 1, 'msg': ''})
    await _push_member_change(g, 1, [_member_view(g, m)])
    await online.push(tid, 12003, {'attrs': [{'key': A_GUILD_JOB, 'val': post}]})


@handle(18009)
async def guild_kick(s, d):
    if not s.role:
        return
    try:
        tid = int(d.get('role_id') or 0)
    except (TypeError, ValueError):
        return await s.send(18009, {'res': 0, 'msg': '参数错误'})
    g = _my_guild(s)
    my_post = _my_post(s, g)
    m = _member_of(g, tid) if g else None
    if not g or not m:
        return await s.send(18009, {'res': 0, 'msg': '成员不存在'})
    if my_post < POST_ELDER or my_post <= int(m['post']):
        return await s.send(18009, {'res': 0, 'msg': '没有权限'})
    view = _member_view(g, m)
    _remove_member(g, tid)
    store.save()
    await s.send(18009, {'res': 1, 'msg': ''})
    await _sync_guild_attrs(tid, None, 0)
    await _push_member_change(g, 2, [view])


@handle(18012)
async def guild_board(s, d):
    if not s.role:
        return
    g = _my_guild(s)
    if not g:
        return await s.send(18012, {'res': 0, 'msg': '尚未加入军团', 'content': ''})
    if _my_post(s, g) <= POST_MEMBER:
        return await s.send(18012, {'res': 0, 'msg': '没有权限', 'content': ''})
    content = ''.join(c if c not in '\r\n' else ' '
                      for c in str(d.get('content') or ''))[:120]
    g['board'] = content
    store.save()
    await s.send(18012, {'res': 1, 'msg': '', 'content': content})


@handle(18013)
async def guild_join_setting(s, d):
    if not s.role:
        return
    try:
        type_, lev = int(d.get('type') or 1), int(d.get('lev') or 1)
    except (TypeError, ValueError):
        type_, lev = 1, 1
    g = _my_guild(s)
    if not g:
        return await s.send(18013, {'res': 0, 'msg': '尚未加入军团',
                                    'type': type_, 'lev': lev})
    if _my_post(s, g) <= POST_MEMBER:
        return await s.send(18013, {'res': 0, 'msg': '没有权限',
                                    'type': type_, 'lev': lev})
    g['join_type'] = 2 if type_ == 2 else 1
    g['join_lev'] = max(1, min(60, lev))
    store.save()
    await s.send(18013, {'res': 1, 'msg': '',
                         'type': g['join_type'], 'lev': g['join_lev']})


@handle(18014)
async def guild_apply_list(s, d):
    """入团申请列表 (schema 只有 list, 没有 res/msg —— 朋友的实现在这踩过坑)。"""
    if not s.role:
        return
    g = _my_guild(s)
    out = []
    if g and _my_post(s, g) > POST_MEMBER:
        for a in g['applies']:
            role = store.find_role_by_rid(a['rid'])
            if not role:
                continue
            out.append({
                'role_id': a['rid'], 'name': str(role.get('name') or ''),
                'sex': int(role.get('sex') or 1),
                'career': int(role.get('career') or 1),
                'lev': int(role.get('lev') or 1), 'time': int(a.get('time') or 0),
                'looks': [],
            })
    await s.send(18014, {'list': out})


@handle(18015)
async def guild_approve(s, d):
    """审批入团申请: type=1 同意 / 0 拒绝 (GdApproveItem cp2=1 cp3=0)。"""
    if not s.role:
        return
    try:
        tid, type_ = int(d.get('role_id') or 0), int(d.get('type') or 0)
    except (TypeError, ValueError):
        return await s.send(18015, {'res': 0, 'msg': '参数错误',
                                    'role_id': 0, 'type': 0})
    g = _my_guild(s)
    fail = {'res': 0, 'role_id': tid, 'type': type_}
    if not g or _my_post(s, g) <= POST_MEMBER:
        return await s.send(18015, dict(fail, msg='没有权限'))
    apply = next((a for a in g['applies'] if a['rid'] == tid), None)
    if not apply:
        return await s.send(18015, dict(fail, msg='申请不存在'))
    g['applies'].remove(apply)
    if type_ == 1:
        target = store.find_role_by_rid(tid)
        if not target:
            store.save()
            return await s.send(18015, dict(fail, msg='玩家不存在'))
        if _guild(target.get('guild_id')):
            store.save()
            return await s.send(18015, dict(fail, msg='对方已加入其他军团'))
        if len(g['members']) >= _max_mem(g):
            g['applies'].append(apply)
            store.save()
            return await s.send(18015, dict(fail, msg='军团人数已满'))
        _add_member(g, target)
        store.save()
        await s.send(18015, {'res': 1, 'msg': '', 'role_id': tid, 'type': type_})
        await _sync_guild_attrs(tid, g, POST_MEMBER)
        m = _member_of(g, tid)
        await _push_member_change(g, 1, [_member_view(g, m)])
        return
    store.save()
    await s.send(18015, {'res': 1, 'msg': '', 'role_id': tid, 'type': type_})


@handle(18019)
async def guild_rename(s, d):
    if not s.role:
        return
    g = _my_guild(s)
    if not g:
        return await s.send(18019, {'res': 0, 'msg': '尚未加入军团'})
    if _my_post(s, g) != POST_LEADER:
        return await s.send(18019, {'res': 0, 'msg': '只有团长可以改名'})
    name = str(d.get('name') or '').strip()
    if len(name) < 2 or len(name) > 12:
        return await s.send(18019, {'res': 0, 'msg': '名字长度需 2~12 字'})
    if any(str(x['name']) == name and x['id'] != g['id']
           for x in _guilds()['list'].values()):
        return await s.send(18019, {'res': 0, 'msg': '军团名称已存在'})
    cost = _guild_const(5, 1000)
    if int(s.role.get('gold') or 0) < cost:
        return await s.send(18019, {'res': 0, 'msg': f'元宝不足 (需要 {cost})'})
    add_currency_to_role(s.role, 'gold', -cost)
    g['name'] = name
    store.save()
    await push_attrs(s, ['gold'])
    await s.send(18019, {'res': 1, 'msg': ''})
    for mrid in list(g['members']):
        await online.push(int(mrid), 12002,
                          {'attrs': [{'key': A_GUILD_NAME, 'val': name}]})


@handle(18020)
async def guild_recruit(s, d):
    if not s.role:
        return
    g = _my_guild(s)
    if not g:
        return await s.send(18020, {'res': 0, 'msg': '尚未加入军团'})
    g['recruit_count'] = int(g.get('recruit_count') or 0) + 1
    store.save()
    await s.send(18020, {'res': 1, 'msg': '招募信息已发布'})


@handle(18021)
async def guild_transfer(s, d):
    if not s.role:
        return
    try:
        tid = int(d.get('role_id') or 0)
    except (TypeError, ValueError):
        return await s.send(18021, {'res': 0, 'msg': '参数错误'})
    g = _my_guild(s)
    if not g or _my_post(s, g) != POST_LEADER:
        return await s.send(18021, {'res': 0, 'msg': '只有团长可以转让'})
    m = _member_of(g, tid)
    if not m or tid == _rid(s.role):
        return await s.send(18021, {'res': 0, 'msg': '成员不存在'})
    _member_of(g, _rid(s.role))['post'] = POST_MEMBER
    m['post'] = POST_LEADER
    g['leader_id'] = tid
    store.save()
    await s.send(18021, {'res': 1, 'msg': ''})
    await _push_member_change(g, 1, [_member_view(g, m),
                                     _member_view(g, _member_of(g, _rid(s.role)))])
    await online.push(tid, 12003, {'attrs': [{'key': A_GUILD_JOB, 'val': POST_LEADER}]})
    await online.push(_rid(s.role), 12003,
                      {'attrs': [{'key': A_GUILD_JOB, 'val': POST_MEMBER}]})


# ============================ 军团: 活跃/技能/祭祀 ============================

@handle(18025)
async def guild_active(s, d):
    """军团活跃(任务): 空态。客户端用 guild_active_data 配置渲染, exp>=阈值才亮红点。"""
    if not s.role:
        return
    await s.send(18025, {'lev': 0, 'exp': 0, 'events': [],
                         'daily_exp': 0, 'week_exp': 0})


@handle(18026)
async def guild_active_claim(s, d):
    if not s.role:
        return
    await s.send(18026, {'res': 0, 'msg': '活跃度不足'})


@handle(18030)
async def guild_skill_info(s, d):
    """军团技能: 每角色一套 (role['gskill'] = {career: {pos: lev}})。"""
    if not s.role:
        return
    gskill = s.role.setdefault('gskill', {})
    lst = []
    for career in (1, 2, 3, 4):
        poss = gskill.setdefault(str(career), {})
        lst.append({
            'career': career,
            'pos_lev_list': [{'pos': p, 'lev': int(poss.get(str(p)) or 0)}
                             for p in range(1, 7)],
        })
    await s.send(18030, {'list': lst,
                         'reset_count': int(s.role.get('gskill_reset') or 0)})


async def _push_wallet(s, labels):
    """推货币属性 (coin/gold/contribution 等 R12001 uint32 键)。"""
    keys = {'coin': A_COIN, 'gold': A_GOLD, 'contribution': A_CONTRIB}
    attrs = [{'key': keys[l], 'val': int(s.role.get(l) or 0)}
             for l in labels if l in keys]
    if attrs:
        await s.send(12001, {'attrs': attrs})


@handle(18031)
async def guild_skill_up(s, d):
    """升级军团技能: 自动升该系最低级位置 (客户端 curPos 同规则), 消耗铜钱+贡献。"""
    if not s.role:
        return
    try:
        career = int(d.get('career') or 0)
    except (TypeError, ValueError):
        career = 0
    g = _my_guild(s)
    if not g:
        return await s.send(18031, {'res': 0, 'msg': '尚未加入军团'})
    if career not in (1, 2, 3, 4):
        return await s.send(18031, {'res': 0, 'msg': '参数错误'})
    poss = s.role.setdefault('gskill', {}).setdefault(str(career), {})
    target = min(range(1, 7), key=lambda p: int(poss.get(str(p)) or 0))
    cur = int(poss.get(str(target)) or 0)
    row = None
    try:
        for r in gd.table('guild_skill_data')['2'].values():
            if int(r.get('pos') or 0) == target and int(r.get('lev') or 0) == cur + 1:
                row = r
                break
    except Exception:
        pass
    if not row:
        return await s.send(18031, {'res': 0, 'msg': '已满级'})
    if int(g['lev']) < int(row.get('need_lev') or 0):
        return await s.send(18031, {'res': 0,
                                    'msg': f"需要军团等级 {row['need_lev']}"})
    loss = row.get('loss') or {}
    loss = list(loss.values()) if isinstance(loss, dict) else list(loss)
    need = {}
    for lo in loss:
        if isinstance(lo, dict) and lo.get('type') == 'loss':
            need[lo.get('label')] = int(lo.get('num') or 0)
    for label, num in need.items():
        if int(s.role.get(label) or 0) < num:
            return await s.send(18031, {'res': 0, 'msg': '铜钱或贡献不足'})
    for label, num in need.items():
        add_currency_to_role(s.role, label, -num)
    poss[str(target)] = cur + 1
    store.save()
    await _push_wallet(s, list(need))
    await s.send(18031, {'res': 1, 'msg': ''})


@handle(18032)
async def guild_skill_reset(s, d):
    """重置军团技能: 清零该系, 按 guild_skill_data#3[总等级] 返还。"""
    if not s.role:
        return
    try:
        career = int(d.get('career') or 0)
    except (TypeError, ValueError):
        career = 0
    if not _my_guild(s):
        return await s.send(18032, {'res': 0, 'msg': '尚未加入军团'})
    gskill = s.role.setdefault('gskill', {})
    poss = gskill.get(str(career)) or {}
    total = sum(int(v or 0) for v in poss.values())
    if total <= 0:
        return await s.send(18032, {'res': 0, 'msg': '没有可重置的技能'})
    ret = _cfg('guild_skill_data', '3', total).get('return') or {}
    ret = list(ret.values()) if isinstance(ret, dict) else list(ret)
    gained = []
    for r in ret:
        if isinstance(r, dict) and r.get('type') == 'gain':
            label = r.get('label')
            add_currency_to_role(s.role, label, int(r.get('num') or 0))
            gained.append(label)
    gskill[str(career)] = {}
    s.role['gskill_reset'] = int(s.role.get('gskill_reset') or 0) + 1
    store.save()
    await _push_wallet(s, gained)
    await s.send(18032, {'res': 1, 'msg': ''})


def _fete_today(role):
    f = role.setdefault('gfete', {'day': '', 'type': 0})
    if f['day'] != _today():
        f['day'], f['type'] = _today(), 0
    return f


@handle(18035)
async def guild_fete_info(s, d):
    """祭祀(军团福利): fate_type=我今日已祭祀档位, fate_num=全团累计祭祀点,
    raward_list=我已领取的累计奖励 count 列表。"""
    if not s.role:
        return
    g = _my_guild(s)
    claimed = [int(c) for c in s.role.get('gfete_claim') or []]
    await s.send(18035, {
        'fate_type': _fete_today(s.role)['type'] if g else 0,
        'fate_num': int(g.get('fete_num') or 0) if g else 0,
        'raward_list': [{'num': c} for c in claimed] if g else [],
    })


@handle(18036)
async def guild_fete_donate(s, d):
    """祭祀: guild_fete_data#1[type] {loss, contribution, guild_exp};
    每日一次, 加个人贡献 + 军团经验(可升级推 R18027) + 全团祭祀点。"""
    if not s.role:
        return
    try:
        type_ = int(d.get('type') or 0)
    except (TypeError, ValueError):
        type_ = 0
    g = _my_guild(s)
    if not g:
        return await s.send(18036, {'res': 0, 'msg': '尚未加入军团'})
    if _fete_today(s.role)['type']:
        return await s.send(18036, {'res': 0, 'msg': '今日已祭祀'})
    row = _cfg('guild_fete_data', '1', type_)
    if not row:
        return await s.send(18036, {'res': 0, 'msg': '参数错误'})
    loss = row.get('loss') or {}
    loss = list(loss.values()) if isinstance(loss, dict) else list(loss)
    for lo in loss:
        if isinstance(lo, dict) and lo.get('type') == 'loss':
            label, num = lo.get('label'), int(lo.get('num') or 0)
            if int(s.role.get(label) or 0) < num:
                return await s.send(18036, {'res': 0, 'msg': '货币不足'})
    for lo in loss:
        if isinstance(lo, dict) and lo.get('type') == 'loss':
            add_currency_to_role(s.role, lo['label'], -int(lo.get('num') or 0))
    contrib = int(row.get('contribution') or 0)
    gexp = int(row.get('guild_exp') or 0)
    add_currency_to_role(s.role, 'contribution', contrib)
    m = _member_of(g, _rid(s.role))
    if m:
        m['value'] = int(m.get('value') or 0) + contrib
        if m.get('dv_day') != _today():
            m['dv_day'], m['daily_value'] = _today(), 0
        m['daily_value'] = int(m.get('daily_value') or 0) + contrib
    g['exp'] = int(g.get('exp') or 0) + gexp
    g['fete_num'] = int(g.get('fete_num') or 0) + gexp
    while g['lev'] < 30:
        need = int(_cfg('guild_data', '4', g['lev']).get('exp') or 0)
        if not need or g['exp'] < need:
            break
        g['exp'] -= need
        g['lev'] += 1
    _fete_today(s.role)['type'] = type_
    store.save()
    await _push_wallet(s, ['contribution', 'coin', 'gold'])
    await s.send(18036, {'res': 1, 'msg': ''})
    data = {'lev': int(g['lev']), 'exp': int(g['exp'])}
    for mrid in list(g['members']):
        await online.push(int(mrid), 18027, data)


@handle(18037)
async def guild_fete_claim(s, d):
    """领取祭祀累计奖励: guild_fete_data#2 按 count 档, 每档限领一次。"""
    if not s.role:
        return
    try:
        num = int(d.get('num') or 0)
    except (TypeError, ValueError):
        num = 0
    g = _my_guild(s)
    fail = {'res': 0, 'num': num}
    if not g:
        return await s.send(18037, dict(fail, msg='尚未加入军团'))
    row = None
    try:
        for r in gd.table('guild_fete_data')['2'].values():
            if int(r.get('count') or 0) == num:
                row = r
                break
    except Exception:
        pass
    if not row:
        return await s.send(18037, dict(fail, msg='奖励不存在'))
    if int(g.get('fete_num') or 0) < num:
        return await s.send(18037, dict(fail, msg='祭祀点数不足'))
    claimed = s.role.setdefault('gfete_claim', [])
    if num in claimed:
        return await s.send(18037, dict(fail, msg='已领取'))
    award = row.get('award') or {}
    award = list(award.values()) if isinstance(award, dict) else list(award)
    gained = []
    for a in award:
        if isinstance(a, dict) and a.get('type') == 'gain':
            add_currency_to_role(s.role, a.get('label'), int(a.get('num') or 0))
            gained.append(a.get('label'))
    claimed.append(num)
    store.save()
    await _push_wallet(s, gained)
    await s.send(18037, {'res': 1, 'msg': '', 'num': num})


# ============================ 军团: 互助/邮件/副本BOSS ============================

@handle(18040)
async def guild_help(s, d):
    """军团互助(红包位): 空态。max_count 取配置"每天免费援助次数"。"""
    if not s.role:
        return
    in_guild = bool(_my_guild(s))
    await s.send(18040, {
        'count': 0, 'max_count': _guild_const(10, 7) if in_guild else 0,
        'vip_count': 0, 'max_vip_count': 0, 'is_final_reward': 0,
        'my_list': [], 'list': [],
    })


@handle(18041)
async def guild_help_ask(s, d):
    """发布求援: 暂未实现, 回失败 (res=1 会让客户端关掉选择界面并刷新)。"""
    try:
        pos, base_id = int(d.get('pos') or 0), int(d.get('base_id') or 0)
    except (TypeError, ValueError):
        pos, base_id = 0, 0
    await s.send(18041, {'res': 0, 'msg': '军团互助暂未开放',
                         'pos': pos, 'base_id': base_id})


@handle(18042)
async def guild_help_donate(s, d):
    try:
        rid, pos = int(d.get('id') or 0), int(d.get('pos') or 0)
    except (TypeError, ValueError):
        rid, pos = 0, 0
    await s.send(18042, {'res': 0, 'msg': '军团互助暂未开放',
                         'id': rid, 'pos': pos, 'be_count': 0})


@handle(18043)
async def guild_help_claim(s, d):
    try:
        pos = int(d.get('pos') or 0)
    except (TypeError, ValueError):
        pos = 0
    await s.send(18043, {'res': 0, 'msg': '军团互助暂未开放', 'pos': pos})


@handle(18044)
async def guild_help_final(s, d):
    await s.send(18044, {'res': 0, 'msg': '军团互助暂未开放'})


@handle(18046)
async def guild_help_buy(s, d):
    await s.send(18046, {'res': 0, 'msg': '军团互助暂未开放'})


@handle(18047)
async def guild_help_log(s, d):
    if not s.role:
        return
    await s.send(18047, {'my_list': [], 'other_list': []})


@handle(18048)
async def guild_mail(s, d):
    """军团邮件: 官员可用, 消耗元宝(配置 cfg6), 给全团其他成员发真实邮件。"""
    if not s.role:
        return
    g = _my_guild(s)
    if not g or _my_post(s, g) <= POST_MEMBER:
        return await s.send(18048, {'res': 0, 'msg': '没有权限'})
    cost = _guild_const(6, 50)
    if int(s.role.get('gold') or 0) < cost:
        return await s.send(18048, {'res': 0, 'msg': f'元宝不足 (需要 {cost})'})
    title = str(d.get('title') or '').strip()[:30] or '军团邮件'
    content = str(d.get('content') or '').strip()[:200]
    if not content:
        return await s.send(18048, {'res': 0, 'msg': '内容不能为空'})
    add_currency_to_role(s.role, 'gold', -cost)
    for mrid, m in g['members'].items():
        if int(mrid) == _rid(s.role):
            continue
        role = store.find_role_by_rid(int(mrid))
        if role:
            _new_mail(role, title, content,
                      from_name=str(s.role.get('name') or ''), mailtype=1)
    store.save()
    await push_attrs(s, ['gold'])
    await s.send(18048, {'res': 1, 'msg': '发送成功'})


@handle(18050)
async def guild_dungeon_list(s, d):
    """军团副本章节: cur_id=当前进度章, list=已通关记录 (空=全未通)。"""
    if not s.role:
        return
    g = _my_guild(s)
    await s.send(18050, {'cur_id': int(g.get('dungeon_cur') or 1) if g else 0,
                         'list': []})


@handle(18051)
async def guild_dungeon_detail(s, d):
    if not s.role:
        return
    try:
        did = int(d.get('id') or 0)
    except (TypeError, ValueError):
        did = 0
    await s.send(18051, {'id': did, 'hp': 0, 'hp_max': 1, 'is_fin': 0,
                         'rank_list': []})


@handle(18052)
async def guild_boss_info(s, d):
    """军团 BOSS/副本挑战信息: 空态 (未入团 max_count=0 避免误亮红点)。"""
    if not s.role:
        return
    in_guild = bool(_my_guild(s))
    await s.send(18052, {
        'fight_count': 0, 'buy_count': 0, 'max_count': 3 if in_guild else 0,
        'next_mass_time': 0, 'gw_count': 0, 'gw_end_time': 0, 'max_hurt': 0,
    })


@handle(18053)
async def guild_dungeon_fight(s, d):
    if not s.role:
        return
    await s.send(18053, {'res': 0, 'msg': '军团副本挑战暂未开放', 'hurt': 0})


@handle(18054)
async def guild_dungeon_sweep(s, d):
    if not s.role:
        return
    await s.send(18054, {'res': 0, 'msg': '军团副本扫荡暂未开放'})


@handle(18055)
async def guild_boss_guwu(s, d):
    if not s.role:
        return
    await s.send(18055, {'res': 0, 'msg': '鼓舞暂未开放'})


@handle(18056)
async def guild_boss_mass(s, d):
    if not s.role:
        return
    await s.send(18056, {'res': 0, 'msg': '集结暂未开放'})


@handle(18057)
async def guild_dungeon_buy(s, d):
    try:
        type_ = int(d.get('type') or 0)
    except (TypeError, ValueError):
        type_ = 0
    await s.send(18057, {'res': 0, 'msg': '暂未开放', 'type': type_})
