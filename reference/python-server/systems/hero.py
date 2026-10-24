# 武将系统 (协议段 200xx)
#
#   S20000 -> R20000 武将列表 (进场后客户端主动拉取, HeroCtrl.on20000 逐字段消费)
#   S20001 -> R20001 武将详情 (与 20000.list[] 同一结构)
#   S20004 -> R20004 升级 (扣 hero_exp, 等级上限查 hero_data.lev_limit)
#   S20005 -> R20005 进阶 (自动入口, stage+1)
#   S20008 -> R20008 进阶 (面板入口, 客户端发目标阶, 回 id/stage/attr_list)
#   S20006 -> R20006 升星 (按请求 loss_list 消耗材料武将, star+1)
#   S20007 -> R20007 扩武将位
#   S20009 -> R20009 升星属性预览 (不改存档)
#   S20901/S20902/S20063 -> 符文/图鉴/马书, 先回空列表
#
# 语义依据: 客户端 main.beautified.js HeroCtrl (on20000/get20001Data/on20004-6)
# 与朋友逆向文档 docs/re/hero-levelup.md。属性/战力公式逐字搬运客户端
# gHAttrSum + getAttrFighting: fc = floor(dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15)。
#
# 变更后除应答外还推 R20002 (flag=1 增量) / R20003 (移除):
# 客户端 on20004 是死代码, 界面刷新全靠 on20002 更新 heroScmdDt 后发 EVT26。
import math

from gamedata import gd
from systems import handle

# 客户端 getAttrCoef 权重 (AttrNameConst: hp_max=11, dmg=13, phy_def=29, spell_def=30)
FC_COEF = {13: 1.0, 29: 3.0, 30: 3.0, 11: 0.15}

STAGE_CAP = 6   # HeroConst.HSTAGEM_SGC
STAR_CAP = 15   # careerstar / lev_limit 表覆盖到 15 星
DEFAULT_MAX_NUM = 100
DEFAULT_HERO_EXP = 99999  # 与 core.push_role_data 下发的 hero_exp 一致


def _table():
    return gd.table('hero_data')


def hero_base(base_id):
    return _table()['heroBase'].get(str(base_id))


def new_hero(hid, base_id, star=1):
    return {
        'id': hid, 'base_id': base_id, 'lev': 1, 'star': star, 'stage': 0,
        'wake_lev': 0, 'skin_id': 0,
        'lock_status': 0, 'replace_status': 0, 'arena_status': 0,
        'field_list': [],
        'eqm_list': [], 'weapon_list': [], 'jinnang_list': [], 'seal_list': [],
        'jade_list': [], 'horse_list': [], 'dragon_eqm_list': [],
        'tactics_list': [], 'soul_list': [], 'dragon_seal_list': [],
    }


def add_hero(role, base_id, star=1):
    """发一个武将并返回实体 (布阵/招募等模块可复用)。"""
    heroes = role.setdefault('heroes', [])
    hid = role.setdefault('hero_next_id', 1)
    role['hero_next_id'] = hid + 1
    hero = new_hero(hid, base_id, star)
    heroes.append(hero)
    return hero


def ensure_heroes(role):
    """role 无武将时发放初始队伍并返回武将列表；已有则直接返回。
    初始队伍: 从 hero_data.heroBase 挑 5 个真实存在的低星武将, 覆盖不同阵营(realm)。"""
    heroes = role.setdefault('heroes', [])
    if heroes:
        return heroes
    pool = [(int(bid), b) for bid, b in _table()['heroBase'].items()
            if not b.get('is_hidden') and 1 <= int(b.get('realm', 0)) <= 4]
    pool.sort(key=lambda kv: (int(kv[1].get('star', 9)), kv[0]))
    picked, realms = [], set()
    for bid, b in pool:  # 先每个阵营取最低星的一张
        realm = int(b['realm'])
        if realm in realms:
            continue
        picked.append((bid, b))
        realms.add(realm)
    for bid, b in pool:  # 不足 5 个再按星级从低到高补齐
        if len(picked) >= 5:
            break
        if bid not in {p[0] for p in picked}:
            picked.append((bid, b))
    for bid, b in picked[:5]:
        add_hero(role, bid, int(b.get('star', 1)))
    return heroes


def find_hero(role, hid):
    for h in role.get('heroes', []):
        if h.get('id') == hid:
            return h
    return None


# ---- 属性 / 战力 / 上限 (客户端公式的等价实现) ----

def _add_attr(out, raw):
    if isinstance(raw, dict):
        for k, v in raw.items():
            try:
                key, val = int(k), int(v)
            except (TypeError, ValueError):
                continue
            out[key] = out.get(key, 0) + val


def _career_row(sheet, career, key):
    field = 'star' if sheet == 'careerstar' else 'stage'
    for row in _table()[sheet].values():
        if int(row.get('career', 0)) == career and int(row.get(field, -1)) == key:
            return row
    return None


def hero_attrs(hero, base=None):
    """单武将最终属性 {attr_id: value} = 基础 + 等级累计 + 进阶 + 升星(>=5)。"""
    base = base if base is not None else (hero_base(hero['base_id']) or {})
    out = {}
    _add_attr(out, base.get('attr'))
    career = int(base.get('career', 0) or 0)
    lev_row = _table()['lev'].get(str(10000 * career + max(1, int(hero.get('lev', 1)))))
    if lev_row:
        _add_attr(out, lev_row.get('attr'))
    stage = int(hero.get('stage', 0))
    if career and stage > 0:
        row = _career_row('careerstage', career, stage)
        if row:
            _add_attr(out, row.get('attr'))
    star = max(1, int(hero.get('star', 1)))
    if career and star >= 5:
        row = _career_row('careerstar', career, star)
        if row:
            _add_attr(out, row.get('attr'))
    return out


def fight_capacity(attrs):
    return math.floor(sum(math.floor(FC_COEF.get(k, 0) * v) for k, v in attrs.items()))


def level_limit(star, stage, wake_lev=0):
    """hero_data.lev_limit 三列全等匹配, 查不到返回 0 = 不限制 (同客户端)。"""
    for row in _table()['lev_limit'].values():
        if (int(row.get('star', -1)) == star and int(row.get('stage', -1)) == stage
                and int(row.get('wake_lev', 0)) == wake_lev):
            return int(row.get('lev_limit', 0))
    return 0


def stage_cap(hero, base=None):
    """客户端 HeroInfoUi: 阶数上限 = min(star, max_star, 6)。"""
    base = base if base is not None else (hero_base(hero['base_id']) or {})
    return min(int(hero.get('star', 1)), int(base.get('max_star', 0) or 0), STAGE_CAP)


def _loss_num(row, label):
    """从 lev/careerstage 行的 loss 描述里取某个 label 的数量。"""
    loss = (row or {}).get('loss')
    if isinstance(loss, dict):
        loss = list(loss.values())
    if isinstance(loss, (list, tuple)):
        for d in loss:
            if isinstance(d, dict) and d.get('type') == 'loss' and d.get('label') == label:
                return int(d.get('num', 0))
    return 0


# ---- 协议对象 ----

def hero_to_proto(hero):
    """存档武将 -> R20000.list[] / R20001 的完整协议对象 (字段与 recv 表逐一对应)。"""
    base = hero_base(hero['base_id']) or {}
    attrs = hero_attrs(hero, base)
    return {
        'id': hero['id'],
        'base_id': hero['base_id'],
        'realm': int(base.get('realm', 0)),
        'career': int(base.get('career', 0)),
        'name': str(base.get('name', '')),
        'lev': int(hero.get('lev', 1)),
        'stage': int(hero.get('stage', 0)),
        'star': int(hero.get('star', 1)),
        'fc': fight_capacity(attrs),
        'field_list': hero.get('field_list', []),
        'lock_status': int(hero.get('lock_status', 0)),
        'replace_status': int(hero.get('replace_status', 0)),
        'arena_status': int(hero.get('arena_status', 0)),
        'attr_list': [{'key': k, 'value': v} for k, v in sorted(attrs.items())],
        'eqm_list': hero.get('eqm_list', []),
        'weapon_list': hero.get('weapon_list', []),
        'jinnang_list': hero.get('jinnang_list', []),
        'seal_list': hero.get('seal_list', []),
        'skin_id': int(hero.get('skin_id', 0)),
        'wake_lev': int(hero.get('wake_lev', 0)),
        'jade_list': hero.get('jade_list', []),
        'horse_list': hero.get('horse_list', []),
        'dragon_vein_status': 0,
        'dragon_weapon_lev': 0,
        'dragon_eqm_list': hero.get('dragon_eqm_list', []),
        'dragon_slot': 0,
        'soul_id': 0,
        'tactics_list': hero.get('tactics_list', []),
        'dragon_seal_list': hero.get('dragon_seal_list', []),
        'link_id': 0,
        'brave_soul_status': 0,
        'brave_soul_lev': 0,
        'rune_id': 0,
        'soul_list': hero.get('soul_list', []),
    }


def total_fc(role):
    """全部武将战力总和 (主城左上角战力显示/排行榜用)。
    存档武将可能没存 fc 字段 (老存档/GM直改等级), 缺时按属性公式现算并回填。"""
    total = 0
    for h in role.get('heroes') or []:
        fc = h.get('fc')
        if not fc:
            try:
                fc = fight_capacity(hero_attrs(h))
            except Exception:
                fc = 0
            h['fc'] = fc
        total += int(fc)
    return total


async def push_fc(s):
    """武将变动后推 R12001 fc 属性, 主城左上角战力实时刷新。"""
    if not s.role:
        return
    await s.send(12001, {'attrs': [{'key': -21, 'val': total_fc(s.role)}]})


async def _push_update(s, hero):
    """R20002 flag=1 增量刷新: 客户端界面 (列表/详情/红点) 全靠它更新本地数据。"""
    await s.send(20002, {'flag': 1, 'list': [hero_to_proto(hero)]})
    await push_fc(s)


# ---- 协议处理 ----

@handle(20000)
async def hero_list(s, d):
    if not s.role:
        return
    heroes = ensure_heroes(s.role)
    s.save_role()
    await s.send(20000, {
        'list': [hero_to_proto(h) for h in heroes],
        'max_num': int(s.role.get('hero_max_num', DEFAULT_MAX_NUM)),
        'buy_count': int(s.role.get('hero_buy_count', 0)),
    })


@handle(20001)
async def hero_detail(s, d):
    if not s.role:
        return
    hero = find_hero(s.role, d.get('id'))
    if hero is None:
        hero = new_hero(d.get('id', 0), 0)
    await s.send(20001, hero_to_proto(hero))


@handle(20004)
async def hero_lev_up(s, d):
    """升级: 扣 hero_exp (hero_data.lev[10000*career+lev].loss), lev+1。
    只回 R20004 + 推 R20002, 绝不推 R20008 (会误弹进阶面板, 见 hero-levelup.md)。"""
    hid = d.get('id', 0)
    hero = find_hero(s.role, hid) if s.role else None
    if hero is None:
        return await s.send(20004, {'res': 0, 'msg': '武将不存在', 'id': hid, 'lev': 0})
    base = hero_base(hero['base_id']) or {}
    limit = level_limit(int(hero.get('star', 1)), int(hero.get('stage', 0)),
                        int(hero.get('wake_lev', 0)))
    if limit and hero['lev'] >= limit:
        return await s.send(20004, {'res': 0, 'msg': '武将等级已达上限，请先进阶',
                                    'id': hid, 'lev': hero['lev']})
    career = int(base.get('career', 0) or 0) or 1
    lev_row = _table()['lev'].get(str(10000 * career + hero['lev']))
    cost = _loss_num(lev_row, 'hero_exp')
    if cost:
        have = s.role.setdefault('hero_exp', DEFAULT_HERO_EXP)
        if have < cost:
            return await s.send(20004, {'res': 0, 'msg': '英雄经验不足',
                                        'id': hid, 'lev': hero['lev']})
        s.role['hero_exp'] = have - cost
    hero['lev'] += 1
    s.save_role()
    await _push_update(s, hero)
    await s.send(20004, {'res': 1, 'msg': '', 'id': hid, 'lev': hero['lev']})


async def _stage_up(s, hid, target):
    """进阶公共逻辑, 返回 (hero, err_msg)。进阶丹(1000050)产自未实现的副本, 暂不扣材料。"""
    hero = find_hero(s.role, hid) if s.role else None
    if hero is None:
        return None, '武将不存在'
    base = hero_base(hero['base_id']) or {}
    cap = stage_cap(hero, base)
    if hero['stage'] >= cap:
        return hero, '已达最高阶'
    limit = level_limit(int(hero.get('star', 1)), int(hero.get('stage', 0)),
                        int(hero.get('wake_lev', 0)))
    if limit and hero['lev'] < limit:
        return hero, '等级不足，无法进阶'
    hero['stage'] = min(max(hero['stage'] + 1, target), cap)
    s.save_role()
    return hero, ''


@handle(20005)
async def hero_stage_up(s, d):
    """进阶自动入口 S20005 {id} -> R20005 {res,msg,id,stage}。"""
    hid = d.get('id', 0)
    hero, err = await _stage_up(s, hid, 0)
    if hero is None:
        return await s.send(20005, {'res': 0, 'msg': err, 'id': hid, 'stage': 0})
    if err:
        return await s.send(20005, {'res': 0, 'msg': err, 'id': hid, 'stage': hero['stage']})
    await _push_update(s, hero)  # 先于应答: on20005 用本地数据弹结算面板
    await s.send(20005, {'res': 1, 'msg': '', 'id': hid, 'stage': hero['stage']})


@handle(20008)
async def hero_stage_up_ex(s, d):
    """进阶面板入口 S20008 {id, stage=目标阶} -> R20008 {id,stage,attr_list} (客户端弹面板)。"""
    hid = d.get('id', 0)
    hero, err = await _stage_up(s, hid, int(d.get('stage', 0)))
    if hero is None or err:
        stage = hero['stage'] if hero else 0
        # R20008 没有 res/msg 字段, 失败时回当前阶, 客户端弹面板显示当前属性
        return await s.send(20008, {'id': hid, 'stage': stage, 'attr_list': []})
    await _push_update(s, hero)
    await s.send(20008, {'id': hid, 'stage': hero['stage'],
                         'attr_list': hero_to_proto(hero)['attr_list']})


@handle(20006)
async def hero_star_up(s, d):
    """升星: 消耗 loss_list 里列出的材料武将 (道具消耗待背包系统), star+1。"""
    hid = d.get('id', 0)
    hero = find_hero(s.role, hid) if s.role else None
    if hero is None:
        return await s.send(20006, {'res': 0, 'msg': '武将不存在', 'id': hid, 'star': 0})
    if hero['star'] >= STAR_CAP:
        return await s.send(20006, {'res': 0, 'msg': '已达最高星级',
                                    'id': hid, 'star': hero['star']})
    consumed = []
    for group in d.get('loss_list') or []:
        for it in group.get('ids') or []:
            mid = it.get('id')
            if mid == hid:
                continue
            material = find_hero(s.role, mid)
            if material is None or material.get('lock_status'):
                return await s.send(20006, {'res': 0, 'msg': '升星材料不足',
                                            'id': hid, 'star': hero['star']})
            consumed.append(material)
    for material in consumed:
        s.role['heroes'].remove(material)
    hero['star'] += 1
    s.save_role()
    if consumed:
        await s.send(20003, {'ids': [{'id': h['id']} for h in consumed]})
    await _push_update(s, hero)
    await s.send(20006, {'res': 1, 'msg': '', 'id': hid, 'star': hero['star']})


@handle(20007)
async def hero_expand(s, d):
    """扩武将位 (暂免消耗)。"""
    if not s.role:
        return
    s.role['hero_max_num'] = int(s.role.get('hero_max_num', DEFAULT_MAX_NUM)) + 1
    s.role['hero_buy_count'] = int(s.role.get('hero_buy_count', 0)) + 1
    s.save_role()
    await s.send(20007, {'res': 1, 'msg': '', 'max_num': s.role['hero_max_num'],
                         'buy_count': s.role['hero_buy_count']})


@handle(20009)
async def hero_star_preview(s, d):
    """升星属性预览 S20009 {id, star} -> R20009 {id,star,attr_list}, 不改存档。"""
    hid = d.get('id', 0)
    hero = find_hero(s.role, hid) if s.role else None
    if hero is None:
        return await s.send(20009, {'id': hid, 'star': int(d.get('star', 0)),
                                    'attr_list': []})
    preview = dict(hero, star=int(d.get('star', hero['star'])))
    attrs = hero_attrs(preview)
    await s.send(20009, {'id': hid, 'star': preview['star'],
                         'attr_list': [{'key': k, 'value': v}
                                       for k, v in sorted(attrs.items())]})


# ---- 符文 / 图鉴 / 马书: 系统未开, 先回空列表 ----

@handle(20901)
async def rune_list(s, d):
    await s.send(20901, {'rune_list': []})


@handle(20902)
async def book_list(s, d):
    await s.send(20902, {'book_list': []})


@handle(20063)
async def horse_book_list(s, d):
    await s.send(20063, {'horse_book_list': []})


# ---- 装备穿戴 ----

@handle(20020)
async def hero_equip(s, d):
    """S20020 {hero_id, item_id} 给武将穿装备 (item_id 是背包物品实例 id)。
    从背包扣装备, 加到武将 eqm_list, 推 R20002 刷新。"""
    hid, item_id = d.get('hero_id', 0), d.get('item_id', 0)
    hero = find_hero(s.role, hid) if s.role else None
    if not hero:
        return await s.send(20020, {'res': 0, 'msg': '武将不存在', 'hero_id': hid})
    from systems.bag import role_bag
    bag = role_bag(s.role)
    item = None
    for it in bag['items']:
        if it['id'] == item_id:
            item = it
            break
    if not item:
        return await s.send(20020, {'res': 0, 'msg': '装备不存在', 'hero_id': hid})
    # 扣背包
    from systems.bag import _remove_item, _push_changed, ST_BACKPACK
    _remove_item(s, item, 1)
    await _push_changed(s, ST_BACKPACK, [item])
    # 加到武将 eqm_list
    hero.setdefault('eqm_list', []).append({
        'id': item['id'], 'base_id': item['base_id'], 'lev': item.get('lev', 0),
        'pos': 0, 'bind': item.get('bind', 1),
    })
    hero['fc'] = None  # 标记重算
    s.save_role()
    await _push_update(s, hero)
    await push_fc(s)
    await s.send(20020, {'res': 1, 'msg': '', 'hero_id': hid})


@handle(20021)
async def hero_equip_pos(s, d):
    """S20021 {hero_id, pos} 神兵穿戴 (pos 指定位)。"""
    hid, pos = d.get('hero_id', 0), d.get('pos', 0)
    hero = find_hero(s.role, hid) if s.role else None
    if not hero:
        return await s.send(20021, {'res': 0, 'msg': '武将不存在', 'hero_id': hid})
    await s.send(20021, {'res': 1, 'msg': '', 'hero_id': hid})


@handle(20023)
async def hero_equip_batch(s, d):
    """S20023 {list:[{id, num}]} 批量穿/脱。"""
    await s.send(20023, {'res': 1, 'msg': ''})
