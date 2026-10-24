# 资源产出玩法第二弹: 游历派遣(302xx) + 赋税征收(307xx) + 寻宝(306xx)
#
# 语义来源 (客户端 main.beautified.js 为准):
#
#   游历派遣 TravelCtrl:
#     S30201 -> R30201 {event_list[{id,base_id,cond_list[{id}],item_list[{base_id,num}],finish_time}],
#                        exe_id_list[{id}], left_ref_times, is_activity_open}
#       exe_id_list 是「正在游历的武将实例 id」(客户端 getHeroList 用它过滤可选武将)。
#       finish_time=0 未派遣; >0 且 <=now 可领取; 客户端按 60*rare.time 做进度条 (time 单位是分钟)。
#     S30202 {id,hero_id_list[{id}]} -> R30202 {res,msg,id,finish_time,hero_id_list}  派遣
#       派遣消耗游历值 travel_value (TravelDispatchUi.updateTravelValue: 显示 travel_value/role.travel;
#       is_activity_open=1 时 9 折。复活服无此活动, 恒 0 全价)。
#       需要武将数 = rare.number, 武将须已拥有且不在其他事件中。
#     S30203 {id} -> R30203 {res,msg,id}  领取 (成功后客户端自拉 S30201; msg=='事件不存在' 时客户端静默)
#     S30204 刷新 -> R30204 {res,msg,event_list[...accept_time],left_ref_times}
#       (客户端成功后也是自拉 S30201, 该包的 event_list 用 accept_time 字段, 内容基本不看)
#       每天 2 次免费 (帮助 Tips: 「每天有2次免费刷新机会」), 之后 刷新券(1000160)x1, 没有则 30 元宝。
#       只重刷未派遣的事件, 进行中的保留。
#     S30205 一键领取 -> R30205 {res,msg,finish_list[{id}]}  收获所有已完成事件
#     事件配置 travel_data: [1]稀有度{rare_id,travel_value,time(分),number,first~fourth_condition,award}
#       [2]事件{base_id,rare_id,event_name} [3]加速档位 [4]条件{condition_id,realm,star,number}
#       ⚠️ 真实表 rare.award 全空 —— 奖励由本服按稀有度合成 (见 _event_rewards), 属复活服自定义。
#       条件串 "{1,100}" / "{6,25};{7,25}" : 第一组必带, 其余按权重概率出现。
#
#   赋税征收 TaxLyCtrl:
#     S30701 -> R30701 {tax_list[{type,left_times}], left_refresh_time}
#       left_refresh_time 是下次刷新绝对时间戳 (客户端 now 倒计时, 到点自拉 S30701)。
#     S30702 {type} -> R30702 {res,msg,type,left_times}  征收
#       tax_data[1]: type1=免费, type2=20元宝, type3=50元宝 (loss 描述符), add_times=每时段次数;
#       hour="0,9,19" 每天 0/9/19 点重置次数 (客户端帮助文案一致)。
#       tax_data[2]: 按 type+等级段给铜钱 award。
#
#   寻宝 XunBCtrl:
#     S30601 -> R30601 {luck_val, advance_luck_val, luck_list[{luck_id}],
#                        treasure_list[{type,item_list[{base_id,is_reward,num,box_index}]}],
#                        left_luck_time, left_advance_time, record_list[{type,name,base_id}]}
#       转盘 8 格 (treasure_data[1].total=8), is_reward 1=可获得 0=已被抽走;
#       left_*_time=下次免费刷新时间戳 (0=现在可免费刷新), 每天 0 点重置转盘。
#     S30602 {type,num_type} -> R30602 {res,msg,type,num_type,item_list[{base_id,box_index}],
#                                        record_list,stop_base_id,luck}  寻宝
#       num_type 1=单抽 2=连抽 (普通15次/高级10次 = treasure_data[1].times),
#       消耗 幸运藏宝图1000100 / 高级藏宝图1000090 (single/multiple 描述符);
#       每抽 +10 幸运值 (上限1000) 且 +10 寻宝积分 explore (treasure_data[1].reward);
#       stop_base_id 实为「最后抽中的 box_index」(客户端 EVT4 用它定位转盘停止格)。
#     S30603 {luck_id} -> R30603 {res,msg,luck_id,luck,luck_list}  领幸运值奖励
#       treasure_data[2] 档位 {id,type,luck_value,award}; 领到最高档(1000)后该类型幸运值清零重新累计。
#     S30604 {type} -> R30604 {res,msg,type,item_list[{base_id,num,box_index}],next_time}  刷新转盘
#       免费刷新已用则扣 refresh_consume (30元宝), next_time 写回 left_*_time。
#       ⚠️ treasure_data[4] 奖池的 repeat_items/no_repeat_items 在 1.01.92 客户端配置里全空,
#          8 格内容为本服自定义 (XUNB_POOLS), 权重沿用 reward_ids 对应行的 weight。
#
# 存档结构 (s.role['idle2']):
#   travel {seq, events:[{id,base_id,rare_id,cond_ids,items,hero_ids,accept_time,finish_time}],
#           finished:[id], ref_day, ref_used}
#   tax    {period, left:{type: 剩余次数}}
#   xunb   {day, luck, adv_luck, claimed:[luck_id], boxes:{type:[{base_id,num,got}]},
#           next_free:{type: ts}, records:[{type,name,base_id}]}
import random
import time

from gamedata import gd
from systems import handle
from systems.bag import (RES_ID_LABEL, RES_ITEM_ID, add_currency_to_role,
                         add_item_to_role)
from systems.hero import ensure_heroes
from systems.social import push_attrs

# ---------------- 游历 ----------------
TRAVEL_MAX_EVENTS = 4        # 同时在列的事件数
TRAVEL_FREE_REFRESH = 2      # 每日免费刷新次数 (客户端帮助文案)
TRAVEL_REFRESH_ITEM = 1000160  # 刷新券 (PropsConst.BASE_ID_REFRESH_GOODS)
TRAVEL_REFRESH_GOLD = 30     # 无刷新券时的元宝价格 (客户端 scmd30201Handler 显示 "30 刷新")
TRAVEL_OPEN_LEV = 12         # TravelConst.TRAVEL_OPEN_LEV

# ---------------- 寻宝 ----------------
XUNB_LUCK_PER_DRAW = 10      # treasure_data[1].reward: explore+10 / 每次寻宝10点幸运值
XUNB_LUCK_MAX = 1000         # 客户端幸运值进度条上限
XUNB_MAX_RECORDS = 20
XUNB_RECORD_COLOR = 4        # 抽出 color>=4 的道具上 record_list 播报

# 转盘 8 格内容 (复活服自定义; 客户端配置奖池为空)。按槽位稀有度从高到低排列,
# 权重取 treasure_data[4] 对应 reward_ids 行的 weight (box1 最稀有)。
XUNB_POOLS = {
    1: [  # 普通寻宝 (幸运藏宝图)
        (100020, 1),    # 5星随机碎片
        (100070, 1),    # 4星随机碎片
        (1000080, 1),   # 百年杜康
        (4, 20000),     # 铜钱 (资源伪道具)
        (1000110, 2),   # 演武令
        (13, 20000),    # 武将经验 (资源伪道具)
        (1000160, 2),   # 刷新券
        (1000050, 20),  # 进阶丹
    ],
    2: [  # 高级寻宝 (高级藏宝图)
        (105010, 1),    # 司马懿碎片
        (205010, 1),    # 赵云碎片
        (100020, 2),    # 5星随机碎片
        (4, 50000),     # 铜钱
        (1000120, 1),   # 招贤令
        (13, 50000),    # 武将经验
        (1000080, 2),   # 百年杜康
        (1000050, 50),  # 进阶丹
    ],
}


def _now():
    return int(time.time())


def _today():
    return time.strftime('%Y-%m-%d', time.localtime())


def _next_midnight(now=None):
    lt = time.localtime(now or _now())
    return int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday + 1,
                            0, 0, 0, 0, 0, -1)))


def _state(role):
    return role.setdefault('idle2', {})


# ============================ 通用发放/消耗 ============================

def _descriptors(raw):
    if not isinstance(raw, dict):
        return []
    return [d for d in raw.values() if isinstance(d, dict) and d.get('label')]


def _reward_entries(raw):
    """gain 描述符 -> [{base_id, num}] (资源 label 折算成伪道具 base_id)。"""
    out = []
    for d in _descriptors(raw):
        if d.get('type') not in (None, 'gain'):
            continue
        num = int(d.get('num') or 0)
        if num <= 0:
            continue
        if d.get('label') == 'item':
            base_id = int(d.get('base_id') or 0)
        else:
            base_id = RES_ITEM_ID.get(d.get('label'), 0)
        if base_id:
            out.append({'base_id': base_id, 'num': num})
    return out


async def _grant_entries(s, entries):
    """按 [{base_id,num}] 发奖励: 资源伪道具进钱包, 其余进背包;
    推 R17001 背包变更 + R17021 获得提示 + R12001 属性。返回变化的货币字段。"""
    items, rewards, fields = [], [], []
    for e in entries:
        base_id, num = int(e['base_id']), int(e['num'])
        if num <= 0:
            continue
        if base_id in RES_ID_LABEL:
            add_currency_to_role(s.role, RES_ID_LABEL[base_id], num)
            fields.append(RES_ID_LABEL[base_id])
        else:
            items.append(add_item_to_role(s.role, base_id, num, 1))
        rewards.append({'base_id': base_id, 'num': num})
    if items:
        await s.send(17001, {'notice': 1, 'storagetype': 2, 'items': [
            {'id': it['id'], 'pos': 0, 'base_id': it['base_id'], 'bind': it['bind'],
             'quantity': it['quantity'], 'lev': it['lev'], 'color': it['color'],
             'exattr': it['exattr']} for it in items]})
    if rewards:
        await s.send(17021, {'notice_type': 2, 'list': rewards})
    fields = [f for f in dict.fromkeys(fields) if f]
    if fields:
        await push_attrs(s, fields)
    return fields


def _item_num(role, base_id):
    """背包里某 base_id 的总数量 (不触发初始道具发放)。"""
    return sum(int(i.get('quantity') or 0)
               for i in (role.get('bag') or {}).get('items') or []
               if i.get('base_id') == base_id)


async def _cost_item(s, base_id, num):
    """扣背包道具并推 R17001/R17002 变更。调用前需确认数量足够。"""
    left, changed = num, []
    items = (s.role.get('bag') or {}).get('items') or []
    for it in sorted(items, key=lambda i: 0 if i.get('bind') == 1 else 1):
        if it.get('base_id') != base_id or left <= 0:
            continue
        take = min(left, int(it['quantity']))
        it['quantity'] -= take
        left -= take
        changed.append(it)
        if it['quantity'] <= 0:
            items.remove(it)
    updated = [it for it in changed if it['quantity'] > 0]
    deleted = [it for it in changed if it['quantity'] <= 0]
    if updated:
        await s.send(17001, {'notice': 1, 'storagetype': 2, 'items': [
            {'id': it['id'], 'pos': 0, 'base_id': it['base_id'], 'bind': it['bind'],
             'quantity': it['quantity'], 'lev': it['lev'], 'color': it['color'],
             'exattr': it['exattr']} for it in updated]})
    if deleted:
        await s.send(17002, {'notice': 1, 'storagetype': 2,
                             'items': [{'id': it['id']} for it in deleted]})


def _loss_cost(raw):
    """loss 描述符 -> {label: num} 汇总 (只处理货币)。"""
    cost = {}
    for d in _descriptors(raw):
        if d.get('type') == 'loss':
            label = d['label']
            cost[label] = cost.get(label, 0) + int(d.get('num') or 0)
    return cost


# ============================ 游历派遣 (302xx) ============================

def _travel(role):
    return _state(role).setdefault('travel', {
        'seq': 1, 'events': [], 'finished': [], 'ref_day': '', 'ref_used': 0,
    })


def _travel_rare():
    return gd.table('travel_data')['1']


def _travel_events_cfg():
    return gd.table('travel_data')['2']


def _roll_event():
    """按稀有度权重随机一个事件 (低稀有度更常见)。"""
    all_ev = list(_travel_events_cfg().values())
    if not all_ev:
        return None
    weight = lambda rare: max(1, 60 - 9 * rare)
    total = sum(weight(int(e.get('rare_id', 1))) for e in all_ev)
    r = random.uniform(0, total)
    for e in all_ev:
        r -= weight(int(e.get('rare_id', 1)))
        if r <= 0:
            return e
    return all_ev[-1]


def _parse_cond_group(raw, always=False):
    """"{1,100}" / "{6,25};{7,25}" -> 命中的 condition_id 列表。
    always=True (first_condition) 全带; 否则按每组权重概率出现。"""
    ids = []
    if not isinstance(raw, str):
        return ids
    for part in raw.split(';'):
        part = part.strip().strip('{}')
        if not part:
            continue
        try:
            cid, prob = (int(x) for x in part.split(',')[:2])
        except ValueError:
            continue
        if always or random.uniform(0, 100) < prob:
            ids.append(cid)
    return ids


def _cond_ids(rare):
    ids = _parse_cond_group(rare.get('first_condition'), always=True)
    for key in ('second_condition', 'third_condition', 'fourth_condition'):
        ids += _parse_cond_group(rare.get(key))
    return list(dict.fromkeys(ids))


def _event_rewards(rare_id):
    """事件奖励 (真实表 rare.award 为空, 复活服按稀有度合成)。"""
    entries = [{'base_id': 4, 'num': 10000 * rare_id},      # 铜钱
               {'base_id': 13, 'num': 5000 * rare_id}]      # 武将经验
    if rare_id >= 3:
        entries.append({'base_id': 1000050, 'num': 5 * rare_id})  # 进阶丹
    if rare_id >= 5:
        entries.append({'base_id': 100070, 'num': 1})       # 4星随机碎片
    return entries


def _new_event(save):
    pick = _roll_event()
    if not pick:
        return None
    rare_id = int(pick.get('rare_id', 1))
    rare = _travel_rare().get(str(rare_id), {})
    ev = {
        'id': save['seq'],
        'base_id': int(pick.get('base_id', 0)),
        'rare_id': rare_id,
        'cond_ids': _cond_ids(rare),
        'items': _event_rewards(rare_id),
        'hero_ids': [],
        'accept_time': 0,
        'finish_time': 0,
    }
    save['seq'] += 1
    return ev


def _ensure_events(save):
    while len(save['events']) < TRAVEL_MAX_EVENTS:
        ev = _new_event(save)
        if not ev:
            break
        save['events'].append(ev)


def _travel_refresh_left(save):
    today = _today()
    if save.get('ref_day') != today:
        save['ref_day'] = today
        save['ref_used'] = 0
    return max(0, TRAVEL_FREE_REFRESH - int(save.get('ref_used') or 0))


def _travel_payload(save):
    busy = set()
    for ev in save['events']:
        if ev['finish_time'] > 0:
            busy.update(ev['hero_ids'])
    return {
        'event_list': [{
            'id': ev['id'], 'base_id': ev['base_id'],
            'cond_list': [{'id': cid} for cid in ev['cond_ids']],
            'item_list': [dict(e) for e in ev['items']],
            'finish_time': ev['finish_time'],
        } for ev in save['events']],
        'exe_id_list': [{'id': hid} for hid in sorted(busy)],
        'left_ref_times': _travel_refresh_left(save),
        'is_activity_open': 0,  # 复活服无游历活动 (开启时客户端仅 9 折展示)
    }


@handle(30201)
async def travel_list(s, d):
    save = _travel(s.role)
    _ensure_events(save)
    s.save_role()
    await s.send(30201, _travel_payload(save))


@handle(30202)
async def travel_dispatch(s, d):
    """派遣武将: 消耗游历值, 按 rare.time(分钟) 倒计时。"""
    eid = int(d.get('id') or 0)
    hero_ids = [int(h.get('id') or 0) for h in d.get('hero_id_list') or []]
    save = _travel(s.role)
    ev = next((e for e in save['events'] if e['id'] == eid), None)
    if not ev:
        return await s.send(30202, {'res': 0, 'msg': '事件不存在', 'id': eid,
                                    'finish_time': 0, 'hero_id_list': []})
    if ev['finish_time'] > 0:
        return await s.send(30202, {'res': 0, 'msg': '该事件已派遣', 'id': eid,
                                    'finish_time': ev['finish_time'],
                                    'hero_id_list': [{'id': h} for h in ev['hero_ids']]})
    rare = _travel_rare().get(str(ev['rare_id']), {})
    number = int(rare.get('number') or 1)
    if len(hero_ids) != number:
        return await s.send(30202, {'res': 0, 'msg': f'需要派遣{number}名武将',
                                    'id': eid, 'finish_time': 0, 'hero_id_list': []})
    owned = {h['id'] for h in ensure_heroes(s.role)}
    busy = set()
    for e in save['events']:
        if e['finish_time'] > 0:
            busy.update(e['hero_ids'])
    for hid in hero_ids:
        if hid not in owned:
            return await s.send(30202, {'res': 0, 'msg': '武将不存在', 'id': eid,
                                        'finish_time': 0, 'hero_id_list': []})
        if hid in busy:
            return await s.send(30202, {'res': 0, 'msg': '该武将正在游历中', 'id': eid,
                                        'finish_time': 0, 'hero_id_list': []})
    cost = int(rare.get('travel_value') or 0)
    if int(s.role.get('travel') or 0) < cost:
        return await s.send(30202, {'res': 0, 'msg': '游历值不足', 'id': eid,
                                    'finish_time': 0, 'hero_id_list': []})
    add_currency_to_role(s.role, 'travel', -cost)
    now = _now()
    ev['hero_ids'] = hero_ids
    ev['accept_time'] = now
    ev['finish_time'] = now + int(rare.get('time') or 120) * 60
    s.save_role()
    await s.send(30202, {'res': 1, 'msg': '', 'id': eid,
                         'finish_time': ev['finish_time'],
                         'hero_id_list': [{'id': h} for h in hero_ids]})
    await push_attrs(s, ['travel'])


async def _travel_claim_one(s, save, ev):
    """结算一个已完成事件: 发奖励, 移出列表并补新事件。返回是否成功。"""
    await _grant_entries(s, ev['items'])
    save['finished'].append(ev['id'])
    save['events'] = [e for e in save['events'] if e['id'] != ev['id']]
    _ensure_events(save)
    return True


@handle(30203)
async def travel_claim(s, d):
    eid = int(d.get('id') or 0)
    save = _travel(s.role)
    ev = next((e for e in save['events'] if e['id'] == eid), None)
    if not ev:
        # 客户端对「事件不存在」静默处理 (on30203 特判)
        return await s.send(30203, {'res': 0, 'msg': '事件不存在', 'id': eid})
    if ev['finish_time'] <= 0:
        return await s.send(30203, {'res': 0, 'msg': '尚未派遣', 'id': eid})
    if _now() < ev['finish_time']:
        return await s.send(30203, {'res': 0, 'msg': '游历尚未完成', 'id': eid})
    await _travel_claim_one(s, save, ev)
    s.save_role()
    await s.send(30203, {'res': 1, 'msg': '', 'id': eid})


@handle(30204)
async def travel_refresh(s, d):
    """刷新事件列表: 每日 2 次免费, 之后 刷新券x1 或 30 元宝。只重刷未派遣事件。"""
    save = _travel(s.role)
    if _travel_refresh_left(save) > 0:
        save['ref_used'] += 1
    elif _item_num(s.role, TRAVEL_REFRESH_ITEM) > 0:
        await _cost_item(s, TRAVEL_REFRESH_ITEM, 1)
    else:
        if int(s.role.get('gold') or 0) < TRAVEL_REFRESH_GOLD:
            return await s.send(30204, {'res': 0, 'msg': '元宝不足',
                                        'event_list': [], 'left_ref_times': 0})
        add_currency_to_role(s.role, 'gold', -TRAVEL_REFRESH_GOLD)
        await push_attrs(s, ['gold'])
    save['events'] = [e for e in save['events'] if e['finish_time'] > 0]
    _ensure_events(save)
    s.save_role()
    payload = _travel_payload(save)
    await s.send(30204, {
        'res': 1, 'msg': '',
        'event_list': [{  # 注意: R30204 的 event_list 用 accept_time 字段
            'id': ev['id'], 'base_id': ev['base_id'],
            'cond_list': [{'id': cid} for cid in ev['cond_ids']],
            'item_list': [dict(e) for e in ev['items']],
            'accept_time': ev['accept_time'],
        } for ev in save['events']],
        'left_ref_times': payload['left_ref_times'],
    })


@handle(30205)
async def travel_claim_all(s, d):
    """一键收获: 领取所有已完成事件, 返回 finish_list。"""
    save = _travel(s.role)
    now = _now()
    done = [e for e in save['events']
            if 0 < e['finish_time'] <= now]
    if not done:
        return await s.send(30205, {'res': 0, 'msg': '没有可领取的游历奖励',
                                    'finish_list': []})
    for ev in done:
        await _travel_claim_one(s, save, ev)
    s.save_role()
    await s.send(30205, {'res': 1, 'msg': '',
                         'finish_list': [{'id': e['id']} for e in done]})


# ============================ 赋税征收 (307xx) ============================

def _tax(role):
    return _state(role).setdefault('tax', {'period': 0, 'left': {}})


def _tax_type_cfgs():
    return gd.table('tax_data')['1']


def _tax_award_row(typ, lev):
    """tax_data[2]: 按 type + 等级段找奖励行 (客户端 TaxLyCtrl.getCfg 同款)。"""
    for r in gd.table('tax_data')['2'].values():
        if (r.get('type') == typ
                and int(r.get('level_lower') or 0) <= lev <= int(r.get('level_upper') or 0)):
            return r
    return None


def _tax_period():
    """按 hour="0,9,19" 计算当前征收周期起点与下次刷新时间戳。"""
    cfg = next(iter(_tax_type_cfgs().values()), {})
    hours = sorted(int(h) for h in str(cfg.get('hour') or '0').split(',') if h.strip())
    now, lt = _now(), time.localtime()
    base = int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)))
    points = [base + d * 86400 + h * 3600 for d in (-1, 0, 1) for h in hours]
    cur = max(p for p in points if p <= now)
    nxt = min(p for p in points if p > now)
    return cur, nxt


def _tax_left(save):
    """周期变更时按 add_times 重置各类剩余次数。"""
    cur, nxt = _tax_period()
    if save.get('period') != cur:
        save['period'] = cur
        save['left'] = {k: int(v.get('add_times') or 0)
                        for k, v in _tax_type_cfgs().items()}
    return save['left'], nxt


@handle(30701)
async def tax_info(s, d):
    save = _tax(s.role)
    left, nxt = _tax_left(save)
    s.save_role()
    await s.send(30701, {
        'tax_list': [{'type': t, 'left_times': int(left.get(str(t), 0))}
                     for t in sorted(int(k) for k in _tax_type_cfgs())],
        'left_refresh_time': nxt,
    })


@handle(30702)
async def tax_levy(s, d):
    """征收: 扣次数发铜钱; type2/3 需元宝 (tax_data[1].loss)。复活服免 VIP 加成。"""
    typ = int(d.get('type') or 0)
    cfg = _tax_type_cfgs().get(str(typ))
    if not cfg:
        return await s.send(30702, {'res': 0, 'msg': '征收类型不存在',
                                    'type': typ, 'left_times': 0})
    save = _tax(s.role)
    left, _ = _tax_left(save)
    if int(left.get(str(typ), 0)) <= 0:
        return await s.send(30702, {'res': 0, 'msg': '今日征收次数已用完',
                                    'type': typ, 'left_times': 0})
    cost = _loss_cost(cfg.get('loss'))
    for label, num in cost.items():
        if int(s.role.get(label) or 0) < num:
            return await s.send(30702, {'res': 0, 'msg': '元宝不足',
                                        'type': typ, 'left_times': int(left[str(typ)])})
    row = _tax_award_row(typ, int(s.role.get('lev') or 0))
    for label, num in cost.items():
        add_currency_to_role(s.role, label, -num)
    left[str(typ)] -= 1
    s.save_role()
    await s.send(30702, {'res': 1, 'msg': '', 'type': typ,
                         'left_times': int(left[str(typ)])})
    if row:
        await _grant_entries(s, _reward_entries(row.get('award')))
    if cost:
        await push_attrs(s, list(cost))


# ============================ 寻宝 (306xx) ============================

def _xunb(role):
    return _state(role).setdefault('xunb', {
        'day': '', 'luck': 0, 'adv_luck': 0, 'claimed': [],
        'boxes': {}, 'next_free': {}, 'records': [],
    })


def _xb_param(typ, lev):
    """treasure_data[1]: 按 type + 等级段取参数行 (客户端 XunBCtrl.getTreCfg 同款)。"""
    for r in gd.table('treasure_data')['1'].values():
        if (r.get('type') == typ
                and int(r.get('level_lower') or 0) <= lev <= int(r.get('level_upper') or 0)):
            return r
    return None


def _xb_luck_cfgs():
    return gd.table('treasure_data')['2']


def _xb_weights(param):
    """转盘 8 格权重: reward_ids 对应 treasure_data[4] 行的 weight。"""
    pool = gd.table('treasure_data')['4']
    ws = []
    for rid in str(param.get('reward_ids') or '').split(','):
        row = pool.get(rid.strip())
        ws.append(int(row.get('weight') or 1) if row else 1)
    return ws


def _xb_gen_boxes(param):
    """生成一轮 8 格转盘 (内容取 XUNB_POOLS[type], 权重由配置表给)。"""
    typ = int(param.get('type') or 1)
    items = XUNB_POOLS.get(typ, XUNB_POOLS[1])
    return [{'base_id': b, 'num': n, 'got': 0} for b, n in items[:8]]


def _xb_daily(save, lev):
    """每天 0 点重置转盘与免费刷新 (客户端帮助: 「每天0点会重置转盘奖励」)。"""
    if save.get('day') != _today():
        save['day'] = _today()
        save['boxes'] = {}
        save['next_free'] = {}
    for typ in (1, 2):
        param = _xb_param(typ, lev)
        if param and not save['boxes'].get(str(typ)):
            save['boxes'][str(typ)] = _xb_gen_boxes(param)
        save['next_free'].setdefault(str(typ), 0)


def _xb_luck_field(typ):
    return 'luck' if typ == 1 else 'adv_luck'


def _xb_box_proto(typ, boxes):
    return {
        'type': typ,
        'item_list': [{
            'base_id': b['base_id'],
            'is_reward': 0 if b['got'] else 1,
            'num': b['num'],
            'box_index': i + 1,
        } for i, b in enumerate(boxes)],
    }


@handle(30601)
async def xunb_info(s, d):
    save = _xunb(s.role)
    _xb_daily(save, int(s.role.get('lev') or 0))
    s.save_role()
    await s.send(30601, {
        'luck_val': int(save['luck']),
        'advance_luck_val': int(save['adv_luck']),
        'luck_list': [{'luck_id': i} for i in save['claimed']],
        'treasure_list': [_xb_box_proto(t, save['boxes'].get(str(t), []))
                          for t in (1, 2)],
        'left_luck_time': int(save['next_free'].get('1', 0)),
        'left_advance_time': int(save['next_free'].get('2', 0)),
        'record_list': [dict(r) for r in save['records']],
    })


@handle(30602)
async def xunb_draw(s, d):
    """寻宝: num_type 1=单抽 2=连抽(普通15/高级10次)。按槽位权重抽取, 允许重复。"""
    typ, num_type = int(d.get('type') or 0), int(d.get('num_type') or 1)
    lev = int(s.role.get('lev') or 0)
    param = _xb_param(typ, lev)
    if not param:
        return await s.send(30602, {'res': 0, 'msg': '寻宝类型不存在', 'type': typ,
                                    'num_type': num_type, 'item_list': [],
                                    'record_list': [], 'stop_base_id': 0, 'luck': 0})
    save = _xunb(s.role)
    _xb_daily(save, lev)
    draws = 1 if num_type == 1 else int(param.get('times') or 1)
    cost_desc = param.get('single') if num_type == 1 else param.get('multiple')
    cost = next(iter(_descriptors(cost_desc)), None)
    cost_id, cost_num = int(cost.get('base_id') or 0), int(cost.get('num') or 0)
    if _item_num(s.role, cost_id) < cost_num:
        return await s.send(30602, {'res': 0, 'msg': '藏宝图不足', 'type': typ,
                                    'num_type': num_type, 'item_list': [],
                                    'record_list': [], 'stop_base_id': 0,
                                    'luck': int(save[_xb_luck_field(typ)])})
    await _cost_item(s, cost_id, cost_num)

    boxes = save['boxes'][str(typ)]
    weights = _xb_weights(param)[:len(boxes)]
    weights += [1] * (len(boxes) - len(weights))
    items_cfg = gd.table('item_data')['get_data']
    name = str(s.role.get('name') or '')
    got, new_records = [], []
    for _ in range(draws):
        idx = random.choices(range(len(boxes)), weights=weights, k=1)[0]
        box = boxes[idx]
        box['got'] = 1
        got.append({'base_id': box['base_id'], 'num': box['num'],
                    'box_index': idx + 1})
        cfg = items_cfg.get(str(box['base_id']))
        if cfg and int(cfg.get('color') or 0) >= XUNB_RECORD_COLOR:
            new_records.append({'type': typ, 'name': name,
                                'base_id': box['base_id']})
    save['records'] = (save['records'] + new_records)[-XUNB_MAX_RECORDS:]

    # 幸运值 + 寻宝积分 (explore): 每次寻宝各 +10
    field = _xb_luck_field(typ)
    save[field] = min(XUNB_LUCK_MAX, int(save[field]) + XUNB_LUCK_PER_DRAW * draws)
    add_currency_to_role(s.role, 'explore', XUNB_LUCK_PER_DRAW * draws)
    s.save_role()
    await s.send(30602, {
        'res': 1, 'msg': '', 'type': typ, 'num_type': num_type,
        'item_list': [{'base_id': g['base_id'], 'box_index': g['box_index']}
                      for g in got],
        'record_list': new_records,
        'stop_base_id': got[-1]['box_index'] if got else 0,
        'luck': int(save[field]),
    })
    await _grant_entries(s, got)


@handle(30603)
async def xunb_luck_award(s, d):
    """领取幸运值档位奖励; 领最高档后该类型幸运值清零重新累计。"""
    luck_id = int(d.get('luck_id') or 0)
    cfg = _xb_luck_cfgs().get(str(luck_id))
    save = _xunb(s.role)
    field = _xb_luck_field(int(cfg.get('type') or 1)) if cfg else 'luck'
    if not cfg:
        return await s.send(30603, {'res': 0, 'msg': '奖励不存在', 'luck_id': luck_id,
                                    'luck': int(save[field]),
                                    'luck_list': [{'luck_id': i} for i in save['claimed']]})
    typ = int(cfg.get('type') or 1)
    if luck_id in save['claimed']:
        return await s.send(30603, {'res': 0, 'msg': '该奖励已领取', 'luck_id': luck_id,
                                    'luck': int(save[field]),
                                    'luck_list': [{'luck_id': i} for i in save['claimed']]})
    if int(save[field]) < int(cfg.get('luck_value') or 0):
        return await s.send(30603, {'res': 0, 'msg': '幸运值不足', 'luck_id': luck_id,
                                    'luck': int(save[field]),
                                    'luck_list': [{'luck_id': i} for i in save['claimed']]})
    save['claimed'].append(luck_id)
    # 领到该类型最高档 (1000): 幸运值清零, 该类型档位重新可领
    type_ids = [int(r['id']) for r in _xb_luck_cfgs().values()
                if int(r.get('type') or 0) == typ]
    max_id = max(type_ids, key=lambda i: int(
        _xb_luck_cfgs()[str(i)].get('luck_value') or 0)) if type_ids else 0
    if luck_id == max_id:
        save[field] = 0
        save['claimed'] = [i for i in save['claimed'] if i not in type_ids]
    s.save_role()
    await s.send(30603, {'res': 1, 'msg': '', 'luck_id': luck_id,
                         'luck': int(save[field]),
                         'luck_list': [{'luck_id': i} for i in save['claimed']]})
    await _grant_entries(s, _reward_entries(cfg.get('award')))


@handle(30604)
async def xunb_refresh(s, d):
    """刷新转盘: 免费刷新 (每日 0 点重置) 或扣 refresh_consume 元宝。"""
    typ = int(d.get('type') or 0)
    lev = int(s.role.get('lev') or 0)
    param = _xb_param(typ, lev)
    save = _xunb(s.role)
    if not param:
        return await s.send(30604, {'res': 0, 'msg': '寻宝类型不存在', 'type': typ,
                                    'item_list': [], 'next_time': 0})
    _xb_daily(save, lev)
    free_at = int(save['next_free'].get(str(typ), 0))
    gold_cost = 0
    if free_at > _now():
        cost = _loss_cost(param.get('refresh_consume'))
        gold_cost = int(cost.get('gold') or 0)
        if int(s.role.get('gold') or 0) < gold_cost:
            return await s.send(30604, {'res': 0, 'msg': '元宝不足', 'type': typ,
                                        'item_list': [], 'next_time': free_at})
        add_currency_to_role(s.role, 'gold', -gold_cost)
    else:
        free_at = _next_midnight()
        save['next_free'][str(typ)] = free_at
    save['boxes'][str(typ)] = _xb_gen_boxes(param)
    s.save_role()
    boxes = save['boxes'][str(typ)]
    await s.send(30604, {
        'res': 1, 'msg': '', 'type': typ,
        'item_list': [{'base_id': b['base_id'], 'num': b['num'],
                       'box_index': i + 1} for i, b in enumerate(boxes)],
        'next_time': free_at,
    })
    if gold_cost:
        await push_attrs(s, ['gold'])
