# 养成进阶系统: 阵法/战法(127xx) + 兵法(211xx) + 神兵·将星录(208xx)
#              + 阁楼星天赋(128xx) + 兵符秘境(1115x) + 兵符战令(2092x)
#
#   战法 TacticsCtrl (tactics_data):
#     S12701 -> R12701 {tactics_list[{base_id,status}], progress_list[{color,active_num,active_num_max,progress,target,loss[]}]}
#     S12702 {color}      -> R12702 {res,msg,base_id}   激活: 档位=tactics_wake[该色已激活数],
#                                                    校验 active_cond(possess_hero) + 扣 loss(战法令8000900),
#                                                    从 tactics_room 该色未激活池按 weight 抽一个
#     S12703 {hero_id,pos}-> R12703 解锁穿戴格 (tactics_lock: 10星/觉醒 + 元宝)
#     S12704 {hero_id}    -> R12704 {list[{base_id,hero_id,hero_name,pos,is_suit}]}
#                              pos=0 为未穿戴(可穿戴列表), pos>0 为已穿戴位置
#     S12705 {base_id,hero_id,pos} -> R12705 穿戴 (同一条战法全服唯一穿戴)
#     S12706 {src_hero_id,src_pos,tar_hero_id,tar_pos} -> R12706 互换
#     S12707 {hero_id,pos}-> R12707 卸下
#     S12708 -> R12708 {book_list[{base_id,status,tactics_list[{base_id}]}]}  图鉴 (tactics_book)
#     S12709 {base_id}    -> R12709 领取图鉴 (status 0未集齐/1可领取/2已领取)
#     S12710 -> R12710 {list[{hero_id}]}  已穿戴战法的武将
#   兵法 BFaCtrl (hero_method_data):
#     S21101 -> R21101 {method_list[{id,star,step,level}]}  只下发已激活兵法
#             (id1 默认激活; id2 需 id1 达1星; id3 需 id2 达1星, 见 sheet2.open_star 链)
#     S21102 {id} -> R21102 研习/进阶: 扣 sheet3[type,star,step,level].cost(兵法残卷1000140/秘籍1000141),
#             level+1 满6进 step, step 满10进 star (客户端 BFaCt.MSTEP=10 MLEVEL=6), 封顶 max_star=5
#   神兵·将星录 SbCtrl (hero_soul_book_data):
#     S20800 -> R20800 {group_list[{group_id,soul_book_value,attr_list,soul_list,skill_list,collection_list}], attr_list}
#     S20802 {group_id,soul_id} 激活将星: 扣 cbInfo.loss(将星卡310x010), 初始 0 星
#     S20803 {group_id,soul_id} 将星升星: 再扣 loss, star+1 封顶 cbInfo.step_max
#     S20804 {group_id,skill_id} 技能升阶: 需组魂值>=skillInfo.soul_value + other_need_step 全局阶数条件, 扣 loss(将星令8001003)
#     S20805 {group_id,skill_id} 技能重置: 返还 return, 归零
#     S20806 {group_id}         整组重生: 返还所有将星/技能 return, 清空
#     S20807 {group_id,soul_id,type} 心愿单: type1 加入 / type0 移除
#     操作成功后推 R20801 (与 R20800 同构, 客户端按 group_id 合并)
#   阁楼星天赋 HAtticCtrl (hero_attic_data):
#     S12801 -> R12801 {is_open, hero_attic_list[{id,star,progress_list[{type,val,max}]}]}
#             4 座阁楼(attic_type.attic_id 1..4), 每座 4 条属性进度; max 取 attic_value[1000*阁楼+100*(star+1)+type]
#     S12803 {id,times} -> R12803 {res,msg,crit,add_list[{type}]}  培养: 每次扣 attic_lev.loss(武牌8001001),
#             随机一条未满属性 +1, 20% 暴击再 +1; 满后推 R12802(update_type=0)
#     S12804 {id} -> R12804 升星: 四条进度全满后扣 attic_star.loss(武阁令8001002), star+1 进度清零,
#             推 R12802(update_type=1, 客户端弹升星结算)
#   兵符秘境 SymbolCtrl (dungeon_rune_data):
#     S11150 -> R11150 {week_day,cur_id,fight_times,buy_times,week_score}  次数按日/周重置(baseCfg)
#     S11151 {floor_id} -> R11151 战斗: 战斗引擎未接入, 明确回 res=0 (避免兜底包伪装成功)
#     S11152 {floor_id} -> R11152 楼层详情 (infoCfg: name/desc/cond_list; 奖励/敌人配置表没有, 回空)
#     S11153 -> R11153 购买挑战次数 (buyCfg 按已购次数递增元宝)
#     S11154 -> R11154 排行 (跨服榜, 本服回空榜+自己分数)
#     S11155 {id,index} -> R11155 战报翻页: 战斗数据在客户端本地, 回显即可
#     S11156 {list} / S11157 -> 兵符布阵保存/读取 (type 46/47/48/49)
#   兵符战令 (rune_order_data):
#     S20920 -> R20920 {id,end_time,status,exp,is_adv,count_award[{exp,is_reward,is_adv_reward}]}
#     S20922 {exp} -> R20922 领取档位奖励 (order_award.award; 进阶版另发 award2), 推 R20921 刷新领取状态
#
# 消耗统一走 _pay: label=item 且 base_id 是 group17 资源伪道具 -> 扣 role 货币字段,
# 否则扣背包道具; 其它 label 直接当货币字段扣。产出属性加成只记录在下发包里,
# 未接入 hero.py 战力汇总 (战力联动后续做)。
import random
import time

from gamedata import gd
from systems import handle
from systems import bag as _bag
from systems.bag import RES_ID_LABEL, role_bag
from systems.hero import ensure_heroes, find_hero, hero_base
from systems.social import push_attrs

ST_BACKPACK = 2  # BackpackConst.storageTypeGroup.backpack


# ============================ 消耗 / 产出 通用 ============================

def _desc_list(raw):
    """配置里的 {"0": {...}} / list 描述符统一成 list。"""
    if isinstance(raw, dict):
        raw = list(raw.values())
    return [d for d in raw or [] if isinstance(d, dict)]


def _is_currency_item(base_id):
    """base_id 是 group17 资源伪道具 (元宝/铜钱等) -> 扣货币而不是背包。"""
    cfg = _bag._item_cfg(base_id)
    return bool(cfg) and cfg.get('group') == 17 and base_id in RES_ID_LABEL


def _count_of(role, d):
    label, base_id = d.get('label'), int(d.get('base_id') or 0)
    if label == 'item' and base_id and not _is_currency_item(base_id):
        return sum(it['quantity'] for it in role_bag(role)['items'] if it['base_id'] == base_id)
    cur = RES_ID_LABEL.get(base_id) if label == 'item' else label
    return int(role.get(cur) or 0)


def _pay(role, loss, times=1):
    """扣 loss 描述符 x times。成功返回 (changed_items, currency_labels), 不足返回 None。"""
    items = [d for d in _desc_list(loss)
             if d.get('type') == 'loss' and int(d.get('num') or 0) > 0]
    for d in items:
        if _count_of(role, d) < int(d['num']) * times:
            return None
    changed, labels = [], []
    for d in items:
        num = int(d['num']) * times
        label, base_id = d.get('label'), int(d.get('base_id') or 0)
        if label == 'item' and base_id and not _is_currency_item(base_id):
            left = num
            for it in list(role_bag(role)['items']):
                if it['base_id'] != base_id:
                    continue
                take = min(it['quantity'], left)
                it['quantity'] -= take
                left -= take
                changed.append(it)
                if it['quantity'] <= 0:
                    role_bag(role)['items'].remove(it)
                if left <= 0:
                    break
        else:
            cur = RES_ID_LABEL.get(base_id) if label == 'item' else label
            role[cur] = int(role.get(cur) or 0) - num
            labels.append(cur)
    return changed, labels


async def _push_pay(s, paid):
    if not paid:
        return
    changed, labels = paid
    if changed:
        await _bag._push_changed(s, ST_BACKPACK, changed)
    if labels:
        await push_attrs(s, labels)


async def _grant(s, gain, times=1):
    """发 gain 描述符 (奖励), 推背包变更 + R17021 获得提示。"""
    rewards, changed = [], []
    for d in _desc_list(gain):
        if d.get('type') == 'gain':
            _bag._grant_descriptor(s, d, times, rewards, changed)
    if changed:
        await _bag._push_changed(s, ST_BACKPACK, changed)
    if rewards:
        await _bag._push_rewards(s, rewards)


def _add_attr(out, raw):
    if isinstance(raw, dict):
        for k, v in raw.items():
            try:
                key, val = int(k), int(v)
            except (TypeError, ValueError):
                continue
            out[key] = out.get(key, 0) + val


def _attr_list(attrs):
    return [{'key': k, 'value': v} for k, v in sorted(attrs.items())]


# ============================ 战法 (127xx) ============================

TACTICS_MAX_POS = 3  # tactics_data.base_data.max_wear_num


def _tac():
    return gd.table('tactics_data')


def _tac_open_lev():
    for r in _tac()['base_data'].values():
        if r.get('key') == 'open_lev':
            return int(r.get('val') or 95)
    return 95


def _tac_save(role):
    return role.setdefault('tactics', {'activated': {}, 'wear': {},
                                       'book_taken': {}, 'unlocked': {}})


def _tac_rows():
    return _tac()['tactics_data']


def _tac_wake_row(color, activated):
    """该品质第 activated 个槽位对应的激活档 (active_min 升序)。"""
    rows = [r for r in _tac()['tactics_wake'].values() if int(r.get('color', 0)) == color]
    rows.sort(key=lambda r: int(r.get('active_min', 0)))
    return rows[activated] if activated < len(rows) else None


def _tac_loss_proto(loss):
    return [{'base_id': int(d.get('base_id') or 0), 'num': int(d.get('num') or 0)}
            for d in _desc_list(loss) if d.get('type') == 'loss']


async def _send_tac_list(s):
    save = _tac_save(s.role)
    by_color = {}
    tactics_list = []
    for r in _tac_rows().values():
        tid, color = int(r.get('tactics_id', 0)), int(r.get('color', 0))
        if not tid:
            continue
        rec = by_color.setdefault(color, {'total': 0, 'active': 0})
        rec['total'] += 1
        if save['activated'].get(str(tid)):
            rec['active'] += 1
            tactics_list.append({'base_id': tid, 'status': 1})
    progress_list = []
    for color in sorted(by_color):
        rec = by_color[color]
        wake = _tac_wake_row(color, rec['active'])
        progress_list.append({
            'color': color,
            'active_num': rec['active'],
            'active_num_max': rec['total'],
            'progress': rec['active'],
            'target': rec['total'],
            'loss': _tac_loss_proto(wake.get('loss')) if wake else [],
        })
    await s.send(12701, {'tactics_list': tactics_list, 'progress_list': progress_list})


@handle(12701)
async def tac_list(s, d):
    if s.role:
        await _send_tac_list(s)


@handle(12702)
async def tac_activate(s, d):
    """激活一个战法: 档位条件(武将资质/阶数/数量) + 战法令消耗, 池内加权随机。"""
    if not s.role:
        return
    color = int(d.get('color', 4))
    if int(s.role.get('lev', 1)) < _tac_open_lev():
        return await s.send(12702, {'res': 0,
                                    'msg': f'战法{_tac_open_lev()}级开启', 'base_id': 0})
    save = _tac_save(s.role)
    color_ids = [str(int(r['tactics_id'])) for r in _tac_rows().values()
                 if int(r.get('color', 0)) == color and r.get('tactics_id')]
    activated = sum(1 for tid in color_ids if save['activated'].get(tid))
    wake = _tac_wake_row(color, activated)
    if wake is None:
        return await s.send(12702, {'res': 0, 'msg': '该品质已全部激活', 'base_id': 0})
    cond = (wake.get('active_cond') or {}).get('possess_hero')
    if cond:
        grade = int(cond.get('0', 0))
        stage_min = int(cond.get('1', 0))
        need = int(cond.get('2', 0))
        own = 0
        for h in ensure_heroes(s.role):
            base = hero_base(h['base_id']) or {}
            if grade and int(base.get('star', 0)) != grade:
                continue
            if int(h.get('stage', 0)) < stage_min:
                continue
            own += 1
        if own < need:
            return await s.send(12702, {'res': 0, 'base_id': 0,
                                        'msg': f'需要{need}个「资质{grade}·{stage_min}阶以上」的武将（当前{own}）'})
    pool = [(int(r['tactics_id']), max(0, int(r.get('weight', 0))))
            for r in _tac()['tactics_room'].values()
            if int(r.get('color', 0)) == color and r.get('tactics_id')
            and not save['activated'].get(str(int(r['tactics_id'])))]
    if not pool:
        return await s.send(12702, {'res': 0, 'msg': '该品质的战法已全部激活', 'base_id': 0})
    paid = _pay(s.role, wake.get('loss'))
    if paid is None:
        return await s.send(12702, {'res': 0, 'msg': '战法令不足', 'base_id': 0})
    total = sum(w for _, w in pool) or 1
    roll, acc, picked = random.uniform(0, total), 0, pool[-1][0]
    for tid, w in pool:
        acc += w
        if roll <= acc:
            picked = tid
            break
    save['activated'][str(picked)] = 1
    s.save_role()
    await _push_pay(s, paid)
    await s.send(12702, {'res': 1, 'msg': '', 'base_id': picked})
    await _send_tac_list(s)


@handle(12703)
async def tac_unlock_pos(s, d):
    """解锁穿戴格 (客户端弹「是否消耗N元宝解锁」): tactics_lock[pos] 条件+消耗。"""
    hero_id, pos = int(d.get('hero_id', 0)), int(d.get('pos', 0))
    fail = lambda msg: s.send(12703, {'res': 0, 'msg': msg, 'hero_id': hero_id, 'pos': pos})
    if not s.role:
        return
    hero = find_hero(s.role, hero_id)
    if hero is None:
        return await fail('武将不存在')
    lock = _tac()['tactics_lock'].get(str(pos))
    if pos <= 1 or not lock:
        return await fail('该位置无需解锁')
    save = _tac_save(s.role)
    unlocked = save['unlocked'].setdefault(str(hero_id), [])
    if pos in unlocked:
        return await fail('该位置已解锁')
    cond = (lock.get('unlock_cond') or {}).get('current_hero')
    if cond:
        if int(hero.get('star', 1)) < int(cond.get('0', 0)):
            return await fail(f"武将{cond.get('0')}星解锁")
        if int(cond.get('1', 0)) and int(hero.get('wake_lev', 0)) < 1:
            return await fail('武将觉醒解锁')
    paid = _pay(s.role, lock.get('loss'))
    if paid is None:
        return await fail('元宝不足')
    unlocked.append(pos)
    s.save_role()
    await _push_pay(s, paid)
    await s.send(12703, {'res': 1, 'msg': '', 'hero_id': hero_id, 'pos': pos})


def _tac_is_suit(tid, hero):
    row = _tac_rows().get(str(tid)) or {}
    suit = str(row.get('suit_hero') or '')
    if not suit:
        return 1
    return 1 if str(hero.get('base_id')) in suit.split(',') else 0


def _sync_hero_tactics(hero, worn):
    hero['tactics_list'] = [{'pos': int(p), 'base_id': int(b)}
                            for p, b in sorted(worn.items(), key=lambda kv: int(kv[0]))]


@handle(12704)
async def tac_hero_list(s, d):
    """某武将的战法穿戴面板: 已激活战法全列出, pos=0 未穿戴 / pos>0 穿在该武将身上的位置。"""
    if not s.role:
        return
    hero_id = int(d.get('hero_id', 0))
    hero = find_hero(s.role, hero_id)
    hero_name = str((hero_base(hero['base_id']) or {}).get('name', '')) if hero else ''
    save = _tac_save(s.role)
    worn = save['wear'].get(str(hero_id), {})
    pos_of = {int(b): int(p) for p, b in worn.items()}
    lst = [{'base_id': int(tid), 'hero_id': hero_id, 'hero_name': hero_name,
            'pos': pos_of.get(int(tid), 0),
            'is_suit': _tac_is_suit(int(tid), hero) if hero else 0}
           for tid in save['activated']]
    await s.send(12704, {'list': lst})


@handle(12705)
async def tac_wear(s, d):
    if not s.role:
        return
    base_id, hero_id = int(d.get('base_id', 0)), int(d.get('hero_id', 0))
    pos = max(1, min(TACTICS_MAX_POS, int(d.get('pos', 1))))
    fail = lambda msg: s.send(12705, {'res': 0, 'msg': msg, 'base_id': base_id,
                                      'hero_id': hero_id, 'pos': pos})
    save = _tac_save(s.role)
    if not save['activated'].get(str(base_id)):
        return await fail('尚未激活该战法')
    hero = find_hero(s.role, hero_id)
    if hero is None:
        return await fail('武将不存在')
    if pos > 1 and pos not in save['unlocked'].get(str(hero_id), []):
        return await fail('该位置未解锁')
    for hid, w in save['wear'].items():  # 同一条战法只能穿在一个武将身上
        for p, b in list(w.items()):
            if int(b) == base_id:
                del w[p]
                old = find_hero(s.role, int(hid))
                if old:
                    _sync_hero_tactics(old, w)
    worn = save['wear'].setdefault(str(hero_id), {})
    worn[str(pos)] = base_id
    _sync_hero_tactics(hero, worn)
    s.save_role()
    from systems.hero import _push_update
    await _push_update(s, hero)
    await s.send(12705, {'res': 1, 'msg': '', 'base_id': base_id,
                         'hero_id': hero_id, 'pos': pos})


@handle(12706)
async def tac_swap(s, d):
    """两个武将位置上的战法互换。"""
    if not s.role:
        return
    src_h, src_p = str(int(d.get('src_hero_id', 0))), str(int(d.get('src_pos', 0)))
    tar_h, tar_p = str(int(d.get('tar_hero_id', 0))), str(int(d.get('tar_pos', 0)))
    save = _tac_save(s.role)
    src = save['wear'].setdefault(src_h, {})
    tar = save['wear'].setdefault(tar_h, {})
    if src_p not in src:
        return await s.send(12706, {'res': 0, 'msg': '源位置未穿戴战法'})
    src[src_p], tar[tar_p] = tar.get(tar_p), src[src_p]
    if tar[tar_p] is None:
        del tar[tar_p]
    if src[src_p] is None:
        del src[src_p]
    for hid, w in ((src_h, src), (tar_h, tar)):
        hero = find_hero(s.role, int(hid))
        if hero:
            _sync_hero_tactics(hero, w)
    s.save_role()
    await s.send(12706, {'res': 1, 'msg': ''})


@handle(12707)
async def tac_takeoff(s, d):
    if not s.role:
        return
    hero_id, pos = int(d.get('hero_id', 0)), int(d.get('pos', 0))
    save = _tac_save(s.role)
    worn = save['wear'].get(str(hero_id), {})
    if str(pos) not in worn:
        return await s.send(12707, {'res': 0, 'msg': '该位置未穿戴战法',
                                    'hero_id': hero_id, 'pos': pos})
    del worn[str(pos)]
    hero = find_hero(s.role, hero_id)
    if hero:
        _sync_hero_tactics(hero, worn)
    s.save_role()
    await s.send(12707, {'res': 1, 'msg': '', 'hero_id': hero_id, 'pos': pos})


@handle(12708)
async def tac_book_list(s, d):
    """图鉴: tactics_book 行内无 base_id 字段, 键名即 handbook_id。"""
    if not s.role:
        return
    save = _tac_save(s.role)
    book_list = []
    for key, r in _tac()['tactics_book'].items():
        ids = [int(x) for x in str(r.get('tactics_id_list') or '').split(',')
               if x.strip().isdigit()]
        all_owned = bool(ids) and all(save['activated'].get(str(x)) for x in ids)
        taken = bool(save['book_taken'].get(str(key)))
        book_list.append({
            'base_id': int(r.get('handbook_id') or key),
            'status': 2 if taken else (1 if all_owned else 0),
            'tactics_list': [{'base_id': x} for x in ids],
        })
    await s.send(12708, {'book_list': book_list})


@handle(12709)
async def tac_book_take(s, d):
    if not s.role:
        return
    base_id = int(d.get('base_id', 0))
    fail = lambda msg: s.send(12709, {'res': 0, 'msg': msg, 'base_id': base_id})
    row = _tac()['tactics_book'].get(str(base_id))
    if not row:
        return await fail('图鉴不存在')
    save = _tac_save(s.role)
    if save['book_taken'].get(str(base_id)):
        return await fail('该图鉴奖励已领取')
    ids = [x for x in str(row.get('tactics_id_list') or '').split(',') if x.strip().isdigit()]
    if not all(save['activated'].get(x) for x in ids):
        return await fail('该图鉴的战法尚未集齐')
    save['book_taken'][str(base_id)] = 1  # 奖励是 attr/power 属性, 只记录
    s.save_role()
    await s.send(12709, {'res': 1, 'msg': '', 'base_id': base_id})


@handle(12710)
async def tac_worn_heroes(s, d):
    if not s.role:
        return
    save = _tac_save(s.role)
    await s.send(12710, {'list': [{'hero_id': int(hid)}
                                  for hid, w in save['wear'].items() if w]})


# ============================ 兵法 (211xx) ============================

BFA_MSTEP = 10   # BFaCt.MSTEP
BFA_MLEVEL = 6   # BFaCt.MLEVEL


def _bfa():
    return gd.table('hero_method_data')


def _bfa_save(role):
    return role.setdefault('bfa', {'methods': {}})


def _bfa_row(type_, star, step, level):
    return _bfa()['3'].get(str(100000 * type_ + 1000 * star + 100 * step + level))


def _bfa_active_ids(save):
    """激活链: id1 默认激活; 其余需前一本兵法达到 open_star (sheet2.open_star)。"""
    methods = save['methods']
    out = []
    for key in sorted(_bfa()['2'], key=int):
        info = _bfa()['2'][key]
        mid = int(info.get('id') or key)
        if str(mid) not in methods:
            if not out:  # 第一本 open_star=0 直接激活
                methods[str(mid)] = {'star': 0, 'step': 0, 'level': 0}
            else:
                prev = methods.get(str(out[-1]))
                if not prev or prev['star'] < int(info.get('open_star', 0)):
                    break  # 链式解锁, 前一本没达标后面的都锁着
                methods[str(mid)] = {'star': 0, 'step': 0, 'level': 0}
        out.append(mid)
    return out


@handle(21101)
async def bfa_list(s, d):
    if not s.role:
        return
    save = _bfa_save(s.role)
    ids = _bfa_active_ids(save)
    s.save_role()
    await s.send(21101, {'method_list': [
        {'id': mid, 'star': save['methods'][str(mid)]['star'],
         'step': save['methods'][str(mid)]['step'],
         'level': save['methods'][str(mid)]['level']} for mid in ids]})


@handle(21102)
async def bfa_up(s, d):
    mid = int(d.get('id', 0))
    cur = {'star': 0, 'step': 0, 'level': 0}
    fail = lambda msg: s.send(21102, {'res': 0, 'msg': msg, 'id': mid, **cur})
    if not s.role:
        return
    save = _bfa_save(s.role)
    if mid not in _bfa_active_ids(save):
        return await fail('兵法未激活')
    st = save['methods'][str(mid)]
    cur = dict(st)
    info = _bfa()['2'].get(str(mid))
    if not info:
        return await fail('兵法不存在')
    if st['star'] >= int(info.get('max_star', 5)):
        return await fail('已达最高星级')
    row = _bfa_row(int(info.get('type', 1)), st['star'], st['step'], st['level'])
    if not row:
        return await fail('配置缺失')
    paid = _pay(s.role, row.get('cost'))
    if paid is None:
        return await fail('材料不足')
    # level+1, 满 MLEVEL 进 step, 满 MSTEP 进 star (与客户端 gJjCgDt 的换算一致)
    st['level'] += 1
    if st['level'] > BFA_MLEVEL:
        st['level'] = 0
        st['step'] += 1
        if st['step'] >= BFA_MSTEP:
            st['step'] = 0
            st['star'] += 1
    if not _bfa_row(int(info.get('type', 1)), st['star'], st['step'], st['level']):
        st.update(cur)  # 新状态无配置, 回滚
        return await fail('已达最高等级')
    s.save_role()
    await _push_pay(s, paid)
    await s.send(21102, {'res': 1, 'msg': '', 'id': mid, **st})
    await bfa_list(s, d)  # 升星可能解锁下一本, 全量重推 (客户端 udScmdDic 不新增条目)


# ============================ 神兵·将星录 (208xx) ============================

def _sb():
    return gd.table('hero_soul_book_data')


def _sb_save(role):
    return role.setdefault('sb', {'groups': {}})


def _sb_group_save(save, gid):
    return save['groups'].setdefault(str(gid), {'souls': {}, 'skills': {}, 'collection': []})


def _sb_group_proto(save, gid):
    g = _sb_group_save(save, gid)
    value, attrs = 0, {}
    for sid, star in g['souls'].items():
        row = _sb()['starInfo'].get(str(1000 * int(sid) + int(star)))
        if row:
            value += int(row.get('soul_value', 0))
            _add_attr(attrs, row.get('attr'))
    for kid, step in g['skills'].items():
        row = _sb()['skillInfo'].get(str(1000 * int(kid) + int(step)))
        if row:
            value += int(row.get('soul_value', 0))
            _add_attr(attrs, row.get('attr'))
    return {
        'group_id': gid,
        'soul_book_value': value,
        'attr_list': _attr_list(attrs),
        'soul_list': [{'soul_id': int(sid), 'star': int(star)}
                      for sid, star in sorted(g['souls'].items(), key=lambda kv: int(kv[0]))],
        'skill_list': [{'skill_id': int(kid), 'step': int(step)}
                       for kid, step in sorted(g['skills'].items(), key=lambda kv: int(kv[0]))],
        'collection_list': [{'soul_id': int(x)} for x in g['collection']],
    }


async def _send_sb(s, cmd=20800):
    groups = [_sb_group_proto(_sb_save(s.role), int(gid))
              for gid in sorted(_sb()['groupInfo'], key=int)]
    total = {}
    for g in groups:
        _add_attr(total, {str(a['key']): a['value'] for a in g['attr_list']})
    await s.send(cmd, {'group_list': groups, 'attr_list': _attr_list(total)})


@handle(20800)
async def sb_query(s, d):
    if s.role:
        await _send_sb(s)


def _sb_cb(gid, soul_id):
    return _sb()['cbInfo'].get(str(1000 * gid + soul_id))


@handle(20802)
async def sb_activate(s, d):
    """激活将星: 扣 cbInfo.loss (将星卡), 初始 0 星。"""
    gid, sid = int(d.get('group_id', 0)), int(d.get('soul_id', 0))
    fail = lambda msg: s.send(20802, {'group_id': gid, 'soul_id': sid, 'res': 0, 'msg': msg})
    if not s.role:
        return
    cb = _sb_cb(gid, sid)
    if not cb:
        return await fail('将星不存在')
    g = _sb_group_save(_sb_save(s.role), gid)
    if str(sid) in g['souls']:
        return await fail('将星已激活')
    paid = _pay(s.role, cb.get('loss'))
    if paid is None:
        return await fail('将星碎片不足')
    g['souls'][str(sid)] = 0
    s.save_role()
    await _push_pay(s, paid)
    await s.send(20802, {'group_id': gid, 'soul_id': sid, 'res': 1, 'msg': ''})
    await _send_sb(s, 20801)


@handle(20803)
async def sb_star_up(s, d):
    """将星升星: 再扣一份 cbInfo.loss, star+1 封顶 step_max。"""
    gid, sid = int(d.get('group_id', 0)), int(d.get('soul_id', 0))
    fail = lambda msg: s.send(20803, {'group_id': gid, 'soul_id': sid, 'res': 0, 'msg': msg})
    if not s.role:
        return
    cb = _sb_cb(gid, sid)
    g = _sb_group_save(_sb_save(s.role), gid)
    if not cb or str(sid) not in g['souls']:
        return await fail('将星未激活')
    star = g['souls'][str(sid)]
    if star >= int(cb.get('step_max', 0)):
        return await fail('已达最高星级')
    paid = _pay(s.role, cb.get('loss'))
    if paid is None:
        return await fail('将星碎片不足')
    g['souls'][str(sid)] = star + 1
    s.save_role()
    await _push_pay(s, paid)
    await s.send(20803, {'group_id': gid, 'soul_id': sid, 'res': 1, 'msg': ''})
    await _send_sb(s, 20801)


@handle(20804)
async def sb_skill_up(s, d):
    """技能升阶: 组魂值 >= skillInfo.soul_value, other_need_step 需全局 >=6 个达标技能。"""
    gid, kid = int(d.get('group_id', 0)), int(d.get('skill_id', 0))
    fail = lambda msg: s.send(20804, {'res': 0, 'msg': msg})
    if not s.role:
        return
    info = _sb()['groupInfo'].get(str(gid))
    if not info or str(kid) not in str(info.get('skill_list') or '').split(','):
        return await fail('技能不存在')
    save = _sb_save(s.role)
    g = _sb_group_save(save, gid)
    step = int(g['skills'].get(str(kid), 0)) + 1
    row = _sb()['skillInfo'].get(str(1000 * kid + step))
    if not row:
        return await fail('已达最高阶')
    if _sb_group_proto(save, gid)['soul_book_value'] < int(row.get('soul_value', 0)):
        return await fail('魂值不足')
    need = int(row.get('other_need_step', 0) or 0)
    if need:
        cnt = 0
        for ogid in _sb()['groupInfo']:
            if int(ogid) == 4:
                continue
            for st in _sb_group_save(save, int(ogid))['skills'].values():
                if int(st) >= need:
                    cnt += 1
        if cnt < 6:
            return await fail('进阶条件未达成')
    paid = _pay(s.role, row.get('loss'))
    if paid is None:
        return await fail('将星令不足')
    g['skills'][str(kid)] = step
    s.save_role()
    await _push_pay(s, paid)
    await s.send(20804, {'res': 1, 'msg': ''})
    await _send_sb(s, 20801)


@handle(20805)
async def sb_skill_reset(s, d):
    """技能重置: 返还当前阶的 return, 归零。"""
    gid, kid = int(d.get('group_id', 0)), int(d.get('skill_id', 0))
    if not s.role:
        return
    g = _sb_group_save(_sb_save(s.role), gid)
    step = int(g['skills'].get(str(kid), 0))
    if step <= 0:
        return await s.send(20805, {'res': 0, 'msg': '技能未激活'})
    row = _sb()['skillInfo'].get(str(1000 * kid + step))
    del g['skills'][str(kid)]
    s.save_role()
    if row:
        await _grant(s, row.get('return'))
    await s.send(20805, {'res': 1, 'msg': ''})
    await _send_sb(s, 20801)


@handle(20806)
async def sb_group_reset(s, d):
    """整组重生: 返还所有将星/技能当前档的 return, 清空该组。"""
    gid = int(d.get('group_id', 0))
    if not s.role:
        return
    save = _sb_save(s.role)
    g = _sb_group_save(save, gid)
    if not g['souls'] and not g['skills']:
        return await s.send(20806, {'res': 0, 'msg': '该组尚未培养'})
    for sid, star in g['souls'].items():
        row = _sb()['starInfo'].get(str(1000 * int(sid) + int(star)))
        if row:
            await _grant(s, row.get('return'))
    for kid, step in g['skills'].items():
        row = _sb()['skillInfo'].get(str(1000 * int(kid) + int(step)))
        if row:
            await _grant(s, row.get('return'))
    save['groups'][str(gid)] = {'souls': {}, 'skills': {}, 'collection': g['collection']}
    s.save_role()
    await s.send(20806, {'res': 1, 'msg': ''})
    await _send_sb(s, 20801)


@handle(20807)
async def sb_collect(s, d):
    """心愿单: type 1 加入 / 0 移除。"""
    gid, sid, typ = int(d.get('group_id', 0)), int(d.get('soul_id', 0)), int(d.get('type', 0))
    if not s.role:
        return
    g = _sb_group_save(_sb_save(s.role), gid)
    if typ == 1:
        if sid not in g['collection']:
            g['collection'].append(sid)
    elif sid in g['collection']:
        g['collection'].remove(sid)
    s.save_role()
    await s.send(20807, {'group_id': gid, 'soul_id': sid, 'type': typ, 'res': 1, 'msg': ''})


# ============================ 阁楼星天赋 (128xx) ============================

ATTIC_STAR_CAP = 5   # attic_lev/attic_star/attic_common 都只有 1..5 星


def _attic():
    return gd.table('hero_attic_data')


def _attic_ids():
    return sorted({int(r['attic_id']) for r in _attic()['attic_type'].values()})


def _attic_types(aid):
    return sorted(int(r['type']) for r in _attic()['attic_type'].values()
                  if int(r['attic_id']) == aid)


def _attic_save(role):
    return role.setdefault('attic', {})


def _attic_entry_save(save, aid):
    return save.setdefault(str(aid), {'star': 0, 'progress': {}})


def _attic_max(aid, star, typ):
    """当前星段进度上限: attic_value[1000*阁楼 + 100*星段 + 属性], 星段=star+1 封顶5。"""
    band = min(star + 1, ATTIC_STAR_CAP)
    row = _attic()['attic_value'].get(str(1000 * aid + 100 * band + typ))
    return int(row.get('max', 0)) if row else 0


def _attic_entry_proto(save, aid):
    e = _attic_entry_save(save, aid)
    return {'id': aid, 'star': e['star'],
            'progress_list': [{'type': t, 'val': int(e['progress'].get(str(t), 0)),
                               'max': _attic_max(aid, e['star'], t)}
                              for t in _attic_types(aid)]}


async def _push_attic(s, aid, update_type):
    await s.send(12802, {'hero_attic_list': [_attic_entry_proto(_attic_save(s.role), aid)],
                         'update_type': update_type})


@handle(12801)
async def attic_query(s, d):
    if not s.role:
        return
    save = _attic_save(s.role)
    await s.send(12801, {'is_open': 1,
                         'hero_attic_list': [_attic_entry_proto(save, aid)
                                             for aid in _attic_ids()]})


@handle(12803)
async def attic_train(s, d):
    """培养: 每次扣 attic_lev[100*id+star+1].loss (武牌), 随机一条未满属性 +1, 暴击 +2。"""
    aid, times = int(d.get('id', 0)), max(1, min(1000, int(d.get('times', 1))))
    fail = lambda msg: s.send(12803, {'res': 0, 'msg': msg, 'crit': 0, 'add_list': []})
    if not s.role:
        return
    if aid not in _attic_ids():
        return await fail('阁楼不存在')
    save = _attic_save(s.role)
    e = _attic_entry_save(save, aid)
    if e['star'] >= ATTIC_STAR_CAP:
        return await fail('已达最高星级')
    cost = (_attic()['attic_lev'].get(str(100 * aid + e['star'] + 1)) or {}).get('loss')
    add_list, crit = [], 0
    for _ in range(times):
        types = _attic_types(aid)
        not_full = [t for t in types
                    if int(e['progress'].get(str(t), 0)) < _attic_max(aid, e['star'], t)]
        if not not_full:
            break
        paid = _pay(s.role, cost)
        if paid is None:
            break
        await _push_pay(s, paid)
        t = random.choice(not_full)
        inc = 1
        if random.random() < 0.2 and int(e['progress'].get(str(t), 0)) + 1 < _attic_max(aid, e['star'], t):
            inc, crit = 2, 1
        e['progress'][str(t)] = int(e['progress'].get(str(t), 0)) + inc
        add_list.extend([{'type': t}] * inc)
    if not add_list:
        return await fail('武牌不足' if any(
            int(e['progress'].get(str(t), 0)) < _attic_max(aid, e['star'], t)
            for t in _attic_types(aid)) else '属性已满，请先升星')
    s.save_role()
    await s.send(12803, {'res': 1, 'msg': '', 'crit': crit, 'add_list': add_list})
    await _push_attic(s, aid, 0)


@handle(12804)
async def attic_star_up(s, d):
    """升星: 四条进度全满, 扣 attic_star.loss (武阁令), star+1 进度清零。"""
    aid = int(d.get('id', 0))
    fail = lambda msg: s.send(12804, {'res': 0, 'msg': msg})
    if not s.role:
        return
    save = _attic_save(s.role)
    e = _attic_entry_save(save, aid)
    if aid not in _attic_ids():
        return await fail('阁楼不存在')
    if e['star'] >= ATTIC_STAR_CAP:
        return await fail('已达最高星级')
    for t in _attic_types(aid):
        if int(e['progress'].get(str(t), 0)) < _attic_max(aid, e['star'], t):
            return await fail('属性未满，无法升星')
    row = _attic()['attic_star'].get(str(100 * aid + e['star'] + 1))
    paid = _pay(s.role, (row or {}).get('loss'))
    if paid is None:
        return await fail('武阁令不足')
    e['star'] += 1
    e['progress'] = {}
    s.save_role()
    await _push_pay(s, paid)
    await s.send(12804, {'res': 1, 'msg': ''})
    await _push_attic(s, aid, 1)


# ============================ 兵符秘境 (1115x) ============================

def _rune():
    return gd.table('dungeon_rune_data')


def _rune_cfg(key, default=0):
    row = _rune()['baseCfg'].get(key)
    return int(row.get('val', default)) if row else default


def _sym_save(role):
    save = role.setdefault('symbol', {'cur_id': 0, 'passed': [], 'fight_used': 0,
                                      'buy_used': 0, 'week_score': 0,
                                      'week': '', 'day': '', 'emb': {}})
    week, day = time.strftime('%G-%V'), time.strftime('%Y-%m-%d')
    if save['week'] != week:  # 跨周重置积分与次数
        save['week'], save['week_score'] = week, 0
        save['fight_used'], save['buy_used'] = 0, 0
    if save['day'] != day:  # 跨天重置次数
        save['day'] = day
        save['fight_used'], save['buy_used'] = 0, 0
    if not save['cur_id']:
        save['cur_id'] = min(int(k) for k in _rune()['infoCfg'])
    return save


def _sym_fight_times(save):
    """剩余挑战次数 = 基础次数 - 已用 + 已购次数。"""
    return max(0, _rune_cfg('fight_times', 2) - save['fight_used'] + save['buy_used'])


@handle(11150)
async def symbol_query(s, d):
    if not s.role:
        return
    save = _sym_save(s.role)
    s.save_role()
    await s.send(11150, {
        'week_day': time.localtime().tm_wday + 1,
        'cur_id': save['cur_id'],
        'fight_times': _sym_fight_times(save),
        'buy_times': max(0, _rune_cfg('buy_times', 3) - save['buy_used']),
        'week_score': save['week_score'],
    })


@handle(11151)
async def symbol_fight(s, d):
    """兵符战斗: 战斗引擎未接入, 明确失败 (兜底空包 res=1 会被客户端当成成功)。"""
    await s.send(11151, {'res': 0, 'msg': '兵符战斗暂未开放', 'floor_id': int(d.get('floor_id', 0)),
                         'is_pass': 0, 'cond_num': 0, 'award_rate': 0, 'round': 0,
                         'round_score': 0, 'score': 0, 'award': [], 'is_all_win': 0,
                         'index_list': []})


@handle(11152)
async def symbol_floor(s, d):
    fid = int(d.get('floor_id', 0))
    row = _rune()['infoCfg'].get(str(fid))
    if not row:
        return await s.send(11152, {'res': 0, 'msg': '关卡不存在', 'floor_id': fid,
                                    'floor_name': '', 'hero_base_id': 0, 'desc': '',
                                    'pre_id': 0, 'next_id': 0, 'is_pass': 0,
                                    'award': [], 'enemy_index_list': []})
    ids = sorted(int(k) for k in _rune()['infoCfg'])
    i = ids.index(fid)
    save = _sym_save(s.role)
    await s.send(11152, {'res': 1, 'msg': '', 'floor_id': fid,
                         'floor_name': str(row.get('name', '')),
                         'hero_base_id': 0,
                         'desc': str(row.get('desc', '')),
                         'pre_id': ids[i - 1] if i > 0 else 0,
                         'next_id': ids[i + 1] if i + 1 < len(ids) else 0,
                         'is_pass': 1 if fid in save['passed'] else 0,
                         'award': [], 'enemy_index_list': []})


@handle(11153)
async def symbol_buy(s, d):
    """购买挑战次数: buyCfg 按已购次数取递增元宝价。"""
    if not s.role:
        return
    save = _sym_save(s.role)
    left = max(0, _rune_cfg('buy_times', 3) - save['buy_used'])
    if left <= 0:
        return await s.send(11153, {'res': 0, 'msg': '购买次数已用完',
                                    'fight_times': 0, 'buy_times': 0})
    row = _rune()['buyCfg'].get(str(save['buy_used'] + 1)) or {}
    gold = int(row.get('gold', 0))
    if int(s.role.get('gold', 0)) < gold:
        return await s.send(11153, {'res': 0, 'msg': '元宝不足',
                                    'fight_times': 0, 'buy_times': left})
    s.role['gold'] = int(s.role.get('gold', 0)) - gold
    save['buy_used'] += 1  # 已购次数直接加进剩余挑战次数 (_sym_fight_times)
    s.save_role()
    await push_attrs(s, ['gold'])
    await s.send(11153, {'res': 1, 'msg': '',
                         'fight_times': _sym_fight_times(save),
                         'buy_times': max(0, _rune_cfg('buy_times', 3) - save['buy_used'])})


@handle(11154)
async def symbol_rank(s, d):
    """排行榜: 跨服榜未接入, 回空榜 + 自己的周积分。"""
    save = _sym_save(s.role) if s.role else {'week_score': 0}
    await s.send(11154, {'rank_list': [], 'my_rank': 0, 'my_score': save['week_score']})


@handle(11155)
async def symbol_record(s, d):
    """战报翻页: 战斗数据在客户端本地 (_fightDat), 回显即可。"""
    await s.send(11155, {'res': 1, 'msg': '', 'id': int(d.get('id', 0)),
                         'index': int(d.get('index', 0))})


@handle(11156)
async def symbol_emb_save(s, d):
    """兵符布阵保存 (ComEmbattleCtrl type 46/47/48/49)。"""
    if not s.role:
        return
    save = _sym_save(s.role)
    for entry in d.get('list') or []:
        save['emb'][str(int(entry.get('type', 0)))] = {
            str(int(p.get('pos', 0))): int(p.get('id', 0))
            for p in entry.get('pos_list') or []}
    s.save_role()
    await s.send(11156, {'res': 1, 'msg': ''})


@handle(11157)
async def symbol_emb_load(s, d):
    if not s.role:
        return
    save = _sym_save(s.role)
    await s.send(11157, {'list': [
        {'type': int(t), 'pos_list': [{'pos': int(p), 'id': i} for p, i in sorted(
            pos.items(), key=lambda kv: int(kv[0]))]}
        for t, pos in sorted(save['emb'].items(), key=lambda kv: int(kv[0]))]})


# ============================ 兵符战令 (2092x) ============================

def _order():
    return gd.table('rune_order_data')


def _order_save(role):
    save = role.setdefault('symbol_order', {'term': 0, 'exp': 0, 'is_adv': 0,
                                            'taken': [], 'taken_adv': [], 'end': 0})
    if not save['term']:
        row = _order()['order_days'].get('1') or {}
        save['term'] = int(row.get('term_id', 1))
        save['end'] = int(time.time()) + int(row.get('days', 35)) * 86400
    return save


def _order_awards(save):
    out = []
    for r in sorted(_order()['order_award'].values(), key=lambda r: int(r.get('value', 0))):
        if str(r.get('term_id')) != str(save['term']):
            continue
        val = int(r.get('value', 0))
        out.append({'exp': val,
                    'is_reward': 1 if val in save['taken'] else 0,
                    'is_adv_reward': 1 if val in save['taken_adv'] else 0})
    return out


@handle(20920)
async def symbol_order(s, d):
    if not s.role:
        return
    save = _order_save(s.role)
    s.save_role()
    await s.send(20920, {'id': save['term'], 'end_time': save['end'],
                         'status': 1 if time.time() < save['end'] else 0,
                         'exp': save['exp'], 'is_adv': save['is_adv'],
                         'count_award': _order_awards(save)})


@handle(20922)
async def symbol_order_take(s, d):
    exp = int(d.get('exp', 0))
    fail = lambda msg: s.send(20922, {'res': 0, 'msg': msg, 'exp': exp})
    if not s.role:
        return
    save = _order_save(s.role)
    row = None
    for r in _order()['order_award'].values():
        if str(r.get('term_id')) == str(save['term']) and int(r.get('value', 0)) == exp:
            row = r
            break
    if not row:
        return await fail('奖励不存在')
    if save['exp'] < exp:
        return await fail('历练值不足')
    got = False
    if exp not in save['taken']:
        save['taken'].append(exp)
        await _grant(s, row.get('award'))
        got = True
    if save['is_adv'] and exp not in save['taken_adv'] and row.get('award2'):
        save['taken_adv'].append(exp)
        await _grant(s, row.get('award2'))
        got = True
    if not got:
        return await fail('奖励已领取')
    s.save_role()
    await s.send(20922, {'res': 1, 'msg': '', 'exp': exp})
    await s.send(20921, {'exp_award': _order_awards(save)})
