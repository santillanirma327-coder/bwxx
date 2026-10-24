# 挑战类玩法第二弹: 群雄逐鹿 (14241~14254) + 演武场 (31801~31821) +
# 过关斩将/跑男 (11301~11313)
#
# 客户端语义 (main.beautified.js WarlordsCtrl / DzrCtrl / RgManCtrl 为准):
#
# ── 群雄逐鹿 (WarlordsCtrl, WarlMainUi 五页签: 竞赛王者/我的竞赛/竞猜/32强赛/冠军赛) ──
#   官服每周二/四 21:00 开赛 (选拔赛 7 场 + 32 强淘汰), 本服简化为「常开」:
#   status=1(开启中), battle_status=1(竞猜阶段), end_time=当天 21:00。
#   S14241 -> R14241 赛事状态 (status==2 客户端清空我的竞赛数据)
#   S14242 -> R14242 {list, record_id, is_join}: 我的竞赛对阵, 局域网简化回空对阵,
#             is_join 按是否提交过阵容 (S14253)
#   S14243 -> R14243 {list[2], guess_coin, guess_tar_id, ...}: 竞猜对阵 =
#             每日战力榜前 2 名玩家 (不足 2 人回空), guess_coin 低于 100 补足 100
#   S14244 -> R14244 {list}: 32 强赛程, 选拔赛阶段回空
#   S14245 {id,num} -> R14245 {res,msg,id,guess_coin}: 竞猜下注, 简化立即开奖
#             (双方战力 x0.9~1.1 判胜), 猜对返还 1.5 倍 (净赚 0.5 倍), 猜错扣注,
#             另推 R14252 {coin} (客户端弹竞猜币获得框) + 记入 S14254 竞猜记录
#   S14246 -> R14246 {rank, max_rank, worship, top_list[32], is_recent_record}:
#             排行榜 = 真实玩家按武将总战力降序; worship=自己被膜拜总数;
#             is_recent_record=1 (为 0 时客户端会额外弹「上届战报」窗)
#   S14247 {pos} -> R14247 {res,msg,pos}: 膜拜 top_list[pos], 每名次每日 1 次,
#             奖励铜钱 x20000 (配置表无膜拜奖励项, 私服自定)
#   S14248 {stage,role_id} -> R14248 战绩录像, 回空
#   S14249 -> R14249 {rank, join, win}: 我的战绩 (win 取竞猜猜对次数)
#   S14253 {list[{pos,id}]} -> R14253 {res,msg}: 保存逐鹿阵容 (WarlMyCtUi 拖拽后提交)
#   S14254 -> R14254 {list}: 我的竞猜记录 (parseJc 逐字段消费)
#
# ── 演武场 (DzrCtrl, 跨服多队竞技场, 本服单机化) ──
#   S31801 -> R31801 基础信息: point/status/open_time/end_time/my_rank_lev/
#             history_top_pos/enemy_list[3]/target_awards/total_num/log_read_st
#             (rd31801 逐字段消费; status=0 显示 open_time 倒计时, 1 显示 end_time)
#   S31802 {order,id} -> R31802 {res,msg,order,id} + R31803 挑战结果 + R31816
#             次数 + R31821 积分/段位 + R31801 刷新; 消耗演武令(1000110)x3
#             (客户端 sd31819 前自查 >=3); all_result: 1=攻方胜 -1=守方胜
#   S31804 -> R31804 {res,msg} + R31805 {enemy_list}: 换一批对手
#   S31806 {num} -> R31806 {res,msg,num,status}: 挑战次数目标奖励
#             (kf_multiarena_data.targetreward; 状态 0=未达成 1=已领 2=可领)
#   S31808: 战报已读 (无 R31808, 只落存档); R31807 被打红点推送
#   S31809 -> R31809 战报列表; S31810 {id} -> R31810 录像 (回空)
#   S31811 -> R31811 前三名 (膜拜列表); S31812 {rank,id} 膜拜, 每日限 3 次,
#             奖励龙战币(72) x worship_gain
#   S31813 -> R31813 排行榜 (point 降序, rank_num=100)
#   S31814 {type} -> R31814 队伍布阵 (type=1 进攻 26~28 / type=2 防守 29~31)
#   S31815 {type,list} 保存布阵; S31817 {type1,type2} 隐藏队伍
#   S31819 {order,id} -> R31819 挑战前双方三队阵容预览
#   S31820 {type} -> R31820 自己队伍明细 (dzrFsUi 防守布阵界面)
#   开放日/结算等参数取 kf_multiarena_data.key (week_days=[2,4,6], 周六 23:00 结算);
#   段位 my_rank_lev = 积分榜名次; 敌人 = 积分榜前后真人 + 远征机器人(unit_data
#   400055~400100) 补齐 3 人。
#
# ── 过关斩将/跑男 (RgManCtrl) ──
#   普通模式 (is_hard=0) = dungeon_data type 1 「过关斩将N层」(1010001~1011200),
#   进度与 dungeon.py 共享 role['dungeon'].his (普通模式实际战斗走 S11001);
#   困难模式 (is_hard=1) = hard_tower_data sheet2 (1~1200 双队), 进度独立存
#   role['rgman']。每日免费完成 2 次 (对齐 typeConfig type=1), 元宝购买:
#   普通按 dungeon costConfig type=1, 困难按 hard_tower_data sheet4。
#   S11301 {is_hard} -> R11301 {is_hard, id(当前关), free/buy/day_buy/day_free
#             _complete_times, list[{id,hero_base_id,is_pass}], draw_list[{id,status}]}
#             draw status: 0=未达成 1=可领 2=已领 (客户端映射 2/1/3 显示)
#   S11302 {is_hard,id} -> R11302 敌方阵容预览 (普通取 unit_data, 困难的
#             unit_id_1/2 不在 unit_data 中, 用同序号普通关单位放大等级合成)
#   S11303 -> R11303 最低战力通关记录: 局域网回空记录 + 自己战力
#   S11304 {id} -> R11304 困难模式挑战结算 (双队 2 战 2 胜制, 战力 x0.9~1.1),
#             通关才扣次数并发 award+first_award
#   S11305 {id,index} -> R11305 战斗分场确认 (回显)
#   S11306 {is_hard,id} -> R11306 扫荡上一关 (普通=dungeon 结算, 困难=直接发奖)
#   S11307 {is_hard,buy_type} -> R11307 元宝购买完成次数
#   S11308 {is_hard,id} -> R11308 领取关卡宝箱 (普通=dungeon pass_award 里程碑,
#             与 S11006 共享领取状态; 困难=hard_tower sheet3 gain)
#   S11309 {list} 保存困难双队布阵 -> R11309 {res,msg}; S11310 -> R11310 查询
#   S11311 -> R11311 {status}: 困难模式开关, 恒 1 (开启)
#   S11312 {id,index} -> R11312 录像请求 (回 res=1); S11313 无 R11313, 静默
#
# 存档:
#   全服 store.data['warlords'] = {'worship': {rid: n}, 'pair_day', 'pair': [rid,rid]}
#       store.data['dzr'] = {'next_log_id': n, 'thumbs': {rid: n}}
#   个人 role['warlords'] = {'emb': {pos:hid}, 'guess_coin', 'join', 'win',
#       'max_rank', 'bets': [...], 'worship_day', 'worshiped': [pos]}
#       role['dzr'] = {'point', 'day', 'total_num', 'claimed', 'enemies', 'logs',
#       'log_read_st', 'seed', 'emb': {type: {pos:hid}}, 'hide': [type],
#       'thumb_day', 'thumbs': [rank], 'history_top'}
#       role['rgman'] = {'hard_pass', 'day', 'free_used', 'buy', 'buy_used',
#       'draws': [id], 'emb': {type: {pos:hid}}}
import random
import re
import time

from save import store
import online
from gamedata import gd
from systems import battle, handle
from systems.bag import (RES_ID_LABEL, RES_ITEM_ID, add_currency_to_role,
                         add_item_to_role, role_bag)
from systems.hero import ensure_heroes, hero_base, hero_to_proto
from systems.social import push_attrs

# ============================ 公共 ============================


def _today():
    return time.strftime('%Y-%m-%d')


def _day_start():
    lt = time.localtime()
    return int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)))


def _weekday():
    """周一=1 .. 周日=7 (配置表口径)。"""
    return time.localtime().tm_wday + 1


def _hero_fc(h):
    if h.get('fc'):
        return int(h['fc'])
    try:
        return int(hero_to_proto(h)['fc'])
    except Exception:
        return 0


def _fight_capacity(role):
    return sum(_hero_fc(h) for h in ensure_heroes(role))


def _roll_win(my_fc, foe_fc):
    """简化判胜: 双方战力 x 0.9~1.1 浮动, 高者胜。"""
    return max(1, my_fc) * random.uniform(0.9, 1.1) \
        >= max(1, foe_fc) * random.uniform(0.9, 1.1)


_UNIT_IDX = None


def _unit_heroes(unit_id):
    """unit_data.hero 中 id==unit_id 的敌方阵容 (pos 1~6)。"""
    global _UNIT_IDX
    if _UNIT_IDX is None:
        _UNIT_IDX = {}
        for h in gd.table('unit_data')['hero'].values():
            _UNIT_IDX.setdefault(int(h.get('id') or 0), []).append(h)
    return _UNIT_IDX.get(int(unit_id), [])


def _unit_boss(unit_id):
    row = gd.table('unit_data')['unit'].get(str(int(unit_id)))
    return int(row.get('hero_base_id') or 0) if row else 0


def _unit_brief(h, lev_scale=1, lev_add=0):
    """unit_data.hero 条目 -> R11302/R11304 敌方武将摘要。"""
    bid = int(h.get('hero_base_id') or 0)
    base = hero_base(bid) or {}
    return {
        'pos': int(h.get('pos') or 0), 'base_id': bid,
        'lev': min(600, int(h.get('lev') or 1) * lev_scale + lev_add),
        'star': int(h.get('star') or 1), 'stage': 0,
        'weak_lev': int(h.get('wake_lev') or 0),
        'realm': int(base.get('realm') or 0),
    }


def _my_brief(pos, h):
    base = hero_base(int(h.get('base_id') or 0)) or {}
    return {
        'pos': pos, 'base_id': int(h.get('base_id') or 0),
        'lev': int(h.get('lev') or 1), 'star': int(h.get('star') or 1),
        'stage': int(h.get('stage') or 0),
        'weak_lev': int(h.get('wake_lev') or 0),
        'realm': int(base.get('realm') or 0),
    }


async def _grant(s, cluster, popup=False):
    """发一串 gain 描述符并推 R17001/R17021/R12001, 返回 [{base_id, num}] 图标列表。
    (与 dungeon._grant 同规则, 额外返回奖励列表供 R11304.reward 使用;
    popup=True 时 R17021 用 notice_type=1 领奖弹窗, 否则 notice_type=2 静默飘字)"""
    rewards, items, fields = [], [], []
    if isinstance(cluster, dict):
        for desc in cluster.values():
            if not isinstance(desc, dict) or desc.get('type') not in (None, 'gain'):
                continue
            label, num = desc.get('label'), int(desc.get('num') or 0)
            if not label or num <= 0:
                continue
            if label == 'item':
                base_id = int(desc.get('base_id') or 0)
                if base_id in RES_ID_LABEL:
                    label = RES_ID_LABEL[base_id]  # 资源伪道具 (铜钱/武将经验等)
                else:
                    it = add_item_to_role(s.role, base_id, num,
                                          int(desc.get('bind') or 1))
                    items.append(it)
                    rewards.append({'base_id': base_id, 'num': num})
                    continue
            if label == 'exp':
                from systems.hangup import _grant_exp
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
    merged = {}
    for r in rewards:
        merged[r['base_id']] = merged.get(r['base_id'], 0) + r['num']
    out = [{'base_id': k, 'num': v} for k, v in merged.items()]
    if out:
        await s.send(17021, {'notice_type': 1 if popup else 2, 'list': out})
    if fields:
        await push_attrs(s, list(dict.fromkeys(fields)))
    return out


def _count_item(role, base_id):
    return sum(int(it['quantity']) for it in role_bag(role)['items']
               if int(it['base_id']) == base_id)


async def _consume_item(s, base_id, num):
    """按 base_id 扣道具 (调用方先 _count_item 校验), 并推 R17001/R17002 变更。"""
    b = role_bag(s.role)
    left, changed = num, []
    for it in list(b['items']):
        if int(it['base_id']) != base_id:
            continue
        take = min(int(it['quantity']), left)
        it['quantity'] -= take
        left -= take
        changed.append(it)
        if it['quantity'] <= 0:
            b['items'].remove(it)
        if left <= 0:
            break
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


# ============================ 群雄逐鹿 ============================

WL_TOP_N = 32            # 排行榜人数 (32 强赛制)
WL_GUESS_BASE = 100      # 竞猜币保底 (规则: 低于 100 补足 100)
WL_GUESS_ITEM = 1000170  # 竞猜币 (on14252 弹框道具)
WL_WORSHIP_COIN = 20000  # 膜拜奖励铜钱 (配置表未给, 私服自定)
WL_ROBOT_ID_BASE = 9200000000


def _wl_global():
    return store.data.setdefault('warlords', {'worship': {}, 'pair_day': '',
                                              'pair': []})


def _role_wl(role):
    w = role.setdefault('warlords', {})
    w.setdefault('emb', {})
    w.setdefault('guess_coin', WL_GUESS_BASE)
    w.setdefault('join', 0)
    w.setdefault('win', 0)
    w.setdefault('max_rank', 0)
    w.setdefault('bets', [])
    if w.get('worship_day') != _today():
        w['worship_day'] = _today()
        w['worshiped'] = []
    return w


def _wl_end_time():
    """当天 21:00 (已过则次日 21:00), 客户端只拿来做倒计时。"""
    lt = time.localtime()
    base = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 21, 0, 0, 0, 0, -1))
    if base <= time.time():
        base += 86400
    return int(base)


def _wl_ranking():
    """真实玩家按总战力降序: [(rid, role, fc)]。"""
    rows = [(int(r.get('rid') or 0), r, _fight_capacity(r))
            for r in store.all_roles()]
    rows.sort(key=lambda x: -x[2])
    return rows


def _wl_top_list(role, w):
    g = _wl_global()
    out = []
    for i, (rid, r, fc) in enumerate(_wl_ranking()[:WL_TOP_N]):
        out.append({
            'pos': i + 1, 'role_id': rid, 'name': str(r.get('name') or ''),
            'lev': int(r.get('lev') or 1), 'fc': max(1, fc), 'looks': [],
            'worship': int(g['worship'].get(str(rid), 0)),
            'is_worship': 1 if (i + 1) in w['worshiped'] else 0,
        })
    return out


def _wl_my_rank(role):
    my_rid = int(role.get('rid') or 0)
    for i, (rid, _, _fc) in enumerate(_wl_ranking()):
        if rid == my_rid:
            return i + 1
    return 0


def _wl_guess_pair():
    """每日竞猜对阵: 战力榜前 2 名 (不足 2 人返回 [])。"""
    g = _wl_global()
    if g.get('pair_day') != _today():
        g['pair_day'] = _today()
        g['pair'] = [rid for rid, _, _ in _wl_ranking()[:2]]
    return [store.find_role_by_rid(rid) for rid in g['pair']
            if store.find_role_by_rid(rid)]


def _wl_player_entry(role, win=0):
    """R14242/R14243 对阵条目: 逐鹿阵容 (无则战力前 6) 全量武将协议。"""
    heroes = ensure_heroes(role)
    owned = {int(h['id']): h for h in heroes if h and h.get('id')}
    emb = (role.get('warlords') or {}).get('emb') or {}
    pos_list = []
    for p, hid in emb.items():
        try:
            p, hid = int(p), int(hid)
        except (TypeError, ValueError):
            continue
        if 1 <= p <= 6 and hid in owned:
            pos_list.append({'pos': p, 'id': hid})
    if not pos_list:
        top = sorted(owned.values(), key=lambda h: -_hero_fc(h))[:6]
        pos_list = [{'pos': i + 1, 'id': int(h['id'])} for i, h in enumerate(top)]
    pos_list.sort(key=lambda it: it['pos'])
    return {
        'role_id': int(role.get('rid') or 0), 'name': str(role.get('name') or ''),
        'lev': int(role.get('lev') or 1), 'fc': max(1, _fight_capacity(role)),
        'hero_list': [hero_to_proto(owned[p['id']]) for p in pos_list],
        'looks': [], 'pos_list': pos_list, 'win': win,
    }


@handle(14241)
async def warlords_status(s, d):
    """赛事状态: 本服常开 (status=1 开启中, battle_status=1 竞猜阶段)。"""
    if not s.role:
        return
    await s.send(14241, {
        'status': 1, 'stage': 1, 'battle_status': 1,
        'battle_status_end_time': 0, 'trial_loop': 1, 'battle_loop': 1,
        'end_time': _wl_end_time(),
    })


@handle(14242)
async def warlords_my_match(s, d):
    """我的竞赛: 局域网无真实赛程, 回空对阵; is_join = 是否提交过阵容。"""
    if not s.role:
        return
    w = _role_wl(s.role)
    await s.send(14242, {'list': [], 'record_id': 0,
                         'is_join': 1 if w['emb'] else int(w['join'])})


@handle(14243)
async def warlords_guess(s, d):
    """竞猜: 每日战力前 2 名对阵; 竞猜币低于 100 补足 100 (规则 2)。"""
    if not s.role:
        return
    w = _role_wl(s.role)
    if int(w['guess_coin']) < WL_GUESS_BASE:
        w['guess_coin'] = WL_GUESS_BASE
        s.save_role()
    pair = _wl_guess_pair()
    bet = next((b for b in w['bets'] if b.get('day') == _today()), None)
    await s.send(14243, {
        'list': [_wl_player_entry(r) for r in pair],
        'guess_coin': int(w['guess_coin']),
        'guess_tar_id': int(bet['tar']) if bet else 0,
        'guess_tar_coin': int(bet['num']) if bet else 0,
        'record_id': 0,
    })


@handle(14244)
async def warlords_bracket(s, d):
    """32 强赛程: 选拔赛阶段回空。"""
    if not s.role:
        return
    await s.send(14244, {'list': []})


@handle(14245)
async def warlords_bet(s, d):
    """竞猜下注: 简化立即开奖 (双方战力 x0.9~1.1), 猜对净赚 0.5 倍, 猜错扣注。"""
    if not s.role:
        return
    role, w = s.role, _role_wl(s.role)
    try:
        tid, num = int(d.get('id') or 0), int(d.get('num') or 0)
    except (TypeError, ValueError):
        tid, num = 0, 0

    async def fail(msg):
        await s.send(14245, {'res': 0, 'msg': msg, 'id': tid,
                             'guess_coin': int(w['guess_coin'])})

    pair = _wl_guess_pair()
    if len(pair) < 2:
        return await fail('当前没有可竞猜的比赛')
    if tid not in [int(r['rid']) for r in pair]:
        return await fail('竞猜目标不在本场对阵中')
    if any(b.get('day') == _today() for b in w['bets']):
        return await fail('本轮已下注，无法更改')
    if num < 1:
        return await fail('下注数量无效')
    if int(w['guess_coin']) < WL_GUESS_BASE:
        w['guess_coin'] = WL_GUESS_BASE
    old = int(w['guess_coin'])
    if num > old:
        return await fail('竞猜币不足')

    p1, p2 = pair
    tar = store.find_role_by_rid(tid)
    foe = p2 if int(p1['rid']) == tid else p1
    win = _roll_win(_fight_capacity(tar), _fight_capacity(foe))
    new = old + num // 2 if win else old - num
    w['guess_coin'] = new
    if win:
        w['win'] = int(w.get('win') or 0) + 1
    w['bets'].insert(0, {
        'day': _today(), 'tar': tid, 'num': num,
        'id1': int(p1['rid']), 'name1': str(p1.get('name') or ''),
        'id2': int(p2['rid']), 'name2': str(p2.get('name') or ''),
        'win1': 1 if win == (tid == int(p1['rid'])) else 0,
        'old': old, 'new': new, 'result': 1 if win else 0,
        'time': int(time.time()),
    })
    del w['bets'][50:]
    s.save_role()
    await s.send(14245, {'res': 1, 'msg': '', 'id': tid, 'guess_coin': new})
    await s.send(14252, {'coin': abs(new - old)})


@handle(14246)
async def warlords_rank(s, d):
    """排行榜: 真实玩家按总战力降序取前 32。"""
    if not s.role:
        return
    role, w = s.role, _role_wl(s.role)
    rank = _wl_my_rank(role)
    if rank and (not w['max_rank'] or rank < int(w['max_rank'])):
        w['max_rank'] = rank
        s.save_role()
    g = _wl_global()
    await s.send(14246, {
        'rank': rank, 'max_rank': int(w['max_rank'] or rank),
        'worship': int(g['worship'].get(str(int(role.get('rid') or 0)), 0)),
        'top_list': _wl_top_list(role, w),
        'is_recent_record': 1,
    })


@handle(14247)
async def warlords_worship(s, d):
    """膜拜竞赛王者: 每名次每日 1 次, 奖励铜钱 (配置表未给, 私服自定)。"""
    if not s.role:
        return
    role, w = s.role, _role_wl(s.role)
    try:
        pos = int(d.get('pos') or 0)
    except (TypeError, ValueError):
        pos = 0

    async def fail(msg):
        await s.send(14247, {'res': 0, 'msg': msg, 'pos': pos})

    top = _wl_top_list(role, w)
    entry = next((t for t in top if t['pos'] == pos), None)
    if not entry:
        return await fail('膜拜对象不存在')
    if pos in w['worshiped']:
        return await fail('今日已膜拜过该玩家')
    w['worshiped'].append(pos)
    g = _wl_global()
    key = str(entry['role_id'])
    g['worship'][key] = int(g['worship'].get(key, 0)) + 1
    add_currency_to_role(role, 'coin', WL_WORSHIP_COIN)
    s.save_role()
    store.save()
    await push_attrs(s, ['coin'])
    await s.send(14247, {'res': 1, 'msg': '', 'pos': pos})


@handle(14248)
async def warlords_history(s, d):
    """玩家战绩录像: 局域网无录像, 回空。"""
    if not s.role:
        return
    await s.send(14248, {'his_list': [], 'record_id': 0})


@handle(14249)
async def warlords_my_stats(s, d):
    """我的战绩: rank=当前战力榜名次, join=是否报名, win=竞猜猜对次数。"""
    if not s.role:
        return
    w = _role_wl(s.role)
    await s.send(14249, {
        'rank': _wl_my_rank(s.role),
        'join': 1 if w['emb'] else int(w['join']),
        'win': int(w.get('win') or 0),
    })


@handle(14253)
async def warlords_save_emb(s, d):
    """保存逐鹿阵容 (WarlMyCtUi 拖拽后提交 {pos, id} 列表)。"""
    if not s.role:
        return
    role, w = s.role, _role_wl(s.role)
    owned = {int(h['id']) for h in ensure_heroes(role) if h and h.get('id')}
    emb, seen = {}, set()
    for it in d.get('list') or []:
        try:
            pos, hid = int(it.get('pos') or 0), int(it.get('id') or 0)
        except (TypeError, ValueError, AttributeError):
            continue
        if not 1 <= pos <= 6 or pos in emb or hid in seen or hid not in owned:
            continue
        emb[pos] = hid
        seen.add(hid)
    if not emb:
        return await s.send(14253, {'res': 0, 'msg': '至少上阵一个武将'})
    w['emb'] = {str(p): h for p, h in emb.items()}
    w['join'] = 1
    s.save_role()
    await s.send(14253, {'res': 1, 'msg': ''})


@handle(14254)
async def warlords_my_bets(s, d):
    """我的竞猜记录 (parseJc 逐字段消费)。"""
    if not s.role:
        return
    w = _role_wl(s.role)
    lst = []
    for b in w['bets']:
        lst.append({
            'id1': int(b['id1']), 'zone_id1': 1, 'name1': b['name1'],
            'looks1': [], 'guess_coin1': int(b['num']) if b['tar'] == b['id1'] else 0,
            'res1': int(b['win1']),
            'id2': int(b['id2']), 'zone_id2': 1, 'name2': b['name2'],
            'looks2': [], 'guess_coin2': int(b['num']) if b['tar'] == b['id2'] else 0,
            'res2': 1 - int(b['win1']),
            'old_coin': int(b['old']), 'new_coin': int(b['new']),
            'result': int(b['result']), 'time': int(b['time']),
        })
    await s.send(14254, {'list': lst})


# ============================ 演武场 ============================

DZR_OPEN_LEV = 60          # GlobalConst.EFunOpenLevel.dzr (私服放宽, 官服 115)
DZR_ROBOT_ID_BASE = 9100000000
DZR_POINT_WIN = 12         # 挑战胜利积分 (对齐竞技场)
DZR_POINT_LOSE = -8
DZR_DEF_POINT_LOSE = -6
DZR_ATK_TYPES = (26, 27, 28)   # ComEmbattle 进攻三队
DZR_DEF_TYPES = (29, 30, 31)   # ComEmbattle 防守三队
DZR_LOG_MAX = 20

# 战报 result: 1=胜 2=败 (客户端 rd31809 按角色位取)
ST_WAIT, ST_SEE, ST_NONE = 0, 1, 2      # log_read_st
AW_DOING, AW_HAVE, AW_CAN = 0, 1, 2     # target_awards status


def _dzr_conf():
    try:
        return gd.table('kf_multiarena_data')['key']
    except Exception:
        return {}


def _dzr_key(name, default=0):
    row = _dzr_conf().get(name) or {}
    return row.get('val', default)


def _dzr_key_int(name, default=0):
    try:
        return int(_dzr_key(name, default) or default)
    except (TypeError, ValueError):
        return default


def _dzr_week_days():
    days = {int(x) for x in re.findall(r'\d+', str(_dzr_key('kf_multiarena_week_days', '[2,4,6]')))}
    return days or {2, 4, 6}


def _dzr_times():
    """(status, open_time, end_time): 开放日取配置 week_days,
    end_time 取配置 kf_multiarena_end_time {6,23,0} = 周六 23:00 结算。"""
    now = time.time()
    lt = time.localtime()
    day0 = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1))
    days = _dzr_week_days()
    wd = _weekday()
    status = 1 if wd in days else 0
    if status:
        open_time = int(day0)
    else:
        ahead = next((d for d in range(1, 8) if (wd - 1 + d) % 7 + 1 in days), 7)
        open_time = int(day0 + ahead * 86400)
    m = re.findall(r'\d+', str(_dzr_key('kf_multiarena_end_time', '{6,23,0}')))
    end_wd, end_h = (int(m[0]), int(m[1])) if len(m) >= 2 else (6, 23)
    ahead = (end_wd - wd) % 7
    end_time = int(day0 + ahead * 86400 + end_h * 3600)
    if end_time <= now:
        end_time += 7 * 86400
    return status, open_time, end_time


def _dzr_global():
    return store.data.setdefault('dzr', {'next_log_id': 1, 'thumbs': {}})


def _role_dzr(role):
    z = role.setdefault('dzr', {})
    z.setdefault('point', _dzr_key_int('kf_multiarena_base_score', 1000))
    z.setdefault('claimed', [])
    z.setdefault('enemies', [])
    z.setdefault('logs', [])
    z.setdefault('log_read_st', ST_NONE)
    z.setdefault('seed', 1)
    z.setdefault('emb', {})
    z.setdefault('hide', [])
    z.setdefault('history_top', 0)
    if z.get('day') != _today():
        z['day'] = _today()
        z['total_num'] = 0
        z['claimed'] = []
    if z.get('thumb_day') != _today():
        z['thumb_day'] = _today()
        z['thumbs'] = []
    return z


def _dzr_ranking():
    """积分榜: [(rid, role, point)] 降序。"""
    base = _dzr_key_int('kf_multiarena_base_score', 1000)
    rows = [(int(r.get('rid') or 0), r, int((r.get('dzr') or {}).get('point') or base))
            for r in store.all_roles()]
    rows.sort(key=lambda x: -x[2])
    return rows


def _dzr_my_rank(role):
    my_rid = int(role.get('rid') or 0)
    for i, (rid, _, _p) in enumerate(_dzr_ranking()):
        if rid == my_rid:
            return i + 1
    return len(_dzr_ranking()) + 1


def _dzr_enemies(role, z):
    """当前对手快照; 空则生成 (积分榜前后真人 + 远征机器人补齐 3 人)。"""
    if z['enemies']:
        return z['enemies']
    my_rid = int(role.get('rid') or 0)
    ranking = _dzr_ranking()
    try:
        idx = next(i for i, (rid, _, _p) in enumerate(ranking) if rid == my_rid)
    except StopIteration:
        idx = len(ranking)
    out = []
    for i in (idx - 2, idx - 1, idx + 1):
        if not 0 <= i < len(ranking) or i == idx:
            continue
        rid, r, point = ranking[i]
        out.append({
            'index': 0, 'id': rid, 'is_robot': 0,
            'name': str(r.get('name') or ''), 'point': min(32000, point),
            'zone_id': 1, 'fc': max(1, _fight_capacity(r)), 'looks': [],
        })
    # 机器人补齐: unit_list 配置里的远征机器人, 战力在玩家附近浮动
    units = [int(x) for x in re.findall(r'\d+', str(_dzr_key('kf_multiarena_unit_list', '')))]
    my_fc = max(100, _fight_capacity(role))
    need = max(0, _dzr_key_int('kf_multiarena_enemy_num', 3) - len(out))
    for slot in range(need):
        rng = random.Random(f'dzr:{role.get("rid")}:{z["seed"]}:{slot}')
        uid = rng.choice(units) if units else 400055
        urow = gd.table('unit_data')['unit'].get(str(uid)) or {}
        out.append({
            'index': 0, 'id': DZR_ROBOT_ID_BASE + slot, 'is_robot': 1,
            'name': str(urow.get('name') or f'远征机器人{slot + 1}'),
            'point': min(32000, max(0, int(z['point']) + rng.randint(-30, 30))),
            'zone_id': 1,
            'fc': max(1, int(my_fc * rng.uniform(0.7, 1.25))),
            'looks': [], '_unit': uid,
        })
    out.sort(key=lambda e: e['fc'])
    for i, e in enumerate(out):
        e['index'] = i + 1
    z['enemies'] = out
    return out


def _dzr_target_awards(z):
    try:
        cfg = gd.table('kf_multiarena_data').get('targetreward', {})
    except Exception:
        cfg = {}
    out = []
    for key in sorted(cfg, key=lambda k: int(k)):
        num = int(key)
        st = AW_DOING
        if int(z.get('total_num') or 0) >= num:
            st = AW_HAVE if num in z['claimed'] else AW_CAN
        out.append({'num': num, 'status': st})
    return out


def _dzr_base_info(role):
    z = _role_dzr(role)
    status, open_time, end_time = _dzr_times()
    rank = _dzr_my_rank(role)
    if not z['history_top'] or rank < int(z['history_top']):
        z['history_top'] = rank
    enemies = [{k: v for k, v in e.items() if not k.startswith('_')}
               for e in _dzr_enemies(role, z)]
    return {
        'point': min(32000, int(z['point'])), 'status': status,
        'open_time': open_time, 'end_time': end_time,
        'my_rank_lev': rank, 'history_top_pos': int(z['history_top']),
        'enemy_list': enemies, 'target_awards': _dzr_target_awards(z),
        'total_num': int(z.get('total_num') or 0),
        'log_read_st': int(z['log_read_st']),
    }


def _dzr_team_fc(role, pos_list):
    owned = {int(h['id']): h for h in ensure_heroes(role) if h and h.get('id')}
    return sum(_hero_fc(owned[int(p['id'])]) for p in pos_list
               if int(p['id']) in owned)


def _dzr_teams(role, types):
    """三队阵容; 全空时按战力前 18 名武将蛇形分配到三队兜底。"""
    z = _role_dzr(role)
    owned = {int(h['id']): h for h in ensure_heroes(role) if h and h.get('id')}
    teams = []
    for t in types:
        saved = z['emb'].get(str(t)) or {}
        pos_list = []
        for p, hid in saved.items():
            try:
                p, hid = int(p), int(hid)
            except (TypeError, ValueError):
                continue
            if 1 <= p <= 6 and hid in owned:
                pos_list.append({'pos': p, 'id': hid})
        pos_list.sort(key=lambda it: it['pos'])
        teams.append({'type': t, 'pos_list': pos_list,
                      'is_hide': 1 if t in z['hide'] else 0})
    if not any(t['pos_list'] for t in teams):
        top = sorted(owned.values(), key=lambda h: -_hero_fc(h))[:18]
        for i, h in enumerate(top):
            teams[i % 3]['pos_list'].append({'pos': i // 3 + 1, 'id': int(h['id'])})
    return teams


def _dzr_team_proto(role, team):
    owned = {int(h['id']): h for h in ensure_heroes(role) if h and h.get('id')}
    heroes = []
    for p in team['pos_list']:
        h = owned.get(int(p['id']))
        if not h:
            continue
        heroes.append({
            'id': int(h['id']), 'pos': int(p['pos']),
            'base_id': int(h.get('base_id') or 0),
            'skin_id': int(h.get('skin_id') or 0),
            'lev': int(h.get('lev') or 1), 'star': int(h.get('star') or 1),
            'wake_lev': int(h.get('wake_lev') or 0), 'dragon_vein_status': 0,
        })
    return {'type': team['type'], 's_hero_list': heroes,
            'fc': _dzr_team_fc(role, team['pos_list']),
            'is_hide': int(team.get('is_hide') or 0)}


def _dzr_robot_teams(uid, total_fc):
    """机器人三队: 取 unit 阵容, 战力按总值均分 (展示用)。"""
    heroes = _unit_heroes(uid)
    teams = []
    for t in DZR_ATK_TYPES:
        lst = [{'id': uid * 10 + int(h.get('pos') or 0),
                'pos': int(h.get('pos') or 0),
                'base_id': int(h.get('hero_base_id') or 0), 'skin_id': 0,
                'lev': min(600, int(h.get('lev') or 1)),
                'star': int(h.get('star') or 1),
                'wake_lev': int(h.get('wake_lev') or 0),
                'dragon_vein_status': 0} for h in heroes]
        teams.append({'type': t, 's_hero_list': lst,
                      'fc': max(1, total_fc // 3), 'is_hide': 0})
    return teams


def _dzr_push_log(z, entry):
    z['logs'].insert(0, entry)
    del z['logs'][DZR_LOG_MAX:]
    z['log_read_st'] = ST_WAIT


@handle(31801)
async def dzr_base_info(s, d):
    if not s.role:
        return
    if int(s.role.get('lev') or 1) < DZR_OPEN_LEV:
        return
    _dzr_base_info(s.role)  # 刷新 history_top
    s.save_role()
    await s.send(31801, _dzr_base_info(s.role))


@handle(31802)
async def dzr_challenge(s, d):
    """挑战: 扣演武令 x3, 简化判胜 (我方三队总战力 x0.9~1.1 vs 对手战力),
    胜 +12 / 败 -8, 守方真人 -6; 胜利发配置 battle_award (龙战币 72x50)。"""
    if not s.role:
        return
    role, z = s.role, _role_dzr(s.role)
    try:
        order, oid = int(d.get('order') or 0), int(d.get('id') or 0)
    except (TypeError, ValueError):
        order, oid = 0, 0

    async def fail(msg):
        await s.send(31802, {'res': 0, 'msg': msg, 'order': order, 'id': oid})

    status, _ot, _et = _dzr_times()
    if not status:
        return await fail('活动未开启')
    foe = next((e for e in z['enemies']
                if int(e['index']) == order and int(e['id']) == oid), None)
    if not foe:
        return await fail('对手已刷新，请重新选择')
    item_id = _dzr_key_int('kf_multiarena_item_id', 1000110)
    cost = _dzr_key_int('kf_multiarena_cost_num', 3)
    if _count_item(role, item_id) < cost:
        return await fail('演武令不足')
    await _consume_item(s, item_id, cost)
    z['total_num'] = int(z.get('total_num') or 0) + 1

    my_fc = sum(_dzr_team_fc(role, t['pos_list'])
                for t in _dzr_teams(role, DZR_ATK_TYPES))
    win = _roll_win(my_fc, int(foe['fc']))

    g = _dzr_global()
    log_id = g['next_log_id']
    g['next_log_id'] += 1
    now = int(time.time())

    def_role = None
    if not foe.get('is_robot'):
        def_role = store.find_role_by_rid(int(foe['id']))

    if win:
        s_change = DZR_POINT_WIN
        z['point'] = int(z['point']) + DZR_POINT_WIN
        t_change = DZR_DEF_POINT_LOSE
    else:
        s_change = DZR_POINT_LOSE
        z['point'] = max(0, int(z['point']) + DZR_POINT_LOSE)
        t_change = 0
    foe_point = int(foe.get('point') or 0)
    if def_role is not None:
        def_z = _role_dzr(def_role)
        if win:
            def_z['point'] = max(0, int(def_z['point']) + DZR_DEF_POINT_LOSE)
        foe_point = int(def_z['point'])

    awards = []
    if win:
        for bid, _bind, num in re.findall(r'\{(\d+),(\d+),(\d+)\}',
                                          str(_dzr_key('kf_multiarena_battle_award', '[{72,1,50}]'))):
            add_item_to_role(role, int(bid), int(num))
            awards.append({'base_id': int(bid), 'num': int(num)})

    entry = {
        'id': log_id, 'time': now, 'atk_win': 1 if win else 0,
        'atk': {'rid': int(role.get('rid') or 0), 'name': str(role.get('name') or ''),
                'lev': int(role.get('lev') or 1), 'point': int(z['point']),
                'change': abs(s_change)},
        'def': {'rid': int(foe['id']), 'name': str(foe.get('name') or ''),
                'lev': int(foe.get('lev') or 1) if not foe.get('is_robot') else 0,
                'point': foe_point, 'change': abs(t_change),
                'is_robot': int(foe.get('is_robot') or 0)},
    }
    _dzr_push_log(z, entry)
    if def_role is not None:
        _dzr_push_log(_role_dzr(def_role), entry)
        if online.is_online(int(def_role['rid'])):
            await online.push(int(def_role['rid']), 31807, {})

    s.save_role()
    await s.send(31802, {'res': 1, 'msg': '', 'order': order, 'id': oid})
    await s.send(31803, {
        'all_result': 1 if win else -1,
        'group_1': 1, 's_role_id': entry['atk']['rid'],
        's_name': entry['atk']['name'], 's_lev': str(entry['atk']['lev']),
        's_point': min(32000, int(z['point'])), 's_point_change': s_change,
        's_looks': [],
        'group_2': 2, 't_role_id': entry['def']['rid'],
        't_name': entry['def']['name'], 't_lev': int(foe.get('lev') or 1),
        't_point': min(32000, foe_point), 't_point_change': t_change,
        't_looks': [],
        'award': awards, 'combat_list': [],
    })
    await s.send(31816, {'total_num': int(z['total_num'])})
    await s.send(31821, {'point': min(32000, int(z['point'])),
                         'my_rank_lev': _dzr_my_rank(role)})
    await s.send(31801, _dzr_base_info(role))


@handle(31804)
async def dzr_refresh(s, d):
    """换一批对手: seed+1 重新生成, R31804 + R31805 对手列表。"""
    if not s.role:
        return
    z = _role_dzr(s.role)
    z['seed'] = int(z.get('seed') or 1) + 1
    z['enemies'] = []
    enemies = [{k: v for k, v in e.items() if not k.startswith('_')}
               for e in _dzr_enemies(s.role, z)]
    s.save_role()
    await s.send(31804, {'res': 1, 'msg': ''})
    await s.send(31805, {'enemy_list': enemies})


@handle(31806)
async def dzr_gain_award(s, d):
    """领取挑战次数目标奖励 (kf_multiarena_data.targetreward)。"""
    if not s.role:
        return
    role, z = s.role, _role_dzr(s.role)
    try:
        num = int(d.get('num') or 0)
    except (TypeError, ValueError):
        num = 0
    try:
        cfg = gd.table('kf_multiarena_data').get('targetreward', {}).get(str(num))
    except Exception:
        cfg = None
    if not cfg:
        return await s.send(31806, {'res': 0, 'msg': '奖励不存在',
                                    'num': num, 'status': 0})
    if num in z['claimed']:
        return await s.send(31806, {'res': 0, 'msg': '奖励已领取',
                                    'num': num, 'status': AW_HAVE})
    if int(z.get('total_num') or 0) < num:
        return await s.send(31806, {'res': 0, 'msg': '挑战次数不足',
                                    'num': num, 'status': AW_DOING})
    await _grant(s, cfg.get('award'), popup=True)
    z['claimed'].append(num)
    s.save_role()
    await s.send(31806, {'res': 1, 'msg': '', 'num': num, 'status': AW_HAVE})


@handle(31808)
async def dzr_read_logs(s, d):
    """战报已读 (无 R31808, 客户端本地已消红点, 只落存档)。"""
    if not s.role:
        return
    z = _role_dzr(s.role)
    if z['log_read_st'] != ST_SEE:
        z['log_read_st'] = ST_SEE
        s.save_role()


@handle(31809)
async def dzr_logs(s, d):
    """战报列表: role_list[0]=攻方 [1]=守方, result 1=胜 2=败。"""
    if not s.role:
        return
    z = _role_dzr(s.role)
    out = []
    for log in z['logs']:
        atk_win = int(log.get('atk_win') or 0)
        a, t = log['atk'], log['def']
        out.append({
            'id': int(log['id']), 'result': 1 if atk_win else 2,
            'role_list': [
                {'result': 1 if atk_win else 2, 'zone_id': 1,
                 'role_id': int(a['rid']), 'name': a['name'], 'lev': int(a['lev']),
                 'point': int(a['point']), 'change_point': int(a['change']),
                 'looks': []},
                {'result': 2 if atk_win else 1, 'zone_id': 1,
                 'role_id': int(t['rid']), 'name': t['name'], 'lev': int(t['lev']),
                 'point': int(t['point']), 'change_point': int(t['change']),
                 'looks': []},
            ],
            'time': int(log['time']),
        })
    await s.send(31809, {'list': out})


@handle(31810)
async def dzr_video(s, d):
    """战报录像: 简化战斗无回放, 回空列表。"""
    if not s.role:
        return
    await s.send(31810, {'his_list': [], 'record_id': 0, 'time': 0})


@handle(31811)
async def dzr_top3(s, d):
    """膜拜列表: 积分榜前三名。"""
    if not s.role:
        return
    z = _role_dzr(s.role)
    g = _dzr_global()
    out = []
    for i, (rid, r, point) in enumerate(_dzr_ranking()[:3]):
        out.append({
            'rank': i + 1, 'id': rid, 'name': str(r.get('name') or ''),
            'zone_id': 1, 'lev': int(r.get('lev') or 1),
            'fc': max(1, _fight_capacity(r)), 'looks': [],
            'thumb_num': int(g['thumbs'].get(str(rid), 0)),
            'is_thumb': 1 if (i + 1) in z['thumbs'] else 0,
        })
    await s.send(31811, {'top_rank_list': out})


@handle(31812)
async def dzr_thumb(s, d):
    """膜拜前三名: 每日限 worship_num 次, 每名次每日 1 次,
    奖励龙战币(72) x worship_gain (配置 kf_multiarena_worship_gain)。"""
    if not s.role:
        return
    role, z = s.role, _role_dzr(s.role)
    try:
        rank, tid = int(d.get('rank') or 0), int(d.get('id') or 0)
    except (TypeError, ValueError):
        rank, tid = 0, 0

    async def fail(msg):
        await s.send(31812, {'res': 0, 'msg': msg, 'rank': rank})

    ranking = _dzr_ranking()[:3]
    entry = next((r for i, r in enumerate(ranking) if i + 1 == rank), None)
    if not entry or int(entry[0]) != tid:
        return await fail('膜拜对象不存在')
    if rank in z['thumbs']:
        return await fail('今日已膜拜过该玩家')
    if len(z['thumbs']) >= _dzr_key_int('kf_multiarena_worship_num', 3):
        return await fail('今日膜拜次数已用完')
    z['thumbs'].append(rank)
    g = _dzr_global()
    g['thumbs'][str(tid)] = int(g['thumbs'].get(str(tid), 0)) + 1
    gain = _dzr_key_int('kf_multiarena_worship_gain', 50)
    add_item_to_role(role, 72, gain)
    s.save_role()
    store.save()
    await s.send(31812, {'res': 1, 'msg': '', 'rank': rank})


@handle(31813)
async def dzr_rank_list(s, d):
    """积分榜: point 降序取前 rank_num (100) 名。"""
    if not s.role:
        return
    role = s.role
    z = _role_dzr(role)
    ranking = _dzr_ranking()
    lst = []
    for i, (rid, r, point) in enumerate(ranking[:_dzr_key_int('kf_multiarena_rank_num', 100)]):
        lst.append({
            'rank': i + 1, 'id': rid, 'name': str(r.get('name') or ''),
            'lev': int(r.get('lev') or 1), 'zone_id': 1,
            'fc': max(1, _fight_capacity(r)), 'point': max(0, point),
            'guild_name': '', 'looks': [],
        })
    await s.send(31813, {
        'my_rank': _dzr_my_rank(role), 'my_fc': max(1, _fight_capacity(role)),
        'my_point': max(0, int(z['point'])), 'my_name': str(role.get('name') or ''),
        'my_lev': int(role.get('lev') or 1),
        'my_max_rank': int(z['history_top'] or 0), 'my_guild_name': '',
        'my_looks': [], 'rank_list': lst,
    })


@handle(31814)
async def dzr_embattle_query(s, d):
    """队伍布阵查询: type=1 进攻三队 (26~28), type=2 防守三队 (29~31)。"""
    if not s.role:
        return
    try:
        gtype = int(d.get('type') or 1)
    except (TypeError, ValueError):
        gtype = 1
    types = DZR_ATK_TYPES if gtype == 1 else DZR_DEF_TYPES
    teams = _dzr_teams(s.role, types)
    await s.send(31814, {'type': gtype, 'list': [
        {'type': t['type'], 'pos_list': t['pos_list'],
         'is_hide': int(t['is_hide'])} for t in teams]})


@handle(31815)
async def dzr_embattle_save(s, d):
    """保存布阵: list[{type, pos_list[{pos,id}], is_hide}]。"""
    if not s.role:
        return
    role, z = s.role, _role_dzr(s.role)
    try:
        gtype = int(d.get('type') or 1)
    except (TypeError, ValueError):
        gtype = 1
    owned = {int(h['id']) for h in ensure_heroes(role) if h and h.get('id')}
    valid_types = set(DZR_ATK_TYPES + DZR_DEF_TYPES)
    for team in d.get('list') or []:
        try:
            ttype = int(team.get('type') or 0)
        except (TypeError, ValueError, AttributeError):
            continue
        if ttype not in valid_types:
            continue
        pos, seen = {}, set()
        for it in team.get('pos_list') or []:
            try:
                p, hid = int(it.get('pos') or 0), int(it.get('id') or 0)
            except (TypeError, ValueError, AttributeError):
                continue
            if not 1 <= p <= 6 or p in pos or hid in seen or hid not in owned:
                continue
            pos[p] = hid
            seen.add(hid)
        z['emb'][str(ttype)] = {str(p): h for p, h in pos.items()}
        if int(team.get('is_hide') or 0):
            if ttype not in z['hide']:
                z['hide'].append(ttype)
        elif ttype in z['hide']:
            z['hide'].remove(ttype)
    s.save_role()
    await s.send(31815, {'res': 1, 'msg': '', 'type': gtype})


@handle(31817)
async def dzr_hide(s, d):
    """隐藏队伍: type1/type2 为要隐藏的队型 (0=不隐藏)。"""
    if not s.role:
        return
    z = _role_dzr(s.role)
    valid = set(DZR_ATK_TYPES + DZR_DEF_TYPES)
    hide = []
    for key in ('type1', 'type2'):
        try:
            t = int(d.get(key) or 0)
        except (TypeError, ValueError):
            t = 0
        if t in valid and t not in hide:
            hide.append(t)
    z['hide'] = hide
    s.save_role()
    await s.send(31817, {'res': 1, 'msg': ''})


@handle(31819)
async def dzr_challenge_preview(s, d):
    """挑战前预览: 双方三队阵容 (combat_list[0]=攻方自己, [1]=守方)。"""
    if not s.role:
        return
    role, z = s.role, _role_dzr(s.role)
    try:
        order, oid = int(d.get('order') or 0), int(d.get('id') or 0)
    except (TypeError, ValueError):
        order, oid = 0, 0
    foe = next((e for e in _dzr_enemies(role, z)
                if int(e['index']) == order and int(e['id']) == oid), None)
    if not foe:
        return

    def entry(is_atk, rid, name, lev, point, embattle_list):
        return {'is_atk': is_atk, 'role_id': rid, 'zone_id': 1, 'name': name,
                'lev': str(lev), 'point': max(0, int(point)), 'looks': [],
                'embattle_list': embattle_list}

    my_teams = [_dzr_team_proto(role, t)
                for t in _dzr_teams(role, DZR_ATK_TYPES)]
    combat = [entry(1, int(role.get('rid') or 0), str(role.get('name') or ''),
                    int(role.get('lev') or 1), int(z['point']), my_teams)]
    if foe.get('is_robot'):
        combat.append(entry(0, int(foe['id']), str(foe['name']),
                            int(foe.get('lev') or 1), int(foe.get('point') or 0),
                            _dzr_robot_teams(int(foe.get('_unit') or 400055),
                                             int(foe['fc']))))
    else:
        def_role = store.find_role_by_rid(int(foe['id']))
        if def_role is not None:
            def_z = _role_dzr(def_role)
            combat.append(entry(
                0, int(def_role.get('rid') or 0), str(def_role.get('name') or ''),
                int(def_role.get('lev') or 1), int(def_z['point']),
                [_dzr_team_proto(def_role, t)
                 for t in _dzr_teams(def_role, DZR_DEF_TYPES)]))
    await s.send(31819, {'order': order, 'id': oid, 'combat_list': combat})


@handle(31820)
async def dzr_embattle_detail(s, d):
    """自己队伍明细 (dzrFsUi/dzrTzUi 展示)。"""
    if not s.role:
        return
    try:
        gtype = int(d.get('type') or 1)
    except (TypeError, ValueError):
        gtype = 1
    types = DZR_ATK_TYPES if gtype == 1 else DZR_DEF_TYPES
    await s.send(31820, {'type': gtype, 'embattle_list': [
        _dzr_team_proto(s.role, t) for t in _dzr_teams(s.role, types)]})


# ============================ 过关斩将 / 跑男 ============================

RGM_NORMAL_FIRST = 1010001    # dungeon_data type=1 首关 (过关斩将1层)
RGM_NORMAL_MAX = 1200
RGM_HARD_MAX = 1200           # hard_tower_data sheet2 关数 (GGZJ_MAX)
RGM_HARD_FREE = 2             # 困难模式每日免费完成次数
RGM_HARD_EMB_TYPES = (44, 45) # 困难模式双队布阵 (ComEmbattle [44,45])

# 困难挑战第二场战报缓存: rid -> {'id': 关卡, 'record': R14002 战报}
# (客户端战斗中会丢弃 R14002, 第二场等 S11305 分场确认时再推)
_PENDING_HARD_FIGHT = {}


def _dungeon_mod():
    from systems import dungeon
    return dungeon


def _role_rgm(role):
    r = role.setdefault('rgman', {})
    r.setdefault('hard_pass', 0)
    r.setdefault('buy', 0)
    r.setdefault('buy_used', 0)
    r.setdefault('draws', [])
    r.setdefault('emb', {})
    if r.get('day') != _today():
        r['day'] = _today()
        r['free_used'] = 0
        r['buy'] = 0
        r['buy_used'] = 0
    r.setdefault('free_used', 0)
    return r


def _normal_ids():
    return _dungeon_mod()._ids_of_type(1)


def _normal_progress(role):
    """普通模式进度与 dungeon.py 共享: (当前关 id, {dungeon_id: his})。"""
    dg = _dungeon_mod()._dg(role)
    cur = RGM_NORMAL_FIRST
    for did in _normal_ids():
        if not (dg['his'].get(str(did)) or {}).get('count'):
            cur = did
            break
    else:
        cur = _normal_ids()[-1]
    return cur, dg


def _normal_times(role, dg):
    """普通模式完成次数: 与 dungeon type=1 每日次数同一口径
    (免费 = typeConfig count + privilege, 购买 = buy_count)。"""
    dmod = _dungeon_mod()
    limit = dmod._daily_limit(1)
    used = int(dg['today_pass'].get('1', 0))
    bought = int(dg['buy_count'].get('1', 0))
    free = max(0, limit - used)
    over = max(0, used - limit)
    return (free, max(0, bought - over), bought, min(used, limit))


def _hard_times(r):
    return (max(0, RGM_HARD_FREE - int(r['free_used'])),
            int(r['buy']) - int(r['buy_used']),
            int(r['buy']), int(r['free_used']))


def _hard_cfg(stage):
    return gd.table('hard_tower_data')['2'].get(str(int(stage)))


def _hard_enemy_briefs(stage, index):
    """困难关敌方阵容: unit_id_1/2 (1000001+) 不在 unit_data 中,
    用同序号普通关单位 (101000+stage) 放大等级合成 (展示用)。"""
    return [_unit_brief(h, lev_scale=2 + index, lev_add=stage)
            for h in _unit_heroes(101000 + int(stage))]


@handle(11301)
async def rgman_info(s, d):
    """跑男/过关斩将面板: is_hard=0 普通 (dungeon type=1), 1 困难 (hard_tower)。"""
    if not s.role:
        return
    role = s.role
    is_hard = 1 if int(d.get('is_hard') or 0) else 0
    lst, draws = [], []
    if not is_hard:
        cur, dg = _normal_progress(role)
        free, buy, day_buy, day_free = _normal_times(role, dg)
        base_cfg = _dungeon_mod()._base_cfg()
        for did in _normal_ids():
            row = base_cfg.get(str(did)) or {}
            h = dg['his'].get(str(did)) or {}
            lst.append({
                'id': did,
                # hero_base_id=0 会让客户端 getHeroBaseByBaseId 拿到空崩溃, 兜底一个真实武将
                'hero_base_id': _unit_boss(row.get('unit_id') or 0) or 105010,
                'is_pass': 1 if h.get('count') else 0,
            })
            if row.get('pass_award'):
                st = 0
                if h.get('count'):
                    st = 2 if h.get('is_pass_award') else 1
                draws.append({'id': did, 'status': st})
    else:
        r = _role_rgm(role)
        cur = min(int(r['hard_pass']) + 1, RGM_HARD_MAX)
        free, buy, day_buy, day_free = _hard_times(r)
        for stage in range(1, RGM_HARD_MAX + 1):
            lst.append({
                'id': stage,
                'hero_base_id': _unit_boss(101000 + stage) or 105010,
                'is_pass': 1 if stage <= int(r['hard_pass']) else 0,
            })
        try:
            awa = gd.table('hard_tower_data').get('3', {})
        except Exception:
            awa = {}
        for key in sorted(awa, key=lambda k: int(k)):
            bid = int(key)
            st = 0
            if bid <= int(r['hard_pass']):
                st = 2 if bid in r['draws'] else 1
            draws.append({'id': bid, 'status': st})
    await s.send(11301, {
        'is_hard': is_hard, 'id': cur,
        'free_complete_times': free, 'buy_complete_times': buy,
        'day_buy_complete_times': day_buy, 'day_free_complete_times': day_free,
        'list': lst, 'draw_list': draws,
    })


@handle(11302)
async def rgman_enemy(s, d):
    """关卡敌方阵容预览。"""
    if not s.role:
        return
    is_hard = 1 if int(d.get('is_hard') or 0) else 0
    sid = int(d.get('id') or 0)

    async def fail(msg):
        await s.send(11302, {'res': 0, 'msg': msg, 'is_hard': is_hard, 'id': sid,
                             'enemy_index_list': [], 'minfc_role_name': ''})

    if not is_hard:
        row = _dungeon_mod()._base_cfg().get(str(sid))
        if not row:
            return await fail('关卡不存在')
        groups = [{'index': 1, 'enemy_list': [
            _unit_brief(h) for h in _unit_heroes(row.get('unit_id') or 0)]}]
    else:
        if not _hard_cfg(sid):
            return await fail('关卡不存在')
        groups = [{'index': i, 'enemy_list': _hard_enemy_briefs(sid, i)}
                  for i in (1, 2)]
    await s.send(11302, {'res': 1, 'msg': '', 'is_hard': is_hard, 'id': sid,
                         'enemy_index_list': groups, 'minfc_role_name': ''})


@handle(11303)
async def rgman_record(s, d):
    """最低战力通关记录: 局域网无他人记录, 回空 + 自己战力。"""
    if not s.role:
        return
    await s.send(11303, {
        'res': 1, 'msg': '', 'is_hard': 1 if int(d.get('is_hard') or 0) else 0,
        'id': int(d.get('id') or 0),
        'minfc_role_id': 0, 'minfc_role_name': '', 'minfc_value': 0,
        'minfc_record_id_list': [], 'minfc_looks': [],
        'lev': int(s.role.get('lev') or 1),
        'vip_lev': int(s.role.get('vip_lev') or 0),
        'self_record_id_list': [], 'self_fc': max(1, _fight_capacity(s.role)),
    })


@handle(11304)
async def rgman_fight(s, d):
    """困难模式挑战: 双队 2 战 2 胜, 战力 x0.9~1.1 判胜。
    通关才扣 1 次完成次数并发 award+first_award。
    每场用真实战斗引擎出 R14002 战报 (type=32 过关斩将): 第一场随 R11304 推,
    第二场缓存到 S11305 分场确认时再推 (客户端战斗中会丢弃 R14002)。"""
    if not s.role:
        return
    role, r = s.role, _role_rgm(s.role)
    sid = int(d.get('id') or 0)
    row = _hard_cfg(sid)

    async def fail(msg):
        await s.send(11304, {'res': 0, 'msg': msg, 'id': sid, 'is_all_win': 0,
                             'index_list': [], 'reward': []})

    if not row:
        return await fail('关卡不存在')
    if sid != int(r['hard_pass']) + 1:
        return await fail('请先通关前一关')
    free, buy, _db, _df = _hard_times(r)
    if free + buy <= 0:
        return await fail('挑战次数不足')

    # 我方双队: 布阵 44/45, 空则战力前 12 名武将蛇形分配兜底
    owned = {int(h['id']): h for h in ensure_heroes(role) if h and h.get('id')}
    teams = []
    for t in RGM_HARD_EMB_TYPES:
        saved = r['emb'].get(str(t)) or {}
        pos_list = []
        for p, hid in saved.items():
            try:
                p, hid = int(p), int(hid)
            except (TypeError, ValueError):
                continue
            if 1 <= p <= 6 and hid in owned:
                pos_list.append((p, hid))
        teams.append(sorted(pos_list))
    if not any(teams):
        top = sorted(owned.values(), key=lambda h: -_hero_fc(h))[:12]
        teams = [[], []]
        for i, h in enumerate(top):
            teams[i % 2].append((i // 2 + 1, int(h['id'])))
    team_fc = [max(1, sum(_hero_fc(owned[hid]) for _p, hid in t)) for t in teams]

    wins = [_roll_win(team_fc[i], int(row.get(f'fc_{i + 1}') or 1))
            for i in (0, 1)]
    all_win = 1 if all(wins) else 0

    # 真实战报 (type=32 过关斩将): 敌方沿用 _hard_enemy_briefs 的同序号普通关
    # 单位放大等级; 胜负仍按 fc 判定 (MVP 引擎对敌方数值收敛, 产不出真实败局,
    # 判负的场次战报 result 修正为 2)
    team_heroes = [[dict(owned[hid], pos=p) for p, hid in t] for t in teams]
    records = []
    for i in (0, 1):
        foes = [dict(h, lev=min(600, int(h.get('lev') or 1) * (3 + i) + sid))
                for h in _unit_heroes(101000 + sid)]
        if not foes or not team_heroes[i]:
            records.append(None)
            continue
        rec = battle.run_battle(s, team_heroes[i], foes, 32, sid,
                                scene_id=101, force_win=bool(wins[i]))
        if not wins[i]:
            rec['result'] = 2
        records.append(rec)

    rewards = []
    if all_win:
        r['hard_pass'] = sid
        if free > 0:
            r['free_used'] = int(r['free_used']) + 1
        else:
            r['buy_used'] = int(r['buy_used']) + 1
        rewards += await _grant(s, row.get('award'))
        rewards += await _grant(s, row.get('first_award'))
        s.save_role()

    name = str(row.get('name') or f'困难{sid}')
    index_list = []
    for i in (0, 1):
        index_list.append({
            'index': i + 1, 'is_win': 1 if wins[i] else 0,
            's_zone_id': 1, 's_name': str(role.get('name') or ''),
            't_zone_id': 0, 't_name': f'{name}-{i + 1}队',
            'hero_stat': records[i]['hero_stat'] if records[i] else [],
            'ga_stat': [],
            's_looks': [], 't_looks': [],
            's_hero_list': [_my_brief(p, owned[hid]) for p, hid in teams[i]],
            't_hero_list': _hard_enemy_briefs(sid, i + 1),
        })
    merged = {}
    for rw in rewards:
        merged[rw['base_id']] = merged.get(rw['base_id'], 0) + rw['num']
    await s.send(11304, {
        'res': 1, 'msg': '', 'id': sid, 'is_all_win': all_win,
        'index_list': index_list,
        'reward': [{'base_id': k, 'quantity': v} for k, v in merged.items()],
    })
    # 第一场战报随结算推送 (客户端 recvFightFrame 收到即播);
    # 第二场缓存, 等客户端播完第一场发 S11305 确认后再推
    if records and records[0]:
        await s.send(14002, records[0])
    if len(records) > 1 and records[1]:
        _PENDING_HARD_FIGHT[int(role.get('rid') or 0)] = \
            {'id': sid, 'record': records[1]}


@handle(11305)
async def rgman_fight_step(s, d):
    """战斗分场确认: 回显 id/index (客户端 sc11305Hdr 用它推进播放)。
    困难模式第二场战报在此刻补推: 客户端战斗中会丢弃收到的 R14002,
    所以第二场缓存在 _PENDING_HARD_FIGHT, 等第一场播完客户端来确认时再推。"""
    if not s.role:
        return
    sid, index = int(d.get('id') or 0), int(d.get('index') or 0)
    await s.send(11305, {'res': 1, 'msg': '', 'id': sid, 'index': index})
    rid = int(s.role.get('rid') or 0)
    pend = _PENDING_HARD_FIGHT.get(rid)
    if pend and pend['id'] == sid and index >= 2:
        del _PENDING_HARD_FIGHT[rid]
        await s.send(14002, pend['record'])


@handle(11306)
async def rgman_sweep(s, d):
    """扫荡上一关 (客户端 isSd 条件: 已通关且 id == 当前关-1 且有剩余次数)。
    普通模式走 dungeon 结算 (发 award, 计 today_pass), 困难模式直接发 award。"""
    if not s.role:
        return
    role = s.role
    is_hard = 1 if int(d.get('is_hard') or 0) else 0
    sid = int(d.get('id') or 0)

    async def resp(res, msg):
        if not is_hard:
            _cur, dg = _normal_progress(role)
            times = _normal_times(role, dg)
        else:
            times = _hard_times(_role_rgm(role))
        await s.send(11306, {
            'res': res, 'msg': msg, 'is_hard': is_hard, 'id': sid,
            'free_complete_times': times[0], 'buy_complete_times': times[1],
            'day_buy_complete_times': times[2], 'day_free_complete_times': times[3],
        })

    if not is_hard:
        dmod = _dungeon_mod()
        row = dmod._base_cfg().get(str(sid))
        _cur, dg = _normal_progress(role)
        h = dg['his'].get(str(sid)) if row else None
        if not row or not h or not h.get('count'):
            return await resp(0, '请先通关该关')
        free, buy, _db, _df = _normal_times(role, dg)
        if free + buy <= 0:
            return await resp(0, '完成次数不足')
        await _grant(s, row.get('award'))
        h['count'] += 1
        dg['today_pass']['1'] = int(dg['today_pass'].get('1', 0)) + 1
        s.save_role()
        return await resp(1, '')

    r = _role_rgm(role)
    row = _hard_cfg(sid)
    if not row or sid > int(r['hard_pass']):
        return await resp(0, '请先通关该关')
    free, buy, _db, _df = _hard_times(r)
    if free + buy <= 0:
        return await resp(0, '完成次数不足')
    if free > 0:
        r['free_used'] = int(r['free_used']) + 1
    else:
        r['buy_used'] = int(r['buy_used']) + 1
    await _grant(s, row.get('award'))
    s.save_role()
    await resp(1, '')


@handle(11307)
async def rgman_buy(s, d):
    """元宝购买完成次数: 普通按 dungeon costConfig type=1 档位,
    困难按 hard_tower_data sheet4 ({times, gold}, 上限 3 次/日)。
    buy_type=1/2 时客户端收到成功后会自己再发挑战/扫荡, 这里只负责购买。"""
    if not s.role:
        return
    role = s.role
    is_hard = 1 if int(d.get('is_hard') or 0) else 0
    buy_type = int(d.get('buy_type') or 0)

    async def resp(res, msg, times):
        await s.send(11307, {
            'res': res, 'msg': msg, 'buy_type': buy_type, 'is_hard': is_hard,
            'free_complete_times': times[0], 'buy_complete_times': times[1],
            'day_buy_complete_times': times[2], 'day_free_complete_times': times[3],
        })

    if not is_hard:
        dmod = _dungeon_mod()
        dg = dmod._dg(role)
        bought = int(dg['buy_count'].get('1', 0))
        cost = dmod._buy_cost(1, bought + 1)
        if int(role.get('gold') or 0) < cost:
            return await resp(0, '元宝不足', _normal_times(role, dg))
        add_currency_to_role(role, 'gold', -cost)
        dg['buy_count']['1'] = bought + 1
        s.save_role()
        await push_attrs(s, ['gold'])
        return await resp(1, '', _normal_times(role, dg))

    r = _role_rgm(role)
    sheet4 = gd.table('hard_tower_data').get('4', {})
    nth = int(r['buy']) + 1
    cost_row = sheet4.get(str(nth))
    if not cost_row:
        return await resp(0, '本日购买次数已达上限', _hard_times(r))
    cost = int(cost_row.get('gold') or 0)
    if int(role.get('gold') or 0) < cost:
        return await resp(0, '元宝不足', _hard_times(r))
    add_currency_to_role(role, 'gold', -cost)
    r['buy'] = nth
    s.save_role()
    await push_attrs(s, ['gold'])
    await resp(1, '', _hard_times(r))


@handle(11308)
async def rgman_draw(s, d):
    """领取关卡宝箱: 普通 = dungeon pass_award 里程碑 (与 S11006 共享领取状态),
    困难 = hard_tower_data sheet3 gain。"""
    if not s.role:
        return
    role = s.role
    is_hard = 1 if int(d.get('is_hard') or 0) else 0
    sid = int(d.get('id') or 0)

    async def fail(msg):
        await s.send(11308, {'res': 0, 'msg': msg, 'is_hard': is_hard, 'id': sid})

    if not is_hard:
        dmod = _dungeon_mod()
        row = dmod._base_cfg().get(str(sid))
        dg = dmod._dg(role)
        h = dg['his'].get(str(sid)) if row else None
        if not row or not row.get('pass_award'):
            return await fail('没有可领取的奖励')
        if not h or not h.get('count'):
            return await fail('尚未通关该关')
        if h.get('is_pass_award'):
            return await fail('奖励已领取')
        await _grant(s, row['pass_award'], popup=True)
        h['is_pass_award'] = 1
        s.save_role()
        return await s.send(11308, {'res': 1, 'msg': '',
                                    'is_hard': is_hard, 'id': sid})

    r = _role_rgm(role)
    try:
        cfg = gd.table('hard_tower_data').get('3', {}).get(str(sid))
    except Exception:
        cfg = None
    if not cfg:
        return await fail('没有可领取的奖励')
    if sid > int(r['hard_pass']):
        return await fail('尚未通关到该关')
    if sid in r['draws']:
        return await fail('奖励已领取')
    await _grant(s, cfg.get('gain'), popup=True)
    r['draws'].append(sid)
    s.save_role()
    await s.send(11308, {'res': 1, 'msg': '', 'is_hard': is_hard, 'id': sid})


@handle(11309)
async def rgman_save_emb(s, d):
    """保存困难模式双队布阵 (ComEmbattle [44,45])。"""
    if not s.role:
        return
    role, r = s.role, _role_rgm(s.role)
    owned = {int(h['id']) for h in ensure_heroes(role) if h and h.get('id')}
    for team in d.get('list') or []:
        try:
            ttype = int(team.get('type') or 0)
        except (TypeError, ValueError, AttributeError):
            continue
        if ttype not in RGM_HARD_EMB_TYPES:
            continue
        pos, seen = {}, set()
        for it in team.get('pos_list') or []:
            try:
                p, hid = int(it.get('pos') or 0), int(it.get('id') or 0)
            except (TypeError, ValueError, AttributeError):
                continue
            if not 1 <= p <= 6 or p in pos or hid in seen or hid not in owned:
                continue
            pos[p] = hid
            seen.add(hid)
        r['emb'][str(ttype)] = {str(p): h for p, h in pos.items()}
    s.save_role()
    await s.send(11309, {'res': 1, 'msg': ''})


@handle(11310)
async def rgman_embattle_query(s, d):
    """困难模式布阵查询 (ComEmbattleCtrl.embattleBackList)。"""
    if not s.role:
        return
    r = _role_rgm(s.role)
    owned = {int(h['id']) for h in ensure_heroes(s.role) if h and h.get('id')}
    lst = []
    for t in RGM_HARD_EMB_TYPES:
        pos_list = []
        for p, hid in (r['emb'].get(str(t)) or {}).items():
            try:
                p, hid = int(p), int(hid)
            except (TypeError, ValueError):
                continue
            if 1 <= p <= 6 and hid in owned:
                pos_list.append({'pos': p, 'id': hid})
        pos_list.sort(key=lambda it: it['pos'])
        lst.append({'type': t, 'pos_list': pos_list})
    await s.send(11310, {'list': lst})


@handle(11311)
async def rgman_hard_status(s, d):
    """困难模式开关: 恒 1 开启 (diffStatus)。"""
    if not s.role:
        return
    await s.send(11311, {'status': 1})


@handle(11312)
async def rgman_video(s, d):
    """关卡录像请求: 简化战斗无录像, 回 res=1 (客户端仅在 res==0 时弹错)。"""
    if not s.role:
        return
    await s.send(11312, {'res': 1, 'msg': ''})


@handle(11313)
async def rgman_noop(s, d):
    """S11313 (关闭结算界面时发): 协议表无 R11313, 静默不落盘。"""
    return
