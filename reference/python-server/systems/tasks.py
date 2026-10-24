# 任务/成就/七日登录/新手活动/七日目标 (协议段 305xx / 125xx / 308xx / 311xx / 309xx)
#
# 语义来源 (客户端 main.beautified.js 为准):
#   AcvCtrl (日常任务+成就):
#     S30501 -> R30501 {task_list[{task_id,progress,status}], max_active, active_list[{status}], active}
#     R30502 {task_id,progress}  进度实时推送 (进度条刷新来源)
#     S30503 {task_id} -> R30503 {res,msg,task_id}   领任务奖励
#     S30504 {index}   -> R30504 {res,msg,index}     领活跃度宝箱 (★ index 是 1-based, 回包原样回)
#     status (AcvConst.ETaskState): 0=doing 进行中 1=finish 可领取 2=gain 已领取
#     ★ 永远不要主动发 R30505: 其 schema 没有 active 字段, 客户端 scmd30505 会把
#       curActive 覆盖成 undefined, 活跃度条显示 0/100 (朋友实测踩坑)
#     S12501 -> R12501 {achieve_list[{id,progress,status}]}, S12503 {id} 领取 -> R12503 {res,msg,id}
#   SevenLoginCtrl:
#     S30801 -> R30801 {day, day_list[{day}](已领取), is_new}
#       客户端本地读 seven_day_login_data[is_new?2:1] 渲染, day_list 内的天 status=2(已领),
#       day<=当前天且未领 status=1(可领)
#     S30802 {day} -> R30802 {res,msg,day}  领取
#   MxActCtrl (新手活动, 配置 new_data):
#     S31101 -> R31101 {task_list[{id,progress,status}], finish_num, reward_extra, end_time}
#       status: 0=进行中 1=可领取 3=已领取 (on31104 领到后置 3); end_time<=now 客户端摘按钮
#     S31104 {id} -> R31104 {res,msg,id}  领单个任务 front_ward
#     S31105 -> R31105 {res,msg}          全部领完后领 extra_award (finish_num==task_number)
#     R31102 {id,progress,status} / R31103 {finish_num} 推送
#   SeTgtCtrl (七日目标, 配置 seven_day_goal_data):
#     S30901 -> R30901 {day, finish_num, treasure_list[{treasure_id}], end_time,
#                       day_list[{day, task_list[{task_id,progress,status}],
#                                 gift_list[{gift_id,remain_num}]}], deprecate_task_list}
#       end_time<=now 客户端摘按钮; treasure_list 只放已领取的宝箱 id
#     S30904 {task_id} -> R30904 {res,msg,task_id}   领任务奖励, 之后推 R30902 {finish_num}
#     S30905 {treasure_id} -> R30905 {res,msg,treasure_id}  领累计宝箱 (finish_num 达标)
#     S30906 {gift_id} -> R30906 {res,msg,gift_id,remain_num}  购福利礼包 (current_price 扣元宝)
#
# 存档结构 (role['tasks']):
#   daily   {day:'YYYY-MM-DD', tasks:{task_id:{progress,status}}, boxes:[0-based 宝箱下标]}  跨天重置
#   achieve {achieve_id:{progress,status}}
#   seven   {claimed:[day]}
#   mx      {claimed:[id], extra:0/1}
#   goal    {tasks:{task_id:{progress,status}}, treasure:[treasure_id], gifts:{gift_id:bought}}
#
# 进度计算 (简化, 服务端能从存档自算的类型):
#   成就: type 1=主角等级 2=总战力(全部武将 fc 之和) 3=好友数 5=达级武将数(等级从 name 解析)
#         6=是否入军团 9=达星武将数(星级从 name 解析) 20=过关斩将已通关层数(type=1 副本通关数)
#   新手活动: type 22=征战通关数(hangup.cur_id-1) 30=登录天数 44=至尊月卡激活(welfare.month_card)
#   七日目标: task_type 1=主角等级 5/9=达级/达星武将数 20=过关斩将层数 22=征战关数
#             24=擂台挑战次数(arena.logs 长度) 30=当日登录(登录天数>=任务所在天) 31=累充(复活服恒 0)
#   其余类型需要对应玩法上报, 日常任务上报走 report_daily() (进度落存档 + R30502 推送)
import datetime
import re
import time

from gamedata import gd
from systems import handle
from systems.bag import RES_ID_LABEL, add_currency_to_role, add_item_to_role
from systems.hero import fight_capacity, hero_attrs
from systems.rewards import gain_icons, push_gain_popup
from systems.social import push_attrs

ACTIVE_PER_TASK = 10    # 每条达标任务的活跃度 (朋友修复版: 16 条 × 10, 封顶 100)
ACTIVE_MAX = 100        # 活跃度上限 = 最高宝箱门槛
DAILY_TASK_LOGIN = 1    # daily_task_data 里「日常登录」的 task_id
SEVEN_DAY_MAX = 7       # 七日登录/七日目标天数
GOAL_DURATION = 8 * 86400  # 七日目标活动时长 (注册起 8 天, 第 7 天保留完整一天领取)

_NAME_LEVEL = re.compile(r'(\d+)\s*级')   # 「1个武将达到30级」「主角等级达到10级」
_NAME_STAR = re.compile(r'(\d+)\s*星')    # 「获得10个4星武将」


def _now():
    return int(time.time())


def _today():
    return time.strftime('%Y-%m-%d', time.localtime())


def _save(role):
    return role.setdefault('tasks', {})


def _login_days(role):
    """注册以来的第几天 (1-based, 按自然日)。"""
    reg = int(role.get('reg_time') or _now())
    delta = datetime.date.today() - datetime.date.fromtimestamp(reg)
    return max(1, delta.days + 1)


def _descriptors(raw):
    """奖励/价格描述符 {"<序号>": {type,label,base_id?,bind?,num?}} -> list[dict]。"""
    if not isinstance(raw, dict):
        return []
    return [d for d in raw.values() if isinstance(d, dict) and d.get('label')]


def _grant(s, raw):
    """发放 gain 描述符奖励, 返回变化的货币字段列表 (供 push_attrs)。"""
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


def _heroes(role):
    return role.get('heroes') or []


def _total_fc(role):
    return sum(fight_capacity(hero_attrs(h)) for h in _heroes(role))


def _endless_cleared(role):
    """过关斩将已通关层数: type=1 副本 (id 101xxxx) 的通关记录数。"""
    his = (role.get('dungeon') or {}).get('his') or {}
    return sum(1 for did, h in his.items()
               if str(did).startswith('101') and int(h.get('count') or 0) > 0)


def _stage_reached(role):
    """征战已通关数: hangup.cur_id 是待挑战关。"""
    return max(0, int((role.get('hangup') or {}).get('cur_id') or 1) - 1)


def _heroes_ge(field, threshold):
    return lambda role: sum(1 for h in _heroes(role)
                            if int(h.get(field) or 0) >= threshold)


# ============================ 每日任务 (305xx) ============================

def _daily(role):
    d = _save(role).setdefault('daily', {'day': '', 'tasks': {}, 'boxes': []})
    if d.get('day') != _today():  # 跨天重置
        d['day'] = _today()
        d['tasks'] = {}
        d['boxes'] = []
    return d


def _daily_rows():
    rows = gd.table('daily_task_data')['daily_task'].values()
    return sorted(rows, key=lambda r: r.get('task_id', 0))


def _daily_row(task_id):
    return gd.table('daily_task_data')['daily_task'].get(str(task_id))


def _box_rows():
    rows = gd.table('daily_task_data')['task_preview'].values()
    return sorted(rows, key=lambda r: r.get('activity', 0))


def _daily_active(sv):
    """活跃度 = 达标(status>=1, 含已领取)任务数 × 10, 封顶 100。"""
    done = sum(1 for t in sv['tasks'].values() if int(t.get('status') or 0) >= 1)
    return min(ACTIVE_MAX, done * ACTIVE_PER_TASK)


async def report_daily(s, task_id, n=1):
    """玩法上报日常任务进度 (累加 n), 并用 R30502 推送新进度。
    其它系统模块完成任务动作后调用, 如 await report_daily(s, 5) (快速作战)。"""
    row = _daily_row(task_id)
    if not row:
        return
    sv = _daily(s.role)
    cur = sv['tasks'].setdefault(str(task_id), {'progress': 0, 'status': 0})
    if cur['status'] == 2:
        return
    cur['progress'] += n
    if cur['progress'] >= int(row.get('value') or 1):
        cur['status'] = 1
    s.save_role()
    await s.send(30502, {'task_id': task_id, 'progress': cur['progress']})


@handle(30501)
async def daily_task_info(s, d):
    sv = _daily(s.role)
    login = sv['tasks'].setdefault(str(DAILY_TASK_LOGIN), {'progress': 0, 'status': 0})
    if login['status'] != 2 and login['progress'] < 1:
        login['progress'] = 1  # 日常登录: 拉面板即视为已登录
    dirty = False
    task_list = []
    for row in _daily_rows():
        tid = row['task_id']
        cur = sv['tasks'].setdefault(str(tid), {'progress': 0, 'status': 0})
        # 达标自动进入「可领取」
        status = 2 if cur['status'] == 2 else (
            1 if cur['progress'] >= int(row.get('value') or 1) else 0)
        if status != cur['status']:
            cur['status'] = status
            dirty = True
        task_list.append({'task_id': tid, 'progress': cur['progress'],
                          'status': status})
    active = _daily_active(sv)
    active_list = [{'status': 2 if i in sv['boxes']
                    else (1 if active >= int(b.get('activity') or 0) else 0)}
                   for i, b in enumerate(_box_rows())]
    s.save_role()  # 跨天重置/登录进度/状态升迁都落盘, 成本低
    await s.send(30501, {'task_list': task_list, 'max_active': ACTIVE_MAX,
                         'active_list': active_list, 'active': active})


@handle(30503)
async def daily_task_claim(s, d):
    task_id = int(d.get('task_id') or 0)
    row = _daily_row(task_id)
    if not row:
        return await s.send(30503, {'res': 0, 'msg': '任务不存在', 'task_id': task_id})
    sv = _daily(s.role)
    cur = sv['tasks'].setdefault(str(task_id), {'progress': 0, 'status': 0})
    if cur['status'] == 2:
        return await s.send(30503, {'res': 0, 'msg': '奖励已领取', 'task_id': task_id})
    if cur['progress'] < int(row.get('value') or 1):
        return await s.send(30503, {'res': 0, 'msg': '任务未完成', 'task_id': task_id})
    changed = _grant(s, row.get('award'))
    cur['status'] = 2
    s.save_role()
    await s.send(30503, {'res': 1, 'msg': '', 'task_id': task_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))
    await daily_task_info(s, d)


@handle(30504)
async def daily_box_claim(s, d):
    """活跃度宝箱: 客户端发的是 1-based 下标 (send30504 里 t+1), 回包原样回。"""
    index = int(d.get('index') or 0)
    boxes = _box_rows()
    if index < 1 or index > len(boxes):
        return await s.send(30504, {'res': 0, 'msg': '宝箱不存在', 'index': index})
    sv = _daily(s.role)
    box_idx = index - 1  # 配置/存档都是 0-based
    if box_idx in sv['boxes']:
        return await s.send(30504, {'res': 0, 'msg': '宝箱已领取', 'index': index})
    box = boxes[box_idx]
    if _daily_active(sv) < int(box.get('activity') or 0):
        return await s.send(30504, {'res': 0, 'msg': '活跃度不足', 'index': index})
    changed = _grant(s, box.get('award'))
    sv['boxes'].append(box_idx)
    s.save_role()
    await s.send(30504, {'res': 1, 'msg': '', 'index': index})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(box.get('award')))
    await daily_task_info(s, d)


# ============================ 成就 (125xx) ============================

def _achieve(role):
    return _save(role).setdefault('achieve', {})


def _achieve_rows():
    rows = gd.table('achieve_data')['achieve'].values()
    return sorted(rows, key=lambda r: r.get('id', 0))


def _derived_achieve(role, row):
    """服务端能自算的成就进度; 算不了的类型返回 None (保持存档里的进度)。"""
    t = int(row.get('type') or 0)
    name = str(row.get('name') or '')
    if t == 1:   # 主角等级
        return int(role.get('lev') or 0)
    if t == 2:   # 总战力
        return _total_fc(role)
    if t == 3:   # 好友数
        return len(role.get('friends') or [])
    if t == 5:   # N个武将达到M级 (M 从 name 解析, 解析不了退化为最高武将等级)
        m = _NAME_LEVEL.search(name)
        if m:
            return _heroes_ge('lev', int(m.group(1)))(role)
        return max((int(h.get('lev') or 0) for h in _heroes(role)), default=0)
    if t == 6:   # 加入军团
        return 1 if role.get('guild_id') else 0
    if t == 9:   # 获得N个M星武将 (M 从 name 解析, 退化为最高星级)
        m = _NAME_STAR.search(name)
        if m:
            return _heroes_ge('star', int(m.group(1)))(role)
        return max((int(h.get('star') or 0) for h in _heroes(role)), default=0)
    if t == 20:  # 过关斩将层数
        return _endless_cleared(role)
    return None


def _refresh_achieve(role):
    entries = _achieve(role)
    changed = False
    for row in _achieve_rows():
        val = _derived_achieve(role, row)
        if val is None:
            continue
        cur = entries.setdefault(str(row['id']), {'progress': 0, 'status': 0})
        if cur['status'] == 2 or val <= cur['progress']:
            continue
        cur['progress'] = val
        cur['status'] = 1 if val >= int(row.get('client_value') or 0) else 0
        changed = True
    return changed


@handle(12501)
async def achieve_list(s, d):
    if _refresh_achieve(s.role):
        s.save_role()
    entries = _achieve(s.role)
    await s.send(12501, {'achieve_list': [
        {'id': row['id'],
         'progress': entries.get(str(row['id']), {}).get('progress', 0),
         'status': entries.get(str(row['id']), {}).get('status', 0)}
        for row in _achieve_rows()]})


@handle(12503)
async def achieve_claim(s, d):
    _refresh_achieve(s.role)
    ach_id = int(d.get('id') or 0)
    row = gd.table('achieve_data')['achieve'].get(str(ach_id))
    if not row:
        return await s.send(12503, {'res': 0, 'msg': '成就不存在', 'id': ach_id})
    cur = _achieve(s.role).setdefault(str(ach_id), {'progress': 0, 'status': 0})
    if cur['status'] == 2:
        return await s.send(12503, {'res': 0, 'msg': '奖励已领取', 'id': ach_id})
    if cur['progress'] < int(row.get('client_value') or 0):
        return await s.send(12503, {'res': 0, 'msg': '成就未完成', 'id': ach_id})
    changed = _grant(s, row.get('award'))
    cur['status'] = 2
    s.save_role()
    await s.send(12503, {'res': 1, 'msg': '', 'id': ach_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))


# ============================ 七日登录 (308xx) ============================

def _seven(role):
    return _save(role).setdefault('seven', {'claimed': []})


def _seven_rows():
    """is_new=0 走 seven_day_login_data[1] (经典 7 天); 复活服不用新版 8 天配置。"""
    rows = gd.table('seven_day_login_data')['1'].values()
    return sorted(rows, key=lambda r: r.get('day', 0))


@handle(30801)
async def seven_login_info(s, d):
    day = min(SEVEN_DAY_MAX, _login_days(s.role))
    claimed = sorted(int(x) for x in _seven(s.role)['claimed'])
    await s.send(30801, {'day': day,
                         'day_list': [{'day': x} for x in claimed],
                         'is_new': 0})


@handle(30802)
async def seven_login_claim(s, d):
    day = int(d.get('day') or 0)
    row = next((r for r in _seven_rows() if r['day'] == day), None)
    if not row:
        return await s.send(30802, {'res': 0, 'msg': '奖励不存在', 'day': day})
    sv = _seven(s.role)
    if day in sv['claimed']:
        return await s.send(30802, {'res': 0, 'msg': '该天奖励已领取', 'day': day})
    if day > min(SEVEN_DAY_MAX, _login_days(s.role)):
        return await s.send(30802, {'res': 0, 'msg': '还没到领取时间', 'day': day})
    changed = _grant(s, row.get('award'))
    sv['claimed'].append(day)
    s.save_role()
    await s.send(30802, {'res': 1, 'msg': '', 'day': day})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))


# ============================ 新手活动 (311xx, 配置 new_data) ============================

def _mx(role):
    return _save(role).setdefault('mx', {'claimed': [], 'extra': 0})


def _mx_cfg():
    return gd.table('new_data')['1'].get('1') or {}


def _mx_rows():
    """按 new_data[1].task_list 顺序取 new_data[2] 的任务行。"""
    cfg = _mx_cfg()
    table = gd.table('new_data')['2']
    ids = [x for x in str(cfg.get('task_list') or '').split(',') if x]
    return [table[i] for i in ids if i in table]


def _mx_end_time(role):
    return int(role.get('reg_time') or _now()) + int(_mx_cfg().get('time') or 0)


def _mx_progress(role, row):
    t = int(row.get('type') or 0)
    if t == 22:  # 征战 N 关
        return _stage_reached(role)
    if t == 30:  # 登录天数 (次日登录 value=2)
        return _login_days(role)
    if t == 44:  # 激活月卡 (target=月卡 id, 复活服月卡视为已激活, 看 welfare.month_card)
        mc = (role.get('welfare') or {}).get('month_card') or {}
        card = mc.get(str(int(row.get('target') or 0)))
        return 1 if card and int(card.get('expire') or 0) > _now() else 0
    return 0


def _mx_task_state(role, row):
    """-> (progress, status); status 0=进行中 1=可领取 3=已领取。"""
    progress = _mx_progress(role, row)
    if row['id'] in _mx(role)['claimed']:
        return progress, 3
    return progress, 1 if progress >= int(row.get('value') or 1) else 0


def _mx_finish_num(role):
    return sum(1 for row in _mx_rows() if row['id'] in _mx(role)['claimed'])


@handle(31101)
async def mx_act_info(s, d):
    task_list = []
    for row in _mx_rows():
        progress, status = _mx_task_state(s.role, row)
        task_list.append({'id': row['id'], 'progress': progress, 'status': status})
    await s.send(31101, {'task_list': task_list,
                         'finish_num': _mx_finish_num(s.role),
                         'reward_extra': _mx(s.role)['extra'],
                         'end_time': _mx_end_time(s.role)})


@handle(31104)
async def mx_act_claim(s, d):
    task_id = int(d.get('id') or 0)
    row = next((r for r in _mx_rows() if r['id'] == task_id), None)
    if not row:
        return await s.send(31104, {'res': 0, 'msg': '任务不存在', 'id': task_id})
    progress, status = _mx_task_state(s.role, row)
    if status == 3:
        return await s.send(31104, {'res': 0, 'msg': '奖励已领取', 'id': task_id})
    if status != 1:
        return await s.send(31104, {'res': 0, 'msg': '任务未完成', 'id': task_id})
    changed = _grant(s, row.get('front_ward'))
    _mx(s.role)['claimed'].append(task_id)
    s.save_role()
    await s.send(31104, {'res': 1, 'msg': '', 'id': task_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('front_ward')))
    await s.send(31103, {'finish_num': _mx_finish_num(s.role)})


@handle(31105)
async def mx_act_extra(s, d):
    mx = _mx(s.role)
    if mx['extra']:
        return await s.send(31105, {'res': 0, 'msg': '额外奖励已领取'})
    if _mx_finish_num(s.role) < int(_mx_cfg().get('task_number') or 0):
        return await s.send(31105, {'res': 0, 'msg': '请先完成全部新手任务'})
    changed = _grant(s, _mx_cfg().get('extra_award'))
    mx['extra'] = 1
    s.save_role()
    await s.send(31105, {'res': 1, 'msg': ''})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(_mx_cfg().get('extra_award')))


# ============================ 七日目标 (309xx, 配置 seven_day_goal_data) ============================

def _goal(role):
    return _save(role).setdefault('goal', {'tasks': {}, 'treasure': [], 'gifts': {}})


def _goal_cfg():
    return gd.table('seven_day_goal_data')


def _goal_day_rows():
    rows = _goal_cfg()['1'].values()
    return sorted(rows, key=lambda r: r.get('day', 0))


def _goal_task_row(task_id):
    return _goal_cfg()['2'].get(str(task_id))


def _goal_task_day(task_id):
    """任务所属天数 (seven_day_goal_data[1].task_list 反查)。"""
    for row in _goal_day_rows():
        ids = str(row.get('task_list') or '').split(',')
        if str(task_id) in ids:
            return int(row.get('day') or 0)
    return 0


def _goal_progress(role, row, task_day):
    t = int(row.get('task_type') or 0)
    name = str(row.get('name') or '')
    if t == 1:   # 主角等级
        return int(role.get('lev') or 0)
    if t == 5:   # N个等级M以上武将
        m = _NAME_LEVEL.search(name)
        return _heroes_ge('lev', int(m.group(1)))(role) if m else 0
    if t == 9:   # N个M星武将
        m = _NAME_STAR.search(name)
        return _heroes_ge('star', int(m.group(1)))(role) if m else 0
    if t == 20:  # 过关斩将层数
        return _endless_cleared(role)
    if t == 22:  # 通关征战关卡
        return _stage_reached(role)
    if t == 24:  # 擂台挑战次数 (以 arena.logs 长度近似)
        return len((role.get('arena') or {}).get('logs') or [])
    if t == 30:  # 当日登录一次
        return 1 if _login_days(role) >= task_day else 0
    return 0     # 31=累充(复活服无充值) 及其余类型: 待玩法上报


def _goal_task_state(role, row, task_day):
    cur = _goal(role)['tasks'].setdefault(str(row['task_id']),
                                          {'progress': 0, 'status': 0})
    if cur['status'] == 2:
        return cur['progress'], 2
    progress = max(cur['progress'], _goal_progress(role, row, task_day))
    cur['progress'] = progress
    if progress >= int(row.get('client_value') or 1):
        cur['status'] = 1
    return progress, cur['status']


def _goal_finish_num(role):
    return sum(1 for t in _goal(role)['tasks'].values()
               if int(t.get('status') or 0) == 2)


@handle(30901)
async def goal_info(s, d):
    role = s.role
    day = min(SEVEN_DAY_MAX, _login_days(role))
    goal = _goal(role)
    day_list = []
    for drow in _goal_day_rows():
        task_list = []
        for tid in str(drow.get('task_list') or '').split(','):
            row = _goal_task_row(tid)
            if not row:
                continue
            progress, status = _goal_task_state(role, row, int(drow['day']))
            task_list.append({'task_id': row['task_id'], 'progress': progress,
                              'status': status})
        gift_list = []
        for gid in str(drow.get('gift_list') or '').split(','):
            grow = _goal_cfg()['3'].get(gid)
            if not grow:
                continue
            bought = goal['gifts'].get(gid, 0)
            gift_list.append({'gift_id': grow['gift_id'],
                              'remain_num': max(0, int(grow.get('buy_times') or 0) - bought)})
        day_list.append({'day': int(drow['day']), 'task_list': task_list,
                         'gift_list': gift_list})
    s.save_role()  # _goal_task_state 会落进度/状态
    await s.send(30901, {
        'day': day, 'finish_num': _goal_finish_num(role),
        'treasure_list': [{'treasure_id': int(t)} for t in goal['treasure']],
        'end_time': int(role.get('reg_time') or _now()) + GOAL_DURATION,
        'day_list': day_list, 'deprecate_task_list': []})


@handle(30904)
async def goal_task_claim(s, d):
    task_id = int(d.get('task_id') or 0)
    row = _goal_task_row(task_id)
    if not row:
        return await s.send(30904, {'res': 0, 'msg': '任务不存在', 'task_id': task_id})
    task_day = _goal_task_day(task_id)
    if task_day > min(SEVEN_DAY_MAX, _login_days(s.role)):
        return await s.send(30904, {'res': 0, 'msg': '任务未到开启时间',
                                    'task_id': task_id})
    progress, status = _goal_task_state(s.role, row, task_day)
    if status == 2:
        return await s.send(30904, {'res': 0, 'msg': '奖励已领取', 'task_id': task_id})
    if status != 1:
        return await s.send(30904, {'res': 0, 'msg': '任务未完成', 'task_id': task_id})
    changed = _grant(s, row.get('award'))
    _goal(s.role)['tasks'][str(task_id)]['status'] = 2
    s.save_role()
    await s.send(30904, {'res': 1, 'msg': '', 'task_id': task_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))
    await s.send(30902, {'finish_num': _goal_finish_num(s.role)})


@handle(30905)
async def goal_treasure_claim(s, d):
    treasure_id = int(d.get('treasure_id') or 0)
    row = _goal_cfg()['4'].get(str(treasure_id))
    if not row:
        return await s.send(30905, {'res': 0, 'msg': '宝箱不存在',
                                    'treasure_id': treasure_id})
    goal = _goal(s.role)
    if treasure_id in goal['treasure']:
        return await s.send(30905, {'res': 0, 'msg': '宝箱已领取',
                                    'treasure_id': treasure_id})
    if _goal_finish_num(s.role) < int(row.get('num') or 0):
        return await s.send(30905, {'res': 0, 'msg': '达成任务数不足',
                                    'treasure_id': treasure_id})
    changed = _grant(s, row.get('award'))
    goal['treasure'].append(treasure_id)
    s.save_role()
    await s.send(30905, {'res': 1, 'msg': '', 'treasure_id': treasure_id})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))


@handle(30906)
async def goal_gift_buy(s, d):
    gift_id = int(d.get('gift_id') or 0)
    row = _goal_cfg()['3'].get(str(gift_id))
    remain = 0
    if row:
        bought = _goal(s.role)['gifts'].get(str(gift_id), 0)
        remain = max(0, int(row.get('buy_times') or 0) - bought)
    if not row:
        return await s.send(30906, {'res': 0, 'msg': '礼包不存在',
                                    'gift_id': gift_id, 'remain_num': 0})
    if int(row.get('day') or 0) > min(SEVEN_DAY_MAX, _login_days(s.role)):
        return await s.send(30906, {'res': 0, 'msg': '礼包未到开启时间',
                                    'gift_id': gift_id, 'remain_num': remain})
    if remain <= 0:
        return await s.send(30906, {'res': 0, 'msg': '礼包已售完',
                                    'gift_id': gift_id, 'remain_num': 0})
    # current_price 只支持资源伪道具 (base_id=2 元宝等); num=0 即免费
    cost = {}
    for loss in _descriptors(row.get('current_price')):
        if loss.get('type') != 'loss':
            continue
        num = int(loss.get('num') or 0)
        if num <= 0:
            continue
        label = RES_ID_LABEL.get(int(loss.get('base_id') or 0)) \
            if loss.get('label') == 'item' else loss.get('label')
        if not label:
            return await s.send(30906, {'res': 0, 'msg': '暂不支持的支付方式',
                                        'gift_id': gift_id, 'remain_num': remain})
        cost[label] = cost.get(label, 0) + num
    for label, num in cost.items():
        if int(s.role.get(label) or 0) < num:
            return await s.send(30906, {'res': 0, 'msg': '元宝不足',
                                        'gift_id': gift_id, 'remain_num': remain})
    for label, num in cost.items():
        add_currency_to_role(s.role, label, -num)
    changed = _grant(s, row.get('award'))
    for label in cost:
        if label not in changed:
            changed.append(label)
    _goal(s.role)['gifts'][str(gift_id)] = \
        _goal(s.role)['gifts'].get(str(gift_id), 0) + 1
    s.save_role()
    await s.send(30906, {'res': 1, 'msg': '', 'gift_id': gift_id,
                         'remain_num': remain - 1})
    if changed:
        await push_attrs(s, changed)
    await push_gain_popup(s, gain_icons(row.get('award')))
