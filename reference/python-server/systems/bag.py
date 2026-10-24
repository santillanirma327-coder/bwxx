# 背包系统 (协议段 170xx)
#
#   S17000 {storagetype} -> R17000 {storagetype, volume, items[]}
#     进场 BackpackCtrl.reqDataBeforeEnter 连发两次: 2=背包, 4=神兽仓库
#     (BackpackConst.storageTypeGroup: equip=1 backpack=2 warehouse=3 godAnimal=4)
#   S17008 {id, quantity}  使用道具 (无 R17008; 结果走 R17001/R17002 变更 + R17021 奖励提示)
#   S17017 {type, list[{id,quantity}]} 出售 -> R17017 {type, gold, id[]}
#   S17037 {id, select_id, num} 自选礼包选取 -> R17037 {res, code}
#     select_id 是所选档位的 item_id (backpackGiftSelectUi 确认时发)
#   S17051 {id, num} 武将碎片合成 -> R17051 {res, err_code, ids[]}  (武将系统未实现, 回失败)
#   S17055 {pieces_bid, num} 神兽碎片合成 -> R17055 {res, msg}      (未实现, 回失败)
#   S17056 {pieces_bid, num} 战马碎片合成 -> R17056 {res, msg}      (未实现, 回失败)
#
# 存档结构 (s.role 分片):
#   role['bag'] = {'next_id': int, 'items': [...], 'god': [...]}
#     items 元素: {'id','base_id','bind','quantity','lev','color','exattr'}
#   role['wallet'] = {label: int}   货币/资源计数 (coin/gold/hero_exp/...)
import random

from gamedata import gd
from systems import handle

ST_BACKPACK = 2   # BackpackConst.storageTypeGroup.backpack
ST_GOD = 4        # BackpackConst.storageTypeGroup.godAnimal
BAG_VOLUME = 200

# 资源 label -> item_data 里的「伪道具」base_id (group=17), 用于 R17021 奖励提示图标
RES_ITEM_ID = {
    'exp': 1, 'gold': 2, 'gold_bind': 3, 'coin': 4, 'hero_exp': 13,
    'hero_soul': 45, 'prestige': 46, 'exploit': 47, 'explore': 48,
    'contribution': 49, 'artifact_soul': 53, 'strategy': 54, 'jade': 55,
    'honour': 78, 'ancient_iron': 80, 'cloth': 81, 'reputation': 83,
    'nether_fruit': 91, 'crushed_stone': 92,
}

# 资源伪道具 base_id -> label 反查 (礼包 rule 里的 base_id=4/13 之类是资源, 不是真道具)
RES_ID_LABEL = {v: k for k, v in RES_ITEM_ID.items()}


INITIAL_ITEMS = [
    (1100030026, 3),   # 10万铜钱 (effect coin=100000)
    (1100040007, 3),   # 100元宝 (effect gold=100)
    (2000064, 5),      # 小武将经验包 (礼包: 武将经验x60000)
    (2000065, 2),      # 大铜钱礼包 (礼包: 铜钱x500000)
    (2000085, 1),      # 招募礼盒 (礼包: 百年杜康/5星随机碎片)
    (5001010, 2),      # 木剑 (can_sell=1, 售价 250 铜钱)
]


def _items_cfg():
    return gd.table('item_data')['get_data']


def _item_cfg(base_id):
    return _items_cfg().get(str(base_id))


def _gift_rules(base_id):
    """item_gift_data['@1'][base_id].rule -> [{base_id, num, bind}, ...]，无则 None。"""
    row = gd.table('item_gift_data').get('@1', {}).get(str(base_id))
    if not row or not isinstance(row.get('rule'), dict):
        return None
    return [r for r in row['rule'].values() if isinstance(r, dict) and r.get('base_id')]


def _parse_descriptors(raw):
    """奖励描述符 {"<序号>": {type,label,base_id?,bind?,num?}} -> list[dict]。"""
    if not isinstance(raw, dict):
        return []
    return [d for d in raw.values() if isinstance(d, dict) and d.get('label')]


def role_bag(role):
    """无需 Session 的背包访问 (供 social/hangup 等其他模块发物品用)。"""
    b = role.setdefault('bag', {'next_id': 1, 'items': None, 'god': []})
    if b['items'] is None:  # 首次访问: 发初始道具
        b['items'] = []
        for base_id, qty in INITIAL_ITEMS:
            add_item_to_role(role, base_id, qty)
    return b


def add_item_to_role(role, base_id, num, bind=1):
    """入包: 可堆叠则合并, 否则新开一格。返回受影响的物品 dict。"""
    b = role_bag(role)
    cfg = _item_cfg(base_id)
    overlap = int(cfg.get('overlap') or 1) if cfg else 1
    for it in b['items']:
        if it['base_id'] == base_id and it['bind'] == bind and it['quantity'] < overlap:
            it['quantity'] = min(overlap, it['quantity'] + num)
            return it
    it = {'id': b['next_id'], 'base_id': base_id, 'bind': bind,
          'quantity': num, 'lev': 0, 'color': 0, 'exattr': []}
    b['next_id'] += 1
    b['items'].append(it)
    return it


def add_currency_to_role(role, label, num):
    """货币统一存 role 顶层字段 (与 R12011 字段同名: coin/gold/hero_exp/...)。"""
    role[label] = role.get(label, 0) + num


def _bag(s):
    b = s.role.setdefault('bag', {'next_id': 1, 'items': None, 'god': []})
    if b['items'] is None:
        role_bag(s.role)  # 触发初始道具发放
        s.save_role()
    return b


def _add_wallet(s, label, num):
    add_currency_to_role(s.role, label, num)


def _add_item(s, base_id, num, bind=1):
    return add_item_to_role(s.role, base_id, num, bind)


def _find_item(s, item_id, storagetype=ST_BACKPACK):
    lst = _bag(s)['items'] if storagetype == ST_BACKPACK else _bag(s)['god']
    for it in lst:
        if it['id'] == item_id:
            return it
    return None


def _remove_item(s, item, num, storagetype=ST_BACKPACK):
    """扣数量, 扣光则从列表移除。返回剩余数量。"""
    item['quantity'] -= num
    if item['quantity'] <= 0:
        lst = _bag(s)['items'] if storagetype == ST_BACKPACK else _bag(s)['god']
        lst.remove(item)
        return 0
    return item['quantity']


def _to_proto(it, idx, with_old_id):
    d = {'id': it['id'], 'pos': idx, 'base_id': it['base_id'], 'bind': it['bind'],
         'quantity': it['quantity'], 'lev': it['lev'], 'color': it['color'],
         'exattr': it['exattr']}
    if with_old_id:
        d['old_id'] = 0
    return d


async def _push_changed(s, storagetype, changed):
    """变更推送: 还在的物品走 R17001 (更新), 扣光的走 R17002 (删除)。"""
    updated, deleted = [], []
    for it in changed:
        (updated if it['quantity'] > 0 else deleted).append(it)
    if updated:
        await s.send(17001, {'notice': 1, 'storagetype': storagetype,
                             'items': [_to_proto(it, 0, False) for it in updated]})
    if deleted:
        await s.send(17002, {'notice': 1, 'storagetype': storagetype,
                             'items': [{'id': it['id']} for it in deleted]})


async def _push_rewards(s, rewards):
    """R17021 notice_type=2: 客户端逐项弹「获得」提示。
    rewards: [{base_id, num}]，资源类已换算成伪道具 base_id。"""
    if rewards:
        await s.send(17021, {'notice_type': 2, 'list': rewards})


async def _push_popup(s, rewards):
    """R17021 notice_type=1: 领奖弹窗 (使用道具/自选礼包等领奖类操作)。
    rewards: [{base_id, num}]，资源类已换算成伪道具 base_id。"""
    if rewards:
        await s.send(17021, {'notice_type': 1, 'list': rewards})


def _grant_descriptor(s, d, times, rewards, changed):
    """执行一条 gain 描述符。返回是否成功发放。"""
    label = d.get('label')
    num = int(d.get('num') or 0) * times
    if num <= 0:
        return False
    if label == 'item':
        base_id = int(d.get('base_id') or 0)
        cfg = _item_cfg(base_id)
        if not cfg:
            return False
        if cfg.get('group') == 17 and base_id in RES_ID_LABEL:
            # 资源伪道具 (铜钱/武将经验等): 直接进钱包, 不占背包格
            _add_wallet(s, RES_ID_LABEL[base_id], num)
            rewards.append({'base_id': base_id, 'num': num})
            return True
        it = _add_item(s, base_id, num, int(d.get('bind') or 1))
        changed.append(it)
        rewards.append({'base_id': base_id, 'num': num})
        return True
    _add_wallet(s, label, num)
    icon = RES_ITEM_ID.get(label)
    if icon:
        rewards.append({'base_id': icon, 'num': num})
    return True


@handle(17000)
async def bag_query(s, d):
    storagetype = d.get('storagetype', ST_BACKPACK)
    b = _bag(s)  # 触发初始道具发放
    lst = b['items'] if storagetype == ST_BACKPACK else b['god']
    await s.send(17000, {
        'storagetype': storagetype, 'volume': BAG_VOLUME,
        'items': [_to_proto(it, i, True) for i, it in enumerate(lst)],
    })


@handle(17008)
async def item_use(s, d):
    item = _find_item(s, d.get('id', 0))
    if not item:
        return
    use = max(1, min(int(d.get('quantity') or 1), item['quantity']))
    cfg = _item_cfg(item['base_id']) or {}
    rewards, changed = [], []

    consumed = False
    effect = cfg.get('effect')
    if isinstance(effect, dict) and effect:
        # 直发资源卡: {"coin":"100000"} / {"gold":"100"} / {"charge": 商品id} ...
        for key, val in effect.items():
            if key == 'charge':
                product = gd.table('charge_data')['product'].get(str(val))
                if not product:
                    continue
                gold = int(product.get('gold', 0)) + int(product.get('gift', 0))
                _add_wallet(s, 'gold', gold * use)
                rewards.append({'base_id': RES_ITEM_ID['gold'], 'num': gold * use})
                consumed = True
            elif key in RES_ITEM_ID:
                _add_wallet(s, key, int(val) * use)
                rewards.append({'base_id': RES_ITEM_ID[key], 'num': int(val) * use})
                consumed = True
    elif cfg.get('group') == 2 and not cfg.get('select_items'):
        # 礼包: item_gift_data.rule 有多条时随机一档 (如招募礼盒), 单条则必得
        rules = _gift_rules(item['base_id'])
        if rules:
            for _ in range(use):
                # rule 有多条时每次使用随机一档 (如招募礼盒), 单条则必得
                picks = [random.choice(rules)] if len(rules) > 1 else rules
                for r in picks:
                    _grant_descriptor(s, {'label': 'item', **r}, 1, rewards, changed)
            consumed = True

    if not consumed:
        return  # 不认识用法: 不消耗, 避免误删玩家道具

    rewards = _merge_rewards(rewards)
    left = _remove_item(s, item, use)
    changed.append(item)
    await _push_changed(s, ST_BACKPACK, changed)
    await _push_popup(s, rewards)
    s.save_role()


def _merge_rewards(rewards):
    merged = {}
    for r in rewards:
        merged[r['base_id']] = merged.get(r['base_id'], 0) + r['num']
    return [{'base_id': k, 'num': v} for k, v in merged.items()]


@handle(17017)
async def item_sell(s, d):
    stype = d.get('type', ST_BACKPACK)
    gold_sum, sold, changed = 0, [], []
    for req in d.get('list', []):
        item = _find_item(s, req.get('id', 0))
        if not item:
            continue
        cfg = _item_cfg(item['base_id']) or {}
        if cfg.get('can_sell') != 1:
            continue
        num = max(1, min(int(req.get('quantity') or 1), item['quantity']))
        for g in _parse_descriptors(cfg.get('sell_prize')):
            if g.get('type') != 'gain':
                continue
            label, gain = g.get('label'), int(g.get('num') or 0) * num
            if label == 'item':
                continue  # 出售返道具的配置没见过, 跳过
            _add_wallet(s, label, gain)
            if label == 'gold':
                gold_sum += gain
        _remove_item(s, item, num)
        changed.append(item)
        sold.append({'id': item['id'], 'quantity': num})
    await s.send(17017, {'type': stype, 'gold': gold_sum, 'id': sold})
    if changed:
        await _push_changed(s, ST_BACKPACK, changed)
        s.save_role()


@handle(17037)
async def gift_select(s, d):
    item = _find_item(s, d.get('id', 0))
    cfg = _item_cfg(item['base_id']) if item else None
    select_items = cfg.get('select_items') if cfg else None
    if not item or not select_items:
        return await s.send(17037, {'res': 0, 'code': 0})
    num = max(1, min(int(d.get('num') or 1), item['quantity']))
    # select_id = 所选档位的 item_id (见 backpackGiftSelectUi)
    pick = None
    for opt in select_items.values():
        if isinstance(opt, dict) and opt.get('item_id') == d.get('select_id'):
            pick = opt
            break
    if not pick or not _item_cfg(pick['item_id']):
        return await s.send(17037, {'res': 0, 'code': 0})
    rewards, changed = [], []
    got = _add_item(s, pick['item_id'], int(pick.get('num') or 1) * num,
                    int(pick.get('bind') or 1))
    changed.append(got)
    rewards.append({'base_id': pick['item_id'], 'num': int(pick.get('num') or 1) * num})
    _remove_item(s, item, num)
    changed.append(item)
    await s.send(17037, {'res': 1, 'code': 0})
    await _push_changed(s, ST_BACKPACK, changed)
    await _push_popup(s, rewards)
    s.save_role()


@handle(17051)
async def hero_compose(s, d):
    """武将碎片合成: 从背包扣碎片, 合成武将进 hero 列表。
    comb_data[2]: {碎片id: {num: 需要数量, hero_id: 目标武将base_id(空=随机)}}"""
    from systems.hero import add_hero, hero_base
    item = _find_item(s, d.get('id', 0))
    if not item:
        return await s.send(17051, {'res': 0, 'err_code': 0, 'ids': []})
    comb_row = gd.table('comb_data').get('2', {}).get(str(item['base_id']))
    if not comb_row:
        return await s.send(17051, {'res': 0, 'err_code': 0, 'ids': []})
    need = int(comb_row.get('num') or 50)
    if item['quantity'] < need:
        return await s.send(17051, {'res': 0, 'err_code': 0, 'ids': []})
    # 扣碎片
    _remove_item(s, item, need)
    changed = [item]
    # 合成目标
    hero_bid = comb_row.get('hero_id')
    if hero_bid:
        new_h = add_hero(s.role, int(hero_bid), None)
        ids = [{'base_id': int(hero_bid)}]
    else:
        # 随机: 按碎片星级从对应池抽
        star = _item_cfg(item['base_id']).get('star', 5) if _item_cfg(item['base_id']) else 5
        pool = [b for b, cfg in gd.table('hero_data')['heroBase'].items()
                if isinstance(cfg, dict) and cfg.get('star') == star]
        if not pool:
            pool = list(gd.table('hero_data')['heroBase'].keys())
        import random
        hero_bid = int(random.choice(pool))
        new_h = add_hero(s.role, hero_bid, None)
        ids = [{'base_id': hero_bid}]
    await _push_changed(s, ST_BACKPACK, changed)
    await s.send(17051, {'res': 1, 'err_code': 0, 'ids': ids})
    # 推武将列表刷新 + 战力
    from systems.hero import hero_to_proto, push_fc
    if new_h:
        await s.send(20002, {'flag': 1, 'list': [hero_to_proto(new_h)]})
        await push_fc(s)
    s.save_role()


@handle(17055)
async def god_compose(s, d):
    """神兽碎片合成: 未实现, 回失败文案, 不动背包。"""
    await s.send(17055, {'res': 0, 'msg': '神兽合成暂未开放'})


@handle(17056)
async def horse_compose(s, d):
    """战马碎片合成: 未实现, 回失败文案, 不动背包。"""
    await s.send(17056, {'res': 0, 'msg': '战马合成暂未开放'})
