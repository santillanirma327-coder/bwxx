# 社交链路: 邮件(16000 段) / 聊天(10400 段) / GM 控制台(10100 段)
#
# 语义来源(客户端 main.beautified.js 为准):
#   EmailCtrl  : S16001 删除 / S16002 标记已读(打开详情时 redMail 调用)
#                S16004 领取附件(详情页 cp18 领取按钮) / S16007 一键领取
#                状态推送: R16003 已删除 ids / R16005 附件已领 id / R16006 已读 ids
#                R16007 error_code==1 表示一键领取成功, 客户端会重新发 S16000
#   ChatCtrl   : S10400/S10402 没有 code 应答, 服务端直接回 R10400/R10402 聊天本体
#   GmCtrl     : 聊天框输入 opengm 打开 gm.min.js 面板, 面板只发 S10110 {cmd};
#                S10100/R10100 指令列表为遗留协议(客户端用内嵌 gmCfg), 仍按 gm_data 实现
import time

from gamedata import gd
from systems import handle


def now_s():
    return int(time.time())


# ---- 资源编号字典 (来源: main.beautified.js AttrNameConst, 偏移见 roleConst 映射) ----
# R12001 attrs.key 用负向资源 id, 客户端 roleConst[key] 反查 roleData 字段名
ATTR_KEY = {
    'exp': -1, 'coin': -2, 'gold': -3, 'lev': -10, 'exp_max': -11,
    'fc': -21, 'energy': -26, 'vip_lev': -32,
    'hero_soul': -45, 'prestige': -46, 'exploit': -47, 'explore': -48,
    'contribution': -49, 'hero_exp': -50, 'travel': -51,
    'artifact_soul': -53, 'strategy': -54, 'jade': -55, 'active': -56,
    'call_score': -57, 'call_score_max': -58, 'money': -59,
    'every_day_charge': -61, 'rename_cnt': -69,
    'honour': -78, 'ware_soul': -76, 'knife_stone': -77,
    'ancient_iron': -80, 'reputation': -83,
    'military_exploit': -89, 'stargaze_score': -90,
    'nether_fruit': -91, 'crushed_stone': -92,
    'method_1': -93, 'method_2': -94, 'vip_exp': -109,
}

# 邮件 assets.type 是 item_data 里的资源伪道具 id (group 17),
# 客户端 EmailCtrl.paraseInfo 直接 getItemDataConfigByBaseId(type) 取图标/名字。
# 领取时按此表映射到 role 货币字段。
ASSET_TO_FIELD = {
    1: 'exp', 2: 'gold', 3: 'gold_bind', 4: 'coin',
    5: 'hero_soul', 13: 'hero_exp', 14: 'travel',
}

CHAT_MAX_LEN = 120  # 客户端无敏感词过滤, 服务端只做长度/空白收敛


# ============================ 通用工具 ============================

def _get(role, field):
    return int(role.get(field) or 0)


def _add(role, field, val):
    role[field] = max(0, _get(role, field) + int(val))
    return role[field]


async def push_attrs(s, fields):
    """货币/等级变更后推 R12001 属性包, fields 为 role 字段名列表。"""
    attrs = []
    for f in fields:
        key = ATTR_KEY.get(f)
        if key is not None:  # gold_bind 等无 roleConst 键的字段不推
            attrs.append({'key': key, 'val': _get(s.role, f)})
    if attrs:
        await s.send(12001, {'attrs': attrs})


def _stash_item(role, base_id, quantity, bind=1):
    """物品附件/GM 物品统一进背包模块的存储。返回受影响的物品 dict。"""
    from systems.bag import add_item_to_role
    return add_item_to_role(role, base_id, quantity, bind)


def _item_exists(base_id):
    try:
        return str(base_id) in gd.table('item_data')['get_data']
    except Exception:
        return False


# ============================ 邮件 ============================

def _mail_box(role):
    return role.setdefault('mail', {'next_id': 1, 'list': [], 'welcomed': False})


def _new_mail(role, subject, content, assets=None, items=None,
              from_name='系统', mailtype=1):
    box = _mail_box(role)
    mail = {
        'id': box['next_id'], 'send_time': now_s(),
        'from_rid': 0, 'from_name': from_name,
        'to_rid': role.get('rid', 0), 'to_name': role.get('name', ''),
        'status': 0, 'subject': subject, 'content': content,
        'assets': assets or [], 'items': items or [],
        'attach_status': 0, 'is_special': 0, 'mailtype': mailtype,
    }
    box['next_id'] += 1
    box['list'].append(mail)
    return mail


def _ensure_welcome(s):
    """首次拉邮件列表时补发欢迎邮件 (元宝/铜钱用 group17 伪道具 id, 客户端能显示图标)。"""
    box = _mail_box(s.role)
    if box.get('welcomed'):
        return False
    box['welcomed'] = True
    _new_mail(
        s.role,
        '欢迎回来，主公！',
        '      主公，欢迎回到三国乱世！\n'
        '      这是私服为您准备的启程物资：元宝×8888、铜钱×1000000、进阶丹×10。\n'
        '      点击下方附件即可领取。祝您武运昌隆！',
        assets=[{'type': 2, 'val': 8888}, {'type': 4, 'val': 1000000}],
        items=[{'base_id': 1000050, 'bind': 1, 'quantity': 10, 'exattr': []}],
    )
    return True


def _mail_proto(m):
    return {
        'id': m['id'], 'send_time': m['send_time'],
        'from_rid': m['from_rid'], 'from_name': m['from_name'],
        'to_rid': m['to_rid'], 'to_name': m['to_name'],
        'status': m['status'], 'subject': m['subject'], 'content': m['content'],
        'assets': [{'type': a['type'], 'val': a['val']} for a in m['assets']],
        'items': [{'base_id': i['base_id'], 'bind': i['bind'],
                   'quantity': i['quantity'],
                   'exattr': i.get('exattr') or []} for i in m['items']],
        'attach_status': m['attach_status'],
        'is_special': m['is_special'], 'mailtype': m['mailtype'],
    }


def _ids_of(d):
    out = []
    for it in d.get('ids') or []:
        try:
            out.append(int(it['id'] if isinstance(it, dict) else it))
        except (KeyError, TypeError, ValueError):
            pass
    return out


def _find_mail(role, mid):
    for m in _mail_box(role)['list']:
        if m['id'] == mid:
            return m
    return None


def _grant_attach(s, mail):
    """发放附件: assets 映射到货币字段, items 进暂存背包。返回变化的货币字段。"""
    changed = []
    for a in mail['assets']:
        field = ASSET_TO_FIELD.get(int(a['type']))
        if field:
            _add(s.role, field, a['val'])
            if field not in changed:
                changed.append(field)
    for it in mail['items']:
        _stash_item(s.role, it['base_id'], it['quantity'], it.get('bind', 1))
    return changed


@handle(16000)
async def mail_list(s, d):
    if not s.role:
        return
    if _ensure_welcome(s):
        s.save_role()
    mails = [_mail_proto(m) for m in reversed(_mail_box(s.role)['list'])]
    await s.send(16000, {'sign': 1, 'mails': mails})


@handle(16001)
async def mail_delete(s, d):
    """删除邮件。有未领附件的邮件拒绝删除 (客户端 UI 也不给删)。"""
    if not s.role:
        return
    box = _mail_box(s.role)
    deleted = []
    for mid in _ids_of(d):
        m = _find_mail(s.role, mid)
        if not m:
            continue
        if m['attach_status'] == 0 and (m['assets'] or m['items']):
            continue
        box['list'].remove(m)
        deleted.append(mid)
    if deleted:
        s.save_role()
    await s.send(16001, {'code': 1})
    if deleted:
        await s.send(16003, {'ids': [{'id': i} for i in deleted]})


@handle(16002)
async def mail_read(s, d):
    if not s.role:
        return
    read = []
    for mid in _ids_of(d):
        m = _find_mail(s.role, mid)
        if m and m['status'] == 0:
            m['status'] = 1
            read.append(mid)
    if read:
        s.save_role()
    await s.send(16002, {'code': 1})
    if read:
        await s.send(16006, {'ids': [{'id': i} for i in read]})


@handle(16004)
async def mail_claim(s, d):
    """领取单封邮件附件。"""
    if not s.role:
        return
    try:
        mid = int(d.get('id') or 0)
    except (TypeError, ValueError):
        mid = 0
    m = _find_mail(s.role, mid)
    if not m:
        return await s.send(16004, {'code': 0})
    if m['attach_status'] == 0:
        changed = _grant_attach(s, m)
        m['attach_status'] = 1
        m['status'] = 1
        s.save_role()
        if changed:
            await push_attrs(s, changed)
    await s.send(16004, {'code': 1})
    await s.send(16005, {'id': mid})


@handle(16007)
async def mail_claim_all(s, d):
    """一键领取: error_code=1 表示成功, 客户端收到后重新拉 S16000。"""
    if not s.role:
        return
    changed = []
    count = 0
    for m in _mail_box(s.role)['list']:
        if m['attach_status'] == 0 and (m['assets'] or m['items']):
            for f in _grant_attach(s, m):
                if f not in changed:
                    changed.append(f)
            m['attach_status'] = 1
            m['status'] = 1
            count += 1
    if count:
        s.save_role()
        await push_attrs(s, changed)
    await s.send(16007, {'error_code': 1})


# ============================ 聊天 ============================

def _sanitize(msg):
    t = ''.join(c if c not in '\r\n\t' else ' ' for c in str(msg)).strip()
    return t[:CHAT_MAX_LEN]


@handle(10400)
async def chat_send(s, d):
    """频道聊天。客户端把 R10400 当普通聊天消息渲染, 单机阶段只回显给发送者。"""
    if not s.role:
        return
    msg = _sanitize(d.get('msg', ''))
    if not msg:
        return
    r = s.role
    await s.send(10400, {
        'channel': int(d.get('channel') or 1), 'rid': r.get('rid', 0),
        'platform': 'release', 'zone_id': 1, 'name': r.get('name', ''),
        'sex': r.get('sex', 1), 'classes': r.get('career', 1),
        'lev': _get(r, 'lev'), 'msg': msg, 'guild_name': '',
        'vip_lev': _get(r, 'vip_lev'), 'looks': [], 'city': '',
    })


@handle(10402)
async def chat_private(s, d):
    """私聊。单机没有对方在线, 回显给自己并标注。"""
    if not s.role:
        return
    msg = _sanitize(d.get('msg', ''))
    if not msg:
        return
    r = s.role
    await s.send(10402, {
        't_id': int(d.get('id') or 0),
        't_platform': str(d.get('platform') or 'release'),
        't_zone_id': int(d.get('zone_id') or 1),
        'rid': r.get('rid', 0), 'platform': 'release', 'zone_id': 1,
        'name': r.get('name', ''), 'face': 0, 'sex': r.get('sex', 1),
        'lev': _get(r, 'lev'), 'classes': r.get('career', 1),
        'guild': '', 'msg': '【对方不在线】' + msg, 'looks': [],
    })


@handle(10413)
async def chat_history(s, d):
    """聊天历史: arr1 频道历史 / arr2 私聊历史, 单机阶段为空。"""
    await s.send(10413, {'arr1': [], 'arr2': []})


# ============================ GM 控制台 ============================

def _gm_cmd_list(match_str=''):
    """R10100 指令列表, 来源配置表 gm_data (与 gm.min.js 内嵌 gmCfg 同源)。"""
    cmds = []
    try:
        data = gd.table('gm_data')['data']
    except Exception:
        data = {}
    for row in data.values():
        cmd = str(row.get('command', ''))
        desc = str(row.get('btnStr', ''))
        typ = str(row.get('type', ''))
        if match_str and match_str not in cmd and match_str not in desc \
                and match_str not in typ:
            continue
        cmds.append({'type': typ, 'cmd': cmd, 'desc': desc,
                     'example': cmd.replace('{param}', '1')})
    return cmds


@handle(10100)
async def gm_search(s, d):
    await s.send(10100, {'cmds': _gm_cmd_list(str(d.get('match_str') or '').strip())})


async def _gm_reply(s, msg, cmd):
    if cmd == 10101:
        await s.send(10101, {'result': msg})
    else:
        await s.send(10110, {'msg': msg})


# ---- GM 辅助: 武将 / 背包 / 挂机推送 (复用各模块的公开入口, 避免循环导入) ----

GM_HERO_MAX = 100  # 武将背包默认上限 (hero.DEFAULT_MAX_NUM)


async def _gm_push_heroes(s, heroes):
    """武将变动推送: R20002 flag=1 增量 (可一次带多个) + R12001 战力。"""
    from systems.hero import hero_to_proto, push_fc
    if heroes:
        await s.send(20002, {'flag': 1, 'list': [hero_to_proto(h) for h in heroes]})
    await push_fc(s)


def _gm_bag_proto(it):
    return {'id': it['id'], 'pos': 0, 'base_id': it['base_id'], 'bind': it['bind'],
            'quantity': it['quantity'], 'lev': it.get('lev', 0),
            'color': it.get('color', 0), 'exattr': it.get('exattr') or []}


async def _gm_give_hero(s, role, base_id, star):
    """发单个武将并推送, 返回 (hero, err)。"""
    from systems.hero import add_hero, hero_base
    base = hero_base(base_id)
    if not base:
        return None, f'武将 {base_id} 不存在于 hero_data 配置表'
    heroes = role.setdefault('heroes', [])
    max_num = int(role.get('hero_max_num', GM_HERO_MAX))
    if len(heroes) >= max_num:
        return None, f'武将背包已满 ({max_num})'
    star = max(1, min(15, star or int(base.get('star', 1))))
    hero = add_hero(role, base_id, star)
    s.save_role()
    await _gm_push_heroes(s, [hero])
    return hero, ''


async def _gm_exec(s, raw):
    """执行一条中文 GM 指令, 返回提示文本。指令名以 gm_data.command 为准。"""
    role = s.role
    if not role:
        return '尚未进入游戏'
    parts = raw.replace('　', ' ').split()
    if not parts:
        return '空指令'
    name = parts[0]
    nums = []
    for p in parts[1:]:
        try:
            nums.append(int(p))
        except ValueError:
            pass
    n0 = nums[0] if nums else 0
    n1 = nums[1] if len(nums) > 1 else 1

    if name == '设等级':
        if not n0:
            return '用法: 设等级 {等级}'
        role['lev'] = max(1, n0)
        s.save_role()
        await push_attrs(s, ['lev'])
        return f"等级已设为 {role['lev']}"
    if name == '设VIP等级':
        role['vip_lev'] = max(0, n0)
        s.save_role()
        await push_attrs(s, ['vip_lev'])
        return f"VIP 等级已设为 {role['vip_lev']}"
    if name == '获得非绑元宝':
        cur = _add(role, 'gold', n0)
        s.save_role()
        await push_attrs(s, ['gold'])
        return f'元宝 +{n0}，当前 {cur}'
    if name == '获得非绑铜钱':
        cur = _add(role, 'coin', n0)
        s.save_role()
        await push_attrs(s, ['coin'])
        return f'铜钱 +{n0}，当前 {cur}'
    if name == '获得经验':
        cur = _add(role, 'exp', n0)
        s.save_role()
        await push_attrs(s, ['exp'])
        return f'经验 +{n0}，当前 {cur}'
    if name == '获得物品':
        if not n0:
            return '用法: 获得物品 {道具id} {数量}'
        if not _item_exists(n0):
            return f'道具 {n0} 不存在于 item_data 配置表'
        it = _stash_item(role, n0, max(1, n1))
        s.save_role()
        await s.send(17001, {'notice': 1, 'storagetype': 2,
                             'items': [_gm_bag_proto(it)]})
        return f'已发放道具 {n0} ×{max(1, n1)} (已入背包)'
    if name == '模拟后台充值':
        if not n0:
            return '用法: 模拟后台充值 {金额(元)}'
        # 1 元 = 10 元宝, 复活服直接到账并计入充值统计 (解锁首充/累充门槛)
        role['gold'] = role.get('gold', 0) + n0 * 10
        role['charge'] = role.get('charge', 0) + n0
        role['money'] = role.get('money', 0) + n0
        role['every_day_charge'] = role.get('every_day_charge', 0) + n0
        s.save_role()
        await push_attrs(s, ['gold'])
        return f'模拟充值 {n0} 元到账: 元宝 +{n0 * 10}, 累计充值 {role["charge"]} 元'
    if name == '一键全清元宝、铜钱':
        role['gold'] = 0
        role['coin'] = 0
        s.save_role()
        await push_attrs(s, ['gold', 'coin'])
        return '元宝、铜钱已清零'
    if name == '战令进阶':
        from systems import siege as _siege
        o = _siege._role_siege(role)['order']
        if int(o['is_adv']):
            return '战令进阶已激活'
        o['is_adv'] = 1
        _siege._add_exp(o, _siege.ORDER_ADV_LEV_UP * _siege.ORDER_EXP_PER_LEV)
        s.save_role()
        return f'战令进阶已激活, 霸业之证直升 {_siege.ORDER_ADV_LEV_UP} 级'
    if name == '一键角色':
        role['lev'] = 100
        role['vip_lev'] = 10
        _add(role, 'gold', 100000)
        _add(role, 'coin', 10000000)
        s.save_role()
        await push_attrs(s, ['lev', 'vip_lev', 'gold', 'coin'])
        return '一键角色完成: 等级100 VIP10 元宝+10万 铜钱+1000万'
    if name == '邮件发送测试':
        _new_mail(role, '测试邮件',
                  '      这是一封来自 GM 的测试邮件（元宝×1000 + 铜钱×5万 + 进阶丹×10）。',
                  assets=[{'type': 2, 'val': 1000}, {'type': 4, 'val': 50000}],
                  items=[{'base_id': 1000050, 'bind': 1, 'quantity': 10, 'exattr': []}])
        s.save_role()
        return '测试邮件已发送，重新打开邮件界面可见'
    if name == '清空邮件':
        box = _mail_box(role)
        count = len(box['list'])
        box['list'] = []
        s.save_role()
        return f'已清空 {count} 封邮件'
    if name == '当前服务器时间':
        return '服务器时间 ' + time.strftime('%Y-%m-%d %H:%M:%S', time.localtime())

    # ---- 武将相关 ----
    if name in ('获得武将', '激活武将'):
        if not n0:
            return f'用法: {name} {{武将base_id}} {{星级}}'
        hero, err = await _gm_give_hero(s, role, n0, n1 if len(nums) > 1 else 0)
        if err:
            return err
        return f'已发放武将 {hero["base_id"]} ({hero["star"]}星, id={hero["id"]})'
    if name in ('获得全套武将', '激活全部武将'):
        from systems.hero import add_hero
        tbl = gd.table('hero_data')['heroBase']
        heroes = role.setdefault('heroes', [])
        max_num = int(role.get('hero_max_num', GM_HERO_MAX))
        # 1~5 星 × 4 阵营各取最多 2 个代表性武将 (base_id 小的优先)
        pool = [(int(bid), b) for bid, b in tbl.items()
                if not b.get('is_hidden') and 1 <= int(b.get('realm', 0)) <= 4
                and 1 <= int(b.get('star', 0)) <= 5]
        pool.sort()
        picked = []
        for realm in (1, 2, 3, 4):
            for star in (1, 2, 3, 4, 5):
                cand = [(bid, b) for bid, b in pool
                        if int(b['realm']) == realm and int(b['star']) == star]
                picked.extend(cand[:2])
        added = []
        for bid, b in picked:
            if len(heroes) + len(added) >= max_num:
                break
            added.append(add_hero(role, bid, int(b.get('star', 1))))
        if not added:
            return f'武将背包已满 ({max_num})，未发放'
        s.save_role()
        await _gm_push_heroes(s, added)
        return f'已发放全套代表武将 {len(added)} 个 (1~5星×4阵营, 当前共 {len(heroes)} 个)'
    if name == '清空武将和阵容':
        removed = list(role.get('heroes') or [])
        role['heroes'] = []
        role.pop('embattle', None)
        s.save_role()
        if removed:
            await s.send(20003, {'ids': [{'id': h.get('id', 0)} for h in removed]})
        from systems.hero import push_fc
        await push_fc(s)
        return f'已清空 {len(removed)} 个武将与阵容'

    # ---- 主线 / 关卡 ----
    if name in ('跳关', '跳关卡', '主线关卡跳关'):
        if not n0:
            return f'用法: {name} {{关卡id}}'
        from systems.hangup import get_hangup, push_hangup_base
        stages = gd.table('main_guard_data')['stageData']
        if str(n0) not in stages:
            return f'关卡 {n0} 不存在于 main_guard_data'
        h = get_hangup(role)
        h['cur_id'] = n0
        s.save_role()
        await push_hangup_base(s)
        return f'已跳至主线关卡 {n0}'
    if name == '主线关卡重置':
        from systems.hangup import get_hangup, push_hangup_base
        h = get_hangup(role)
        h['cur_id'] = 1
        h['last_time'] = now_s()
        h['reward_ids'] = []
        h['his_ext_id'] = 0
        s.save_role()
        await push_hangup_base(s)
        return '主线关卡已重置回第 1 关'

    # ---- 资源 ----
    if name == '获得体力':
        cur = _add(role, 'energy', n0)
        s.save_role()
        await push_attrs(s, ['energy'])
        return f'体力 +{n0}，当前 {cur}'
    if name == '获得武将经验':
        cur = _add(role, 'hero_exp', n0)
        s.save_role()
        await push_attrs(s, ['hero_exp'])
        return f'武将经验 +{n0}，当前 {cur}'
    if name == '获得将魂':
        cur = _add(role, 'hero_soul', n0)
        s.save_role()
        await push_attrs(s, ['hero_soul'])
        return f'将魂 +{n0}，当前 {cur}'
    if name == '获得全部货币':
        if not n0:
            return '用法: 获得全部货币 {数量}'
        fields = ['gold', 'coin', 'hero_exp', 'hero_soul',
                  'prestige', 'exploit', 'contribution', 'jade']
        for f in fields:
            _add(role, f, n0)
        s.save_role()
        await push_attrs(s, fields)
        return f'全部货币 +{n0}: ' + ' '.join(f'{f}={role[f]}' for f in fields)

    # ---- 次数重置 ----
    if name == '重置副本次数':
        from systems.dungeon import _dg
        dg = _dg(role)
        dg['today_pass'] = {}
        dg['buy_count'] = {}
        dg['et_today'] = []
        s.save_role()
        return '副本今日挑战/购买次数与远征进度已重置'
    if name in ('重置竞技场次数', '竞技场重置'):
        from systems.arena import FREE_COUNT
        a = role.setdefault('arena', {})
        a['day'] = time.strftime('%Y-%m-%d')
        a['free_count'] = FREE_COUNT
        a['total_count'] = 0
        a['buy_count'] = 0
        a['cd_end'] = 0
        a['claimed'] = []
        s.save_role()
        return f'竞技场次数已重置 (免费 {FREE_COUNT} 次, CD 已清)'

    # ---- 背包 ----
    if name in ('清空背包', '背包全清'):
        from systems.bag import role_bag
        b = role_bag(role)
        removed = [it for it in b['items']] + [it for it in b['god']]
        b['items'] = []
        b['god'] = []
        s.save_role()
        if removed:
            await s.send(17002, {'notice': 1, 'storagetype': 2,
                                 'items': [{'id': it['id']} for it in removed]})
        return f'背包已清空 ({len(removed)} 件)'
    if name == '背包填满测试道具':
        # 常用测试道具: 进阶丹/铜钱元宝包/经验包/招募礼盒/木剑/演武令
        test_items = [(1000050, 999), (1100030026, 10), (1100040007, 10),
                      (2000064, 50), (2000065, 50), (2000085, 20),
                      (5001010, 5), (1000110, 100)]
        changed = []
        for base_id, qty in test_items:
            if _item_exists(base_id):
                changed.append(_stash_item(role, base_id, qty))
        s.save_role()
        if changed:
            await s.send(17001, {'notice': 1, 'storagetype': 2,
                                 'items': [_gm_bag_proto(it) for it in changed]})
        return f'测试道具已入包 {len(changed)} 种'

    # ---- 快速养成 ----
    if name == '快速满级':
        from systems.hero import hero_to_proto, push_fc
        role['lev'] = 100
        heroes = role.setdefault('heroes', [])
        for h in heroes:
            h['lev'] = 100
        s.save_role()
        await push_attrs(s, ['lev'])
        if heroes:
            await s.send(20002, {'flag': 1,
                                 'list': [hero_to_proto(h) for h in heroes]})
        await push_fc(s)
        return f'快速满级完成: 角色 100 级, {len(heroes)} 个武将全部 100 级'

    # ---- GM-1 新增: 养成/查询/便捷 ----
    if name == '满级所有武将':
        from systems.hero import hero_to_proto, push_fc
        heroes = role.setdefault('heroes', [])
        if not heroes:
            return '当前没有武将 (先用 获得武将/获得全套武将)'
        for h in heroes:
            h['lev'] = 100
        s.save_role()
        await s.send(20002, {'flag': 1,
                             'list': [hero_to_proto(h) for h in heroes]})
        await push_fc(s)
        return f'{len(heroes)} 个武将全部升到 100 级'
    if name == '清空冷却':
        # 竞技场挑战 CD; 其余玩法按次数/日期重置, 用对应重置指令
        a = role.get('arena') or {}
        a['cd_end'] = 0
        s.save_role()
        return '竞技场挑战冷却已清除'
    if name == '查武将':
        kw = parts[1] if len(parts) > 1 else ''
        if not kw:
            return '用法: 查武将 {名称关键词}'
        hits = []
        for bid, b in gd.table('hero_data')['heroBase'].items():
            if not isinstance(b, dict) or b.get('is_hidden'):
                continue
            if kw in str(b.get('name') or ''):
                hits.append(f"{bid}:{b.get('name')}({b.get('star')}星)")
            if len(hits) >= 10:
                break
        return f'武将搜索「{kw}」命中 {len(hits)}: ' + ('; '.join(hits) or '无')
    if name == '查道具':
        kw = parts[1] if len(parts) > 1 else ''
        if not kw:
            return '用法: 查道具 {名称关键词}'
        hits = []
        for bid, it in gd.table('item_data')['get_data'].items():
            if not isinstance(it, dict):
                continue
            if kw in str(it.get('name') or ''):
                hits.append(f"{bid}:{it.get('name')}")
            if len(hits) >= 10:
                break
        return f'道具搜索「{kw}」命中 {len(hits)}: ' + ('; '.join(hits) or '无')
    if name == '我的武将':
        heroes = role.get('heroes') or []
        if not heroes:
            return '当前没有武将'
        brief = [f"id={h.get('id')} base={h.get('base_id')} "
                 f"{h.get('lev', 1)}级{h.get('star', 1)}星" for h in heroes[:20]]
        more = f' ... 共 {len(heroes)} 个' if len(heroes) > 20 else ''
        return f'武将 {len(heroes)} 个: ' + '; '.join(brief) + more
    if name == '我的背包':
        from systems.bag import role_bag
        items = role_bag(role)['items']
        if not items:
            return '背包为空'
        brief = [f"{it['base_id']}x{it['quantity']}" for it in items[:20]]
        more = f' ... 共 {len(items)} 格' if len(items) > 20 else ''
        return f'背包 {len(items)} 格: ' + '; '.join(brief) + more
    return f'服务端暂未实现该指令: {name}'


@handle(10110)
async def gm_command(s, d):
    raw = str(d.get('cmd') or '').strip()
    try:
        msg = await _gm_exec(s, raw)
    except Exception as e:
        msg = f'执行异常: {e}'
    await _gm_reply(s, msg, 10110)


@handle(10101)
async def gm_command_old(s, d):
    raw = str(d.get('cmd') or '').strip()
    try:
        msg = await _gm_exec(s, raw)
    except Exception as e:
        msg = f'执行异常: {e}'
    await _gm_reply(s, msg, 10101)
