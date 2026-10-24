# 限时活动群 (DesenoActivityCtrl 活动框架 + 常驻可玩活动) —— 复活服定位: 经典活动常开
#
# 语义来源 (客户端 main.beautified.js 为准):
#   DesenoActivityCtrl.reqDataBeforeEnter: 进场连发
#     S19011/S19002/S19101/S31501/S20305/S30607/S30611/S19305/S19329
#
#   活动总表 S19002 -> R19002 {activity_list[{activity_id,start_time,end_time,close_time,
#          status,entrance}]}  status: 客户端 ComCt.activityStatus (0=close 1=open 2=end 3=close2)
#          限时活动面板页签: tab1 冲级 = getActivityStatus(2), 其余页签由各自数据协议驱动
#   冲级有礼 S19011 -> R19011 {open,end_time,list[{lev,left,status}]}
#          status: 0=未达成 2=可领取(红点) 1=已领取 (scmd19011Handler/scmd19012Handler)
#          S19012 {lev} 领取 -> R19012 {res,msg,lev}   档位表 op_lev_award_data[1] {lev,num,award}
#   累计登录 S19101 -> R19101 {cycle,days,reward_his[{id}]}
#          档位表 acc_day_charge_data[1] (cycle_start<=cycle<=cycle_end, 按 day 领)
#          S19103 {id} 领取 -> R19103 {res,msg,id}
#   周末登录礼包 S31501 -> R31501 {status,start_time,end_time,
#          gift_list[{id,day,status,item_list[{base_id,num}]}]}
#          day=6/7/1 (周六/周日/周一, WeekendActivityUi 只渲染这三天);
#          status: 0=不可领 1=可领 2=已领 3=过期; S31502 {id} 领取 -> R31502 {res,msg,id}
#   心愿寻宝(点将台) S30607 -> R30607  配置 point_hero_data:
#          [1] 期数(term) {term_id,normal_group,single/multi_gold_loss,single/multi_item_loss}
#          [5] 概率池 {term_id,type,item_id,item_num,prob,is_up}; type1=武将, is_up=1=心愿候选
#          [6] 基础配置 point_hero_daily_num=20 (每日元宝抽上限)
#          官方规则(desc): 每 60 抽必得心愿武将, 抽到心愿武将后保底计数重置
#          S30608 {base_id} 选心愿 -> R30608 {res,msg,base_id}
#          S30609 {times} 抽奖 -> R30609 {res,msg,times,left_free_times,next_free_time,
#                  wish_item_bid,had_times,remain_stage,remain_gold_draw_num,remain_draw_num}
#          S30610 首次红点已读 -> R30610 {first_red_status}
#   决胜马庄(升星冲刺位) S30611 -> R30611  配置 horse_draw_data (同 point_hero 结构)
#          up_list=本期UP(group5 is_up=1); cur_stage=累计抽数, stage_list=5 档累计奖励
#          status: 0=未达成 1=可领 2=已领; S30612 {times} 抽奖 / S30613 {stage} 领阶段奖
#   魔将招募(天工原石框架) S19305 -> R19305  配置 activity_jade_draw_data:
#          [1] 基础(id1=等级125 id2=每日元宝20 id3=免费恢复86400)
#          [2] 活动 {unique_id,normal_group,single/multi_*_loss}
#          [3] 玉石库 {group,lib_id,type,weight,dec}; [6] 概率池 {unique_id,type,item_id,number,prob}
#          复活服: 在玉石库之外追加「魔将」库 (hero_data 里的 魔·张飞/魔·吕布/魔·周瑜),
#          30 抽保底必出魔将; S19306 心愿库列表 / S19307 选心愿 / S19308 {times} 抽奖
#          / S19309 {stage} 领阶段奖 / S19310 红点已读
#   累计消费 S19329 -> R19329 {status,end_time,total,acc_list[{task_id,cost,status,items}]}
#          status: 0=未达成 1=可领 2=已领; S19331 {task_id} 领取 -> R19331
#          本模块内元宝抽奖消耗计入 total, 变动时推 R19330 {total}
#   S20305 -> R20305 分享/召回类活动, 复活服回 is_open=0 空态 (客户端隐藏入口)
#
# 消耗通用规则 (复活服): 单抽优先用每日 1 次免费; 否则扣活动道具 (点将令1000400/
#   马庄令1000410/天工原石1000380); 道具不足走元宝 (配置表 single/multi_gold_loss),
#   元宝抽每日 20 次上限。抽到武将走 add_hero 推 R20002, 道具入包推 R17001/R17002,
#   奖励汇总弹窗推 R17021 notice_type=5 (客户端特效结束后展示)。
#
# 存档结构 (s.role['activity']):
#   up_level [lev]                     冲级已领档位
#   login    {days,last,his:[id]}      累计登录
#   weekend  {date,ids:[gift_id]}      周末礼包 (按日重置)
#   pjsets   {wish,had{bid:n},remain,free_at,gold_date,gold_used,first_red}
#   charger  {total,claimed[stage],free_at,gold_date,gold_used}
#   jade     {wish{lib_id:bid},total,claimed[stage],free_at,gold_date,gold_used,first_red,pity}
#   consume  {total,claimed[task_id]}  累计消费
import random
import time

from gamedata import gd
from systems import handle
from systems.bag import (RES_ID_LABEL, RES_ITEM_ID, add_currency_to_role,
                         add_item_to_role, role_bag)
from systems.hero import add_hero, hero_base, hero_to_proto
from systems.rewards import push_gain_popup
from systems.social import push_attrs

ACT_OPEN_SECONDS = 30 * 86400   # 复活服活动常开: 结束时间 = 现在 + 30 天
OPEN_ACTIVITY_IDS = (2,)        # R19002 常开活动: 2=升级有礼(冲级), 驱动限时活动面板 tab1
FREE_CD = 86400                 # 三个抽奖活动每天 1 次免费单抽
DAILY_GOLD_DRAWS = 20           # 元宝抽每日上限 (point_hero/horse_draw/jade 配置均为 20)
WISH_LIMIT = 99                 # 心愿武将每期获取上限 (复活服放宽)
PJ_GUARANTEE = 60               # 点将台: 60 抽必得心愿武将 (term 配置 desc)
DEMON_LIB_ID = 990001           # 魔将心愿库 id (自建, 不与 activity_jade_draw_data[3] 冲突)
DEMON_LIB_WEIGHT = 500          # 魔将库权重 (玉石库总权重约 9400, 约 5%)
DEMON_PITY = 30                 # 魔将保底: 30 抽必出魔将

# 决胜马庄 / 魔将招募 累计抽数阶段奖 (客户端 UI 固定 5 档图标; 配置表无此表, 复活服自定义)
HORSE_STAGES = [(10, [(1000410, 2)]), (30, [(1000410, 3), (1000050, 100)]),
                (60, [(1000410, 5), (2, 500)]), (100, [(1000410, 8), (4, 200000)]),
                (150, [(1000410, 10), (13, 500000)])]
JADE_STAGES = [(10, [(1000380, 2)]), (30, [(1000380, 3), (1000050, 100)]),
               (60, [(1000380, 5), (2, 500)]), (100, [(1000380, 8), (1000120, 5)]),
               (150, [(1000380, 10), (1000120, 10)])]

# 周末登录礼包 (id, 星期iso, 奖励): 周六/周日/周一, 客户端 WeekendActivityUi 固定这三格
WEEKEND_GIFTS = [(1, 6, [(2, 200), (1000050, 100)]),
                 (2, 7, [(2, 200), (1000080, 2)]),
                 (3, 1, [(4, 500000), (13, 500000)])]

# 累计消费档位 (task_id, 累计元宝, 奖励)
ACC_CONSUME = [(1, 100, [(2, 100)]), (2, 500, [(1000050, 200)]),
               (3, 1000, [(1000080, 5)]), (4, 3000, [(1000120, 10)]),
               (5, 6000, [(2, 1000), (1000400, 5)]),
               (6, 10000, [(2, 2000), (1000380, 10)])]


def _now():
    return int(time.time())


def _today():
    return time.strftime('%Y-%m-%d', time.localtime())


def _act(role):
    return role.setdefault('activity', {})


def _pct(prob):
    """'8.87%' -> 8.87 (百分比权重)。"""
    try:
        return float(str(prob).rstrip('%'))
    except (TypeError, ValueError):
        return 0.0


def _loss_num(row, key):
    """term 配置 single_gold_loss 等 loss 描述符取 num。"""
    raw = row.get(key)
    if isinstance(raw, dict):
        for d in raw.values():
            if isinstance(d, dict) and d.get('type') == 'loss':
                return int(d.get('base_id') or 0), int(d.get('num') or 0)
    return 0, 0


def _descriptors(raw):
    if not isinstance(raw, dict):
        return []
    return [d for d in raw.values() if isinstance(d, dict) and d.get('label')]


def _desc_pairs(raw):
    """gain 描述符 -> [(base_id, num)]; 资源 label 映射到 group17 伪道具 id。"""
    out = []
    for d in _descriptors(raw):
        if d.get('type') != 'gain':
            continue
        num = int(d.get('num') or 0)
        if num <= 0:
            continue
        if d.get('label') == 'item':
            bid = int(d.get('base_id') or 0)
        else:
            bid = RES_ITEM_ID.get(d.get('label'), 0)
        if bid:
            out.append((bid, num))
    return out


def _item_proto(it):
    return {'id': it['id'], 'pos': 0, 'base_id': it['base_id'], 'bind': it['bind'],
            'quantity': it['quantity'], 'lev': it['lev'], 'color': it['color'],
            'exattr': it['exattr']}


def _grant(s, pairs, bag_changed, heroes, attrs, rewards=None):
    """发放 [(base_id,num)]: 资源伪道具进钱包, heroBase 里的 id 发整将, 其余入包。"""
    for bid, num in pairs:
        bid, num = int(bid), int(num)
        if num <= 0:
            continue
        if bid in RES_ID_LABEL:
            label = RES_ID_LABEL[bid]
            add_currency_to_role(s.role, label, num)
            if label not in attrs:
                attrs.append(label)
            if rewards is not None:
                rewards[bid] = rewards.get(bid, 0) + num
        elif hero_base(bid):
            heroes.append(add_hero(s.role, bid, int(hero_base(bid).get('star', 5))))
            if rewards is not None:
                rewards[bid] = 1
        else:
            it = add_item_to_role(s.role, bid, num)
            if it not in bag_changed:
                bag_changed.append(it)
            if rewards is not None:
                rewards[bid] = rewards.get(bid, 0) + num


async def _push_all(s, heroes, bag_changed, attrs, rewards=None):
    """新武将 R20002 / 背包 R17001/R17002 / 货币 R12001 / 奖励汇总 R17021。"""
    if heroes:
        await s.send(20002, {'flag': 1, 'list': [hero_to_proto(h) for h in heroes]})
    if bag_changed:
        updated = [_item_proto(it) for it in bag_changed if it['quantity'] > 0]
        deleted = [{'id': it['id']} for it in bag_changed if it['quantity'] <= 0]
        if updated:
            await s.send(17001, {'notice': 1, 'storagetype': 2, 'items': updated})
        if deleted:
            await s.send(17002, {'notice': 1, 'storagetype': 2, 'items': deleted})
    if attrs:
        await push_attrs(s, attrs)
    if rewards:
        await s.send(17021, {'notice_type': 5,
                             'list': [{'base_id': k, 'num': v}
                                      for k, v in rewards.items()]})


def _count_item(role, base_id):
    return sum(it['quantity'] for it in role_bag(role)['items']
               if it['base_id'] == base_id)


def _remove_item(role, base_id, num, bag_changed):
    left = num
    for it in list(role_bag(role)['items']):
        if it['base_id'] != base_id:
            continue
        take = min(it['quantity'], left)
        it['quantity'] -= take
        left -= take
        if it not in bag_changed:
            bag_changed.append(it)
        if it['quantity'] <= 0:
            role_bag(role)['items'].remove(it)
        if left <= 0:
            break


def _gold_left(save):
    today = _today()
    if save.get('gold_date') != today:
        save['gold_date'] = today
        save['gold_used'] = 0
    return DAILY_GOLD_DRAWS - int(save.get('gold_used') or 0)


def _free_state(save):
    now = _now()
    free_at = int(save.get('free_at') or 0)
    left = 1 if now >= free_at else 0
    return left, (0 if left else free_at)


def _pay_draw(s, save, times, item_bid, gold_cost):
    """抽奖消耗: 免费单抽 > 活动道具 > 元宝(每日上限)。返回 (err, bag_changed, gold_spent)。"""
    if times == 1 and _now() >= int(save.get('free_at') or 0):
        save['free_at'] = _now() + FREE_CD
        return None, [], 0
    if item_bid and _count_item(s.role, item_bid) >= times:
        bag_changed = []
        _remove_item(s.role, item_bid, times, bag_changed)
        return None, bag_changed, 0
    if _gold_left(save) < times:
        return '今日元宝抽奖次数已用完', [], 0
    if int(s.role.get('gold') or 0) < gold_cost:
        return '元宝不足', [], 0
    add_currency_to_role(s.role, 'gold', -gold_cost)
    save['gold_used'] = int(save.get('gold_used') or 0) + times
    return None, [], gold_cost


def _roll_weighted(rows, weight_of):
    total = sum(weight_of(r) for r in rows)
    if total <= 0:
        return None
    roll = random.uniform(0, total)
    for r in rows:
        roll -= weight_of(r)
        if roll <= 0:
            return r
    return rows[-1]


def _stage_list(total, claimed, stages):
    return [{'stage': st,
             'status': 2 if st in claimed else (1 if total >= st else 0),
             'items': [{'base_id': b, 'quantity': n} for b, n in items]}
            for st, items in stages]


def _demon_heroes():
    """hero_data 里的魔阵营武将 (魔·张飞/魔·吕布/魔·周瑜), 公告 §3 魔将招募卡池。"""
    out = []
    for bid, b in gd.table('hero_data')['heroBase'].items():
        if str(b.get('name', '')).startswith('魔·'):
            out.append(int(bid))
    return sorted(out)


def _consume_add(s, gold):
    """累计消费: 元宝抽奖消耗计入, 推 R19330 刷新档位可领状态。"""
    if gold <= 0:
        return
    cs = _act(s.role).setdefault('consume', {'total': 0, 'claimed': []})
    cs['total'] = int(cs.get('total') or 0) + gold
    return cs['total']


# ============================ 19002 活动总表 ============================

@handle(19002)
async def activity_list(s, d):
    now = _now()
    await s.send(19002, {'activity_list': [
        {'activity_id': aid, 'start_time': now - 86400,
         'end_time': now + ACT_OPEN_SECONDS,
         'close_time': now + ACT_OPEN_SECONDS + 86400,
         'status': 1, 'entrance': 0}
        for aid in OPEN_ACTIVITY_IDS]})


# ============================ 19011/19012 冲级有礼 ============================

def _up_rows():
    return sorted(gd.table('op_lev_award_data')['1'].values(),
                  key=lambda r: r.get('lev', 0))


def _up_claimed(role):
    return _act(role).setdefault('up_level', [])


@handle(19011)
async def up_level_info(s, d):
    claimed = set(_up_claimed(s.role))
    lev = int(s.role.get('lev') or 0)
    await s.send(19011, {
        'open': 1, 'end_time': _now() + ACT_OPEN_SECONDS,
        'list': [{'lev': int(r['lev']), 'left': int(r.get('num') or 0),
                  'status': 1 if int(r['lev']) in claimed
                  else (2 if lev >= int(r['lev']) else 0)}
                 for r in _up_rows()]})


@handle(19012)
async def up_level_claim(s, d):
    lev = int(d.get('lev') or 0)
    row = next((r for r in _up_rows() if int(r['lev']) == lev), None)
    if not row:
        return await s.send(19012, {'res': 0, 'msg': '奖励档位不存在', 'lev': lev})
    if lev in _up_claimed(s.role):
        return await s.send(19012, {'res': 0, 'msg': '该档位奖励已领取', 'lev': lev})
    if int(s.role.get('lev') or 0) < lev:
        return await s.send(19012, {'res': 0, 'msg': '等级不足, 未达成', 'lev': lev})
    bag_changed, heroes, attrs = [], [], []
    pairs = _desc_pairs(row.get('award'))
    _grant(s, pairs, bag_changed, heroes, attrs)
    _up_claimed(s.role).append(lev)
    s.save_role()
    await s.send(19012, {'res': 1, 'msg': '', 'lev': lev})
    await _push_all(s, heroes, bag_changed, attrs)
    await push_gain_popup(s, [{'base_id': b, 'num': n} for b, n in pairs])


# ============================ 19101/19103 累计登录 ============================

LOGIN_CYCLE = 1


def _login_rows():
    rows = [r for r in gd.table('acc_day_charge_data')['1'].values()
            if r.get('cycle_start', 0) <= LOGIN_CYCLE <= r.get('cycle_end', 0)]
    return sorted(rows, key=lambda r: r.get('day', 0))


def _login_save(role):
    return _act(role).setdefault('login', {'days': 0, 'last': '', 'his': []})


@handle(19101)
async def acc_login_info(s, d):
    lg = _login_save(s.role)
    today = _today()
    if lg['last'] != today:  # 每日首次查询累计 1 天
        lg['last'] = today
        lg['days'] += 1
        s.save_role()
    await s.send(19101, {'cycle': LOGIN_CYCLE, 'days': lg['days'],
                         'reward_his': [{'id': i} for i in lg['his']]})


@handle(19103)
async def acc_login_claim(s, d):
    rid = int(d.get('id') or 0)
    lg = _login_save(s.role)
    row = next((r for r in _login_rows() if int(r['id']) == rid), None)
    if not row:
        return await s.send(19103, {'res': 0, 'msg': '奖励不存在', 'id': rid})
    if rid in lg['his']:
        return await s.send(19103, {'res': 0, 'msg': '该奖励已领取', 'id': rid})
    if lg['days'] < int(row.get('day') or 0):
        return await s.send(19103, {'res': 0, 'msg': '累计登录天数不足', 'id': rid})
    bag_changed, heroes, attrs = [], [], []
    pairs = _desc_pairs(row.get('award'))
    _grant(s, pairs, bag_changed, heroes, attrs)
    lg['his'].append(rid)
    s.save_role()
    await s.send(19103, {'res': 1, 'msg': '', 'id': rid})
    await _push_all(s, heroes, bag_changed, attrs)
    await push_gain_popup(s, [{'base_id': b, 'num': n} for b, n in pairs])


# ============================ 31501/31502 周末登录礼包 ============================

def _weekend_save(role):
    wk = _act(role).setdefault('weekend', {'date': '', 'ids': []})
    today = _today()
    if wk['date'] != today:  # 跨天重置领取记录
        wk['date'] = today
        wk['ids'] = []
    return wk


def _r31501(role):
    wk = _weekend_save(role)
    iso = time.localtime().tm_wday + 1  # 周一=1 .. 周日=7
    now = _now()
    return {
        'status': 1, 'start_time': now - 3 * 86400, 'end_time': now + 86400,
        'gift_list': [{'id': gid, 'day': day,
                       'status': 2 if gid in wk['ids'] else (1 if iso == day else 0),
                       'item_list': [{'base_id': b, 'num': n} for b, n in items]}
                      for gid, day, items in WEEKEND_GIFTS]}


@handle(31501)
async def weekend_info(s, d):
    await s.send(31501, _r31501(s.role))


@handle(31502)
async def weekend_claim(s, d):
    gid = int(d.get('id') or 0)
    gift = next((g for g in WEEKEND_GIFTS if g[0] == gid), None)
    if not gift:
        return await s.send(31502, {'res': 0, 'msg': '礼包不存在', 'id': gid})
    wk = _weekend_save(s.role)
    if gid in wk['ids']:
        return await s.send(31502, {'res': 0, 'msg': '今日已领取', 'id': gid})
    if time.localtime().tm_wday + 1 != gift[1]:
        return await s.send(31502, {'res': 0, 'msg': '未到领取时间', 'id': gid})
    bag_changed, heroes, attrs = [], [], []
    _grant(s, gift[2], bag_changed, heroes, attrs)
    wk['ids'].append(gid)
    s.save_role()
    await s.send(31502, {'res': 1, 'msg': '', 'id': gid})
    await _push_all(s, heroes, bag_changed, attrs)
    await push_gain_popup(s, [{'base_id': b, 'num': n} for b, n in gift[2]])


# ============================ 30607-30610 心愿寻宝 (点将台) ============================

def _pj_term():
    return max(gd.table('point_hero_data')['1'].values(),
               key=lambda r: r.get('term_id', 0))


def _pj_pool(term_id):
    return [r for r in gd.table('point_hero_data')['5'].values()
            if r.get('term_id') == term_id]


def _pj_wishes(term_id):
    """本期心愿候选武将: 概率池 type=1(武将) 且 is_up=1。"""
    return [(int(r['item_id']), int(r.get('item_num') or 1))
            for r in _pj_pool(term_id)
            if r.get('type') == 1 and r.get('is_up')]


def _pj_save(role):
    return _act(role).setdefault('pjsets', {
        'wish': 0, 'had': {}, 'remain': PJ_GUARANTEE,
        'free_at': 0, 'gold_date': '', 'gold_used': 0, 'first_red': 0})


def _r30607(role):
    save = _pj_save(role)
    term = _pj_term()
    left_free, next_free = _free_state(save)
    return {
        'term_id': term['term_id'], 'end_time': _now() + ACT_OPEN_SECONDS,
        'wish_item_bid': int(save.get('wish') or 0),
        'wish_show_list': [{'base_id': b, 'num': n,
                            'had_times': int(save['had'].get(str(b), 0)),
                            'limit_times': WISH_LIMIT}
                           for b, n in _pj_wishes(term['term_id'])],
        'remain_stage': int(save.get('remain') or PJ_GUARANTEE),
        'left_free_times': left_free, 'next_free_time': next_free,
        'remain_gold_draw_num': _gold_left(save),
        'remain_draw_num': 999,  # 道具抽不限次 (元宝次数走 remain_gold_draw_num)
        'first_red_status': int(save.get('first_red') or 0),
    }


@handle(30607)
async def pjsets_info(s, d):
    await s.send(30607, _r30607(s.role))


@handle(30608)
async def pjsets_wish(s, d):
    base_id = int(d.get('base_id') or 0)
    wishes = [b for b, _ in _pj_wishes(_pj_term()['term_id'])]
    if base_id not in wishes:
        return await s.send(30608, {'res': 0, 'msg': '该武将不在心愿清单', 'base_id': base_id})
    save = _pj_save(s.role)
    save['wish'] = base_id
    save.setdefault('first_red', 0)
    save['first_red'] = 1  # 已进过心愿界面, 红点消除
    s.save_role()
    await s.send(30608, {'res': 1, 'msg': '', 'base_id': base_id})


@handle(30609)
async def pjsets_draw(s, d):
    times = 10 if int(d.get('times') or 1) == 10 else 1
    save = _pj_save(s.role)
    term = _pj_term()
    _, gold_single = _loss_num(term, 'single_gold_loss')
    _, gold_multi = _loss_num(term, 'multi_gold_loss')
    item_bid, _ = _loss_num(term, 'single_item_loss')
    gold_cost = gold_multi if times == 10 else gold_single
    err, bag_changed, gold_spent = _pay_draw(s, save, times, item_bid, gold_cost)
    if err:
        return await s.send(30609, {'res': 0, 'msg': err, 'times': times,
                                    **_draw_tail(save)})

    pool = _pj_pool(term['term_id'])
    wish = int(save.get('wish') or 0)
    wish_valid = wish and int(save['had'].get(str(wish), 0)) < WISH_LIMIT
    wish_bids = [b for b, _ in _pj_wishes(term['term_id'])]
    heroes, rewards = [], {}
    for _ in range(times):
        save['remain'] = int(save.get('remain') or PJ_GUARANTEE) - 1
        row = _roll_weighted(pool, lambda r: _pct(r.get('prob')))
        hero_hit = (row and row.get('type') == 1) or save['remain'] <= 0
        if hero_hit and (wish_valid or wish_bids):
            # 抽到武将必是心愿武将 (官方 desc); 无心愿则随机 UP 武将
            bid = wish if wish_valid else random.choice(wish_bids)
            if bid == wish:
                save['had'][str(wish)] = int(save['had'].get(str(wish), 0)) + 1
            _grant(s, [(bid, 1)], bag_changed, heroes, [], rewards)
            save['remain'] = PJ_GUARANTEE  # 获得心愿武将, 保底重置
        elif row:
            _grant(s, [(int(row['item_id']), int(row.get('item_num') or 1))],
                   bag_changed, heroes, [], rewards)

    s.save_role()
    consume_total = _consume_add(s, gold_spent)
    attrs = ['gold'] if gold_spent else []
    await _push_all(s, heroes, bag_changed, attrs, rewards)
    if consume_total:
        await s.send(19330, {'total': consume_total})
    await s.send(30609, {'res': 1, 'msg': '', 'times': times, **_draw_tail(save)})


def _draw_tail(save):
    left_free, next_free = _free_state(save)
    return {'left_free_times': left_free, 'next_free_time': next_free,
            'wish_item_bid': int(save.get('wish') or 0),
            'had_times': int(save['had'].get(str(save.get('wish') or 0), 0)),
            'remain_stage': int(save.get('remain') or PJ_GUARANTEE),
            'remain_gold_draw_num': _gold_left(save),
            'remain_draw_num': 999}


@handle(30610)
async def pjsets_red_read(s, d):
    save = _pj_save(s.role)
    save['first_red'] = 1
    s.save_role()
    await s.send(30610, {'first_red_status': 1})


# ============================ 30611-30613 决胜马庄 (升星冲刺) ============================

def _horse_term():
    return max(gd.table('horse_draw_data')['1'].values(),
               key=lambda r: r.get('term_id', 0))


def _horse_pool(term_id):
    return [r for r in gd.table('horse_draw_data')['5'].values()
            if r.get('term_id') == term_id]


def _charger_save(role):
    return _act(role).setdefault('charger', {
        'total': 0, 'claimed': [], 'free_at': 0, 'gold_date': '', 'gold_used': 0})


def _charger_payload(role):
    save = _charger_save(role)
    return {'cur_stage': int(save.get('total') or 0),
            'stage_list': _stage_list(save['total'], save['claimed'], HORSE_STAGES)}


@handle(30611)
async def charger_info(s, d):
    save = _charger_save(s.role)
    term = _horse_term()
    left_free, next_free = _free_state(save)
    ups = [r for r in _horse_pool(term['term_id']) if r.get('is_up')]
    await s.send(30611, {
        'status': 1, 'term_id': term['term_id'],
        'end_time': _now() + ACT_OPEN_SECONDS,
        'up_list': [{'up_item_bid': int(r['item_id'])} for r in ups],
        'max_show_stage': HORSE_STAGES[-1][0],
        'left_free_times': left_free, 'next_free_time': next_free,
        'remain_draw_num': _gold_left(save),
        **_charger_payload(s.role)})


@handle(30612)
async def charger_draw(s, d):
    times = 10 if int(d.get('times') or 1) == 10 else 1
    save = _charger_save(s.role)
    term = _horse_term()
    _, gold_single = _loss_num(term, 'single_gold_loss')
    _, gold_multi = _loss_num(term, 'multi_gold_loss')
    item_bid, _ = _loss_num(term, 'single_item_loss')
    err, bag_changed, gold_spent = _pay_draw(
        s, save, times, item_bid, gold_multi if times == 10 else gold_single)
    left_free, next_free = _free_state(save)
    tail = {'times': times, 'left_free_times': left_free,
            'next_free_time': next_free, 'remain_draw_num': _gold_left(save)}
    if err:
        return await s.send(30612, {'res': 0, 'msg': err, 'cur_stage': save['total'],
                                    'stage_list': _stage_list(
                                        save['total'], save['claimed'], HORSE_STAGES),
                                    **tail})

    pool = _horse_pool(term['term_id'])
    heroes, rewards = [], {}
    for _ in range(times):
        row = _roll_weighted(pool, lambda r: _pct(r.get('prob')))
        if row:
            _grant(s, [(int(row['item_id']), int(row.get('item_num') or 1))],
                   bag_changed, heroes, [], rewards)
    save['total'] = int(save.get('total') or 0) + times
    s.save_role()
    consume_total = _consume_add(s, gold_spent)
    attrs = ['gold'] if gold_spent else []
    await _push_all(s, heroes, bag_changed, attrs, rewards)
    if consume_total:
        await s.send(19330, {'total': consume_total})
    await s.send(30612, {'res': 1, 'msg': '', **_charger_payload(s.role), **tail})


@handle(30613)
async def charger_stage_claim(s, d):
    stage = int(d.get('stage') or 0)
    save = _charger_save(s.role)
    stg = next((x for x in HORSE_STAGES if x[0] == stage), None)
    payload = _charger_payload(s.role)
    if not stg:
        return await s.send(30613, {'res': 0, 'msg': '阶段不存在', **payload})
    if stage in save['claimed']:
        return await s.send(30613, {'res': 0, 'msg': '该阶段奖励已领取', **payload})
    if save['total'] < stage:
        return await s.send(30613, {'res': 0, 'msg': '抽奖次数不足', **payload})
    bag_changed, heroes, attrs = [], [], []
    _grant(s, stg[1], bag_changed, heroes, attrs)
    save['claimed'].append(stage)
    s.save_role()
    await s.send(30613, {'res': 1, 'msg': '', **_charger_payload(s.role)})
    await _push_all(s, heroes, bag_changed, attrs)
    await push_gain_popup(s, [{'base_id': b, 'num': n} for b, n in stg[1]])


# ============================ 19305-19310 魔将招募 (天工原石框架) ============================

def _jade_cfg():
    return max(gd.table('activity_jade_draw_data')['2'].values(),
               key=lambda r: r.get('id', 0))


def _jade_libs(group):
    """玉石心愿库: [3] 表 {lib_id, type, weight, dec}。"""
    return [r for r in gd.table('activity_jade_draw_data')['3'].values()
            if r.get('group') == group]


def _jade_pool(uid):
    return [r for r in gd.table('activity_jade_draw_data')['6'].values()
            if r.get('unique_id') == uid]


def _jade_save(role):
    return _act(role).setdefault('jade', {
        'wish': {}, 'total': 0, 'claimed': [], 'free_at': 0,
        'gold_date': '', 'gold_used': 0, 'first_red': 0, 'pity': 0})


def _jade_stage_payload(role):
    save = _jade_save(role)
    return {'cur_stage': int(save.get('total') or 0),
            'stage_list': _stage_list(save['total'], save['claimed'], JADE_STAGES)}


@handle(19305)
async def demon_recruit_info(s, d):
    save = _jade_save(s.role)
    cfg = _jade_cfg()
    left_free, next_free = _free_state(save)
    now = _now()
    await s.send(19305, {
        'status': 1, 'unique_id': cfg['unique_id'],
        'start_time': now - 86400, 'end_time': now + ACT_OPEN_SECONDS,
        'max_show_stage': JADE_STAGES[-1][0],
        'left_free_times': left_free, 'next_free_time': next_free,
        'remain_draw_num': _gold_left(save),
        'first_red_status': int(save.get('first_red') or 0),
        **_jade_stage_payload(s.role)})


@handle(19306)
async def demon_wish_list(s, d):
    save = _jade_save(s.role)
    cfg = _jade_cfg()
    pool = _jade_pool(cfg['unique_id'])
    wish = save.get('wish') or {}
    libs = []
    for lib in _jade_libs(cfg['normal_group']):
        items = [{'base_id': int(r['item_id']),
                  'is_wish': 1 if int(wish.get(str(lib['lib_id']), 0)) == int(r['item_id']) else 0}
                 for r in pool if r.get('type') == lib['type']]
        libs.append({'lib_id': int(lib['lib_id']),
                     'lib_name': str(lib.get('dec') or ''), 'items': items})
    libs.append({'lib_id': DEMON_LIB_ID, 'lib_name': '魔将',
                 'items': [{'base_id': b,
                            'is_wish': 1 if int(wish.get(str(DEMON_LIB_ID), 0)) == b else 0}
                           for b in _demon_heroes()]})
    await s.send(19306, {'wish_show_list': libs})


@handle(19307)
async def demon_wish_set(s, d):
    save = _jade_save(s.role)
    wish = save.setdefault('wish', {})
    valid = {str(DEMON_LIB_ID): _demon_heroes()}
    cfg = _jade_cfg()
    pool = _jade_pool(cfg['unique_id'])
    for lib in _jade_libs(cfg['normal_group']):
        valid[str(lib['lib_id'])] = [int(r['item_id']) for r in pool
                                     if r.get('type') == lib['type']]
    for entry in d.get('wish_show_list') or []:
        lib_id = str(int(entry.get('lib_id') or 0))
        bid = int(entry.get('base_id') or 0)
        if bid and bid in valid.get(lib_id, []):
            wish[lib_id] = bid
    save['first_red'] = 1
    s.save_role()
    await s.send(19307, {'res': 1, 'msg': ''})


@handle(19308)
async def demon_recruit_draw(s, d):
    times = 10 if int(d.get('times') or 1) == 10 else 1
    save = _jade_save(s.role)
    cfg = _jade_cfg()
    _, gold_single = _loss_num(cfg, 'single_gold_loss')
    _, gold_multi = _loss_num(cfg, 'multi_gold_loss')
    item_bid, _ = _loss_num(cfg, 'single_item_loss')
    err, bag_changed, gold_spent = _pay_draw(
        s, save, times, item_bid, gold_multi if times == 10 else gold_single)
    if err:
        return await s.send(19308, {'res': 0, 'msg': err, 'times': times,
                                    'item_list': [], **_jade_draw_tail(save)})

    libs = _jade_libs(cfg['normal_group'])
    pool = _jade_pool(cfg['unique_id'])
    demons = _demon_heroes()
    wish = save.get('wish') or {}
    heroes, rewards, item_list = [], {}, []
    for _ in range(times):
        # 魔将保底: 累计 30 抽未出魔将则本次必出
        save['pity'] = int(save.get('pity') or 0) + 1
        force_demon = save['pity'] >= DEMON_PITY and demons
        if force_demon:
            lib_row = None
        else:
            rows = libs + [{'lib_id': DEMON_LIB_ID, 'weight': DEMON_LIB_WEIGHT}]
            lib_row = _roll_weighted(rows, lambda r: float(r.get('weight') or 0))
        if demons and (force_demon or
                       (lib_row and lib_row.get('lib_id') == DEMON_LIB_ID)):
            save['pity'] = 0
            bid = int(wish.get(str(DEMON_LIB_ID), 0)) or random.choice(demons)
            _grant(s, [(bid, 1)], bag_changed, heroes, [], rewards)
            item_list.append({'base_id': bid})
        elif lib_row:
            cands = [r for r in pool if r.get('type') == lib_row.get('type')]
            wished = int(wish.get(str(lib_row['lib_id']), 0))
            row = next((r for r in cands if int(r['item_id']) == wished), None)
            if not row:
                row = _roll_weighted(cands, lambda r: _pct(r.get('prob')))
            if row:
                bid = int(row['item_id'])
                _grant(s, [(bid, int(row.get('number') or 1))],
                       bag_changed, heroes, [], rewards)
                item_list.append({'base_id': bid})

    save['total'] = int(save.get('total') or 0) + times
    s.save_role()
    consume_total = _consume_add(s, gold_spent)
    attrs = ['gold'] if gold_spent else []
    await _push_all(s, heroes, bag_changed, attrs, rewards)
    if consume_total:
        await s.send(19330, {'total': consume_total})
    await s.send(19308, {'res': 1, 'msg': '', 'times': times,
                         'item_list': item_list, **_jade_draw_tail(save)})


def _jade_draw_tail(save):
    left_free, next_free = _free_state(save)
    return {'left_free_times': left_free, 'next_free_time': next_free,
            'remain_draw_num': _gold_left(save), **_jade_stage_payload_from(save)}


def _jade_stage_payload_from(save):
    return {'cur_stage': int(save.get('total') or 0),
            'stage_list': _stage_list(save['total'], save['claimed'], JADE_STAGES)}


@handle(19309)
async def demon_stage_claim(s, d):
    stage = int(d.get('stage') or 0)
    save = _jade_save(s.role)
    stg = next((x for x in JADE_STAGES if x[0] == stage), None)
    payload = _jade_stage_payload_from(save)
    if not stg:
        return await s.send(19309, {'res': 0, 'msg': '阶段不存在', **payload})
    if stage in save['claimed']:
        return await s.send(19309, {'res': 0, 'msg': '该阶段奖励已领取', **payload})
    if save['total'] < stage:
        return await s.send(19309, {'res': 0, 'msg': '抽奖次数不足', **payload})
    bag_changed, heroes, attrs = [], [], []
    _grant(s, stg[1], bag_changed, heroes, attrs)
    save['claimed'].append(stage)
    s.save_role()
    await s.send(19309, {'res': 1, 'msg': '', **_jade_stage_payload_from(save)})
    await _push_all(s, heroes, bag_changed, attrs)
    await push_gain_popup(s, [{'base_id': b, 'num': n} for b, n in stg[1]])


@handle(19310)
async def demon_red_read(s, d):
    save = _jade_save(s.role)
    save['first_red'] = 1
    s.save_role()
    await s.send(19310, {'first_red_status': 1})


# ============================ 19329/19331 累计消费 ============================

def _consume_save(role):
    return _act(role).setdefault('consume', {'total': 0, 'claimed': []})


def _r19329(role):
    cs = _consume_save(role)
    total = int(cs.get('total') or 0)
    return {
        'status': 1, 'end_time': _now() + ACT_OPEN_SECONDS, 'total': total,
        'acc_list': [{'task_id': tid, 'cost': cost,
                      'status': 2 if tid in cs['claimed']
                      else (1 if total >= cost else 0),
                      'items': [{'base_id': b, 'quantity': n} for b, n in items]}
                     for tid, cost, items in ACC_CONSUME]}


@handle(19329)
async def consume_info(s, d):
    await s.send(19329, _r19329(s.role))


@handle(19331)
async def consume_claim(s, d):
    task_id = int(d.get('task_id') or 0)
    cs = _consume_save(s.role)
    row = next((r for r in ACC_CONSUME if r[0] == task_id), None)
    if not row:
        return await s.send(19331, {'res': 0, 'msg': '任务不存在', 'task_id': task_id})
    if task_id in cs['claimed']:
        return await s.send(19331, {'res': 0, 'msg': '该奖励已领取', 'task_id': task_id})
    if int(cs.get('total') or 0) < row[1]:
        return await s.send(19331, {'res': 0, 'msg': '累计消费不足', 'task_id': task_id})
    bag_changed, heroes, attrs = [], [], []
    _grant(s, row[2], bag_changed, heroes, attrs)
    cs['claimed'].append(task_id)
    s.save_role()
    await s.send(19331, {'res': 1, 'msg': '', 'task_id': task_id})
    await _push_all(s, heroes, bag_changed, attrs)
    await push_gain_popup(s, [{'base_id': b, 'num': n} for b, n in row[2]])


# ============================ 20305 分享/召回 (复活服空态) ============================

@handle(20305)
async def xs_fsn_info(s, d):
    """无回放录像/充值商品可发, is_open=0 客户端隐藏入口 (delAcivityBtn)。"""
    await s.send(20305, {'is_open': 0, 'is_charge': 0, 'end_time': 0,
                         'record_id': 0, 'charge_id': 0, 'item_list': []})
