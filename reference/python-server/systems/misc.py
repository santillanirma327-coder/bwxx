# 杂项系统: 设置/问卷/主城提示/录像点赞/地宫(龙脉驻留)/秘境探索/幻境探索
#
# 客户端语义 (main.beautified.js):
#   SettingCtrl: S11101 进游戏拉设置 → R11101 {content} JSON 字符串, 客户端
#     JSON.parse 后回存 (S11102 {content}); 无存默认 '' (客户端空串跳过解析)。
#   SurveyCtrl: S11141 → R11141 {open,start_time,end_time,status},
#     open==1 且 status!=2 才显示问卷入口, 本服恒关闭。
#   CityCtrl: S11203 → R11203 {type_list[]} 主城传闻/提示 (type 1私聊/2元神仙境/
#     3试剑/4竞技场/5大相国寺), 空列表 = 无提示; S11204 点击上报 (无 R11204)。
#     S31005 应用宝礼包 (EYYBOperateType), 非应用宝渠道恒 status=0;
#     S19229 红包活动 (activity_id=3701), status=2/3 客户端不显示图标;
#     S19230 领红包, 无活动恒失败。
#   VdoCtrl: S14046 → R14046 {like_num} 今日剩余点赞数 (录像点赞)。
#   DgnCtrl: 地宫龙脉驻留。active_status: 1=未激活 2=已激活 (DgnConst.SGC0
#     sec0/sec1); 激活 (12604) 多出 6 个使者槽 (dragon_vein_data.base
#     active_slot_add_num), 使者 = 等级最高 6 名武将 (语言包 8507), 使者占
#     slot_hero_list 前 6 位, 共享龙脉等级; 槽位 7+ 玩家手动驻留 (12606),
#     下将 (12607) 后槽位进入 cancel_cd 冷却 (12609 花元宝按 cdLoss 档位清除),
#     12608 按 slotExtend 解锁新槽 (龙魂 1000420 不足时用元宝), 12605 按 update
#     表升级龙脉等级 (330 起, 上限 330+5×觉醒武将数, 语言包 8514)。
#     12606/12607/12608/12609 成功后客户端只弹结果, 槽位列表靠服务端
#     补推 R12603 刷新。
#   MzCtrl: 秘境探索 (maze_data)。3 层地图, 事件放在 maze_map map_type=2 的
#     格子上; maze_event_create 按层给类型配额, appear 是固定位置 (逗号串),
#     not_appear 排除; 事件 id 取 maze_event_data 同层同类型。状态 EEvtSt:
#     0未选/1已选/2待选遗物/3完成/4摧毁。S20202 op (EEvtOp): 1战斗 2使用 3租赁
#     4商店; S20205 事件结算 (战斗胜利/酒馆/商店完成后客户端都会发);
#     战斗类 (type 1/2/8/10) 结算后转 status=2 让玩家三选一遗物 (S20212),
#     遗物池 = maze_drop_group 按 relic_group 分组; 击首领后 S20219 领
#     boos_reward 并进入下一层 (第 3 层通关本轮, is_pass=1); 每轮 open_day
#     天重置 (open_time 起算)。武将酒馆 S20210 生成 NPC 武将, S20202 op=3
#     租赁 (上限 pub_rent_limit)。S20230 秘境战令 (maze_order_data,
#     worder_cond=75 级开放), 事件结算 +10 经验, S20232 按档位领取。
#   ElrCtrl: 幻境探索 (奇门八卦), 无专用配置表 (内容服务端驱动), 25 格翻牌:
#     事件 EEtype 1/5=战斗 (翻开后 status=3 待战, 战斗结算 S20605 op=2),
#     2=卦象 3=天眼 4=卦币 (翻开直接得), 6=传送门 (status=2 可见, 点击走
#     op=3 进下一层)。状态 EGtype: 1未翻 2已透视 3已翻待战 4完成。
#     卦币 (trigrams_money) 是探索商店货币 (客户端 canBuy: cost_bid==80 时
#     用 trigrams_money 扣); S20607 天眼透视一格; S20609 重置 (1难度 2回
#     第一层消耗 item 79, 3刷新本层); S20612/20613 探索商店 (货架本服固定
#     3 档); S20610/20611 排行 (局域网只有自己, 奖励档位借 kf_arena_data
#     .rank); S20614 卦象属性 (空态)。
#
# 存档分片:
#   role['setting'] = 设置 JSON 字符串
#   role['dgn'] = {status, level, unlock, slots {idx: {hero_id, cd, put_lev}}}
#   role['maze'] = {reset_time, layer, index, diff, open_diff, passed, boss,
#     events {pos: {id,type,status,relics[]}}, relics {id:num}, rent [hero],
#     pub {pos: [hero]}, shop {shop_id: n}, zl {exp, awards [value]}}
#   role['elr'] = {layer, diff, set_mod, set_award, award_sel, cells
#     [{event_type,status}], tri, had, eyes, money, gualing, shop {id: n},
#     total}
import random
import time

from gamedata import gd
from systems import handle
from systems.bag import (RES_ID_LABEL, RES_ITEM_ID, add_currency_to_role,
                         add_item_to_role, role_bag)
from systems.dungeon import _grant
from systems.hero import (ensure_heroes, fight_capacity, hero_attrs, hero_base,
                          hero_to_proto, new_hero)
from systems.social import push_attrs


def _now():
    return int(time.time())


def _day_start():
    lt = time.localtime()
    return int(time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1)))


# ---- 通用小工具 ----

def _item_count(role, base_id):
    return sum(it['quantity'] for it in role_bag(role)['items']
               if it['base_id'] == base_id)


def _remove_items(role, base_id, num):
    """按 base_id 扣背包道具, 不足返回 False (不扣)。"""
    if _item_count(role, base_id) < num:
        return False
    items = role_bag(role)['items']
    left = num
    for it in list(items):
        if it['base_id'] != base_id:
            continue
        take = min(it['quantity'], left)
        it['quantity'] -= take
        left -= take
        if it['quantity'] <= 0:
            items.remove(it)
        if left <= 0:
            break
    return True


def _charge_loss(role, cluster):
    """扣一串 loss 描述符 (label: gold/coin/hero_exp/item), 返回错误文案或 None。
    先校验后扣减, 任一不足则不动。"""
    if not isinstance(cluster, dict):
        return None
    needs = []
    for desc in cluster.values():
        if not isinstance(desc, dict) or desc.get('type') not in (None, 'loss'):
            continue
        label, num = desc.get('label'), int(desc.get('num') or 0)
        if not label or num <= 0:
            continue
        needs.append((label, int(desc.get('base_id') or 0), num))
    for label, base_id, num in needs:
        if label == 'item':
            if _item_count(role, base_id) < num:
                return '道具不足'
        elif int(role.get(label) or 0) < num:
            return {'gold': '元宝不足', 'coin': '铜钱不足',
                    'hero_exp': '武将经验不足'}.get(label, '资源不足')
    for label, base_id, num in needs:
        if label == 'item':
            _remove_items(role, base_id, num)
        else:
            add_currency_to_role(role, label, -num)
    return None


def _gain_display(cluster):
    """gain 描述符 → [{base_id, num}] 展示列表 (货币映射成伪道具图标)。"""
    out = []
    if not isinstance(cluster, dict):
        return out
    for desc in cluster.values():
        if not isinstance(desc, dict) or desc.get('type') not in (None, 'gain'):
            continue
        label, num = desc.get('label'), int(desc.get('num') or 0)
        if not label or num <= 0:
            continue
        if label == 'item':
            out.append({'base_id': int(desc.get('base_id') or 0), 'num': num})
        elif label in RES_ITEM_ID:
            out.append({'base_id': RES_ITEM_ID[label], 'num': num})
    return out


def _self_fc(role):
    fc = 0
    for h in ensure_heroes(role):
        fc = max(fc, fight_capacity(hero_attrs(h)))
    return fc


_NPC_ID_BASE = 900000  # NPC/租赁武将 id 起点 (与玩家武将 id 区分开)


def _npc_heroes(seed, n, lev):
    """确定性生成 n 个 NPC 武将实体 (不落玩家存档)。"""
    pool = [int(bid) for bid, b in gd.table('hero_data')['heroBase'].items()
            if not b.get('is_hidden') and 1 <= int(b.get('realm', 0)) <= 4]
    pool.sort()
    rnd = random.Random(seed)
    picks = rnd.sample(pool, min(n, len(pool)))
    out = []
    for i, bid in enumerate(picks):
        h = new_hero(_NPC_ID_BASE + (abs(seed) % 1000) * 10 + i, bid, star=5)
        h['lev'] = max(1, lev)
        out.append(h)
    return out


def _enemy_snapshot(h):
    """R20206/R20608 enemy_hero_list 快照。"""
    base = hero_base(h['base_id']) or {}
    attrs = hero_attrs(h, base)
    hp = int(attrs.get(11, 10000))
    return {'id': h['id'], 'base_id': h['base_id'],
            'realm': int(base.get('realm', 0)), 'career': int(base.get('career', 0)),
            'name': str(base.get('name', '')), 'lev': int(h.get('lev', 1)),
            'stage': int(h.get('stage', 0)), 'star': int(h.get('star', 1)),
            'fc': fight_capacity(attrs), 'hp': hp, 'hp_max': hp,
            'skin_id': int(h.get('skin_id', 0)),
            'wake_lev': int(h.get('wake_lev', 0))}


# ============================ 设置 (SettingCtrl) ============================

@handle(11101)
async def setting_get(s, d):
    """读设置: 存档里的 JSON 字符串, 无存回 '' (客户端空串跳过解析)。"""
    if not s.role:
        return
    await s.send(11101, {'content': str(s.role.get('setting') or '')})


@handle(11102)
async def setting_save(s, d):
    """保存设置 (客户端收到 R11101 后会回存, 改设置项时也回存)。"""
    if not s.role:
        return
    s.role['setting'] = str(d.get('content') or '')
    s.save_role()
    await s.send(11102, {'res': 1, 'code': 0})


# ============================ 问卷 (SurveyCtrl) ============================

@handle(11141)
async def survey_status(s, d):
    """问卷关闭: open==1 且 status!=2 客户端才显示入口。"""
    await s.send(11141, {'open': 0, 'start_time': 0, 'end_time': 0, 'status': 0})


# ============================ 主城 (CityCtrl) ============================

@handle(11203)
async def city_tips(s, d):
    """主城提示列表: 局域网无私聊/传闻等提示, 回空。"""
    await s.send(11203, {'type_list': []})


@handle(11204)
async def city_tips_click(s, d):
    """提示点击上报: 协议表无 R11204, 静默吃掉 (避免落入自动空响应)。"""
    return


@handle(31005)
async def yyb_operate(s, d):
    """应用宝礼包操作: 非应用宝渠道, 恒 res=1 status=0 (无礼包)。"""
    await s.send(31005, {'type': int(d.get('type') or 0), 'res': 1,
                         'msg': '', 'status': 0})


@handle(19229)
async def hongbao_info(s, d):
    """红包活动: 未开启 (status=2 客户端不显示图标)。"""
    await s.send(19229, {'activity_id': int(d.get('activity_id') or 0),
                         'unique_id': 0, 'entrance': 0, 'status': 2,
                         'start_time': 0, 'end_time': 0, 'is_show': 0,
                         'is_reward': 0, 'module_id': 0, 'greetings': ''})


@handle(19230)
async def hongbao_gain(s, d):
    """领红包: 活动未开启恒失败。"""
    await s.send(19230, {'res': 0, 'msg': '活动未开启'})


# ============================ 录像点赞 (VdoCtrl) ============================

@handle(14046)
async def video_like_num(s, d):
    """今日剩余点赞数: 局域网无录像生态, 回 0 (客户端不亮红点)。"""
    await s.send(14046, {'like_num': 0})


# ============================ 地宫 / 龙脉驻留 (DgnCtrl) ============================

def _dv():
    return gd.table('dragon_vein_data')


def _dv_base(key):
    return int(_dv()['base'][key]['val'])


def _dg(role):
    dg = role.setdefault('dgn', {})
    dg.setdefault('status', 1)              # 1=未激活 2=已激活
    dg.setdefault('level', _dv_base('active_envoy_init_lev_limit'))  # 330
    dg.setdefault('unlock', 0)              # 手动解锁次数
    dg.setdefault('slots', {})              # {str(idx): {hero_id, cd, put_lev}}
    return dg


def _dgn_max_level(role):
    """龙脉等级上限 = 330 + 5×觉醒武将数 (语言包 8514), 封顶 update 表最大键。"""
    wake = sum(1 for h in role.get('heroes', []) if int(h.get('wake_lev', 0)) >= 1)
    cap = _dv_base('active_envoy_init_lev_limit') + 5 * wake
    return min(cap, max(int(k) for k in _dv()['update']))


def _dgn_envoys(role):
    """使者 = 等级最高 6 名武将 (语言包 8507), 仅激活后存在。"""
    dg = _dg(role)
    if dg['status'] != 2:
        return []
    heroes = sorted(ensure_heroes(role), key=lambda h: int(h.get('lev', 1)),
                    reverse=True)
    return [{'index': i + 1, 'hero_id': h['id']}
            for i, h in enumerate(heroes[:_dv_base('envoy_num')])]


def _dgn_slot_num(dg):
    n = _dv_base('init_slot_num') + dg['unlock']
    if dg['status'] == 2:
        n += _dv_base('active_slot_add_num')
    return n


def _dgn_slot_list(role):
    """slot_hero_list: 激活后前 6 位是使者 (共享龙脉等级), 后面是驻留槽
    (含冷却中的空槽, hero_id=0 + cd 时间戳)。"""
    dg = _dg(role)
    out = [{'index': e['index'], 'hero_id': e['hero_id'], 'cd': 0,
            'put_lev': dg['level']} for e in _dgn_envoys(role)]
    for k, v in sorted(dg['slots'].items(), key=lambda kv: int(kv[0])):
        out.append({'index': int(k), 'hero_id': int(v.get('hero_id', 0)),
                    'cd': int(v.get('cd', 0)), 'put_lev': int(v.get('put_lev', 0))})
    return out


@handle(12601)
async def dgn_base(s, d):
    if not s.role:
        return
    dg = _dg(s.role)
    await s.send(12601, {
        'dragon_level': dg['level'],
        'max_dragon_level': _dgn_max_level(s.role),
        'active_status': dg['status'],
        'slot_num': _dgn_slot_num(dg),
        'player_unlock_num': dg['unlock'],
        'envoy_list': _dgn_envoys(s.role),
        'slot_hero_list': _dgn_slot_list(s.role),
        'share_weapon_status': 0, 'weapon_hero_id': 0,
        'share_eqm_status': 0, 'eqm_hero_id': 0, 'eqm_color': 0, 'eqm_star': 0,
        'reason': 0, 'reason2': 0,
        'share_seal_lev_status': 0, 'seal_hero_id': 0, 'seal_lev': 0,
        'reason3': 0,
        'share_destiny_status': 0, 'destiny_hero_id': 0, 'destiny_lev_list': [],
        'reason4': 0,
    })


async def _dgn_push_slots(s):
    await s.send(12603, {'slot_hero_list': _dgn_slot_list(s.role)})


@handle(12604)
async def dgn_active(s, d):
    """激活龙脉: 增加 6 个使者槽 (语言包 8548), 成功后重推 R12601
    (客户端播 sec0→sec1 激活动画)。"""
    if not s.role:
        return
    dg = _dg(s.role)
    if dg['status'] == 2:
        return await s.send(12604, {'res': 0, 'msg': '龙脉已激活'})
    if int(s.role.get('lev', 1)) < _dv_base('open_lev'):
        return await s.send(12604, {'res': 0, 'msg': '等级不足'})
    dg['status'] = 2
    s.save_role()
    await s.send(12604, {'res': 1, 'msg': ''})
    await dgn_base(s, d)


@handle(12605)
async def dgn_upgrade(s, d):
    """升级龙脉: 扣 update 表 upgrade_loss (武将经验+铜钱)。"""
    if not s.role:
        return
    dg = _dg(s.role)
    if dg['status'] != 2:
        return await s.send(12605, {'res': 0, 'msg': '请先激活龙脉',
                                    'dragon_level': dg['level']})
    if dg['level'] >= _dgn_max_level(s.role):
        return await s.send(12605, {'res': 0, 'msg': '觉醒更多武将可提高上限',
                                    'dragon_level': dg['level']})
    row = _dv()['update'].get(str(dg['level']))
    err = _charge_loss(s.role, (row or {}).get('upgrade_loss'))
    if err:
        return await s.send(12605, {'res': 0, 'msg': err,
                                    'dragon_level': dg['level']})
    dg['level'] += 1
    s.save_role()
    await push_attrs(s, ['coin', 'hero_exp'])
    await s.send(12605, {'res': 1, 'msg': '', 'dragon_level': dg['level']})
    await _dgn_push_slots(s)  # 使者共享等级变化, 刷新槽位列表


@handle(12606)
async def dgn_put(s, d):
    """驻留武将到槽位: index 必须在已解锁的玩家槽位 (激活后 1-6 是使者槽)。"""
    if not s.role:
        return
    dg = _dg(s.role)
    idx, hid = int(d.get('index') or 0), int(d.get('hero_id') or 0)

    def resp(res, msg):
        return s.send(12606, {'res': res, 'msg': msg, 'index': idx,
                              'hero_id': hid, 'share_weapon_status': 0,
                              'weapon_lev': 0, 'all_weapon_lev': 0,
                              'share_eqm_status': 0, 'eqm_color': 0,
                              'eqm_star': 0, 'share_seal_lev_status': 0,
                              'seal_lev': 0, 'share_destiny_status': 0,
                              'destiny_lev_list': []})

    envoy_first = _dv_base('active_slot_add_num') if dg['status'] == 2 else 0
    if idx <= envoy_first:
        return await resp(0, '使者槽位无需驻留')
    if idx > _dgn_slot_num(dg):
        return await resp(0, '槽位未解锁')
    heroes = {int(h['id']): h for h in ensure_heroes(s.role)}
    if hid not in heroes:
        return await resp(0, '武将不存在')
    if hid in {e['hero_id'] for e in _dgn_envoys(s.role)}:
        return await resp(0, '龙脉使者无需驻留')
    for k, v in dg['slots'].items():
        if int(v.get('hero_id', 0)) == hid:
            return await resp(0, '该武将已在驻留')
        if int(k) == idx and int(v.get('hero_id', 0)):
            return await resp(0, '槽位已有武将')
    cur = dg['slots'].get(str(idx))
    if cur and int(cur.get('cd', 0)) > _now():
        return await resp(0, '槽位冷却中')
    dg['slots'][str(idx)] = {'hero_id': hid, 'cd': 0, 'put_lev': dg['level']}
    s.save_role()
    await resp(1, '')
    await _dgn_push_slots(s)


@handle(12607)
async def dgn_remove(s, d):
    """下将: 槽位清空并进入 cancel_cd 冷却。"""
    if not s.role:
        return
    dg = _dg(s.role)
    idx = int(d.get('index') or 0)
    cur = dg['slots'].get(str(idx))
    if not cur or not int(cur.get('hero_id', 0)):
        return await s.send(12607, {'res': 0, 'msg': '槽位没有驻留武将',
                                    'index': idx})
    cur['hero_id'] = 0
    cur['cd'] = _now() + _dv_base('cancel_cd')
    s.save_role()
    await s.send(12607, {'res': 1, 'msg': '', 'index': idx})
    await _dgn_push_slots(s)


@handle(12608)
async def dgn_unlock(s, d):
    """解锁槽位: 按 slotExtend 第 unlock+1 档, 优先扣龙魂 (1000420),
    不足时扣元宝 (客户端 8509/8510 两条文案对应)。"""
    if not s.role:
        return
    dg = _dg(s.role)
    idx = int(d.get('index') or 0)
    nxt = dg['unlock'] + 1
    if nxt > _dv_base('max_unlock_num'):
        return await s.send(12608, {'res': 0, 'msg': '槽位已全部解锁',
                                    'index': idx})
    row = _dv()['slotExtend'].get(str(nxt)) or {}
    item_need = gold_need = 0
    for desc in (row.get('dragon_loss') or {}).values():
        item_need += int(desc.get('num') or 0)
    for desc in (row.get('gold_loss') or {}).values():
        gold_need += int(desc.get('num') or 0)
    if item_need and _item_count(s.role, 1000420) >= item_need:
        _remove_items(s.role, 1000420, item_need)
    elif gold_need and int(s.role.get('gold') or 0) >= gold_need:
        add_currency_to_role(s.role, 'gold', -gold_need)
        await push_attrs(s, ['gold'])
    else:
        return await s.send(12608, {'res': 0, 'msg': '龙魂不足', 'index': idx})
    dg['unlock'] = nxt
    s.save_role()
    await s.send(12608, {'res': 1, 'msg': '', 'index': idx})
    await _dgn_push_slots(s)


@handle(12609)
async def dgn_clear_cd(s, d):
    """清除槽位冷却: 按 cdLoss 剩余时间档位扣元宝。"""
    if not s.role:
        return
    dg = _dg(s.role)
    idx = int(d.get('index') or 0)
    cur = dg['slots'].get(str(idx))
    left = int(cur.get('cd', 0)) - _now() if cur else 0
    if not cur or int(cur.get('hero_id', 0)) or left <= 0:
        return await s.send(12609, {'res': 0, 'msg': '槽位不在冷却中',
                                    'index': idx})
    cost = 0
    for row in _dv()['cdLoss'].values():
        if int(row.get('left_low') or 0) <= left <= int(row.get('left_up') or 0):
            for desc in (row.get('loss') or {}).values():
                cost += int(desc.get('num') or 0)
            break
    if int(s.role.get('gold') or 0) < cost:
        return await s.send(12609, {'res': 0, 'msg': '元宝不足', 'index': idx})
    add_currency_to_role(s.role, 'gold', -cost)
    del dg['slots'][str(idx)]
    s.save_role()
    await push_attrs(s, ['gold'])
    await s.send(12609, {'res': 1, 'msg': '', 'index': idx})
    await _dgn_push_slots(s)


# ============================ 秘境探索 (MzCtrl) ============================

def _mz_cfg():
    return gd.table('maze_data')


def _mz_base(key):
    return int(_mz_cfg()['maze_data'][key]['val'])


def _mz_reset_time():
    """本轮结束时间: 从 open_time 起按 open_day 天一轮。"""
    period = _mz_base('open_day') * 86400
    open_time = _mz_base('open_time')
    return open_time + ((_now() - open_time) // period + 1) * period


def _mz(role):
    mz = role.setdefault('maze', {})
    rt = _mz_reset_time()
    if mz.get('reset_time') != rt:  # 新一轮: 全部重置
        mz.clear()
        mz.update({'reset_time': rt, 'layer': 1, 'index': 4, 'diff': 0,
                   'open_diff': 0, 'passed': 0, 'boss': 0, 'events': {},
                   'relics': {}, 'rent': [], 'pub': {}, 'shop': {},
                   'zl': {'exp': 0, 'awards': []}})
        _mz_gen_layer(mz)
    return mz


def _mz_event_ids(layer, etype):
    return sorted(v['id'] for v in _mz_cfg()['maze_event_data'].values()
                  if int(v.get('layer') or 0) == layer
                  and int(v.get('type') or 0) == etype)


def _mz_gen_layer(mz):
    """生成当前层事件: maze_event_create 的 appear 是固定位置 (逗号串),
    其余按类型 max 配额随机补到 map_type=2 的空位 (排除 not_appear)。"""
    layer, diff = mz['layer'], mz['diff']
    cfg = _mz_cfg()
    rnd = random.Random((mz['reset_time'], layer, diff).__hash__())
    rows = [r for r in cfg['maze_event_create'].values()
            if int(r.get('layer') or 0) == layer]
    free = sorted(int(p) for p, v in cfg['maze_map'].items()
                  if int(v.get('map_type') or 0) == 2)
    blocked = set()
    for r in rows:
        for p in str(r.get('not_appear') or '').split(','):
            if p.strip().isdigit():
                blocked.add(int(p))
    events, cnt = {}, {}
    rnd.shuffle(free)

    def place(etype, pos):
        ids = _mz_event_ids(layer, etype)
        if not ids:
            return
        n = cnt.get(etype, 0)
        events[str(pos)] = {'id': ids[n % len(ids)], 'type': etype,
                            'status': 0, 'relics': []}
        cnt[etype] = n + 1

    for r in sorted(rows, key=lambda x: int(x['id'])):
        for p in str(r.get('appear') or '').split(','):
            p = p.strip()
            if p.isdigit() and int(p) not in events and int(p) not in blocked:
                place(int(r['type']), int(p))
    quota = {}
    for r in rows:
        try:
            quota[int(r['type'])] = max(quota.get(int(r['type']), 0),
                                        int(r.get('max') or 0),
                                        int(r.get('min') or 0))
        except (TypeError, ValueError):
            pass
    for etype, q in quota.items():
        while cnt.get(etype, 0) < q and free:
            pos = free.pop()
            if pos in blocked or str(pos) in events:
                continue
            place(etype, pos)
    mz['events'] = events


def _mz_event_cfg(ev):
    return _mz_cfg()['maze_event_data'].get(str(ev['id'])) or {}


def _mz_boss_ev(mz):
    for ev in mz['events'].values():
        if ev['type'] == 8:
            return ev
    return None


def _mz_relic_options(ev):
    """战斗事件的三选一遗物: maze_drop_group 按 relic_group 取前 relic_num 个。"""
    cfg = _mz_event_cfg(ev)
    num = int(cfg.get('relic_num') or 0)
    group = str(cfg.get('relic_group') or '')
    if not num or not group:
        return []
    ids = sorted(v['relic_id'] for v in _mz_cfg()['maze_drop_group'].values()
                 if str(v.get('group')) == group)
    return [{'index': i + 1, 'id': rid, 'num': 1, 'selected': 0}
            for i, rid in enumerate(ids[:num])]


def _mz_ev_proto(ev):
    return {'event_id': ev['id'], 'index': int(ev['pos']),
            'status': ev['status'], 'relic_list': ev['relics'],
            'fc': 10000}


async def _mz_push_base(s):
    """R20201 秘境全量。"""
    mz = _mz(s.role)
    boss = _mz_boss_ev(mz)
    boss_reward = []
    if boss:
        item_list = [{'id': g['base_id'], 'num': g['num']}
                     for g in _gain_display(_mz_event_cfg(boss).get('award'))]
        boss_reward.append({'item_list': item_list, 'status': mz['boss']})
    await s.send(20201, {
        'layer': mz['layer'],
        'index': mz['index'],
        'reset_time': mz['reset_time'],
        'is_activity_open': 1,
        'event_list': [_mz_ev_proto(dict(ev, pos=int(p)))
                       for p, ev in sorted(mz['events'].items(),
                                           key=lambda kv: int(kv[0]))],
        'relic_list': [{'id': int(k), 'num': v}
                       for k, v in sorted(mz['relics'].items())],
        'rent_list': [hero_to_proto(h) for h in mz['rent']],
        'open_diff': mz['open_diff'],
        'is_diff': mz['diff'],
        'boos_reward': boss_reward,
    })


async def _mz_push_event(s, pos):
    ev = _mz(s.role)['events'].get(str(pos))
    if ev:
        await s.send(20208, {'event_list': [_mz_ev_proto(dict(ev, pos=pos))]})


async def _mz_push_relics(s):
    mz = _mz(s.role)
    await s.send(20209, {'relic_list': [{'id': int(k), 'num': v}
                                        for k, v in sorted(mz['relics'].items())]})


@handle(20201)
async def maze_base(s, d):
    if not s.role:
        return
    await _mz_push_base(s)


@handle(20202)
async def maze_grid_op(s, d):
    """格子操作 (EEvtOp): 1战斗(标记已选) 2使用(药草/医者) 3租赁(酒馆)
    4商店。arg_list[0] 是租赁的武将 id。"""
    if not s.role:
        return
    mz = _mz(s.role)
    idx, op = int(d.get('index') or 0), int(d.get('op_type') or 0)
    res, msg = 1, ''
    ev = mz['events'].get(str(idx))
    if op == 1:
        if not ev or ev['status'] != 0:
            res, msg = 0, '事件不存在或已处理'
        else:
            ev['status'] = 1
            s.save_role()
            await _mz_push_event(s, idx)
    elif op == 2:
        if not ev:
            res, msg = 0, '事件不存在'
    elif op == 3:
        hid = 0
        for a in d.get('arg_list') or []:
            hid = int(a.get('arg') or 0)
            break
        pub = mz['pub'].get(str(idx), [])
        hero = next((h for h in pub if int(h['id']) == hid), None)
        if not hero:
            res, msg = 0, '酒馆内没有该武将'
        elif len(mz['rent']) >= _mz_base('pub_rent_limit'):
            res, msg = 0, '租赁数量已达上限'
        else:
            pub.remove(hero)
            mz['rent'].append(hero)
            s.save_role()
            await s.send(20211, {'rent_list': [hero_to_proto(h)
                                               for h in mz['rent']]})
    await s.send(20202, {'res': res, 'msg': msg, 'index': idx})


@handle(20203)
async def maze_move(s, d):
    """移动到指定格子 (客户端只回显 index)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    idx = int(d.get('index') or 0)
    mz['index'] = idx
    s.save_role()
    await s.send(20203, {'res': 1, 'msg': '', 'index': idx})


@handle(20204)
async def maze_diff(s, d):
    """切换困难模式: 需通关过普通模式 (open_diff), 切换后重开本层。"""
    if not s.role:
        return
    mz = _mz(s.role)
    diff = int(d.get('is_diff') or 0)
    if diff and not mz['open_diff']:
        return await s.send(20204, {'res': 0, 'msg': '通关普通模式后开启困难模式'})
    mz['diff'] = 1 if diff else 0
    mz['boss'] = 0
    _mz_gen_layer(mz)
    s.save_role()
    await s.send(20204, {'res': 1, 'msg': ''})
    await _mz_push_base(s)


_FIGHT_TYPES = (1, 2, 8, 10)   # 普通怪/高级怪/BOSS/特殊怪


@handle(20205)
async def maze_settle(s, d):
    """事件结算: 战斗胜利/酒馆/药草/商店完成后客户端都会发。
    发事件奖励; 战斗类有遗物池则转 status=2 (待选遗物), 否则 status=3 (完成)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    idx = int(d.get('index') or 0)
    ev = mz['events'].get(str(idx))
    if not ev or ev['status'] in (3, 4):
        return await s.send(20205, {'res': 0, 'msg': '事件已完成'})
    cfg = _mz_event_cfg(ev)
    if ev['type'] != 8:  # 首领的 award 由 S20219 宝箱发放, 结算不重复发
        await _grant(s, cfg.get('award'))
    relics = _mz_relic_options(ev) if ev['type'] in _FIGHT_TYPES else []
    ev['relics'] = relics
    ev['status'] = 2 if relics else 3
    mz['zl']['exp'] += 10
    s.save_role()
    await s.send(20205, {'res': 1, 'msg': ''})
    await _mz_push_event(s, idx)
    await _mz_push_relics(s)


@handle(20206)
async def maze_enemy_info(s, d):
    """战斗事件敌方信息: NPC 队伍 (数量按事件类型, 等级随层数/难度)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    idx = int(d.get('index') or 0)
    ev = mz['events'].get(str(idx)) or {'id': 0, 'type': 1}
    desc = (_mz_cfg()['maze_event_type'].get(str(ev['type'])) or {}).get('desc', '')
    n = {8: 6, 10: 4, 2: 3}.get(ev['type'], 2)
    lev = 30 + 20 * mz['layer'] + (20 if mz['diff'] else 0)
    enemies = _npc_heroes(mz['reset_time'] + idx, n, lev)
    snaps = [_enemy_snapshot(h) for h in enemies]
    await s.send(20206, {
        'index': idx, 'role_id': 0, 'role_name': desc,
        'role_fc': sum(x['fc'] for x in snaps), 'role_lev': lev,
        'role_looks': [], 'enemy_hero_list': snaps,
    })


@handle(20207)
async def maze_save_hp(s, d):
    """继续探索 (保留血量确认): 血量继承未实现, 恒满血放行。"""
    await s.send(20207, {'res': 1, 'msg': '', 'index': int(d.get('index') or 0)})


@handle(20210)
async def maze_pub(s, d):
    """武将酒馆: 生成 NPC 武将供租赁 (困难模式只刷 pub_diff_gen_num 个)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    idx = int(d.get('index') or 0)
    key = str(idx)
    if key not in mz['pub']:
        n = _mz_base('pub_diff_gen_num') if mz['diff'] else _mz_base('pub_gen_num')
        lev = int(s.role.get('lev', 1)) + (20 if mz['diff'] else 0)
        mz['pub'][key] = [h for h in _npc_heroes(mz['reset_time'] + idx * 7, n, lev)]
        s.save_role()
    await s.send(20210, {'index': idx,
                         'hero_list': [hero_to_proto(h) for h in mz['pub'][key]]})


@handle(20212)
async def maze_relic_select(s, d):
    """三选一遗物: 加入遗物背包, 事件转完成。"""
    if not s.role:
        return
    mz = _mz(s.role)
    idx, ridx = int(d.get('index') or 0), int(d.get('relic_index') or 0)
    ev = mz['events'].get(str(idx))
    relic = next((r for r in (ev['relics'] if ev else [])
                  if r['index'] == ridx), None)
    if not ev or ev['status'] != 2 or not relic or relic['selected']:
        return await s.send(20212, {'res': 0, 'msg': '没有可选择的遗物',
                                    'index': idx, 'relic_index': ridx})
    relic['selected'] = 1
    ev['status'] = 3
    key = str(relic['id'])
    mz['relics'][key] = mz['relics'].get(key, 0) + relic['num']
    s.save_role()
    await s.send(20212, {'res': 1, 'msg': '', 'index': idx, 'relic_index': ridx})
    await _mz_push_event(s, idx)
    await _mz_push_relics(s)


@handle(20213)
async def maze_shop(s, d):
    """游走商人货架: maze_shop 按层配置, 定价秘境币(item 7) ×50×层数。"""
    if not s.role:
        return
    mz = _mz(s.role)
    goods = []
    for row in sorted(_mz_cfg()['maze_shop'].values(),
                      key=lambda r: int(r['id'])):
        if int(row.get('layer') or 0) != mz['layer']:
            continue
        gains = _gain_display(row.get('award'))
        if not gains:
            continue
        bought = mz['shop'].get(str(row['id']), 0)
        goods.append({'shop_id': int(row['id']), 'left_num': max(0, 1 - bought),
                      'item_id': gains[0]['base_id'], 'item_num': gains[0]['num'],
                      'consume_id': 7, 'consume_num': 50 * mz['layer'],
                      'discount': 0})
    await s.send(20213, {'goods_list': goods})


@handle(20214)
async def maze_shop_buy(s, d):
    """购买游走商人商品: 扣秘境币, 每商品每轮限购 1。"""
    if not s.role:
        return
    mz = _mz(s.role)
    sid = int(d.get('shop_id') or 0)
    row = _mz_cfg()['maze_shop'].get(str(sid))
    res, msg = 0, ''
    if not row or int(row.get('layer') or 0) != mz['layer']:
        msg = '商品不存在'
    elif mz['shop'].get(str(sid), 0) >= 1:
        msg = '商品已售完'
    elif not _remove_items(s.role, 7, 50 * mz['layer']):
        msg = '秘境币不足'
    else:
        mz['shop'][str(sid)] = 1
        await _grant(s, row.get('award'), popup=True)
        s.save_role()
        res = 1
    await s.send(20214, {'res': res, 'msg': msg})


@handle(20215)
async def maze_use_item(s, d):
    """使用疗伤药草等: 血量继承未实现 (恒满血), 恒成功。"""
    await s.send(20215, {'res': 1, 'msg': ''})


@handle(20216)
async def maze_embattle_rent(s, d):
    """租赁武将上阵确认: 恒成功 (布阵由 embattle 模块负责)。"""
    await s.send(20216, {'res': 1, 'msg': ''})


@handle(20217)
async def maze_hp_list(s, d):
    """血量列表: 血量继承未实现, 自有+租赁武将恒满血 (客户端口径 10000)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    rid = int(s.role.get('rid', 0))
    hp_list = [{'role_id': rid, 'id': h['id'], 'hp': 10000}
               for h in ensure_heroes(s.role)]
    hp_list += [{'role_id': 0, 'id': h['id'], 'hp': 10000} for h in mz['rent']]
    await s.send(20217, {'hp_list': hp_list})


@handle(20218)
async def maze_blood_potion(s, d):
    """使用神秘药水 (item 4100000): 全体回满 (血量继承未实现, 只扣道具)。"""
    if not s.role:
        return
    bid = _mz_base('mysterious_item_id')
    if not _remove_items(s.role, bid, 1):
        return await s.send(20218, {'res': 0, 'msg': '神秘药水不足'})
    s.save_role()
    await s.send(20218, {'res': 1, 'msg': ''})


@handle(20219)
async def maze_boss_award(s, d):
    """领取首领宝箱并进入下一层; 第 3 层领取后本轮通关 (is_pass=1)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    boss = _mz_boss_ev(mz)
    res, msg = 0, ''
    if not boss or boss['status'] != 3:
        msg = '尚未击败首领'
    elif mz['boss']:
        msg = '奖励已领取'
    else:
        await _grant(s, _mz_event_cfg(boss).get('award'), popup=True)
        mz['boss'] = 1
        if mz['layer'] < 3:
            mz['layer'] += 1
            mz['index'] = 4
            mz['boss'] = 0
            _mz_gen_layer(mz)
        else:
            mz['passed'] = 1
            mz['open_diff'] = 1
        s.save_role()
        res = 1
    await s.send(20219, {'res': res, 'msg': msg})
    if res:
        await _mz_push_base(s)


@handle(20220)
async def maze_is_pass(s, d):
    """本轮是否已通关 (客户端红点口径: 未通关亮红点)。"""
    if not s.role:
        return
    await s.send(20220, {'is_pass': _mz(s.role)['passed']})


def _mz_zl_rows():
    return sorted((r for r in gd.table('maze_order_data')['order_award'].values()
                   if int(r.get('term_id') or 0) == 1),
                  key=lambda r: int(r.get('value') or 0))


@handle(20230)
async def maze_order(s, d):
    """秘境战令: term_id=1, 经验按事件结算累计, 未充值 is_adv=0。"""
    if not s.role:
        return
    mz = _mz(s.role)
    zl = mz['zl']
    days = int(gd.table('maze_order_data')['order_days']['1'].get('days') or 45)
    opened = 1 if int(s.role.get('lev', 1)) >= _mz_base('worder_cond') else 0
    await s.send(20230, {
        'id': 1, 'end_time': _now() + days * 86400, 'status': opened,
        'exp': zl['exp'], 'is_adv': 0,
        'count_award': [{'exp': int(r.get('value') or 0),
                         'is_reward': 1 if int(r.get('value') or 0) in zl['awards'] else 0,
                         'is_adv_reward': 0} for r in _mz_zl_rows()],
    })


@handle(20232)
async def maze_order_award(s, d):
    """领取战令经验档位奖励 (免费档 award; 进阶档 award2 需充值未开放)。"""
    if not s.role:
        return
    mz = _mz(s.role)
    zl = mz['zl']
    val = int(d.get('exp') or 0)
    row = next((r for r in _mz_zl_rows() if int(r.get('value') or 0) == val), None)
    res, msg = 0, ''
    if not row:
        msg = '奖励不存在'
    elif val in zl['awards']:
        msg = '奖励已领取'
    elif zl['exp'] < val:
        msg = '战令经验不足'
    else:
        await _grant(s, row.get('award'), popup=True)
        zl['awards'].append(val)
        s.save_role()
        res = 1
    await s.send(20232, {'res': res, 'msg': msg, 'exp': val})


# ============================ 幻境探索 (ElrCtrl) ============================

ELR_CELLS = 25                     # 5×5 翻格盘
ELR_GATE = 6                       # EEtype.eType6 传送门
ELR_FIGHT_TYPES = (1, 5)           # 普通怪/精英怪 (翻开后待战)
ELR_RESET_BID = 79                 # 重置层数消耗道具 (客户端 sLessTips 用 79)
ELR_MONEY_BID = 80                 # 卦币伪道具 (PropsConst.BASE_ID_ELRS)

# 通关奖励三选一 (award_type) 与宝箱预览 (next_award_list), 本服固定
ELR_AWARD_TYPES = [{'type': 0, 'base_id': 1000050, 'num': 10},   # 进阶丹
                   {'type': 1, 'base_id': 1000420, 'num': 50},   # 龙魂
                   {'type': 2, 'base_id': 2000064, 'num': 5}]    # 小武将经验包
ELR_NEXT_AWARDS = [{'base_id': 1000050, 'num': 10}]
# 探索商店货架 (卦币计价)
ELR_SHOP = [{'shop_id': 1, 'cost_num': 100, 'gain_bid': 1000050, 'gain_num': 10,
             'min_lev': 50, 'buy_layer': 1, 'limit_num': 5},
            {'shop_id': 2, 'cost_num': 200, 'gain_bid': 1000420, 'gain_num': 20,
             'min_lev': 50, 'buy_layer': 2, 'limit_num': 5},
            {'shop_id': 3, 'cost_num': 500, 'gain_bid': 2000065, 'gain_num': 2,
             'min_lev': 50, 'buy_layer': 3, 'limit_num': 3}]


def _elr_end_time():
    """活动结束时间: 下周一 0 点。"""
    return _day_start() + (7 - time.localtime().tm_wday) * 86400


def _elr(role):
    elr = role.setdefault('elr', {})
    elr.setdefault('layer', 1)
    elr.setdefault('diff', 0)
    elr.setdefault('set_mod', 0)
    elr.setdefault('set_award', 0)
    elr.setdefault('award_sel', 0)
    elr.setdefault('tri', 0)       # 当前卦象数
    elr.setdefault('had', 0)       # 累计卦象数
    elr.setdefault('eyes', 2)      # 天眼数
    elr.setdefault('money', 0)     # 卦币
    elr.setdefault('gualing', 0)   # 卦灵
    elr.setdefault('shop', {})
    elr.setdefault('total', 0)     # 累计通关层数 (排行口径)
    if not elr.get('cells'):
        _elr_gen(elr)
    return elr


def _elr_gen(elr):
    """生成一层格子: 1 传送门(可见) + 4 普通怪 + 2 精英 + 6 卦象 + 4 天眼
    + 8 卦币, 按 (层数, 难度) 确定性随机摆位。"""
    types = [ELR_GATE] + [1] * 4 + [5] * 2 + [2] * 6 + [3] * 4 + [4] * 8
    rnd = random.Random((elr['layer'], elr['diff']).__hash__())
    rnd.shuffle(types)
    elr['cells'] = [{'event_type': t, 'status': 2 if t == ELR_GATE else 1}
                    for t in types]


def _elr_nums(elr):
    return {'trigrams_num': elr['tri'], 'eyes_num': elr['eyes'],
            'gualing_num': elr['gualing'], 'trigrams_money': elr['money'],
            'had_trigrams_num': elr['had']}


def _elr_cells_proto(elr):
    return [{'index': i + 1, 'event_type': c['event_type'], 'status': c['status']}
            for i, c in enumerate(elr['cells'])]


@handle(20601)
async def elr_base(s, d):
    if not s.role:
        return
    elr = _elr(s.role)
    await s.send(20601, {
        'max_galing_num': 10,
        'gualing_num': elr['gualing'],
        'end_time': _elr_end_time(),
        'layer': elr['layer'],
        'is_activity_open': 1,
        'is_set_mod': elr['set_mod'],
        'is_set_award': elr['set_award'],
        'diff': elr['diff'],
        'event_list': _elr_cells_proto(elr),
        'trigrams_num': elr['tri'],
        'eyes_num': elr['eyes'],
        'trigrams_money': elr['money'],
        'reset_diff_cost': 50,
        'reset_layer_bid': ELR_RESET_BID,
        'reset_layer_num': _item_count(s.role, ELR_RESET_BID),
        'award_type': ELR_AWARD_TYPES,
        'next_layer': min(elr['layer'] + 1, 255),
        'cur_box_award': elr['had'],
        'next_box_award': elr['had'] + 20,
        'next_award_list': ELR_NEXT_AWARDS,
        'had_trigrams_num': elr['had'],
        'layer_trigrams_num': 6,
    })


async def _elr_push_cells(s, changed=None):
    elr = _elr(s.role)
    cells = elr['cells']
    event_list = [{'index': i + 1, 'event_type': c['event_type'],
                   'status': c['status']} for i, c in enumerate(cells)
                  if changed is None or (i + 1) in changed]
    await s.send(20606, {'layer': elr['layer'], 'event_list': event_list})
    await s.send(20602, {'gualing_num': elr['gualing'],
                         'max_galing_num': 10, **_elr_nums(elr)})


@handle(20603)
async def elr_set_diff(s, d):
    """选择难度 (0 普通 / 1 困难)。"""
    if not s.role:
        return
    elr = _elr(s.role)
    diff = 1 if int(d.get('diff') or 0) else 0
    elr['diff'] = diff
    elr['set_mod'] = 1
    _elr_gen(elr)
    s.save_role()
    await s.send(20603, {'res': 1, 'msg': '', 'diff': diff})
    await _elr_push_cells(s)


@handle(20604)
async def elr_select_award(s, d):
    """选择通关奖励类型 (award_type 三选一)。"""
    if not s.role:
        return
    elr = _elr(s.role)
    sel = int(d.get('select_award') or 0)
    if not any(a['type'] == sel for a in ELR_AWARD_TYPES):
        return await s.send(20604, {'res': 0, 'msg': '奖励类型不存在',
                                    'select_award': sel})
    elr['award_sel'] = sel
    elr['set_award'] = 1
    s.save_role()
    await s.send(20604, {'res': 1, 'msg': '', 'select_award': sel})


@handle(20605)
async def elr_grid_op(s, d):
    """格子操作 (EOtype): 1翻开 2战斗结算 3进下一层。
    奖励格翻开直接发奖 (卦象/天眼/卦币); 战斗格翻开转 status=3 待战,
    客户端随后走 elrFight + S20608; 传送门 op=3 无条件进下一层。"""
    if not s.role:
        return
    elr = _elr(s.role)
    idx, op = int(d.get('index') or 0), int(d.get('op_type') or 0)
    res, msg = 1, ''
    changed = set()
    if op == 3:
        gate = next((c for c in elr['cells'] if c['event_type'] == ELR_GATE), None)
        if not gate:
            res, msg = 0, '本层没有传送门'
        else:
            gate['status'] = 4
            elr['layer'] = min(elr['layer'] + 1, 255)
            elr['total'] += 1
            if elr['set_award']:  # 每层通关发所选奖励
                aw = next(a for a in ELR_AWARD_TYPES
                          if a['type'] == elr['award_sel'])
                await _grant(s, {'0': {'type': 'gain', 'label': 'item',
                                       'base_id': aw['base_id'], 'bind': 1,
                                       'num': aw['num']}})
            _elr_gen(elr)
            s.save_role()
            await s.send(20605, {'res': res, 'msg': msg, 'index': idx,
                                 'op_type': op})
            await _elr_push_cells(s)
            return
    elif not (1 <= idx <= len(elr['cells'])):
        res, msg = 0, '格子不存在'
    else:
        cell = elr['cells'][idx - 1]
        et = cell['event_type']
        if op == 1:
            if cell['status'] not in (1, 2) or et == ELR_GATE:
                res, msg = 0, '格子不可翻开'
            elif et in ELR_FIGHT_TYPES:
                cell['status'] = 3  # 已翻待战 (客户端弹 elrFight + S20608)
            else:  # 奖励格: 卦象+1 / 天眼+1 / 卦币+20
                if et == 2:
                    elr['tri'] += 1
                    elr['had'] += 1
                elif et == 3:
                    elr['eyes'] += 1
                else:
                    elr['money'] += 20
                cell['status'] = 4
            changed.add(idx)
        elif op == 2:
            if cell['status'] != 3 or et not in ELR_FIGHT_TYPES:
                res, msg = 0, '战斗事件状态错误'
            else:  # 简化判胜: 卦币+30 卦灵+1
                elr['money'] += 30
                elr['gualing'] += 1
                cell['status'] = 4
                changed.add(idx)
        else:
            res, msg = 0, '未知操作'
    if res:
        s.save_role()
    await s.send(20605, {'res': res, 'msg': msg, 'index': idx, 'op_type': op})
    if changed:
        await _elr_push_cells(s, changed)


@handle(20607)
async def elr_use_eye(s, d):
    """天眼: 随机透视一个未翻格子 (status 1→2)。"""
    if not s.role:
        return
    elr = _elr(s.role)
    if elr['eyes'] <= 0:
        return await s.send(20607, {'res': 0, 'msg': '天眼数量不足'})
    covered = [i + 1 for i, c in enumerate(elr['cells']) if c['status'] == 1]
    if not covered:
        return await s.send(20607, {'res': 0, 'msg': '没有可透视的格子'})
    pick = random.Random(_now()).choice(covered)
    elr['eyes'] -= 1
    elr['cells'][pick - 1]['status'] = 2
    s.save_role()
    await s.send(20607, {'res': 1, 'msg': ''})
    await _elr_push_cells(s, {pick})


@handle(20608)
async def elr_enemy_info(s, d):
    """战斗格敌方信息 + 击杀奖励预览。"""
    if not s.role:
        return
    elr = _elr(s.role)
    idx = int(d.get('index') or 0)
    lev = 50 + 10 * elr['layer'] + (20 if elr['diff'] else 0)
    n = 3 if (1 <= idx <= len(elr['cells'])
              and elr['cells'][idx - 1]['event_type'] == 5) else 2
    snaps = [_enemy_snapshot(h) for h in
             _npc_heroes(elr['layer'] * 100 + idx + elr['diff'], n, lev)]
    await s.send(20608, {
        'index': idx, 'role_id': 0, 'role_name': '幻境守卫',
        'role_fc': sum(x['fc'] for x in snaps), 'role_lev': lev,
        'role_looks': [], 'enemy_hero_list': snaps,
        'award_list': [{'base_id': ELR_MONEY_BID, 'num': 30}],
    })


@handle(20609)
async def elr_reset(s, d):
    """重置 (ERtype): 1重选难度 2回第一层 (消耗 item 79) 3刷新本层。"""
    if not s.role:
        return
    elr = _elr(s.role)
    rt = int(d.get('reset_type') or 0)
    res, msg = 1, ''
    if rt == 1:
        elr['set_mod'] = 0
        elr['diff'] = 0
        _elr_gen(elr)
    elif rt == 2:
        if not _remove_items(s.role, ELR_RESET_BID, 1):
            res, msg = 0, '重置道具不足'
        else:
            elr['layer'] = 1
            _elr_gen(elr)
    elif rt == 3:
        _elr_gen(elr)
    else:
        res, msg = 0, '未知重置类型'
    if res:
        s.save_role()
    await s.send(20609, {'res': res, 'msg': msg})
    if res:
        await elr_base(s, d)


@handle(20610)
async def elr_rank(s, d):
    """探索排行: 局域网只有自己。"""
    if not s.role:
        return
    elr = _elr(s.role)
    fc, total = _self_fc(s.role), elr['total']
    rid = int(s.role.get('rid', 0))
    name = str(s.role.get('name', ''))
    lev = int(s.role.get('lev', 1))
    await s.send(20610, {
        'my_rank': 1 if total else 0, 'my_fc': fc, 'my_layer': total,
        'my_name': name, 'my_lev': lev, 'my_looks': [],
        'rank_list': [{'rank': 1, 'id': rid, 'name': name, 'lev': lev,
                       'zone_id': 1, 'fc': fc, 'layer': total, 'looks': []}]
        if total else [],
    })


@handle(20611)
async def elr_rank_awards(s, d):
    """排行奖励预览: 本服无专属表, 借 kf_arena_data.rank 档位展示。"""
    if not s.role:
        return
    elr = _elr(s.role)
    rows = sorted(gd.table('kf_arena_data')['rank'].values(),
                  key=lambda r: int(r['low']))
    await s.send(20611, {
        'my_rank': 1 if elr['total'] else 0,
        'rank_list': [{'rank_min': int(r['low']), 'rank_max': int(r['up']),
                       'award_list': [{'base_id': g['base_id'], 'num': g['num']}
                                      for g in _gain_display(r.get('award'))]}
                      for r in rows[:10]],
    })


@handle(20612)
async def elr_shop(s, d):
    """探索商店货架: 卦币 (trigrams_money) 计价, limit_num 为本轮限购。"""
    if not s.role:
        return
    elr = _elr(s.role)
    await s.send(20612, {
        'end_time': _elr_end_time(), 'status': 1,
        'buy_list': [{'shop_id': e['shop_id'], 'cost_bid': ELR_MONEY_BID,
                      'cost_num': e['cost_num'], 'gain_bid': e['gain_bid'],
                      'gain_num': e['gain_num'], 'min_lev': e['min_lev'],
                      'buy_layer': e['buy_layer'], 'limit_num': e['limit_num'],
                      'limit_type': 0,
                      'had_num': elr['shop'].get(str(e['shop_id']), 0)}
                     for e in ELR_SHOP],
    })


@handle(20613)
async def elr_shop_buy(s, d):
    """购买探索商店商品: 扣卦币 (客户端 canBuy 对 cost_bid==80 用
    trigrams_money 口径), R20613.num 回已购总数。"""
    if not s.role:
        return
    elr = _elr(s.role)
    sid, num = int(d.get('shop_id') or 0), max(1, int(d.get('num') or 1))
    ent = next((e for e in ELR_SHOP if e['shop_id'] == sid), None)
    had = elr['shop'].get(str(sid), 0)
    res, msg = 0, ''
    if not ent:
        msg = '商品不存在'
    elif int(s.role.get('lev', 1)) < ent['min_lev']:
        msg = f"角色{ent['min_lev']}级可购买"
    elif elr['layer'] < ent['buy_layer']:
        msg = f"探索到第{ent['buy_layer']}层可购买"
    elif had + num > ent['limit_num']:
        msg = '购买数量已达上限'
    elif elr['money'] < ent['cost_num'] * num:
        msg = '卦币不足'
    else:
        elr['money'] -= ent['cost_num'] * num
        had += num
        elr['shop'][str(sid)] = had
        await _grant(s, {'0': {'type': 'gain', 'label': 'item',
                               'base_id': ent['gain_bid'], 'bind': 1,
                               'num': ent['gain_num'] * num}})
        s.save_role()
        res = 1
    await s.send(20613, {'res': res, 'msg': msg, 'shop_id': sid, 'num': had})
    if res:
        await _elr_push_cells(s, set())  # 只同步卦币数值


@handle(20614)
async def elr_attr(s, d):
    """卦象属性: 卦象加成未实现, 回空描述 (客户端空列表时显示默认文案)。"""
    if not s.role:
        return
    elr = _elr(s.role)
    await s.send(20614, {'trigrams_num': elr['tri'], 'base_attr': [],
                         'ext_attr': []})


@handle(20615)
async def elr_finish_view(s, d):
    """打开结算预览界面: 客户端只负责弹窗, 回空包即可。"""
    await s.send(20615, {})
