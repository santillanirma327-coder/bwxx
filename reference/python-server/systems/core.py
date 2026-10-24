# 核心链路: 登录 / 创角 / 进游戏 / 重连 / 心跳 / 时间 / 角色数据推送
import time

from save import store
from systems import handle


def _total_fc(r):
    from systems.hero import total_fc
    return total_fc(r) or 1000


def now_s():
    return int(time.time())


def _guild_name(r):
    gid = r.get('guild_id', 0)
    if not gid:
        return ''
    g = store.data.get('guilds', {}).get('list', {}).get(str(gid))
    return g['name'] if g else ''


def _guild_job(r):
    gid = r.get('guild_id', 0)
    if not gid:
        return 0
    g = store.data.get('guilds', {}).get('list', {}).get(str(gid))
    if not g:
        return 0
    m = g.get('members', {}).get(str(r['rid']))
    return m['post'] if m else 0


@handle(10000)
async def login(s, d):
    account = d['account'] or f"guest_{d['device_id'][:8]}"
    s.account = account
    role = store.get_role(account)
    roles = []
    if role:
        roles.append({
            'rid': role['rid'], 'name': role['name'], 'career': role['career'],
            'sex': role['sex'], 'lev': role['lev'], 'reg_time': role['reg_time'],
        })
        s.role = role
    # version 必须 <= 客户端 forceVer("1.01.05"), 否则客户端强制退出更新
    await s.send(10000, {'code': 1, 'msg': '', 'roles': roles, 'version': ''})


@handle(10004)
async def create_role(s, d):
    if not s.account:
        return
    name = d['name'].strip()
    fail = {'code': 0, 'id': 0, 'msg': '', 'name': '', 'pf': '',
            'zone_id': d['zone_id'], 'sex': 0, 'lev': 0, 'vip_lev': 0, 'gold': 0, 'time': 0}
    if not name:
        fail['msg'] = '名字不能为空'
        return await s.send(10004, fail)
    taken = any(a.get('role', {}).get('name') == name
                for a in store.data['accounts'].values())
    if taken:
        fail['msg'] = '名字已被使用'
        return await s.send(10004, fail)
    role = store.create_role(s.account, name, d['career'], d['sex'])
    s.role = role
    await s.send(10004, {
        'code': 1, 'id': role['rid'], 'msg': '', 'name': role['name'],
        'pf': d['reg_pf'], 'zone_id': d['zone_id'], 'sex': role['sex'],
        'lev': 1, 'vip_lev': 0, 'gold': 0, 'time': role['reg_time'],
    })


async def _enter(s, d, cmd):
    role = store.get_role(s.account) if s.account else None
    if not role or role['rid'] != d['rid']:
        return await s.send(cmd, {'code': 0, 'msg': '角色不存在',
                                  'timestamp': now_s(), 'world_lev': 1})
    s.role = role
    # 顶号: 同角色已在别处在线, 踢掉旧连接
    import online
    old = online.get(role['rid'])
    if old and old is not s:
        try:
            await old.send(12021, {'type': 1, 'code': '您的账号已在其他设备登录'})
            await old.ws.close()
        except Exception:
            pass
    online.register(role['rid'], s)
    await s.send(cmd, {'code': 1, 'msg': '', 'timestamp': now_s(), 'world_lev': 1})
    # 进场即推 R12011 角色数据: 进场请求洪水里 HeroCtrl(S20000) 排在 RoleCtrl(S12066) 前面,
    # 武将数据组装需要 roleData.rid, 不提前推会导致布阵保存空阵容
    await push_role_data(s)


@handle(12071)
async def rename_role(s, d):
    """引导改名 (英雄请留名): rename_cnt=0 时客户端强制弹此界面。"""
    if not s.role:
        return await s.send(12071, {'res': 0, 'msg': '请先进入游戏'})
    name = d['name'].strip()
    if not name or len(name) > 12:
        return await s.send(12071, {'res': 0, 'msg': '名字不合法'})
    taken = store.find_role_by_name(name)
    if taken and taken['rid'] != s.role['rid']:
        return await s.send(12071, {'res': 0, 'msg': '名字已被使用'})
    s.role['name'] = name
    s.role['sex'] = d['sex']
    s.role['rename_cnt'] = 1  # 改名完成后客户端不再弹留名界面
    s.save_role()
    await s.send(12071, {'res': 1, 'msg': ''})


@handle(11201)
async def guide_progress(s, d):
    """引导进度: 回超大 id = 引导全部完成, 不再弹新手引导。"""
    await s.send(11201, {'id': 999999})


@handle(11202)
async def guide_step(s, d):
    await s.send(11202, {'res': 1, 'msg': '', 'id': d.get('id', 0)})


@handle(10006)
async def enter_game(s, d):
    await _enter(s, d, 10006)


@handle(10007)
async def reenter_game(s, d):
    await _enter(s, d, 10007)


@handle(10010)
async def heartbeat(s, d):
    await s.send(10010, {'now': now_s()})


@handle(10012)
async def server_time(s, d):
    await s.send(10012, {'now': now_s(), 'open_time': now_s()})


@handle(10014)
async def version_check(s, d):
    await s.send(10014, {'version': ''})


@handle(12066)
async def role_data_gate(s, d):
    """S12066 是进场闸门: 应答就是 R12011 全量角色数据。
    不回则客户端 roleData 为空, 等级门控系统全部不工作。"""
    await push_role_data(s)


async def push_role_data(s):
    """R12011 全量角色信息 + R12001/2/3 属性(必须在 12011 之后) + R12010 完毕标记。"""
    r = s.role
    if not r:
        return
    await s.send(12011, {
        'rid': r['rid'], 'name': r['name'], 'zone_aid': 0, 'zone_id': 1,
        'reg_pf': 'release', 'career': r['career'], 'realm': 0,
        'lev': r['lev'], 'sex': r['sex'], 'map_id': 0, 'map_base_id': 0,
        'xpos': 0, 'ypos': 0,
        'gold': r.get('gold', 99999), 'gold_bind': r.get('gold_bind', 0),
        'coin': r.get('coin', 99999999), 'coin_bind': 0,
        'charge': r.get('charge', 0), 'money': r.get('money', 0),
        'exp': r.get('exp', 0), 'exp_max': 100,
        'vip_lev': r.get('vip_lev', 10), 'vip_exp': r.get('vip_exp', 0),
        'guild_name': _guild_name(r), 'guild_id': r.get('guild_id', 0),
        'guild_job': _guild_job(r), 'guild_iden_name': '',
        'every_day_charge': r.get('every_day_charge', 1), 'energy': r.get('energy', 100),
        'hero_soul': r.get('hero_soul', 9999),
        'prestige': r.get('prestige', 0), 'exploit': r.get('exploit', 0),
        'explore': r.get('explore', 0), 'contribution': r.get('contribution', 0),
        'hero_exp': r.get('hero_exp', 99999), 'travel': r.get('travel', 0),
        'artifact_soul': r.get('artifact_soul', 0), 'strategy': r.get('strategy', 0),
        'jade': r.get('jade', 0), 'call_score': 0, 'call_score_max': 0,
        'fc': _total_fc(r),
        'looks': r.get('looks') or [{'key': 1, 'val': 100020, 'str': ''}],
        'rename_cnt': r.get('rename_cnt', 0), 'province': '', 'city': '',
        'secret': 0, 'devote_score': 0, 'zl_score': 0, 'ware_soul': 0,
        'ancient_iron': 0, 'knife_stone': 0,
        'zone_name': '局域网1服', 'account': s.account or '',
        'honour': 0, 'cloth': 0, 'sword_door': 0, 'is_new_eight_login': 0,
        'reputation': 0, 'horse_soul': 0, 'horse_exp': 0,
        'seal_destiny_exp': 0, 'country_pass_sum': 0, 'regress_point': 0,
        'military_exploit': 0, 'stargaze_score': 0, 'nether_fruit': 0,
        'crushed_stone': 0, 'method_1': 0, 'method_2': 0,
    })
    await s.send(12001, {'attrs': []})
    await s.send(12002, {'attrs': []})
    await s.send(12003, {'attrs': []})
    await s.send(12010, {})
