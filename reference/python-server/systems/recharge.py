# VIP / 充值 / 基金 系统 (协议段 123xx / 124xx / 19328 / 19420-19421)
#
# 复活服定位: 不接支付, 全部免费领取 (0 元购)。VIP 默认满级 (R12011 下发 vip_lev=10)。
#
# 语义来源 (客户端 main.beautified.js 为准):
#   VipCtrl     : R12401 {vip_lv, task_list[], buy_list[]} VIP 页; task_list 只含未领任务
#                 (已领任务不下发, 客户端按 status=2 计入完成数); status=1 可领取
#                 S12403 VIP 任务领奖 (res=0 失败弹 msg, 成功后客户端把任务移出列表)
#                 S12405 激活下一级 VIP (客户端只在任务全完成时显示「激活 VIP[N]」按钮,
#                        发 vip_lev=当前+1; res=0 弹 msg, 成功重新拉 12401)
#                 S12404 VIP 礼包购买 (本客户端未发, 协议存在; 复活服免费直接发奖,
#                        已购 gift_id 进 R12401 buy_list)
#   RechargeCtrl: R12406 reward_list[{id}] 充值档位「首充赠送」标记, id=charge_data#product.id,
#                 客户端 RechargeMoneyUi 据此显示「赠送X元宝」
#                 R12301 {reward_his, is_reward_dfc, six_time, hundred_time} 首充/超值礼包状态
#                 S12302 {type, reward_id} 领取: type1=超值6元系列 type2=超值100元系列
#                        type3=每日首充 (RechargeConst.chargeType); res=1 后客户端重拉 12301
#                 R12310/S12311 限时礼包 (dbGift): status 2=可领取 3=已领取
#                        (RechargeConst.EDbgType: none=0 six=1 act=2 gain=3)
#                 R12390 各玩法今日次数统计 (暂未接玩法计数, 回空表)
#                 R19328 特惠礼包页 (RcgXFZG): stutas=1 开放; show_list 纯展示,
#                        客户端购买走 rechargeMoney (GM/支付), 无领取协议
#                 R19420 限时首充活动 (activity_id=5501, XsScUi): status 必须为 1 否则客户端删按钮;
#                        奖励 status: 2=可领 3=已领; S19421 {type,id} 领取 (res=0 弹 msg)
#   FundsCtrl   : R12303 基金页; status=2 常驻活动按钮; fund_list 只含已激活基金;
#                 fund_status=1 已激活; 档位可领条件 day>=奖励.day 且不在 reward_his;
#                 card_list 含 month_id 表示已购卡; S12304 {reward_id} 领基金档位
#
# 存档结构 (s.role 分片):
#   role['recharge'] = {
#     'reward_his': [int]      首充/超值礼包已领 (charge_first_acc_data['2'] 的 id, 12301/19420 共用)
#     'dfc_time': int          每日首充上次领取时间戳
#     'task_taken': [int]      VIP 任务已领奖 task_id
#     'gift_bought': [int]     VIP 礼包已购 gift_id
#     'limit_gift': [int]      限时礼包已领 gift_id (charge_time_limit_gift_data)
#     'funds': {fund_id: {'active_time': int, 'reward_his': [int]}},
#   }
import time

from gamedata import gd
from systems import handle
from systems.bag import add_currency_to_role, add_item_to_role
from systems.goldprice import legacy_gold, rmb_to_gold
from systems.social import push_attrs

# item_data group=17 资源伪道具 base_id -> role 顶层货币字段 (与 R12011 字段同名)
GROUP17_FIELD = {
    1: 'exp', 2: 'gold', 3: 'gold_bind', 4: 'coin', 5: 'hero_soul',
    6: 'prestige', 7: 'exploit', 8: 'explore', 9: 'contribution',
    12: 'vip_exp', 13: 'hero_exp', 14: 'travel', 16: 'ware_soul',
    17: 'strategy', 18: 'jade', 20: 'artifact_soul', 62: 'ancient_iron',
    63: 'knife_stone', 65: 'honour', 67: 'cloth', 69: 'sword_door',
    74: 'horse_soul', 84: 'military_exploit', 86: 'stargaze_score',
    88: 'nether_fruit', 89: 'crushed_stone',
}
FIELD_ICON = {v: k for k, v in GROUP17_FIELD.items()}  # 货币字段 -> 图标伪道具 id

FIRST_CHARGE_ACT_ID = 5501  # 客户端 XsScUi 固定 sd19420(5501)


def _now():
    return int(time.time())


def _is_today(ts):
    if not ts:
        return False
    t, n = time.localtime(ts), time.localtime()
    return (t.tm_year, t.tm_yday) == (n.tm_year, n.tm_yday)


def _save(role):
    return role.setdefault('recharge', {
        'reward_his': [], 'dfc_time': 0, 'task_taken': [],
        'gift_bought': [], 'limit_gift': [], 'funds': {},
    })


# ---- 配置表 ----

def _vip_levels():
    return gd.table('vip_data')['1']


def _vip_tasks():
    return gd.table('vip_data')['3']


def _vip_gifts():
    return gd.table('vip_data')['4']


def _products():
    return gd.table('charge_data')['product']


def _first_acc_base():
    return gd.table('charge_first_acc_data')['1']


def _first_acc_awards():
    return gd.table('charge_first_acc_data')['2']


def _fund_base():
    return gd.table('charge_fund_data')['1']


def _fund_awards():
    return gd.table('charge_fund_data')['2']


def _limit_gifts():
    return gd.table('charge_time_limit_gift_data')['1']


def _descriptors(raw):
    """奖励描述符 {"<序号>": {type,label,base_id?,bind?,num?}} -> list[dict]。"""
    if not isinstance(raw, dict):
        return []
    return [d for d in raw.values() if isinstance(d, dict) and d.get('label')]


def _loss_gold(loss):
    """loss 描述符中的官服元宝价 × 10 (官服 1 元 = 10 元宝 → 新服等价元宝)。"""
    if not isinstance(loss, dict):
        return 0
    for d in loss.values():
        if isinstance(d, dict) and d.get('type') == 'loss' and d.get('label') == 'gold':
            return legacy_gold(d.get('num') or 0)
    return 0


def _grant(s, award, rewards, fields):
    """发放一组 gain 描述符: 货币进 role 顶层字段, 道具进背包。
    rewards 收集 {base_id, num} 用于 R17021 弹窗, fields 收集货币字段用于 R12001。"""
    for d in _descriptors(award):
        if d.get('type') != 'gain':
            continue
        label, num = d.get('label'), int(d.get('num') or 0)
        if num <= 0:
            continue
        if label == 'item':
            base_id = int(d.get('base_id') or 0)
            field = GROUP17_FIELD.get(base_id)
            if field:  # 资源伪道具: 直接进钱包, 不占背包格
                add_currency_to_role(s.role, field, num)
                fields.add(field)
            else:
                add_item_to_role(s.role, base_id, num, int(d.get('bind') or 1))
            rewards.append({'base_id': base_id, 'num': num})
        else:
            add_currency_to_role(s.role, label, num)
            fields.add(label)
            icon = FIELD_ICON.get(label)
            if icon:
                rewards.append({'base_id': icon, 'num': num})


async def _after_grant(s, rewards, fields):
    merged = {}
    for r in rewards:
        merged[r['base_id']] = merged.get(r['base_id'], 0) + r['num']
    if merged:
        # R17021 notice_type=1: 领奖弹窗 (VIP/首充/基金/限时礼包全是领取类操作)
        await s.send(17021, {'notice_type': 1,
                             'list': [{'base_id': k, 'num': v} for k, v in merged.items()]})
    if fields:
        await push_attrs(s, sorted(fields))


def _vip_lev(role):
    """复活服 VIP 默认满级 10; GM/激活可升到 13。"""
    v = int(role.get('vip_lev') or 0)
    return v if v > 0 else 10


def _pay_gold(s, cost):
    """按元宝价扣款: 成功推 R12001 元宝属性, 余额不足返回 False。
    复活服定价: RMB 面值 × 100 = 元宝 (见 systems/goldprice.py)。"""
    if cost <= 0:
        return True
    have = int(s.role.get('gold', 0))
    if have < cost:
        return False
    s.role['gold'] = have - cost
    s.save_role()
    return True


# ============================ VIP (124xx) ============================

@handle(12401)
async def vip_info(s, d):
    sv = _save(s.role)
    vip = _vip_lev(s.role)
    cfg = _vip_levels().get(str(vip)) or {}
    task_list = []
    for tid in str(cfg.get('task_list') or '').split(','):
        if not tid or int(tid) in sv['task_taken']:
            continue
        tc = _vip_tasks().get(tid)
        if tc:  # 复活服: 未领任务直接进度拉满、可领取
            task_list.append({'task_id': int(tid),
                              'progress': int(tc.get('client_value') or 0), 'status': 1})
    await s.send(12401, {
        'vip_lv': vip, 'task_list': task_list,
        'buy_list': [{'gift_id': g} for g in sv['gift_bought']],
    })


@handle(12403)
async def vip_task_reward(s, d):
    sv = _save(s.role)
    tid = int(d.get('task_id') or 0)
    tc = _vip_tasks().get(str(tid))
    if not tc:
        return await s.send(12403, {'res': 0, 'msg': '任务不存在', 'task_id': tid})
    cfg = _vip_levels().get(str(_vip_lev(s.role))) or {}
    ids = [int(x) for x in str(cfg.get('task_list') or '').split(',') if x]
    if tid not in ids:
        return await s.send(12403, {'res': 0, 'msg': '非当前VIP等级任务', 'task_id': tid})
    if tid in sv['task_taken']:
        return await s.send(12403, {'res': 0, 'msg': '奖励已领取', 'task_id': tid})
    rewards, fields = [], set()
    _grant(s, tc.get('award'), rewards, fields)
    sv['task_taken'].append(tid)
    s.save_role()
    await s.send(12403, {'res': 1, 'msg': '', 'task_id': tid})
    await _after_grant(s, rewards, fields)


@handle(12404)
async def vip_gift_buy(s, d):
    """VIP 礼包购买: 元宝支付 (配置 loss.gold × 100, 原 RMB 价 1:100 换算), 达到 vip_lev 可购。"""
    sv = _save(s.role)
    gid = int(d.get('gift_id') or 0)
    cfg = next((v for v in _vip_gifts().values()
                if isinstance(v, dict) and int(v.get('gift_id') or 0) == gid), None)
    if not cfg:
        return await s.send(12404, {'res': 0, 'msg': '礼包不存在', 'gift_id': gid})
    if _vip_lev(s.role) < int(cfg.get('vip_lev') or 0):
        return await s.send(12404, {'res': 0, 'msg': 'VIP等级不足', 'gift_id': gid})
    if gid in sv['gift_bought']:
        return await s.send(12404, {'res': 0, 'msg': '礼包已购买', 'gift_id': gid})
    gold_cost = _loss_gold(cfg.get('loss'))
    if not _pay_gold(s, gold_cost):
        return await s.send(12404, {'res': 0,
                                    'msg': f'元宝不足, 需要 {gold_cost} 元宝',
                                    'gift_id': gid})
    rewards, fields = [], set()
    _grant(s, cfg.get('award'), rewards, fields)
    sv['gift_bought'].append(gid)
    s.save_role()
    await s.send(12404, {'res': 1, 'msg': '', 'gift_id': gid})
    await _after_grant(s, rewards, fields)


@handle(12405)
async def vip_activate(s, d):
    """激活 VIP: 客户端在任务全完成时发 当前+1; 复活服免费逐级激活。"""
    target = int(d.get('vip_lev') or 0)
    cur = _vip_lev(s.role)
    if str(target) not in _vip_levels():
        return await s.send(12405, {'res': 0, 'msg': '已达最高VIP等级', 'vip_lev': cur})
    if target <= cur:
        return await s.send(12405, {'res': 0, 'msg': '该VIP等级已激活', 'vip_lev': cur})
    if target != cur + 1:
        return await s.send(12405, {'res': 0, 'msg': '请逐级激活VIP', 'vip_lev': cur})
    s.role['vip_lev'] = target
    s.save_role()
    await push_attrs(s, ['vip_lev'])
    await s.send(12405, {'res': 1, 'msg': '', 'vip_lev': target})


# ============================ 充值 (123xx) ============================

@handle(12406)
async def recharge_gift_status(s, d):
    """充值档位「首充赠送」标记: 复活服全部标可领 (客户端显示赠送元宝)。"""
    reward_list = [{'id': int(p['id'])} for p in _products().values()
                   if isinstance(p, dict) and int(p.get('gift') or 0) > 0]
    await s.send(12406, {'reward_list': reward_list})


@handle(12301)
async def recharge_info(s, d):
    """首充/超值礼包状态。six_time/hundred_time 恒 0: 客户端按日期差算「明日再来」,
    恒 0 时日期差极大, 每档都可直接领 (复活服全免费)。"""
    sv = _save(s.role)
    await s.send(12301, {
        'reward_his': [{'reward_id': r} for r in sv['reward_his']],
        'is_reward_dfc': 1 if _is_today(sv['dfc_time']) else 0,
        'six_time': 0, 'hundred_time': 0,
    })


@handle(12302)
async def recharge_claim(s, d):
    """领取首充/超值礼包: type1=超值6元系列(award_id 1,2,3) type2=超值100元系列(4,5,6)
    type3=每日首充(award_id 7)。复活服改为元宝支付: type1=600元宝, type2=10000元宝, type3=免费。"""
    sv = _save(s.role)
    typ, rid = int(d.get('type') or 0), int(d.get('reward_id') or 0)
    base = {int(v['type']): v for v in _first_acc_base().values()
            if isinstance(v, dict) and v.get('type')}
    awards = _first_acc_awards()

    def fail(msg):
        return s.send(12302, {'res': 0, 'msg': msg, 'reward_id': rid})

    # 元宝价格表 (复活服定价)
    GOLD_COST = {1: 600, 2: 10000, 3: 0}
    cost = GOLD_COST.get(typ, 0)

    if typ == 3:
        row = base.get(3)
        if not row or rid != int(row.get('award_id') or 0):
            return await fail('奖励不存在')
        if _is_today(sv['dfc_time']):
            return await fail('今日已领取, 请明日再来')
        award = awards.get(str(rid))
        if not award:
            return await fail('奖励配置缺失')
        rewards, fields = [], set()
        _grant(s, award.get('award'), rewards, fields)
        sv['dfc_time'] = _now()
    elif typ in (1, 2):
        row = base.get(typ)
        ids = [int(x) for x in str(row.get('award_id') or '').split(',') if x] if row else []
        if rid not in ids:
            return await fail('奖励不存在')
        if rid in sv['reward_his']:
            return await fail('奖励已领取')
        if ids.index(rid) != sum(1 for x in ids if x in sv['reward_his']):
            return await fail('请先领取前一档奖励')
        award = awards.get(str(rid))
        if not award:
            return await fail('奖励配置缺失')
        # 扣元宝 (元宝价 = GOLD_COST, 与 1:100 换算一致)
        if cost > 0:
            if not _pay_gold(s, cost):
                return await fail(f'元宝不足, 需要 {cost} 元宝')
            await push_attrs(s, ['gold'])
        rewards, fields = [], set()
        _grant(s, award.get('award'), rewards, fields)
        sv['reward_his'].append(rid)
    else:
        return await fail('未知类型')
    s.save_role()
    await s.send(12302, {'res': 1, 'msg': '', 'reward_id': rid})
    await _after_grant(s, rewards, fields)


@handle(12310)
async def limit_gift_info(s, d):
    """限时礼包 (dbGift): 复活服逐个开放, 状态 2=可领取; 全部领完则 is_show=0。"""
    sv = _save(s.role)
    cur = next((g for g in sorted(_limit_gifts().values(), key=lambda v: int(v.get('gift_id') or 0))
                if isinstance(g, dict) and int(g.get('gift_id') or 0) not in sv['limit_gift']), None)
    if not cur:
        return await s.send(12310, {'is_show': 0, 'status': 0, 'record_id': 0,
                                    'list': [], 'is_alert': 0, 'end_time': 0})
    lst = [{'item_id': int(x.get('base_id') or 0), 'num': int(x.get('num') or 0)}
           for x in _descriptors(cur.get('award')) if x.get('label') == 'item']
    await s.send(12310, {
        'is_show': 1, 'status': 2, 'record_id': int(cur.get('gift_id') or 0),
        'list': lst, 'is_alert': 0,
        'end_time': _now() + int(cur.get('time') or 7200),
    })


@handle(12311)
async def limit_gift_buy(s, d):
    """购买限时礼包: 元宝支付 (配置 price × 100, 原 RMB 价 1:100 换算)。"""
    sv = _save(s.role)
    cur = next((g for g in sorted(_limit_gifts().values(), key=lambda v: int(v.get('gift_id') or 0))
                if isinstance(g, dict) and int(g.get('gift_id') or 0) not in sv['limit_gift']), None)
    if not cur:
        return await s.send(12311, {'res': 0, 'msg': '礼包不存在或已领取'})
    gold_cost = rmb_to_gold(cur.get('price') or 0)
    if not _pay_gold(s, gold_cost):
        return await s.send(12311, {'res': 0, 'msg': f'元宝不足, 需要 {gold_cost} 元宝'})
    await push_attrs(s, ['gold'])
    rewards, fields = [], set()
    _grant(s, cur.get('award'), rewards, fields)
    sv['limit_gift'].append(int(cur.get('gift_id') or 0))
    s.save_role()
    await s.send(12311, {'res': 1, 'msg': ''})
    await _after_grant(s, rewards, fields)


@handle(12390)
async def recharge_stat(s, d):
    """各玩法今日次数统计 (招募/寻宝等): 玩法计数未接入, 回空表。"""
    await s.send(12390, {'stat_list': []})


@handle(19328)
async def special_offer(s, d):
    """特惠礼包页 (RcgXFZG): 纯展示, 客户端购买走充值入口; 复活服全量展示限时礼包配置。"""
    sv = _save(s.role)
    show_list = []
    for g in sorted(_limit_gifts().values(), key=lambda v: int(v.get('gift_id') or 0)):
        if not isinstance(g, dict):
            continue
        gid = int(g.get('gift_id') or 0)
        items = [{'base_id': int(x.get('base_id') or 0), 'quantity': int(x.get('num') or 0)}
                 for x in _descriptors(g.get('award')) if x.get('label') == 'item']
        show_list.append({
            'gift_id': gid, 'gift_name': str(g.get('name') or ''),
            'buy_num': 1 if gid in sv['limit_gift'] else 0,
            'limit_num': int(g.get('purchase') or 1),
            'worth': rmb_to_gold(g.get('price') or 0) * 10, 'cost': rmb_to_gold(g.get('price') or 0),
            'items': items,
        })
    await s.send(19328, {'stutas': 1, 'end_time': _now() + 7 * 86400,
                         'show_list': show_list})


# ============================ 限时首充活动 (19420/19421) ============================

@handle(19420)
async def first_charge_act(s, d):
    """限时首充活动 (activity_id=5501): 两组充值档位, 奖励同 12301 系列共用 reward_his。
    复活服未领档位全部 status=2 (可领)。"""
    sv = _save(s.role)
    act_id = int(d.get('activity_id') or 0)
    if act_id != FIRST_CHARGE_ACT_ID:
        return await s.send(19420, {'activity_id': act_id, 'unique_id': 0,
                                    'start_time': 0, 'end_time': 0, 'status': 0,
                                    'entrance': 0, 'charge': 0, 'list': []})
    base = {int(v['type']): v for v in _first_acc_base().values()
            if isinstance(v, dict) and v.get('type')}
    awards = _first_acc_awards()
    lst = []
    for typ in (1, 2):
        row = base.get(typ) or {}
        ids = [int(x) for x in str(row.get('award_id') or '').split(',') if x]
        rl = []
        for rid in ids:
            cfg = awards.get(str(rid)) or {}
            award = [{'base_id': int(x.get('base_id') or 0), 'quantity': int(x.get('num') or 0)}
                     for x in _descriptors(cfg.get('award')) if x.get('label') == 'item']
            rl.append({'reward_id': rid,
                       'status': 3 if rid in sv['reward_his'] else 2,
                       'day': int(cfg.get('day') or 0), 'award': award})
        lst.append({'type': typ, 'need_charge': int(row.get('charge') or 0),
                    'reward_list': rl})
    await s.send(19420, {'activity_id': act_id, 'unique_id': 1, 'start_time': 0,
                         'end_time': _now() + 30 * 86400, 'status': 1,
                         'entrance': 0, 'charge': 0, 'list': lst})


@handle(19421)
async def first_charge_act_claim(s, d):
    """领取限时首充档位: 与 S12302 type1/2 共用 reward_his。"""
    sv = _save(s.role)
    typ, rid = int(d.get('type') or 0), int(d.get('id') or 0)
    cfg = _first_acc_awards().get(str(rid))
    if not cfg or int(cfg.get('type') or 0) != typ:
        return await s.send(19421, {'res': 0, 'msg': '奖励不存在', 'type': typ, 'id': rid})
    if rid in sv['reward_his']:
        return await s.send(19421, {'res': 0, 'msg': '奖励已领取', 'type': typ, 'id': rid})
    rewards, fields = [], set()
    _grant(s, cfg.get('award'), rewards, fields)
    sv['reward_his'].append(rid)
    s.save_role()
    await s.send(19421, {'res': 1, 'msg': '', 'type': typ, 'id': rid})
    await _after_grant(s, rewards, fields)


# ============================ 基金 (12303/12304) ============================

@handle(12303)
async def fund_info(s, d):
    """基金页: 复活服直接激活全部基金 (charge_fund_data['1']), 天数拉满,
    所有档位可领。status=2 → 客户端常驻活动按钮。"""
    sv = _save(s.role)
    now = _now()
    fund_list, cards = [], []
    for fid, cfg in sorted(_fund_base().items(), key=lambda kv: int(kv[0])):
        if not isinstance(cfg, dict):
            continue
        days = int(cfg.get('day') or 30)
        f = sv['funds'].setdefault(fid, {'active_time': now, 'reward_his': []})
        fund_list.append({
            'id': int(cfg.get('fund_id') or int(fid)), 'day': days,
            'reward_his': [{'reward_id': r} for r in f['reward_his']],
            'term_id': 0, 'active_time': f['active_time'],
            'expire_time': now + days * 86400, 'fund_status': 1,
        })
        card = int(cfg.get('month_id') or 0)
        if card and not any(c['id'] == card for c in cards):
            cards.append({'id': card})
    s.save_role()  # 首次访问落库激活时间
    await s.send(12303, {'fund_list': fund_list, 'card_list': cards,
                         'buy_start_time': 0, 'buy_end_time': 0, 'status': 2})


@handle(12304)
async def fund_reward(s, d):
    """领取基金档位: 奖励来自 charge_fund_data['2'][reward_id].award。"""
    sv = _save(s.role)
    rid = int(d.get('reward_id') or 0)
    cfg = _fund_awards().get(str(rid))
    if not cfg:
        return await s.send(12304, {'res': 0, 'msg': '奖励不存在', 'reward_id': rid})
    fid = str(cfg.get('fund_id') or 0)
    base = _fund_base().get(fid)
    f = sv['funds'].get(fid)
    if not base or not f:
        return await s.send(12304, {'res': 0, 'msg': '基金未激活', 'reward_id': rid})
    if int(cfg.get('day') or 0) > int(base.get('day') or 30):
        return await s.send(12304, {'res': 0, 'msg': '未到达领取天数', 'reward_id': rid})
    if rid in f['reward_his']:
        return await s.send(12304, {'res': 0, 'msg': '奖励已领取', 'reward_id': rid})
    rewards, fields = [], set()
    _grant(s, cfg.get('award'), rewards, fields)
    f['reward_his'].append(rid)
    s.save_role()
    await s.send(12304, {'res': 1, 'msg': '', 'reward_id': rid})
    await _after_grant(s, rewards, fields)
