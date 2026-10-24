# 商店/集市系统 (协议段 121xx)
#
#   S12100 {type}              -> R12100 {type, goods[{id, *_buy_count, *_buy_count_max, check_cond}]}
#     进场 ShopCtrl 连发 12 种商店: 101道具 301远征 401竞技 501军团 801逐鹿 1001段位
#     1101时装 1201剑门 1301龙战 701隐藏 1601军功 1701冥沼 (ShopConst.shopType)
#   S12101 {type,id,num,use_type} -> R12101 {type,id,num,today/total/week_buy_count,use_type}
#     失败也回 R12101 (计数不变); 成功另推 R17001 背包变更 + R17021 获得提示 + R12001 货币
#   S12110 {type}              -> R12110 集市货架 (1武将 2宝物 3魂石 4神兵 5锦囊 6混玉)
#   S12111 {type,pos}          -> R12111 {res,code,type,pos} 集市购买 (成功后补推 R12110)
#   S12112 {type}              -> R12112 {res,code} 集市刷新 (每日 1 次免费, 之后耗 refresh_shop 配置货币)
#
# 商品表: shop_data['1'] (按 shop_type 过滤, sort 排序), 价格取 today_buy_loss 分档
#   (按今日已购次数选档, loss 描述符 {type:'loss', label, num}; label 即 role 顶层货币字段)。
# 集市货源客户端/配置表都没有 (原属丢失的服务端数据), 按 item_data 分组自动生成:
#   1武将=将魂hero_soul卖 group4碎片+group1消耗品, 2宝物=游历explore卖 group24时装+25玉石,
#   3魂石=元宝gold卖 group36元魂, 4神兵=神器之魂artifact_soul卖 group11专属+13神器,
#   5锦囊=兵法strategy卖 group5锦囊+2自选箱, 6混玉=碎玉crushed_stone卖 group25玉石
#   (依据: 客户端 updateMoney 各集市货币 + shop_data.refresh_shop 刷新消耗)
#
# 存档结构 (s.role['shop']):
#   {'day': 'YYYY-MM-DD', 'week': 'YYYY-Www',
#    'buy': {商品id: {'today','total','week'}},
#    'market': {type: {'list': [{pos,base_id,bind,num,lable,price,discount,is_buy}],
#                      'refresh_used': int, 'free_used': int, 'free_ts': int}}}
import random
import time

from gamedata import gd
from systems import handle
from systems.errcode import (LIMIT_REACHED, COUNT_SHORT, ITEM_MISSING, ITEM_SHORT,
                             LEVEL_SHORT, VIP_SHORT, currency_short_code, push_shop_error)
from systems.bag import add_currency_to_role, add_item_to_role, role_bag
from systems.social import push_attrs

ST_BACKPACK = 2  # BackpackConst.storageTypeGroup.backpack

MARKET_SLOTS = 6            # 集市货架格数
MARKET_TOTAL_REFRESH = 5    # 每日付费刷新上限
MARKET_FREE_PER_DAY = 1     # 每日免费刷新次数
MARKET_FREE_RECOVER_S = 6 * 3600  # 免费刷新用掉后的恢复间隔 (客户端按 free_refresh_time 倒计时)

# ShopConst.refreshShopType -> (售卖 item_data.group 列表, 结算货币 label)
MARKET_POOL = {
    1: ((4, 1), 'hero_soul'),        # 武将集市
    2: ((24, 25), 'explore'),        # 宝物集市
    3: ((36,), 'gold'),              # 魂石集市
    4: ((11, 13), 'artifact_soul'),  # 神兵集市
    5: ((5, 2), 'strategy'),         # 锦囊集市
    6: ((25,), 'crushed_stone'),     # 混玉集市
}

_pool_cache = {}


# ============================ 配置表访问 ============================

def _shop_rows():
    return gd.table('shop_data')['1']


def _rows_of_type(shop_type):
    rows = [r for r in _shop_rows().values()
            if isinstance(r, dict) and int(r.get('shop_type') or 0) == shop_type]
    rows.sort(key=lambda r: int(r.get('sort') or 0))
    return rows


def _descriptors(raw):
    """配置表 loss/cond 原始值 -> [dict]。空串/非 dict 视为无。"""
    if not isinstance(raw, dict):
        return []
    if isinstance(raw.get('type'), str):
        return [raw]
    return [v for v in raw.values() if isinstance(v, dict) and isinstance(v.get('type'), str)]


def _pick_tier(row, today):
    """today_buy_loss 分档: 按今日已购次数取 min_count <= today 的最后一档 (同客户端 getLossConfig)。"""
    tiers = row.get('today_buy_loss')
    if not isinstance(tiers, dict) or not tiers:
        return None
    lst = [t for t in tiers.values() if isinstance(t, dict)]
    if not lst:
        return None
    lst.sort(key=lambda t: int(t.get('min_count') or 0))
    pick = lst[0]
    for t in lst:
        if today >= int(t.get('min_count') or 0):
            pick = t
    return pick


def _refresh_cost(shop_type):
    """集市刷新消耗: shop_data.refresh_shop[shop_type].refresh_loss_1 -> [(label, num)]。"""
    row = gd.table('shop_data').get('refresh_shop', {}).get(str(shop_type)) or {}
    costs = [(d.get('label'), int(d.get('num') or 0))
             for d in _descriptors(row.get('refresh_loss_1'))
             if d.get('type') == 'loss' and int(d.get('num') or 0) > 0]
    return costs or [('gold', 20)]


# ============================ 存档 ============================

def _save(s):
    """取商店分片并做每日/每周重置 (today/week 限购计数、集市刷新次数)。"""
    save = s.role.setdefault('shop', {})
    save.setdefault('buy', {})
    save.setdefault('market', {})
    day = time.strftime('%Y-%m-%d')
    if save.get('day') != day:
        save['day'] = day
        for c in save['buy'].values():
            c['today'] = 0
        for st in save['market'].values():
            st['free_used'] = 0
            st['refresh_used'] = 0
    week = time.strftime('%G-W%V')
    if save.get('week') != week:
        save['week'] = week
        for c in save['buy'].values():
            c['week'] = 0
    return save


def _counts(save, goods_id):
    return save['buy'].get(str(goods_id)) or {'today': 0, 'total': 0, 'week': 0}


# ============================ 货币/条件 ============================

def _item_count(role, base_id):
    return sum(it['quantity'] for it in role_bag(role)['items'] if it['base_id'] == base_id)


def _item_deduct(role, base_id, num):
    b = role_bag(role)
    for it in list(b['items']):
        if num <= 0:
            break
        if it['base_id'] != base_id:
            continue
        take = min(num, it['quantity'])
        it['quantity'] -= take
        num -= take
        if it['quantity'] <= 0:
            b['items'].remove(it)


def _parse_costs(raw, times):
    """loss 描述符 -> [(label, base_id, num)]，currency 类 base_id=0。"""
    costs = []
    for d in _descriptors(raw):
        if d.get('type') != 'loss':
            continue
        num = int(d.get('num') or 0) * times
        if num <= 0:
            continue
        label = d.get('label')
        base_id = int(d.get('base_id') or 0) if label == 'item' else 0
        costs.append((label, base_id, num))
    return costs


def _can_afford(role, costs):
    for label, base_id, num in costs:
        if label == 'item':
            if _item_count(role, base_id) < num:
                return False
        elif int(role.get(label, 0) or 0) < num:
            return False
    return True


def _shortage_code(role, costs):
    """找第一个不够的花费, 返回客户端 error_code_data 里的「XX不足」错误码。
    道具类消耗 -> 物品数量不足; 货币类 -> 按货币查 (元宝不足/铜钱不足/...)。"""
    for label, base_id, num in costs:
        if label == 'item':
            if _item_count(role, base_id) < num:
                return ITEM_SHORT
        elif int(role.get(label, 0) or 0) < num:
            return currency_short_code(label)
    return ITEM_SHORT


def _apply_costs(role, costs):
    """扣费 (须先 _can_afford)。返回变更的货币 label 列表。"""
    changed = []
    for label, base_id, num in costs:
        if label == 'item':
            _item_deduct(role, base_id, num)
        else:
            add_currency_to_role(role, label, -num)
            changed.append(label)
    return changed


def _cond_error(s, row):
    """check_cond: 等级/VIP 限制 + conds 描述符 (只认 lev/vip_lev, 其余系统未实现放行)。
    返回 0=通过, 否则返回客户端 error_code_data 错误码 (229 等级不足 / 1004001 VIP等级不足)。"""
    if int(row.get('lv_limit') or 0) > int(s.role.get('lev', 0) or 0):
        return LEVEL_SHORT
    if int(row.get('vip_limit') or 0) > int(s.role.get('vip_lev', 0) or 0):
        return VIP_SHORT
    for d in _descriptors(row.get('conds')):
        if d.get('type') != 'cond':
            continue
        label = d.get('label')
        if label not in ('lev', 'vip_lev'):
            continue
        try:
            need = int(d.get('target_value') or 0)
        except (TypeError, ValueError):
            continue
        if int(s.role.get(label, 0) or 0) < need:
            return VIP_SHORT if label == 'vip_lev' else LEVEL_SHORT
    return 0


def _check_cond(s, row):
    return _cond_error(s, row) == 0


# ============================ 推送 ============================

async def _push_gained(s, item, base_id, num):
    """R17001 背包变更 + R17021 领奖弹窗 (notice_type=1, 购买属领奖类操作)。"""
    await s.send(17001, {'notice': 1, 'storagetype': ST_BACKPACK,
                         'items': [{'id': item['id'], 'pos': 0, 'base_id': item['base_id'],
                                    'bind': item['bind'], 'quantity': item['quantity'],
                                    'lev': item['lev'], 'color': item['color'],
                                    'exattr': item['exattr']}]})
    await s.send(17021, {'notice_type': 1, 'list': [{'base_id': base_id, 'num': num}]})


# ============================ 商城 12100/12101 ============================

@handle(12100)
async def shop_list(s, d):
    stype = int(d.get('type') or 101)
    save = _save(s)
    goods = []
    for r in _rows_of_type(stype):
        c = _counts(save, r.get('id'))
        goods.append({
            'id': int(r.get('id') or 0),
            'today_buy_count': c['today'],
            'today_buy_count_max': int(r.get('limit') or 0),
            'total_buy_count': c['total'],
            'total_buy_count_max': int(r.get('total_limit') or 0),
            'week_buy_count': c['week'],
            'week_buy_count_max': int(r.get('week_limit') or 0),
            'check_cond': 1 if _check_cond(s, r) else 0,
        })
    await s.send(12100, {'type': stype, 'goods': goods})


@handle(12101)
async def shop_buy(s, d):
    stype = int(d.get('type') or 101)
    gid = int(d.get('id') or 0)
    num = max(1, int(d.get('num') or 1))
    use_type = int(d.get('use_type') or 0)
    save = _save(s)

    async def reply():
        c = _counts(save, gid)
        await s.send(12101, {'type': stype, 'id': gid, 'num': num,
                             'today_buy_count': c['today'], 'total_buy_count': c['total'],
                             'week_buy_count': c['week'], 'use_type': use_type})

    row = next((r for r in _rows_of_type(stype) if int(r.get('id') or 0) == gid), None)
    if row is None or not _check_cond(s, row):
        # 失败原因推送错误码 (R12199): 等级不足/VIP不足等, 客户端弹对应文案
        code = ITEM_MISSING if row is None else _cond_error(s, row)
        if code:
            await push_shop_error(s, code)
        return await reply()

    c = save['buy'].setdefault(str(gid), {'today': 0, 'total': 0, 'week': 0})
    day_max = int(row.get('limit') or 0)
    week_max = int(row.get('week_limit') or 0)
    total_max = int(row.get('total_limit') or 0)
    if (day_max > 0 and c['today'] + num > day_max) \
            or (week_max > 0 and c['week'] + num > week_max) \
            or (total_max > 0 and c['total'] + num > total_max):
        # 超出限购: R12199 弹「超出购买数量限制」
        await push_shop_error(s, LIMIT_REACHED)
        return await reply()  # 限购到达: 计数不变回包, 客户端不弹获得

    tier = _pick_tier(row, c['today'])
    costs = _parse_costs(tier.get('loss') if tier else None, num)
    if not _can_afford(s.role, costs):
        # 货币不足: R12199 弹「元宝不足/铜钱不足/...」
        await push_shop_error(s, _shortage_code(s.role, costs))
        return await reply()
    changed_labels = _apply_costs(s.role, costs)

    base_id = int(row.get('base_id') or 0)
    give = int(row.get('num') or 1) * num
    item = add_item_to_role(s.role, base_id, give, int(row.get('bind') or 0))
    c['today'] += num
    c['week'] += num
    c['total'] += num
    await reply()
    await _push_gained(s, item, base_id, give)
    await push_attrs(s, changed_labels)
    s.save_role()


# ============================ 集市 12110-12112 ============================

def _market_pool(shop_type):
    """集市货源池: 按 item_data.group 生成, 价格按品质 color^2 阶梯。模块级缓存。"""
    if shop_type in _pool_cache:
        return _pool_cache[shop_type]
    groups, label = MARKET_POOL.get(shop_type, ((4,), 'hero_soul'))
    pool = []
    for bid, r in gd.table('item_data')['get_data'].items():
        g = int(r.get('group') or -1)
        if g not in groups:
            continue
        try:
            base_id = int(bid)
        except (TypeError, ValueError):
            continue
        color = min(5, max(1, int(r.get('color') or 1)))
        overlap = int(r.get('overlap') or 1)
        num = (100 if g == 4 else 5) if overlap > 100 else 1
        pool.append({'base_id': base_id, 'num': num,
                     'price': color * color * (60 if g == 4 else 40), 'label': label})
    _pool_cache[shop_type] = pool
    return pool


def _roll_market(shop_type):
    pool = _market_pool(shop_type)
    if not pool:
        return []
    picks = random.sample(pool, min(MARKET_SLOTS, len(pool)))
    while len(picks) < MARKET_SLOTS:
        picks.append(random.choice(pool))
    return [{'pos': i, 'base_id': p['base_id'], 'bind': 1, 'num': p['num'],
             'lable': p['label'], 'price': p['price'], 'discount': 0, 'is_buy': 0}
            for i, p in enumerate(picks)]


def _market_state(save, shop_type):
    key = str(shop_type)
    st = save['market'].get(key)
    if not st or not st.get('list'):
        st = {'list': _roll_market(shop_type), 'refresh_used': 0, 'free_used': 0, 'free_ts': 0}
        save['market'][key] = st
    # 免费刷新随时间恢复 (客户端倒计时到 0 后会重新发 S12110)
    if st.get('free_used', 0) > 0 and time.time() - st.get('free_ts', 0) >= MARKET_FREE_RECOVER_S:
        st['free_used'] = 0
    return st


async def _reply_market(s, shop_type):
    save = _save(s)
    st = _market_state(save, shop_type)
    # 武将集市全部买完自动换一批 (客户端 on12111 全买完后会重发 S12110 期待新货架)
    if shop_type == 1 and st['list'] and all(i['is_buy'] for i in st['list']):
        st['list'] = _roll_market(shop_type)
    free_left = max(0, MARKET_FREE_PER_DAY - st.get('free_used', 0))
    remain = 0
    if free_left < MARKET_FREE_PER_DAY:
        remain = max(0, int(MARKET_FREE_RECOVER_S - (time.time() - st.get('free_ts', 0))))
    await s.send(12110, {
        'type': shop_type, 'list': st['list'],
        'refresh_count_left': max(0, MARKET_TOTAL_REFRESH - st.get('refresh_used', 0)),
        'total_refresh': MARKET_TOTAL_REFRESH,
        'free__count_left': free_left,
        'total_free_refresh': MARKET_FREE_PER_DAY,
        'free_refresh_time': min(remain, 32767),
    })


@handle(12110)
async def market_list(s, d):
    await _reply_market(s, int(d.get('type') or 1))


@handle(12111)
async def market_buy(s, d):
    shop_type = int(d.get('type') or 1)
    pos = int(d.get('pos') or 0)
    save = _save(s)
    st = _market_state(save, shop_type)
    item = next((i for i in st['list'] if i['pos'] == pos), None)
    if item is None or item['is_buy']:
        # 商品不存在/已被买走: 客户端 on12111 弹 error_code_data[code]
        return await s.send(12111, {'res': 0, 'code': ITEM_MISSING, 'type': shop_type, 'pos': pos})
    label = item['lable'] or 'gold'
    price = int(item['price'])
    if int(s.role.get(label, 0) or 0) < price:
        # 货币不足: 按货币回对应错误码 (元宝不足/铜钱不足/将魂不足/...)
        code = currency_short_code(label)
        return await s.send(12111, {'res': 0, 'code': code, 'type': shop_type, 'pos': pos})
    add_currency_to_role(s.role, label, -price)
    item['is_buy'] = 1
    got = add_item_to_role(s.role, item['base_id'], int(item['num']), item['bind'])
    await s.send(12111, {'res': 1, 'code': 0, 'type': shop_type, 'pos': pos})
    await _push_gained(s, got, item['base_id'], int(item['num']))
    await _reply_market(s, shop_type)
    await push_attrs(s, [label])
    s.save_role()


@handle(12112)
async def market_refresh(s, d):
    shop_type = int(d.get('type') or 1)
    save = _save(s)
    st = _market_state(save, shop_type)
    changed_labels = []
    if st.get('free_used', 0) < MARKET_FREE_PER_DAY:
        st['free_used'] = st.get('free_used', 0) + 1
        st['free_ts'] = int(time.time())
    else:
        if st.get('refresh_used', 0) >= MARKET_TOTAL_REFRESH:
            # 刷新次数用完: 客户端 on12112 弹「次数不足」
            return await s.send(12112, {'res': 0, 'code': COUNT_SHORT})
        costs = [(label, 0, num) for label, num in _refresh_cost(shop_type)]
        if not _can_afford(s.role, costs):
            # 刷新货币不足: 弹「元宝不足/...」
            return await s.send(12112, {'res': 0, 'code': _shortage_code(s.role, costs)})
        changed_labels = _apply_costs(s.role, costs)
        st['refresh_used'] = st.get('refresh_used', 0) + 1
    st['list'] = _roll_market(shop_type)
    await s.send(12112, {'res': 1, 'code': 0})
    await _reply_market(s, shop_type)
    await push_attrs(s, changed_labels)
    s.save_role()
