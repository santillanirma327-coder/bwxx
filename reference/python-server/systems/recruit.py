# 招募系统 (协议段 303xx 将军府 / 304xx 客栈抽将)
#
#   S30401 -> R30401 招募基础信息 {free_war, free_famous, next_war_time, next_famous_time,
#                                  war_item_count, famous_item_count, flag, init_left_times}
#   S30402 {type, times} -> R30402 {res, msg, type, change_list[{base_id}],
#                                   next_war_time, next_famous_time, flag, init_left_times}
#     type (客户端 RecruitConst.ERecruitType): 1=战将招募 2=友情招募 3=名将招募 4=积分招募
#     消耗: 1=十年杜康(1000070) 2=友情点energy(100/1000) 3=百年杜康(1000080)或元宝(220/2000)
#     type1/3 各有 1 次免费抽 (24h 冷却); type3 累计 30 抽未出 5 星则保底必出
#   S30301 {realm_id, times} -> R30301 将军府招贤纳士 (耗招贤令1000120, 按 general_data
#     sheet1 固定奖 20 置换玉+1 玉璧, sheet5 按 tex 权重抽武将碎片; 奖励推 R17021 notice_type=5)
#   S30302 -> R30302 查询置换中的武将 {change_list[{id, base_id}]}  (base_id=置换出的新武将)
#   S30303 {id} -> R30303 开始置换 (耗置换玉1000130: 4星20/5星100, 见 general_data sheet6
#     与客户端 GnrlConst.ZHCS_SGC; 随机同国同星新武将, 暂存待确认)
#   S30304 {id} -> R30304 保存置换 (新武将继承等级/星级/装备: 只换 base_id, 推 R20002)
#   S30305 {id} -> R30305 取消置换 (丢弃暂存)
#
# 卡池: 配置表没有专门的招募卡池表 (recruit/hotel 类表不存在, activity_*_call_data
# 是限时活动池), 按朋友逆向语义用 hero_data.heroBase 全表按星级分档:
#   战将 1~5 星 / 友情 2~5 星 / 名将 3~5 星, 星级权重 STAR_WEIGHT。
# 重复武将: 本作抽到重复武将是独立个体 (升星材料), 客户端/配置表均无「转碎片」规则
#   (hero_change_data 是另一套「武将转化」玩法), 故不做转化。
#
# 存档: role['recruit'] = {war_free_at, famous_free_at, pity}
#       role['gnrl'] = {'swap': {'id', 'new_base_id'} | None}
import random
import time

from gamedata import gd
from systems import handle
from systems.hero import add_hero, find_hero, hero_base, hero_to_proto
from systems.bag import role_bag, add_item_to_role, add_currency_to_role
from systems.social import push_attrs

# 招募消耗道具 (item_data 实名): 战将=十年杜康, 名将=百年杜康, 将军府=招贤令/置换玉
ITEM_WAR_WINE = 1000070
ITEM_FAMOUS_WINE = 1000080
ITEM_ZHAOXIAN = 1000120
ITEM_ZHIHUAN = 1000130
ITEM_JADE = 18          # 玉璧 (group=17 资源伪道具, 对应 role.jade / R12001 key -55)

FREE_CD_SEC = 86400     # 免费抽冷却 24h (配置表无此配置, 参考朋友服务端)
FAMOUS_PITY = 30        # 名将招募 30 抽内必得 5 星 (客户端「必得」图: flag/init_left_times)
FAMOUS_ONCE_GOLD = 220  # RecruitConst.FAMOUS_ONCE_GOLD
FAMOUS_TEN_GOLD = 2000  # RecruitConst.FAMOUS_TEN_GOLD
FRIEND_ONCE = 100       # RecruitConst.FRIEND_ONCE_COUNT (友情点)
FRIEND_TEN = 1000
CALL_SCORE_MAX = 1000   # 客户端 showPointView: call_score>=1000 可积分招募
CALL_SCORE_PER_PULL = 10

T_WAR, T_FRIEND, T_FAMOUS, T_POINT = 1, 2, 3, 4

# 各页签卡池星级下限 (朋友逆向: 战将1~5 / 友情2~5 / 名将3~5)
TAB_MIN_STAR = {T_WAR: 1, T_FRIEND: 2, T_FAMOUS: 3}
# 星级权重: 星越低越常见
STAR_WEIGHT = {1: 500, 2: 300, 3: 140, 4: 50, 5: 10}

# R12001 属性键 (客户端 AttrNameConst): social.push_attrs 只认货币, 这几个自己推
ATTR_KEY_EX = {'energy': -26, 'jade': -55, 'call_score': -57, 'call_score_max': -58}

HERO_FULL_MSG = '武将背包剩余空间不足'  # 客户端按此文案弹扩充/分解提示
DEFAULT_MAX_NUM = 100                   # 同 hero.py


# ---- 存档 ----

def _save(role):
    return role.setdefault('recruit', {'war_free_at': 0, 'famous_free_at': 0, 'pity': 0})


def _gnrl_save(role):
    return role.setdefault('gnrl', {'swap': None})


# ---- 背包工具 (按 base_id 计数/扣减; bag 模块只暴露入包, 扣减在此实现) ----

def _count_item(role, base_id):
    return sum(it['quantity'] for it in role_bag(role)['items']
               if it['base_id'] == base_id)


def _remove_item(role, base_id, num):
    """按 base_id 扣 num 个 (跨堆叠), 返回受影响物品列表 (含扣光的, quantity=0)。"""
    changed, left = [], num
    for it in list(role_bag(role)['items']):
        if left <= 0:
            break
        if it['base_id'] != base_id:
            continue
        take = min(it['quantity'], left)
        it['quantity'] -= take
        left -= take
        if it['quantity'] <= 0:
            role_bag(role)['items'].remove(it)
            it['quantity'] = 0
        changed.append(it)
    return changed


def _item_proto(it):
    return {'id': it['id'], 'pos': 0, 'base_id': it['base_id'], 'bind': it['bind'],
            'quantity': it['quantity'], 'lev': it['lev'], 'color': it['color'],
            'exattr': it['exattr']}


async def _push_bag_changed(s, changed):
    """背包变更推送, 与 bag._push_changed 同格式 (R17001 更新 / R17002 删除)。"""
    updated = [_item_proto(it) for it in changed if it['quantity'] > 0]
    deleted = [{'id': it['id']} for it in changed if it['quantity'] <= 0]
    if updated:
        await s.send(17001, {'notice': 1, 'storagetype': 2, 'items': updated})
    if deleted:
        await s.send(17002, {'notice': 1, 'storagetype': 2, 'items': deleted})


async def _push_attrs_ex(s, fields):
    attrs = [{'key': ATTR_KEY_EX[f], 'val': int(s.role.get(f, 0))}
             for f in fields if f in ATTR_KEY_EX]
    if attrs:
        await s.send(12001, {'attrs': attrs})


# ---- 30401/30402 客栈抽将 ----

def _free_left(save, kind, now):
    """免费抽剩余冷却秒数, 0=可用。"""
    at = save['war_free_at'] if kind == T_WAR else save['famous_free_at']
    return max(0, at + FREE_CD_SEC - now)


def _info_payload(s, now):
    save = _save(s.role)
    war_left = _free_left(save, T_WAR, now)
    famous_left = _free_left(save, T_FAMOUS, now)
    left_times = max(0, FAMOUS_PITY - save['pity'])
    return {
        'free_war': 1 if war_left == 0 else 0,
        'free_famous': 1 if famous_left == 0 else 0,
        'next_war_time': war_left,       # 客户端 ×1000 后本地倒计时, 是剩余秒数
        'next_famous_time': famous_left,
        'war_item_count': _count_item(s.role, ITEM_WAR_WINE),
        'famous_item_count': _count_item(s.role, ITEM_FAMOUS_WINE),
        'flag': 0 if left_times > 0 else 1,  # 0=「必得5星」提示生效中
        'init_left_times': left_times,
    }


def _tail(s, now):
    p = _info_payload(s, now)
    return {'next_war_time': p['next_war_time'], 'next_famous_time': p['next_famous_time'],
            'flag': p['flag'], 'init_left_times': p['init_left_times']}


@handle(30401)
async def recruit_info(s, d):
    if not s.role:
        return
    await s.send(30401, _info_payload(s, int(time.time())))


def _pool(min_star):
    """卡池: heroBase 里非隐藏、星级>=min_star 的武将 [(base_id, star)]。"""
    out = []
    for bid, b in gd.table('hero_data')['heroBase'].items():
        star = int(b.get('star', 1) or 1)
        if b.get('is_hidden') or star < min_star:
            continue
        out.append((int(bid), star))
    return out


def _roll(pool):
    """先按 STAR_WEIGHT 抽星级, 再在该星级内等比抽武将。"""
    by_star = {}
    for bid, star in pool:
        by_star.setdefault(star, []).append(bid)
    total = sum(STAR_WEIGHT.get(star, 10) for star in by_star)
    r = random.uniform(0, total)
    for star, bids in by_star.items():
        r -= STAR_WEIGHT.get(star, 10)
        if r <= 0:
            return random.choice(bids), star
    bid = random.choice(pool)
    return bid[0], bid[1]


def _roll_star(pool, star):
    bids = [bid for bid, st in pool if st == star]
    return (random.choice(bids), star) if bids else None


async def _draw_fail(s, rtype, msg, now):
    await s.send(30402, {'res': 0, 'msg': msg, 'type': rtype, 'change_list': [],
                         **_tail(s, now)})


@handle(30402)
async def recruit_draw(s, d):
    if not s.role:
        return
    now = int(time.time())
    rtype = int(d.get('type', 0))
    times = 10 if int(d.get('times', 1)) == 10 else 1
    if rtype not in (T_WAR, T_FRIEND, T_FAMOUS, T_POINT):
        return await _draw_fail(s, rtype, '参数错误', now)

    role = s.role
    save = _save(role)
    heroes = role.setdefault('heroes', [])
    max_num = int(role.get('hero_max_num', DEFAULT_MAX_NUM))
    if len(heroes) + times > max_num:
        return await _draw_fail(s, rtype, HERO_FULL_MSG, now)

    # ---- 消耗 ----
    used_free = False
    bag_changed, attr_ex = [], []
    if rtype == T_POINT:
        # 积分招募: 1000 积分换随机 5 星 (客户端 showPointView 阈值 1e3)
        if int(role.get('call_score', 0)) < CALL_SCORE_MAX:
            return await _draw_fail(s, rtype, '招募积分不足', now)
        role['call_score'] = int(role.get('call_score', 0)) - CALL_SCORE_MAX
        attr_ex += ['call_score']
    else:
        if rtype in (T_WAR, T_FAMOUS) and times == 1 and _free_left(save, rtype, now) == 0:
            used_free = True  # 单抽优先用免费次数
        elif rtype == T_WAR:
            if _count_item(role, ITEM_WAR_WINE) < times:
                return await _draw_fail(s, rtype, '招募令不够', now)
            bag_changed += _remove_item(role, ITEM_WAR_WINE, times)
        elif rtype == T_FAMOUS:
            if _count_item(role, ITEM_FAMOUS_WINE) >= times:
                bag_changed += _remove_item(role, ITEM_FAMOUS_WINE, times)
            else:
                # 道具不够走元宝 (客户端 confirmGoldRecruit 也是发同一协议)
                gold = FAMOUS_TEN_GOLD if times == 10 else FAMOUS_ONCE_GOLD
                if int(role.get('gold', 0)) < gold:
                    return await _draw_fail(s, rtype, '元宝不足', now)
                role['gold'] = int(role.get('gold', 0)) - gold
                await push_attrs(s, ['gold'])
        else:  # 友情招募: 友情点 (role.energy)
            cost = FRIEND_TEN if times == 10 else FRIEND_ONCE
            if int(role.get('energy', 100)) < cost:
                return await _draw_fail(s, rtype, '友情点不够', now)
            role['energy'] = int(role.get('energy', 100)) - cost
            attr_ex += ['energy']

    # ---- 抽卡 ----
    if rtype == T_POINT:
        pool = [(bid, 5) for bid, st in _pool(5)]
    else:
        pool = _pool(TAB_MIN_STAR[rtype])
    if not pool:
        return await _draw_fail(s, rtype, '卡池为空', now)

    change_list, new_heroes = [], []
    for _ in range(times):
        # 名将保底: 累计 30 抽未出 5 星则本次必出
        pity_hit = rtype == T_FAMOUS and save['pity'] + 1 >= FAMOUS_PITY
        pick = (_roll_star(pool, 5) or _roll(pool)) if pity_hit else _roll(pool)
        bid, star = pick
        if rtype == T_FAMOUS:  # 保底只累计名将招募
            save['pity'] = 0 if star >= 5 else save['pity'] + 1
            role['call_score'] = min(CALL_SCORE_MAX,
                                     int(role.get('call_score', 0)) + CALL_SCORE_PER_PULL)
        hero = add_hero(role, bid, star)
        new_heroes.append(hero)
        change_list.append({'base_id': bid})
    if rtype == T_FAMOUS:
        attr_ex += ['call_score', 'call_score_max']
        role['call_score_max'] = CALL_SCORE_MAX

    if used_free:
        if rtype == T_WAR:
            save['war_free_at'] = now
        else:
            save['famous_free_at'] = now

    s.save_role()
    # 新武将增量推 R20002 (客户端列表刷新全靠它), 背包/属性变更同步
    await s.send(20002, {'flag': 1, 'list': [hero_to_proto(h) for h in new_heroes]})
    if bag_changed:
        await _push_bag_changed(s, bag_changed)
    if attr_ex:
        await _push_attrs_ex(s, attr_ex)
    await s.send(30402, {'res': 1, 'msg': '', 'type': rtype, 'change_list': change_list,
                         **_tail(s, now)})


# ---- 30301-30305 将军府 (GnrlCtrl) ----

def _general_table():
    return gd.table('general_data')


def _parse_descriptors(raw):
    if not isinstance(raw, dict):
        return []
    return [x for x in raw.values() if isinstance(x, dict) and x.get('label')]


@handle(30301)
async def gnrl_summon(s, d):
    """招贤纳士: 选国家(realm 1~4) 耗招贤令召唤, 得武将碎片+置换玉+玉璧。"""
    if not s.role:
        return
    realm_id = int(d.get('realm_id', 0))
    times = int(d.get('times', 1))
    cfg = _general_table().get('1', {}).get(str(realm_id))
    if not cfg or times < 1:
        return await s.send(30301, {'res': 0, 'msg': '参数错误', 'realm_id': realm_id})

    # 消耗: sheet1[realm].loss (招贤令×1) × times
    cost_item, cost_num = 0, 0
    for loss in _parse_descriptors(cfg.get('loss')):
        if loss.get('type') == 'loss' and loss.get('label') == 'item':
            cost_item = int(loss.get('base_id') or 0)
            cost_num = int(loss.get('num') or 0) * times
    if cost_item:
        if _count_item(s.role, cost_item) < cost_num:
            return await s.send(30301, {'res': 0, 'msg': '招贤令不足', 'realm_id': realm_id})
        bag_changed = _remove_item(s.role, cost_item, cost_num)
    else:
        bag_changed = []

    # 固定奖励: sheet1[realm].award (20 置换玉 + 1 玉璧) × times
    rewards = {}
    for gain in _parse_descriptors(cfg.get('award')):
        if gain.get('type') != 'gain':
            continue
        label, num = gain.get('label'), int(gain.get('num') or 0) * times
        if num <= 0:
            continue
        if label == 'item':
            bid = int(gain.get('base_id') or 0)
            if bid == ITEM_JADE:
                # 玉璧是货币 (role.jade), 不占背包; 奖励列表仍按伪道具 18 展示
                add_currency_to_role(s.role, 'jade', num)
            else:
                add_item_to_role(s.role, bid, num, int(gain.get('bind') or 1))
            rewards[bid] = rewards.get(bid, 0) + num
        else:
            add_currency_to_role(s.role, label, num)

    # 随机奖励: sheet5 按 realm 过滤, tex 为权重, 每次召唤抽 1 条
    pool = [r for r in _general_table().get('5', {}).values()
            if int(r.get('realm', 0)) == realm_id]
    for _ in range(times):
        if not pool:
            break
        total = sum(int(r.get('tex', 0) or 0) for r in pool)
        roll = random.uniform(0, total)
        pick = pool[-1]
        for r in pool:
            roll -= int(r.get('tex', 0) or 0)
            if roll <= 0:
                pick = r
                break
        bid, num = int(pick.get('item_id', 0)), int(pick.get('number', 0) or 0)
        if bid and num > 0:
            add_item_to_role(s.role, bid, num)
            rewards[bid] = rewards.get(bid, 0) + num

    s.save_role()
    if bag_changed:
        await _push_bag_changed(s, bag_changed)
    await _push_attrs_ex(s, ['jade'])
    # 客户端 scmd17021: notice_type=5 存为 genRwData, 召唤特效结束后弹奖励
    await s.send(17021, {'notice_type': 5,
                         'list': [{'base_id': k, 'num': v} for k, v in rewards.items()]})
    await s.send(30301, {'res': 1, 'msg': '', 'realm_id': realm_id})


@handle(30302)
async def gnrl_swap_query(s, d):
    """查询置换中的武将 (客户端进置换页时拉取, 恢复「保存/取消」状态)。"""
    swap = _gnrl_save(s.role).get('swap') if s.role else None
    change_list = []
    if swap and find_hero(s.role, swap['id']):
        change_list = [{'id': swap['id'], 'base_id': swap['new_base_id']}]
    else:
        _gnrl_save(s.role)['swap'] = None
    await s.send(30302, {'change_list': change_list})


def _swap_cost(star):
    """置换玉消耗: general_data sheet6 按星级 ('4': 20, '5': 100)。"""
    row = _general_table().get('6', {}).get(str(star))
    for loss in _parse_descriptors((row or {}).get('loss')):
        if loss.get('type') == 'loss' and loss.get('label') == 'item':
            return int(loss.get('base_id') or 0), int(loss.get('num') or 0)
    return ITEM_ZHIHUAN, 0


@handle(30303)
async def gnrl_swap_start(s, d):
    """开始置换: 随机一个同国同星的新武将, 暂存待 30304 保存 / 30305 取消。"""
    if not s.role:
        return
    hid = int(d.get('id', 0))
    hero = find_hero(s.role, hid)
    if hero is None:
        return await s.send(30303, {'res': 0, 'msg': '武将不存在', 'id': hid, 'base_id': 0})
    base = hero_base(hero['base_id']) or {}
    star = int(hero.get('star', 1))
    realm = int(base.get('realm', 0))
    if star not in (4, 5) or not (1 <= realm <= 5):
        return await s.send(30303, {'res': 0, 'msg': '该武将不能置换', 'id': hid, 'base_id': 0})
    if hero.get('lock_status'):
        return await s.send(30303, {'res': 0, 'msg': '武将已锁定', 'id': hid, 'base_id': 0})
    gnrl = _gnrl_save(s.role)
    if gnrl.get('swap'):
        return await s.send(30303, {'res': 0, 'msg': '请先保存或者取消当前置换的武将信息',
                                    'id': hid, 'base_id': 0})

    cands = [int(bid) for bid, b in gd.table('hero_data')['heroBase'].items()
             if not b.get('is_hidden') and int(b.get('realm', 0)) == realm
             and int(b.get('star', 1)) == star and int(bid) != hero['base_id']]
    if not cands:
        return await s.send(30303, {'res': 0, 'msg': '没有可置换的武将', 'id': hid, 'base_id': 0})

    cost_item, cost_num = _swap_cost(star)
    if cost_item and cost_num:
        if _count_item(s.role, cost_item) < cost_num:
            return await s.send(30303, {'res': 0, 'msg': '置换玉不足', 'id': hid, 'base_id': 0})
        bag_changed = _remove_item(s.role, cost_item, cost_num)
    else:
        bag_changed = []

    new_base_id = random.choice(cands)
    gnrl['swap'] = {'id': hid, 'new_base_id': new_base_id}
    s.save_role()
    if bag_changed:
        await _push_bag_changed(s, bag_changed)
    await s.send(30303, {'res': 1, 'msg': '', 'id': hid, 'base_id': new_base_id})


@handle(30304)
async def gnrl_swap_save(s, d):
    """保存置换: 新武将继承原武将等级/星级/装备 (只换 base_id)。"""
    if not s.role:
        return
    hid = int(d.get('id', 0))
    gnrl = _gnrl_save(s.role)
    swap = gnrl.get('swap')
    hero = find_hero(s.role, hid)
    if not swap or swap['id'] != hid or hero is None:
        return await s.send(30304, {'res': 0, 'msg': '没有待保存的置换', 'id': hid})
    hero['base_id'] = swap['new_base_id']
    gnrl['swap'] = None
    s.save_role()
    # 客户端 scmd30304Hdr 用本地数据渲染, 先推 R20002 把新 base_id 同步过去
    await s.send(20002, {'flag': 1, 'list': [hero_to_proto(hero)]})
    await s.send(30304, {'res': 1, 'msg': '', 'id': hid})


@handle(30305)
async def gnrl_swap_cancel(s, d):
    """取消置换: 丢弃暂存的新武将, 原武将不变。"""
    if not s.role:
        return
    hid = int(d.get('id', 0))
    gnrl = _gnrl_save(s.role)
    swap = gnrl.get('swap')
    if not swap or swap['id'] != hid:
        return await s.send(30305, {'res': 0, 'msg': '没有待取消的置换', 'id': hid})
    gnrl['swap'] = None
    s.save_role()
    await s.send(30305, {'res': 1, 'msg': '', 'id': hid})
