# 日常副本 + 远征(无尽试炼/过关斩将)系统: 协议段 110xx + 远征布阵 1402x
#
# 客户端语义 (main.beautified.js DailyDungeonCtrl / ETCtrl):
#   进场 reqDataBeforeEnter 发 S11004 type=2/5/3/6/4 (75 级加发 7) + S11021 总览,
#   ETCtrl 另发 S11030{sign=1} + S14020×3 (emdless=1/expedition=2/singCamp=3)。
#   R11004.enter_count 是「今日已用次数」(客户端 day_count + buy_count - enter_count
#   算剩余), total_buy_count 是「今日购买上限」(total_buy_count > buy_count 才能买)。
#   R11004.his_list 只放「已通关」的副本 (客户端 isPassDgn 按成员判定),
#   is_pass_award=0 且该关配了 pass_award 时客户端亮领取红点 (iGPassAwa=-2)。
#   pass_limit = 剩余可挑战次数 (客户端文案 "可挑战次数：[0]", 0 时弹次数用完)。
#   S11007 {dungeon_id,dungeon_type,type}: type=0 购买次数(服务端扣元宝),
#   type=1/2 只是前置确认, 客户端收到 res!=0 后自己再发 11001/11020/11005。
#   S11006 领取 pass_award (过关斩将每 10 层的里程碑奖励)。
#   S11008 秘境特权/活动开关: is_active=1 时客户端才把 privilege_count 计入显示,
#   本服次数上限恒含 privilege_count, 故恒回 1 保持两端口径一致。
#   S11015/S11022 最低战力通关记录: 局域网无他人, 回空记录 + 自己的最高战力。
#   S11020 四国之路挑战: 协议表没有 R11020, 结算后走 R17021 掉落提示 + 重推 R11021;
#   失败用 R11099 (通用副本错误弹窗, 客户端 on11099 res==0 弹 msg)。
#
# 远征/无尽试炼 (ETCtrl):
#   R11030 的 max_id/start_id 是「第几关」序号 (1..1000, 客户端拿去查 trial_data
#   sheet2 的名字), 不是 dungeon_id; 且协议结构里没有 res 字段, 不可加。
#   sign==0 时 status=1(ready) 客户端会直接弹面板; sign!=0 是进场预取, status 回 0。
#   S11033 进入: enter_id 必须非 0 (下一关的真实 dungeon_id), 附带 3 个增益选项
#   和上阵武将快照 (血量继承未实现, 恒满血)。
#   S11031 选增益开打: 简化判胜, 通关当前关, ids 回刚通过的 dungeon_id
#   (客户端随后对 ids 逐个发 S11034 播战报, S11034 回显 id 即可)。
#   S11032 领首通奖励: id 是 trial_data sheet3 的档位 (每 5 关一档)。
#   S11035 中途退出: 回 res=1 即可 (客户端自行收尾)。
#   S14020 助战/派遣: select_list=别人给我选的 / friend_list=好友派遣池 /
#   public_list=我自己派遣的 / use_list=我正在用的。局域网无其他玩家,
#   前两者与 use_list 恒空, 只支持派遣 (S14021) 与取消选择 (S14023);
#   S14022 选择他人支援恒失败 (没有可选择的对象)。
#
# 存档 (role['dungeon'] 分片):
#   his {str(dungeon_id): {count, first_time, is_pass_award}}
#   today_pass {str(type): n} / buy_count {str(type): n} / day 'YYYY-MM-DD' (0 点重置)
#   et_awards [已领首通档位] / et_today [今日通关序号] / et_day (0 点重置)
#   assist {str(type): [hero_id]}  派遣的支援武将
# 远征进度不落单独字段: 以 type=1 副本的 his 通关数为权威 (与 11004/11021 一致)。
#
# 次数规则: 每日上限 = typeConfig.count + privilege_count (本服无 VIP/特权系统,
# 额外次数直接计入), 0 点按日期戳重置; 元宝购买按 costConfig 档位计价, 上限 BUY_CAP。
# 进入条件: 只校验 lev 与 week_day (支持 "[1,5,7]" 数组与 "4" 单值),
# realm/realm_equal/fight_capacity 条件暂缓 (布阵战力校验未实现), 一律放行。
import re
import time

from gamedata import gd
from systems import handle
from systems.bag import (RES_ID_LABEL, RES_ITEM_ID, add_currency_to_role,
                         add_item_to_role)
from systems.hero import ensure_heroes, fight_capacity, hero_attrs, hero_base
from systems.social import push_attrs

ENDLESS_TYPE = 1        # dungeon_data type 1 = 试练塔/过关斩将 = 远征(无尽试炼)
ET_FIRST_ID = 1010001   # type 1 首关 dungeon_id, 第 N 关 = ET_FIRST_ID + N - 1
ET_MAX = 1000           # ETConst.MAXID_SGC (trial_data sheet2 共 1000 关)
ET_EMBATTLE_SIGN = 2    # EmbattleConst.embattleSecType.expedition
ET_BUFF_IDS = (1, 2, 3) # 增益选项占位 (配置表无专门 buff 表, 客户端查不到就留空)
BUY_CAP = 99            # 每日购买次数上限 (无 VIP 系统, 取 costConfig 常见上限)
MAX_DISPATCH = 3        # 每种助战类型最多派遣武将数


def _today():
    return time.strftime('%Y-%m-%d')


def _day_start():
    lt = time.localtime()
    return int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)))


def _weekday():
    """周一=1 .. 周日=7 (配置表 week_day 口径)。"""
    return time.localtime().tm_wday + 1


def _dg(role):
    """副本存档分片, 惰性初始化 + 跨天重置。"""
    dg = role.setdefault('dungeon', {})
    dg.setdefault('his', {})
    dg.setdefault('today_pass', {})
    dg.setdefault('buy_count', {})
    dg.setdefault('et_awards', [])
    dg.setdefault('et_today', [])
    dg.setdefault('assist', {})
    day = _today()
    if dg.get('day') != day:
        dg['day'] = day
        dg['today_pass'] = {}
        dg['buy_count'] = {}
    if dg.get('et_day') != day:
        dg['et_day'] = day
        dg['et_today'] = []
    return dg


# ---- 配置表 ----

def _dungeon_data():
    return gd.table('dungeon_data')


def _type_cfg():
    return _dungeon_data()['typeConfig']


def _base_cfg():
    return _dungeon_data()['baseConfig']


_TYPE_IDS_CACHE = {}


def _ids_of_type(dtype):
    """某类型的副本 id 列表 (按 id 升序), 带缓存。"""
    if dtype not in _TYPE_IDS_CACHE:
        ids = sorted(int(k) for k, v in _base_cfg().items()
                     if int(v.get('type') or 0) == dtype)
        _TYPE_IDS_CACHE[dtype] = ids
    return _TYPE_IDS_CACHE[dtype]


def _trial_stage():
    return gd.table('trial_data')['2']   # 1..1000 关 {name, award}


def _trial_award():
    return gd.table('trial_data')['3']   # 每 5 关一档首通奖励


def _daily_limit(dtype):
    cfg = _type_cfg().get(str(dtype)) or {}
    return int(cfg.get('count') or 0) + int(cfg.get('privilege_count') or 0)


def _enter_left(dg, dtype):
    limit = _daily_limit(dtype)
    if limit <= 0:
        return 99
    used = dg['today_pass'].get(str(dtype), 0)
    buy = dg['buy_count'].get(str(dtype), 0)
    return max(0, limit + buy - used)


def _buy_cost(dtype, nth):
    """购买第 nth 次的元宝花费 (costConfig 按 min_count~max_count 档位)。"""
    for row in _dungeon_data()['costConfig'].values():
        if int(row.get('type') or 0) != dtype:
            continue
        if int(row.get('min_count') or 0) <= nth <= int(row.get('max_count') or 0):
            return int(row.get('gold') or 0)
    return 50


_WEEK_CN = '一二三四五六日'


def _conds_err(role, row):
    """进入条件校验, 返回错误文案或 None。只校验 lev / week_day, 其余放行。"""
    conds = row.get('enter_conds')
    if not isinstance(conds, dict):
        return None
    for c in conds.values():
        if not isinstance(c, dict) or c.get('type') != 'cond':
            continue
        label, val = c.get('label'), str(c.get('target_value') or '')
        if label == 'lev':
            need = int(val or 0)
            if int(role.get('lev', 1)) < need:
                return f'角色达到{need}级开启'
        elif label == 'week_day':
            days = {int(x) for x in re.findall(r'\d+', val)}
            if days and _weekday() not in days:
                names = '/'.join(f'周{_WEEK_CN[d - 1]}' for d in sorted(days) if 1 <= d <= 7)
                return f'仅在 {names} 开放'
    return None


# ---- 奖励发放 ----

def _merge_rewards(rewards):
    merged = {}
    for r in rewards:
        merged[r['base_id']] = merged.get(r['base_id'], 0) + r['num']
    return [{'base_id': k, 'num': v} for k, v in merged.items()]


async def _grant(s, cluster, popup=False):
    """发一串 gain 描述符 (label: coin/hero_exp/exp/item/...), 并推
    R17001 背包变更 + R17021 获得提示 + R12001 属性变更。
    popup=True 时 R17021 用 notice_type=1 弹窗 (领奖类操作),
    否则 notice_type=2 逐项飘字 (战斗掉落/扫荡等静默场景)。"""
    if not isinstance(cluster, dict):
        return
    rewards, items, fields = [], [], []
    for desc in cluster.values():
        if not isinstance(desc, dict) or desc.get('type') not in (None, 'gain'):
            continue
        label = desc.get('label')
        num = int(desc.get('num') or 0)
        if not label or num <= 0:
            continue
        if label == 'item':
            base_id = int(desc.get('base_id') or 0)
            if base_id in RES_ID_LABEL:
                label = RES_ID_LABEL[base_id]  # 资源伪道具 (铜钱/武将经验等)
            else:
                it = add_item_to_role(s.role, base_id, num, int(desc.get('bind') or 1))
                items.append(it)
                rewards.append({'base_id': base_id, 'num': num})
                continue
        if label == 'exp':
            from systems.hangup import _grant_exp  # 角色经验走升级曲线
            _grant_exp(s.role, num)
            fields += ['exp', 'lev']
        else:
            add_currency_to_role(s.role, label, num)
            fields.append(label)
        icon = RES_ITEM_ID.get(label)
        if icon:
            rewards.append({'base_id': icon, 'num': num})
    if items:
        await s.send(17001, {'notice': 1, 'storagetype': 2, 'items': [
            {'id': it['id'], 'pos': 0, 'base_id': it['base_id'], 'bind': it['bind'],
             'quantity': it['quantity'], 'lev': it['lev'], 'color': it['color'],
             'exattr': it['exattr']} for it in items]})
    if rewards:
        await s.send(17021, {'notice_type': 1 if popup else 2,
                             'list': _merge_rewards(rewards)})
    if fields:
        await push_attrs(s, list(dict.fromkeys(fields)))


# ---- 挑战/扫荡结算 ----

_UNIT_IDX = None


def _unit_heroes(unit_id):
    """unit_data.hero 中 id==unit_id 的敌方阵容 (pos 1~6), 带缓存。"""
    global _UNIT_IDX
    if _UNIT_IDX is None:
        _UNIT_IDX = {}
        for h in gd.table('unit_data')['hero'].values():
            _UNIT_IDX.setdefault(int(h.get('id') or 0), []).append(h)
    return _UNIT_IDX.get(int(unit_id), [])


async def _push_battle(s, dungeon_id, row):
    """R14002 战斗动画 (type=3 副本): 敌方取 baseConfig.unit_id 的 unit_data.hero
    阵容。副本先发奖后播战报, 必须 force_win=True 保证战报显示胜利。
    没配敌方单位时保持原来的静默结算 (不推战报)。"""
    enemies = _unit_heroes(int(row.get('unit_id') or 0))
    if not enemies:
        return
    from systems import battle
    from systems.embattle import get_embattle_heroes
    ours = get_embattle_heroes(s)
    if not ours:
        return
    record = battle.run_battle(s, ours, [dict(h) for h in enemies], 3,
                               dungeon_id, scene_id=101, force_win=True)
    await s.send(14002, record)


async def _do_fight(s, dungeon_id, sweep):
    """挑战/扫荡结算 (简化判胜)。返回 (ok, msg); 成功时已发奖励并落盘。"""
    row = _base_cfg().get(str(dungeon_id))
    if not row:
        return False, '副本不存在'
    role = s.role
    dg = _dg(role)
    dtype = int(row.get('type') or 0)
    key = str(dungeon_id)
    h = dg['his'].get(key)
    if sweep and not (h and h.get('count')):
        return False, '请先通关该副本'
    pre = int(row.get('pre_id') or 0)
    if pre and not (dg['his'].get(str(pre)) or {}).get('count'):
        return False, '前置副本未通关'
    err = _conds_err(role, row)
    if err:
        return False, err
    if _enter_left(dg, dtype) <= 0:
        return False, '今日挑战次数已用完'

    first = not (h and h.get('count'))
    cluster = row.get('first_award') if first and row.get('first_award') else row.get('award')
    await _grant(s, cluster)
    if h is None:
        h = {'count': 0, 'first_time': 0,
             'is_pass_award': 0 if row.get('pass_award') else 1}
        dg['his'][key] = h
    h['count'] += 1
    if first:
        h['first_time'] = int(time.time())
    dg['today_pass'][str(dtype)] = dg['today_pass'].get(str(dtype), 0) + 1
    s.save_role()
    return True, ''


async def _push_overview(s):
    """R11021 副本总览 (11 种类型)。"""
    dg = _dg(s.role)
    lst = []
    for dtype in sorted(int(k) for k in _type_cfg()):
        ids = _ids_of_type(dtype)
        passed = sum(1 for did in ids
                     if (dg['his'].get(str(did)) or {}).get('count'))
        first_row = _base_cfg().get(str(ids[0])) if ids else None
        is_open = 1 if first_row and not _conds_err(s.role, first_row) else 0
        lst.append({
            'type': dtype,
            'enter_count': dg['today_pass'].get(str(dtype), 0),
            'buy_count': dg['buy_count'].get(str(dtype), 0),
            'pass': passed,
            'is_open': is_open,
            'pass_limit': _enter_left(dg, dtype),
        })
    await s.send(11021, {'dungeon_list': lst})


# ============================ 日常副本 ============================

@handle(11021)
async def dungeon_overview(s, d):
    if not s.role:
        return
    await _push_overview(s)


@handle(11004)
async def dungeon_type_detail(s, d):
    """类型详情: 副本列表 + 已通关记录 + 次数信息。"""
    if not s.role:
        return
    dtype = int(d.get('type') or 0)
    dg = _dg(s.role)
    ids = _ids_of_type(dtype)
    day_start = _day_start()
    his_list, today_pass = [], 0
    for did in ids:
        h = dg['his'].get(str(did))
        if not h or not h.get('count'):
            continue
        his_list.append({'dungeon_id': did, 'count': h['count'],
                         'first_time': h.get('first_time', 0),
                         'is_pass_award': h.get('is_pass_award', 1)})
        if h.get('first_time', 0) >= day_start:
            today_pass += 1
    await s.send(11004, {
        'type': dtype,
        'dungeon_list': [{'dungeon_id': did} for did in ids],
        'his_list': his_list,
        'enter_count': dg['today_pass'].get(str(dtype), 0),
        'buy_count': dg['buy_count'].get(str(dtype), 0),
        'total_buy_count': BUY_CAP,
        'today_pass': today_pass,
        'pass_limit': _enter_left(dg, dtype),
    })


@handle(11001)
async def dungeon_fight(s, d):
    """挑战副本: 真实战斗 (R14002 type=3 客户端进战斗场景播动画),
    结算发掉落并推 R17021/R12001 + 重推总览。"""
    if not s.role:
        return
    did = int(d.get('dungeon_id') or 0)
    ok, msg = await _do_fight(s, did, sweep=False)
    await s.send(11001, {'res': 1 if ok else 0, 'msg': msg})
    if ok:
        # 顺序: 客户端 on11001 res=1 先进战斗场景, 随后 R14002 驱动播放
        await _push_battle(s, did, _base_cfg().get(str(did)) or {})
        await _push_overview(s)


@handle(11005)
async def dungeon_sweep(s, d):
    """扫荡: 同挑战结算, 但要求已通关过一次。"""
    if not s.role:
        return
    ok, msg = await _do_fight(s, int(d.get('dungeon_id') or 0), sweep=True)
    await s.send(11005, {'res': 1 if ok else 0, 'msg': msg})
    if ok:
        await _push_overview(s)


@handle(11006)
async def dungeon_pass_award(s, d):
    """领取 pass_award 里程碑奖励 (过关斩将每 10 层一档)。"""
    if not s.role:
        return
    did = int(d.get('dungeon_id') or 0)
    row = _base_cfg().get(str(did))
    dg = _dg(s.role)
    h = dg['his'].get(str(did)) if row else None
    res, msg = 0, ''
    if not row or not row.get('pass_award'):
        msg = '没有可领取的奖励'
    elif not h or not h.get('count'):
        msg = '尚未通关该副本'
    elif h.get('is_pass_award'):
        msg = '奖励已领取'
    else:
        await _grant(s, row['pass_award'], popup=True)
        h['is_pass_award'] = 1
        s.save_role()
        res = 1
    await s.send(11006, {'res': res, 'msg': msg, 'dungeon_id': did})


@handle(11007)
async def dungeon_op(s, d):
    """副本操作: type=0 购买次数 (扣元宝), type=1/2 挑战/扫荡前置确认
    (客户端收到 res!=0 后自己再发 11001/11020/11005, 这里只放行)。"""
    if not s.role:
        return
    dtype = int(d.get('dungeon_type') or 0)
    did = int(d.get('dungeon_id') or 0)
    op = int(d.get('type') or 0)
    res, msg = 1, ''
    if op == 0:
        dg = _dg(s.role)
        bought = dg['buy_count'].get(str(dtype), 0)
        if bought >= BUY_CAP:
            res, msg = 0, '本日购买次数已达上限'
        else:
            cost = _buy_cost(dtype, bought + 1)
            if int(s.role.get('gold') or 0) < cost:
                res, msg = 0, '元宝不足'
            else:
                add_currency_to_role(s.role, 'gold', -cost)
                dg['buy_count'][str(dtype)] = bought + 1
                s.save_role()
                await push_attrs(s, ['gold'])
    await s.send(11007, {'res': res, 'msg': msg, 'dungeon_type': dtype,
                         'dungeon_id': did, 'type': op})


@handle(11008)
async def dungeon_active(s, d):
    """秘境特权/活动开关。本服次数恒含 privilege_count, 回 1 保持客户端口径一致。"""
    await s.send(11008, {'is_active': 1})


async def _minfc_record(s, cmd, d):
    """最低战力通关记录: 局域网无他人记录, 回空 + 自己的最高战力。"""
    self_fc = 0
    for h in ensure_heroes(s.role):
        self_fc = max(self_fc, fight_capacity(hero_attrs(h)))
    await s.send(cmd, {
        'dungeon_id': int(d.get('dungeon_id') or 0),
        'minfc_role_id': 0, 'minfc_role_name': '', 'minfc_value': 0,
        'minfc_record_id': 0, 'minfc_looks': [],
        'lev': int(s.role.get('lev', 1)), 'vip_lev': int(s.role.get('vip_lev', 0)),
        'self_record_id': 0, 'self_fc': self_fc,
    })


@handle(11015)
async def dungeon_record(s, d):
    if not s.role:
        return
    await _minfc_record(s, 11015, d)


@handle(11022)
async def dungeon_record2(s, d):
    if not s.role:
        return
    await _minfc_record(s, 11022, d)


@handle(11020)
async def sing_camp_fight(s, d):
    """四国之路挑战 (协议表无 R11020): 成功静默结算 + 重推总览,
    失败走 R11099 通用错误弹窗。"""
    if not s.role:
        return
    ok, msg = await _do_fight(s, int(d.get('id') or 0), sweep=False)
    if ok:
        await _push_overview(s)
    else:
        await s.send(11099, {'res': 0, 'msg': msg})


# ============================ 远征 / 无尽试炼 ============================

def _et_cleared(dg):
    """远征已通关数 (type=1 副本的 his 通关记录数), 封顶 ET_MAX。"""
    n = sum(1 for did in _ids_of_type(ENDLESS_TYPE)
            if (dg['his'].get(str(did)) or {}).get('count'))
    return min(n, ET_MAX)


async def _push_et_panel(s, sign):
    """R11030 远征面板。max_id/start_id 是关卡序号 (1..1000), 不是 dungeon_id。
    sign==0 时 status=1 让客户端弹面板; 预取 (sign!=0) 时 status=0 不弹。"""
    dg = _dg(s.role)
    nxt = min(_et_cleared(dg) + 1, ET_MAX)
    await s.send(11030, {
        'sign': sign,
        'max_id': nxt,
        'start_id': nxt,
        'status': 1 if sign == 0 else 0,
        'today_max_count': _enter_left(dg, ENDLESS_TYPE),
        'first_award_ids': [{'id': t} for t in sorted(dg['et_awards'])],
        'today_pass_ids': [{'id': o} for o in dg['et_today']],
    })


@handle(11030)
async def et_info(s, d):
    if not s.role:
        return
    await _push_et_panel(s, int(d.get('sign') or 0))


def _et_formation_heroes(role):
    """远征上阵武将: 布阵 sign=expedition(2) 的阵容, 空则取前 6 个武将。"""
    heroes = ensure_heroes(role)
    formation = (role.get('embattle') or {}).get(str(ET_EMBATTLE_SIGN)) or {}
    by_id = {int(h['id']): h for h in heroes if h and h.get('id')}
    picks = [by_id[int(hid)] for _, hid in sorted(formation.items(), key=lambda kv: int(kv[0]))
             if int(hid) in by_id]
    return picks or heroes[:6]


def _fight_snapshot(h):
    """R11033.hero_list 快照 (连续战斗血量继承未实现, 恒满血)。"""
    base = hero_base(h['base_id']) or {}
    attrs = hero_attrs(h, base)
    hp = int(attrs.get(11, 0))
    return {'id': h['id'], 'base_id': h['base_id'],
            'realm': int(base.get('realm', 0)), 'career': int(base.get('career', 0)),
            'name': str(base.get('name', '')), 'lev': int(h.get('lev', 1)),
            'stage': int(h.get('stage', 0)), 'star': int(h.get('star', 1)),
            'fc': fight_capacity(attrs), 'hp': hp, 'hp_max': hp,
            'wake_lev': int(h.get('wake_lev', 0))}


@handle(11033)
async def et_enter(s, d):
    """进入远征: 回下一关 dungeon_id (非 0 客户端才弹增益界面) + 增益选项 +
    上阵武将快照。助战参数 (assist_role_id/assist_pos) 局域网忽略。"""
    if not s.role:
        return
    dg = _dg(s.role)
    if _enter_left(dg, ENDLESS_TYPE) <= 0:
        return await s.send(11033, {'enter_id': 0, 'buff_list': [], 'hero_list': []})
    order = min(_et_cleared(dg) + 1, ET_MAX)
    await s.send(11033, {
        'enter_id': ET_FIRST_ID + order - 1,
        'buff_list': [{'id': b} for b in ET_BUFF_IDS],
        'hero_list': [_fight_snapshot(h) for h in _et_formation_heroes(s.role)],
    })


@handle(11031)
async def et_fight(s, d):
    """选好增益开打: 简化判胜, 通关当前关 (发 trial_data 关卡奖励: 铜钱+武将经验),
    ids 回刚通过的 dungeon_id (客户端逐个发 S11034 播战报)。"""
    if not s.role:
        return
    buff_id = int(d.get('buff_id') or 0)

    def resp(res, msg, is_win=0, ids=None):
        return s.send(11031, {'res': res, 'msg': msg, 'is_win': is_win,
                              'buff_id': buff_id, 'ids': ids or [], 'is_quit': 0})

    dg = _dg(s.role)
    cleared = _et_cleared(dg)
    if cleared >= ET_MAX:
        return await resp(0, '已通关全部关卡')
    if _enter_left(dg, ENDLESS_TYPE) <= 0:
        return await resp(0, '今日挑战次数已用完')
    order = cleared + 1
    did = ET_FIRST_ID + order - 1
    row = _base_cfg().get(str(did))
    if row:  # 与日常副本同一套通关记录, 11004/11021 的 type 1 随之推进
        h = dg['his'].get(str(did))
        if not h or not h.get('count'):
            dg['his'][str(did)] = {'count': 1, 'first_time': int(time.time()),
                                   'is_pass_award': 0 if row.get('pass_award') else 1}
        else:
            h['count'] += 1
    dg['today_pass'][str(ENDLESS_TYPE)] = dg['today_pass'].get(str(ENDLESS_TYPE), 0) + 1
    dg['et_today'].append(order)
    await _grant(s, (_trial_stage().get(str(order)) or {}).get('award'))
    s.save_role()
    await resp(1, '', is_win=1, ids=[{'id': did}])
    await _push_et_panel(s, 1)


@handle(11032)
async def et_first_award(s, d):
    """领取远征首通奖励: id 是 trial_data sheet3 档位 (每 5 关一档)。"""
    if not s.role:
        return
    tid = int(d.get('id') or 0)
    dg = _dg(s.role)
    row = _trial_award().get(str(tid))
    res, msg = 0, ''
    if not row:
        msg = '奖励不存在'
    elif tid in dg['et_awards']:
        msg = '奖励已领取'
    elif tid > _et_cleared(dg):
        msg = f'通关第 {tid} 关后可领取'
    else:
        await _grant(s, row.get('award'), popup=True)
        dg['et_awards'].append(tid)
        s.save_role()
        res = 1
    await s.send(11032, {'res': res, 'msg': msg, 'id': tid})


@handle(11034)
async def et_video(s, d):
    """战报确认: 回显 id 即可 (客户端 rv11034 用它从待播列表里移除)。"""
    await s.send(11034, {'res': 1, 'msg': '', 'id': int(d.get('id') or 0)})


@handle(11035)
async def et_quit(s, d):
    """中途退出远征: 客户端自行收尾, 回 res=1。"""
    await s.send(11035, {'res': 1, 'msg': ''})


# ============================ 远征布阵 / 助战派遣 ============================

def _assist_snapshot(role, h, pos):
    base = hero_base(h['base_id']) or {}
    return {'role_id': int(role.get('rid', 0)), 'role_name': str(role.get('name', '')),
            'id': h['id'], 'base_id': h['base_id'],
            'realm': int(base.get('realm', 0)), 'career': int(base.get('career', 0)),
            'name': str(base.get('name', '')), 'lev': int(h.get('lev', 1)),
            'stage': int(h.get('stage', 0)), 'star': int(h.get('star', 1)),
            'fc': fight_capacity(hero_attrs(h, base)),
            'skin_id': int(h.get('skin_id', 0)), 'wake_lev': int(h.get('wake_lev', 0)),
            'pos': pos, 'dragon_vein_status': 0, 'return_end_time': 0,
            'soul_id': 0, 'card_id': 0}


@handle(14020)
async def et_assist_list(s, d):
    """助战数据: 局域网无其他玩家, select/friend/use 恒空,
    public_list 回自己已派遣的支援武将。"""
    if not s.role:
        return
    atype = int(d.get('type') or 0)
    dg = _dg(s.role)
    dispatched = dg['assist'].get(str(atype), [])
    heroes = ensure_heroes(s.role)
    by_id = {int(h['id']): h for h in heroes if h and h.get('id')}
    public = [_assist_snapshot(s.role, by_id[int(hid)], i + 1)
              for i, hid in enumerate(dispatched) if int(hid) in by_id]
    await s.send(14020, {'type': atype, 'select_list': [], 'friend_list': [],
                         'public_list': public, 'use_list': []})


@handle(14021)
async def et_dispatch(s, d):
    """派遣自己的武将作为支援 (进 public_list)。"""
    if not s.role:
        return
    atype = int(d.get('type') or 0)
    hid = int(d.get('hero_id') or 0)
    dg = _dg(s.role)
    lst = dg['assist'].setdefault(str(atype), [])
    owned = {int(h['id']) for h in ensure_heroes(s.role) if h and h.get('id')}
    res, msg = 1, ''
    if hid not in owned:
        res, msg = 0, '武将不存在'
    elif hid in lst:
        res, msg = 0, '已派遣武将'
    elif len(lst) >= MAX_DISPATCH:
        res, msg = 0, '派遣数量已达上限'
    else:
        lst.append(hid)
        s.save_role()
    await s.send(14021, {'res': res, 'msg': msg, 'type': atype, 'hero_id': hid})


@handle(14022)
async def et_assist_select(s, d):
    """选择他人支援武将: 局域网无其他玩家, 恒失败。"""
    await s.send(14022, {'res': 0, 'msg': '没有可选择的支援武将',
                         'type': int(d.get('type') or 0),
                         'role_id': int(d.get('role_id') or 0)})


@handle(14023)
async def et_assist_cancel(s, d):
    """取消选择支援武将: 幂等成功。"""
    await s.send(14023, {'res': 1, 'msg': '', 'type': int(d.get('type') or 0),
                         'role_id': int(d.get('role_id') or 0)})
