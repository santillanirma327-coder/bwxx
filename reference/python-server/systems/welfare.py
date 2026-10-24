# 福利系统 (协议段 301xx / 310xx) —— 复活服定位: 福利全部可领, 不需要真充值
#
# 语义来源 (客户端 main.beautified.js 为准):
#   WelfareCtrl.reqDataBeforeEnter: 进场连发 S30101/S30105/S30108/S30112/S30116|S30118/S31001/S31006(1)
#   CGCtrl.reqDataBeforeEnter     : 进场发 S30110
#
#   签到   S30101 -> R30101 签到信息 (acc_* 驱动每日签到格子, cont_* 驱动 3/7 天宝箱)
#          S30102 每日签到领取 -> R30102 {res,msg}   (SignInItemUi: day==acc_days+1 时可点)
#          S30103 连签宝箱领取 -> R30103 {res,msg}   (SignInUi: cont_days==3/7 且 is_cont_award==0)
#          S30104 充值加签     -> R30104 {res,msg}   (需当日充值, 复活服无充值, 恒拒绝)
#   月卡   S30105 -> R30105 {card_list}  复活服视为已激活 (buy_times>0, expire=未来)
#          S30107 {card_id} 每日领取 -> R30107 {res,msg,card_id}
#   周/月礼包 S30108 -> R30108  (gift_type 100=每日 101=每周 102=每月 104=进阶, 购买走充值线)
#          S30115 每日免费礼包领取 -> R30115 {res,msg}  (is_reward 标记, 每日一次)
#   成长基金 S30112 -> R30112 {grade, fund_list}  复活服视为已购买
#          S30114 {fund_id} 领取 -> R30114 {res,msg,fund_id,reward_all}
#          (全部领完 reward_all=1 且自动进入下一档, 客户端会重拉 S30112)
#   成长礼包(旧) S30116 -> R30116 {gift_list,is_test,end_time}
#          S30117 {gift_id} 领取 (客户端只对 gift_id==0 的免费礼包发此协议)
#   成长礼包(新) S30118 -> R30118 {gift_list}  (grow_gift_data, 元宝购买)
#          S30119 {gift_id} 购买: 扣 present_price 元宝, 免累计充值门槛
#   特权   S31001 -> R31001 {privilege_list[{gift_id,expire_date}]}
#          S31002 {gift_id} 购买特权 -> R31002 (privilege_data: loss 扣元宝, day 天期限, day=0 永久)
#   分享   S31006 {type} -> R31006 {type,res,msg,status}
#          type 1=查询 2=完成分享上报 3=领取分享奖励; status 0=未分享 1=可领取 2=已领取
#   在线奖励 S30110 -> R30110 {ol_gift_id,online_time,login_time,reward_id_list}
#          S30111 {ol_gift_id} 领取 -> R30111 {res,msg,ol_gift_id}
#          (客户端按 累计ol_time <= now-login_time+online_time 判断可领, 按档位顺序领取)
#
# 存档结构 (s.role['welfare']):
#   sign      {last, cont_cycle, cont_days, is_cont_award, acc_cycle, acc_days}
#   month_card {card_id: {expire, buy_times, last}}
#   day_free  'YYYY-MM-DD' 每日免费礼包领取日
#   fund      {grade, claimed:[fund_id]}
#   grow_old  {gift_id: times}   成长礼包(旧, welfare_data gift_type 103)
#   grow_new  {gift_id: times}   成长礼包(新, grow_gift_data)
#   privilege {gift_id: expire_ts}
#   share     {status}
#   ol        {login_time, claimed:[ol_gift_id]}
import time

from gamedata import gd
from systems import handle
from systems.bag import RES_ID_LABEL, add_currency_to_role, add_item_to_role
from systems.goldprice import REVIVAL_PRICES, deduct_gold, legacy_gold, rmb_to_gold
from systems.rewards import gain_icons, push_gain_popup
from systems.social import push_attrs

MONTH_CARD_DAYS = 30          # 月卡激活时长
PERMANENT = 2147483647        # int32 上限 (2038), 永久特权的 expire_date
GROW_OLD_END = 30 * 86400     # 成长礼包(旧) end_time 偏移
SHARE_AWARD = {'label': 'gold', 'num': 100}   # 分享奖励 (客户端无配置表可读, 自定义)


def _now():
    return int(time.time())


def _today():
    return time.strftime('%Y-%m-%d', time.localtime())


def _welfare(role):
    return role.setdefault('welfare', {})


def _sign(role):
    w = _welfare(role)
    return w.setdefault('sign', {
        'last': '', 'cont_cycle': 1, 'cont_days': 0, 'is_cont_award': 0,
        'acc_cycle': 1, 'acc_days': 0,
    })


def _cfg():
    return gd.table('welfare_data')


def _sign_rows(sign_type, cycle):
    """welfare_data[1]: 按 sign_type + 周期区间过滤, 按 day 排序。"""
    rows = [r for r in _cfg()['1'].values()
            if r.get('sign_type') == sign_type
            and r.get('cycle_start', 0) <= cycle <= r.get('cycle_end', 0)]
    return sorted(rows, key=lambda r: r.get('day', 0))


def _descriptors(raw):
    """奖励描述符 {"<序号>": {type,label,base_id?,bind?,num?}} -> list[dict]。"""
    if not isinstance(raw, dict):
        return []
    return [d for d in raw.values() if isinstance(d, dict) and d.get('label')]


def _grant(s, raw):
    """发放 gain 描述符奖励。返回变化的货币字段列表 (供 push_attrs)。"""
    changed = []
    for d in _descriptors(raw):
        if d.get('type') != 'gain':
            continue
        label, num = d.get('label'), int(d.get('num') or 0)
        if num <= 0:
            continue
        if label == 'item':
            base_id = int(d.get('base_id') or 0)
            if base_id in RES_ID_LABEL:
                # group 17 资源伪道具 (元宝/铜钱/武将经验...): 直接进钱包
                add_currency_to_role(s.role, RES_ID_LABEL[base_id], num)
                if RES_ID_LABEL[base_id] not in changed:
                    changed.append(RES_ID_LABEL[base_id])
            else:
                add_item_to_role(s.role, base_id, num, int(d.get('bind') or 1))
        else:
            add_currency_to_role(s.role, label, num)
            if label not in changed:
                changed.append(label)
    return changed


# ============================ 签到 ============================

def _r30101(role):
    sign = _sign(role)
    return {
        'cont_cycle': sign['cont_cycle'], 'cont_days': sign['cont_days'],
        'is_cont_award': sign['is_cont_award'],
        'is_sign': 1 if sign['last'] == _today() else 0,
        'acc_cycle': sign['acc_cycle'], 'acc_days': sign['acc_days'],
        'charge_time': 0, 'is_crg_award': 1,  # 复活服无每日充值, 避免充值加签红点
    }


@handle(30101)
async def sign_info(s, d):
    await s.send(30101, _r30101(s.role))


@handle(30102)
async def sign_in(s, d):
    """每日签到: 领取 acc_days+1 天的奖励, 同时推进连签计数。"""
    sign = _sign(s.role)
    today = _today()
    if sign['last'] == today:
        return await s.send(30102, {'res': 0, 'msg': '今日已签到'})

    sign['acc_days'] += 1
    if sign['acc_days'] > 30:  # 每日签到 30 天一个周期
        sign['acc_days'] = 1
        sign['acc_cycle'] += 1
    row = next((r for r in _sign_rows(100, sign['acc_cycle'])
                if r['day'] == sign['acc_days']), None)

    sign['cont_days'] += 1
    milestones = [r['day'] for r in _sign_rows(101, sign['cont_cycle'])]
    if milestones and sign['cont_days'] > max(milestones):
        # 连签宝箱全部开过后进入下一连签周期
        sign['cont_cycle'] += 1
        sign['cont_days'] = 1
        sign['is_cont_award'] = 0
    elif sign['is_cont_award'] == 1 and sign['cont_days'] in milestones:
        # 到达下一个连签宝箱档位, 重新可领
        sign['is_cont_award'] = 0

    sign['last'] = today
    changed = _grant(s, row.get('award')) if row else []
    s.save_role()
    await s.send(30102, {'res': 1, 'msg': ''})
    if changed:
        await push_attrs(s, changed)
    if row:
        await push_gain_popup(s, gain_icons(row.get('award')))
    await s.send(30101, _r30101(s.role))


@handle(30103)
async def sign_cont_award(s, d):
    """连签宝箱: cont_days 正好停在 3/7 天档位时可领, 领完最大档进入下一周期。"""
    sign = _sign(s.role)
    rows = _sign_rows(101, sign['cont_cycle'])
    row = next((r for r in rows if r['day'] == sign['cont_days']), None)
    if sign['is_cont_award'] != 0:
        return await s.send(30103, {'res': 0, 'msg': '该奖励已领取'})
    if not row:
        return await s.send(30103, {'res': 0, 'msg': '未达到连续签到天数'})
    changed = _grant(s, row.get('award'))
    if rows and sign['cont_days'] == max(r['day'] for r in rows):
        sign['cont_cycle'] += 1
        sign['cont_days'] = 0
        sign['is_cont_award'] = 0
    else:
        sign['is_cont_award'] = 1
    s.save_role()
    await s.send(30103, {'res': 1, 'msg': ''})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))
    await s.send(30101, _r30101(s.role))


@handle(30104)
async def sign_charge_award(s, d):
    """充值加签: 需当日充值 (客户端也只在 every_day_charge>0 时才发), 复活服无充值。"""
    await s.send(30104, {'res': 0, 'msg': '今日未充值'})


# ============================ 月卡 ============================

def _month_cards(role):
    return _welfare(role).setdefault('month_card', {})


def _month_card_rows():
    rows = sorted(_cfg()['2'].values(), key=lambda r: r.get('month_id', 0))
    return rows


@handle(30105)
async def month_card_list(s, d):
    """复活服: 两档月卡直接视为已激活, 过期自动续 30 天。"""
    now, today = _now(), _today()
    cards = _month_cards(s.role)
    card_list = []
    dirty = False
    for row in _month_card_rows():
        cid = str(row['month_id'])
        c = cards.get(cid)
        if c is None:
            c = cards[cid] = {'expire': now + MONTH_CARD_DAYS * 86400,
                              'buy_times': 1, 'last': ''}
            dirty = True
        elif c['expire'] <= now:  # 过期自动续期, 保持「已激活」
            c['expire'] = now + MONTH_CARD_DAYS * 86400
            c['buy_times'] += 1
            dirty = True
        card_list.append({
            'card_id': row['month_id'], 'buy_times': c['buy_times'],
            'expire': c['expire'],
            'is_award': 1 if c['last'] == today else 0,
            'charge': int(row.get('price') or 0),
        })
    if dirty:
        s.save_role()
    await s.send(30105, {'card_list': card_list})


@handle(30107)
async def month_card_award(s, d):
    """月卡每日奖励领取。"""
    card_id = int(d.get('card_id') or 0)
    row = next((r for r in _month_card_rows() if r['month_id'] == card_id), None)
    if not row:
        return await s.send(30107, {'res': 0, 'msg': '月卡不存在', 'card_id': card_id})
    c = _month_cards(s.role).get(str(card_id))
    if not c or c['expire'] <= _now():
        return await s.send(30107, {'res': 0, 'msg': '月卡未激活', 'card_id': card_id})
    today = _today()
    if c['last'] == today:
        return await s.send(30107, {'res': 0, 'msg': '今日奖励已领取', 'card_id': card_id})
    c['last'] = today
    changed = _grant(s, row.get('days_award'))
    s.save_role()
    await s.send(30107, {'res': 1, 'msg': '', 'card_id': card_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('days_award')))


# ============================ 周/月/每日礼包 ============================

def _gift_rows(gift_type, cycle, lev):
    """welfare_data[3]: 客户端 WelfareModel.getGiftListByType 同款过滤。"""
    rows = [r for r in _cfg()['3'].values()
            if r.get('gift_type') == gift_type
            and r.get('cycle_start', 0) <= cycle <= r.get('cycle_end', 0)
            and lev >= int(r.get('lev') or 0)]
    return sorted(rows, key=lambda r: (int(r.get('sort') or 0), r.get('gift_id', 0)))


@handle(30108)
async def gift_pack_info(s, d):
    """周/月/每日/进阶礼包信息。购买走充值线 (复活服不实现), 这里只给界面数据 + 每日免费标记。"""
    w = _welfare(s.role)
    await s.send(30108, {
        'is_reward': 1 if w.get('day_free') == _today() else 0,
        'week_cycle': 1, 'month_cycle': 1,
        'week_rtime': 7 * 86400, 'month_rtime': 30 * 86400,
        'gift_list': [],
        'day_cycle': 1,
        'day_package_id': 16,      # charge_data product: 每日礼包(全部购买) 18元
        'day_pkg_price': rmb_to_gold(18), 'day_pkg_old_price': rmb_to_gold(19),
        'advance_cycle': 1, 'advance_rtime': 30 * 86400,
    })


@handle(30115)
async def day_free_gift(s, d):
    """每日免费礼包 (RechargeDayGiftUi dayBtn): 每日一次, 发当日 1 元档礼包的奖励。"""
    w = _welfare(s.role)
    today = _today()
    if w.get('day_free') == today:
        return await s.send(30115, {'res': 0, 'msg': '今日已领取'})
    rows = _gift_rows(100, 1, int(s.role.get('lev') or 0))
    changed = _grant(s, rows[0].get('award')) if rows else []
    w['day_free'] = today
    s.save_role()
    await s.send(30115, {'res': 1, 'msg': ''})
    if changed:
        await push_attrs(s, changed)
    if rows:
        await push_gain_popup(s, gain_icons(rows[0].get('award')))


# ============================ 成长基金 ============================

def _fund(role):
    return _welfare(role).setdefault('fund', {'grade': 1, 'claimed': []})


def _fund_rows(grade):
    """welfare_data[5]: 当前档位 (type==grade) 的基金列表, 按 level 排序。"""
    rows = [r for r in _cfg()['5'].values() if r.get('type') == grade]
    return sorted(rows, key=lambda r: r.get('level', 0))


@handle(30112)
async def fund_info(s, d):
    """复活服: 成长基金视为已购买, 直接给满 fund_list。"""
    fund = _fund(s.role)
    lev = int(s.role.get('lev') or 0)
    fund_list = [{
        'fund_id': r['id'],
        'is_reach': 1 if lev >= int(r.get('level') or 0) else 0,
        'is_reward': 1 if r['id'] in fund['claimed'] else 0,
    } for r in _fund_rows(fund['grade'])]
    await s.send(30112, {'grade': fund['grade'], 'fund_list': fund_list})


@handle(30114)
async def fund_award(s, d):
    """基金领取: 达级可领; 当前档全部领完自动进入下一档 (reward_all=1)。"""
    fund = _fund(s.role)
    fund_id = int(d.get('fund_id') or 0)
    row = next((r for r in _fund_rows(fund['grade']) if r['id'] == fund_id), None)
    if not row:
        return await s.send(30114, {'res': 0, 'msg': '基金不存在或未激活',
                                    'fund_id': fund_id, 'reward_all': 0})
    if fund_id in fund['claimed']:
        return await s.send(30114, {'res': 0, 'msg': '该档位奖励已领取',
                                    'fund_id': fund_id, 'reward_all': 0})
    if int(s.role.get('lev') or 0) < int(row.get('level') or 0):
        return await s.send(30114, {'res': 0, 'msg': '等级不足, 未达成',
                                    'fund_id': fund_id, 'reward_all': 0})
    fund['claimed'].append(fund_id)
    changed = _grant(s, row.get('award'))
    rows = _fund_rows(fund['grade'])
    reward_all = 1 if all(r['id'] in fund['claimed'] for r in rows) else 0
    if reward_all and _fund_rows(fund['grade'] + 1):
        fund['grade'] += 1
        fund['claimed'] = []
    s.save_role()
    await s.send(30114, {'res': 1, 'msg': '', 'fund_id': fund_id,
                         'reward_all': reward_all})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))


# ============================ 成长礼包 (旧 30116/30117, 新 30118/30119) ============================

@handle(30116)
async def grow_gift_old_info(s, d):
    bought = _welfare(s.role).setdefault('grow_old', {})
    gift_list = [{'id': int(g), 'buy_times': n} for g, n in bought.items()]
    await s.send(30116, {'gift_list': gift_list, 'is_test': 0,
                         'end_time': _now() + GROW_OLD_END})


@handle(30117)
async def grow_gift_old_buy(s, d):
    """成长礼包(旧)领取: 客户端只对 price==0 且 gold==0 的免费礼包 (gift_id==0) 发此协议。"""
    gift_id = int(d.get('gift_id') or 0)
    row = next((r for r in _gift_rows(103, 1, 10 ** 9) if r['gift_id'] == gift_id), None)
    if not row:
        return await s.send(30117, {'res': 0, 'msg': '礼包不存在',
                                    'gift_id': gift_id, 'buy_times': 0})
    bought = _welfare(s.role).setdefault('grow_old', {})
    times = bought.get(str(gift_id), 0)
    if times >= int(row.get('purchase_time') or 1):
        return await s.send(30117, {'res': 0, 'msg': '已领取',
                                    'gift_id': gift_id, 'buy_times': times})
    if int(row.get('price') or 0) > 0 or int(row.get('gold') or 0) > 0:
        return await s.send(30117, {'res': 0, 'msg': '请前往充值购买',
                                    'gift_id': gift_id, 'buy_times': times})
    changed = _grant(s, row.get('award'))
    bought[str(gift_id)] = times + 1
    s.save_role()
    await s.send(30117, {'res': 1, 'msg': '', 'gift_id': gift_id,
                         'buy_times': times + 1})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))


def _grow_gift_new_rows():
    return sorted(gd.table('grow_gift_data')['1'].values(),
                  key=lambda r: r.get('id', 0))


@handle(30118)
async def grow_gift_new_info(s, d):
    bought = _welfare(s.role).setdefault('grow_new', {})
    gift_list = [{'id': int(g), 'buy_times': n} for g, n in bought.items()]
    await s.send(30118, {'gift_list': gift_list})


@handle(30119)
async def grow_gift_new_buy(s, d):
    """成长礼包(新)购买: 元宝支付, 价格 = 原 RMB 面值 × 100 (1:100 换算),
    免累计充值门槛; price==0 的为免费档。"""
    gift_id = int(d.get('gift_id') or 0)
    row = next((r for r in _grow_gift_new_rows() if r['gift_id'] == gift_id), None)
    if not row:
        return await s.send(30119, {'res': 0, 'msg': '礼包不存在',
                                    'gift_id': gift_id, 'buy_times': 0})
    bought = _welfare(s.role).setdefault('grow_new', {})
    times = bought.get(str(gift_id), 0)
    if times >= int(row.get('purchase_time') or 1):
        return await s.send(30119, {'res': 0, 'msg': '已售完',
                                    'gift_id': gift_id, 'buy_times': times})
    price = rmb_to_gold(row.get('price') or 0)  # 原 RMB 面值 → 元宝 (1:100)
    if price > 0:
        if not deduct_gold(s.role, price):
            return await s.send(30119, {'res': 0,
                                        'msg': f'元宝不足, 需要 {price} 元宝',
                                        'gift_id': gift_id, 'buy_times': times})
    changed = _grant(s, row.get('award'))
    bought[str(gift_id)] = times + 1
    s.save_role()
    await s.send(30119, {'res': 1, 'msg': '', 'gift_id': gift_id,
                         'buy_times': times + 1})
    if price > 0 and 'gold' not in changed:
        changed.append('gold')
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))


# ============================ 特权商城 ============================

def _privilege(role):
    return _welfare(role).setdefault('privilege', {})


@handle(31001)
async def privilege_list(s, d):
    now = _now()
    plist = [{'gift_id': int(g), 'expire_date': exp}
             for g, exp in _privilege(s.role).items() if exp > now]
    await s.send(31001, {'privilege_list': plist})


@handle(31002)
async def privilege_buy(s, d):
    """购买特权: loss 扣元宝 (71~75 无 loss 免费), day 天期限 (0=永久), 已激活则累加天数。"""
    gift_id = int(d.get('gift_id') or 0)
    row = gd.table('privilege_data')['1'].get(str(gift_id))
    if not row:
        return await s.send(31002, {'res': 0, 'msg': '特权不存在',
                                    'gift_id': gift_id, 'expire_date': 0})
    if int(s.role.get('lev') or 0) < int(row.get('lev') or 0):
        return await s.send(31002, {'res': 0, 'msg': '等级不足',
                                    'gift_id': gift_id, 'expire_date': 0})
    cost = {}
    for loss in _descriptors(row.get('loss')):
        if loss.get('type') == 'loss':
            label = loss['label']
            num = int(loss.get('num') or 0)
            if label == 'gold':
                num = legacy_gold(num)  # 特权官服元宝价 × 10 = 新服元宝 (等价人民币)
            cost[label] = cost.get(label, 0) + num
    # 先检查余额, 全部够再扣 (元宝走 deduct_gold 统一入口)
    for label, num in cost.items():
        if label == 'gold':
            if not deduct_gold(s.role, num):
                return await s.send(31002, {'res': 0,
                                            'msg': f'元宝不足, 需要 {num} 元宝',
                                            'gift_id': gift_id, 'expire_date': 0})
        else:
            if int(s.role.get(label) or 0) < num:
                return await s.send(31002, {'res': 0, 'msg': '货币不足',
                                            'gift_id': gift_id, 'expire_date': 0})
            add_currency_to_role(s.role, label, -num)

    days = int(row.get('day') or 0)
    priv = _privilege(s.role)
    if days > 0:
        base = max(_now(), priv.get(str(gift_id), 0))
        expire = base + days * 86400
    else:
        expire = PERMANENT
    priv[str(gift_id)] = expire
    changed = _grant(s, row.get('award'))
    for label in cost:
        if label not in changed:
            changed.append(label)
    s.save_role()
    await s.send(31002, {'res': 1, 'msg': '', 'gift_id': gift_id,
                         'expire_date': expire})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))
    await s.send(31001, {'privilege_list': [
        {'gift_id': int(g), 'expire_date': exp}
        for g, exp in priv.items() if exp > _now()]})


# ============================ 分享奖励 ============================

@handle(31006)
async def share(s, d):
    """分享: type 1=查询 2=分享完成上报 3=领取奖励; status 0=未分享 1=可领取 2=已领取。"""
    st = _welfare(s.role).setdefault('share', {'status': 0})
    typ = int(d.get('type') or 1)
    if typ == 2:
        if st['status'] == 0:
            st['status'] = 1
            s.save_role()
        return await s.send(31006, {'type': typ, 'res': 1, 'msg': '',
                                    'status': st['status']})
    if typ == 3:
        if st['status'] != 1:
            return await s.send(31006, {'type': typ, 'res': 0,
                                        'msg': '暂无可领取的分享奖励',
                                        'status': st['status']})
        st['status'] = 2
        share_award = {'0': dict(SHARE_AWARD, type='gain')}
        changed = _grant(s, share_award)
        s.save_role()
        await s.send(31006, {'type': typ, 'res': 1, 'msg': '', 'status': 2})
        if changed:
            await push_attrs(s, changed)
        await push_gain_popup(s, gain_icons(share_award))
        return
    await s.send(31006, {'type': typ, 'res': 1, 'msg': '', 'status': st['status']})


# ============================ 在线奖励 (创角礼包 CGCtrl) ============================

def _ol(role):
    return _welfare(role).setdefault('ol', {'login_time': 0, 'claimed': []})


def _ol_ladder():
    """welfare_data[4]: 在线奖励档位, 按 id 排序 (客户端同款)。"""
    return sorted(_cfg()['4'].values(), key=lambda r: r.get('id', 0))


def _ol_cum_times(ladder):
    """每档所需累计在线秒数 (客户端按 id<=ol_gift_id 累加 ol_time)。"""
    cum, total = [], 0
    for r in ladder:
        total += int(r.get('ol_time') or 0)
        cum.append(total)
    return cum


@handle(30110)
async def online_gift_info(s, d):
    ol = _ol(s.role)
    if not ol['login_time']:
        ol['login_time'] = _now()
        s.save_role()
    ladder = _ol_ladder()
    next_id = ladder[-1]['id'] if ladder else 0
    for r in ladder:  # 第一个未领取的档位
        if r['id'] not in ol['claimed']:
            next_id = r['id']
            break
    await s.send(30110, {
        'ol_gift_id': next_id,
        'online_time': 0,  # 在线时长由 now-login_time 体现, 与客户端公式一致
        'login_time': ol['login_time'],
        'reward_id_list': [{'id': i} for i in ol['claimed']],
    })


@handle(30111)
async def online_gift_claim(s, d):
    """按档领取在线奖励: 必须按顺序, 且累计在线时长达到档位。"""
    ol = _ol(s.role)
    if not ol['login_time']:
        ol['login_time'] = _now()
    gift_id = int(d.get('ol_gift_id') or 0)
    ladder = _ol_ladder()
    cum = _ol_cum_times(ladder)
    idx = next((i for i, r in enumerate(ladder) if r['id'] == gift_id), None)
    if idx is None:
        return await s.send(30111, {'res': 0, 'msg': '奖励档位不存在',
                                    'ol_gift_id': gift_id})
    if gift_id in ol['claimed']:
        return await s.send(30111, {'res': 0, 'msg': '已领取过',
                                    'ol_gift_id': gift_id})
    if any(ladder[i]['id'] not in ol['claimed'] for i in range(idx)):
        return await s.send(30111, {'res': 0, 'msg': '请先领取前一档奖励',
                                    'ol_gift_id': gift_id})
    if _now() - ol['login_time'] < cum[idx]:
        return await s.send(30111, {'res': 0, 'msg': '在线时间不足',
                                    'ol_gift_id': gift_id})
    ol['claimed'].append(gift_id)
    changed = _grant(s, ladder[idx].get('award'))
    s.save_role()
    await s.send(30111, {'res': 1, 'msg': '', 'ol_gift_id': gift_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(ladder[idx].get('award')))
