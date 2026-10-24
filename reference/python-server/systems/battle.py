"""MVP 回合制战斗引擎和 R14002 战报构造。

普攻倍率为 100%，满怒时自动释放 235% 倍率的怒气技，
目标选择遵循客户端技能描述，支持多目标、治疗与手动施加的增益。
"""
import random
import re
import time

from gamedata import gd


MAX_ROUND = 50
MAX_ANGER = 4
ANGER_PER_ACTION = 2
ANGER_ON_HIT = 2
ANGER_FULL_BREAK_STAGE = 4
ANGER_INIT_BEFORE_BREAK = 2
NORMAL_SKILL_RATE = 10000
ANGER_SKILL_RATE = 23500
DEFAULT_SPEED = 100
EFF_DAMAGE = 2
EFF_ANGER = 4
EFF_ANGER_SET = 12
EFF_HP = 5
EFF_BUFF_DAMAGE = 27
EFF_SHIELD = 42
EFF_SHIELD_CHANGE = 44

BUFF_STUN = 1
BUFF_POISON = 2
BUFF_HEAL = 4
BUFF_PALSY = 5
BUFF_SILENCE = 6
BUFF_BURN = 8
BUFF_SHIELD_1 = 10
BUFF_SHIELD_2 = 19
BUFF_SHIELD_3 = 25
CONTROL_BUFFS = {BUFF_STUN, BUFF_PALSY}
SILENCE_BUFFS = {BUFF_SILENCE}
DOT_BUFFS = {BUFF_POISON, BUFF_BURN}
SHIELD_BUFFS = {BUFF_SHIELD_1, BUFF_SHIELD_2, BUFF_SHIELD_3}

BUFF_ACTION_ADD = 1
BUFF_ACTION_REMOVE = 2
BUFF_ACTION_TICK = 3
# Client EBuffExeType differs from the internal action constants above.
_BUFF_ACTION_WIRE = {BUFF_ACTION_ADD: 1, BUFF_ACTION_REMOVE: 0, BUFF_ACTION_TICK: 2}


def _int(value, default=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _base(base_id):
    try:
        return gd.table('hero_data')['heroBase'].get(str(_int(base_id)), {})
    except (KeyError, FileNotFoundError):
        return {}


def _hero_attrs(hero, base):
    """读取已有英雄系统的成长属性；配置缺失时返回基础属性。"""
    try:
        from systems.hero import hero_attrs
        attrs = hero_attrs(hero, base)
        if attrs:
            return attrs
    except (ImportError, KeyError, TypeError, ValueError):
        pass
    raw = base.get('attr', {}) if isinstance(base, dict) else {}
    return {int(k): _int(v) for k, v in raw.items() if str(k).lstrip('-').isdigit()}


def _speed(hero, attrs):
    return max(1, _int(hero.get('speed'), _int(hero.get('spd'),
                 _int(attrs.get(33), DEFAULT_SPEED))))


def _unit_id(value, fallback):
    value = _int(value, fallback)
    return value if value > 0 else fallback


def _make_unit(hero, group, fallback_id, pos=1, enemy=False):
    """把存档英雄、配置 hero 或简化测试字典统一成战斗单位。"""
    source = hero if isinstance(hero, dict) else {}
    base_id = _int(source.get('base_id', source.get('hero_base_id', 0)))
    if not base_id and (source.get('unit_id') or enemy):
        try:
            row = gd.table('unit_data')['unit'].get(str(source.get('unit_id', source.get('id'))), {})
            base_id = _int(row.get('hero_base_id'))
        except (KeyError, FileNotFoundError):
            pass
    base = _base(base_id)
    attrs = _hero_attrs(source, base)
    lev = max(1, _int(source.get('lev'), _int(source.get('level'), 1)))
    star = max(1, _int(source.get('star'), _int(base.get('star'), 1)))
    hp_max = _int(source.get('hp_max'), _int(source.get('hp'), attrs.get(11, 1600)))
    atk = _int(source.get('atk'), attrs.get(13, 240))
    defense = _int(source.get('def', source.get('defense')), attrs.get(29, 80))
    spell_def = _int(source.get('spell_def'), attrs.get(30, 80))
    name = str(source.get('name') or base.get('name') or
               ('敌军' if enemy else f'武将{base_id}'))
    stage = _int(source.get('stage'), 0)
    initial_anger = MAX_ANGER if stage >= ANGER_FULL_BREAK_STAGE else ANGER_INIT_BEFORE_BREAK
    unit = {
        'id': _unit_id(source.get('id'), fallback_id),
        'base_id': max(0, base_id),
        'name': name,
        'lev': lev,
        'star': star,
        'pos': max(1, min(6, _int(source.get('pos'), pos))),
        'group': group,
        'hp': max(1, hp_max),
        'hp_max': max(1, hp_max),
        'hp_start': max(1, hp_max),
        'atk': max(1, atk),
        'def': max(0, defense),
        'spell_def': max(0, spell_def),
        'speed': _speed(source, attrs),
        'normal_skill': _int(source.get('normal_skill'), _int(base.get('normal_skill'), 0)),
        'anger_skill': _int(source.get('anger_skill'), _int(base.get('anger_skill'), 0)),
        'anger': initial_anger,
        'anger_start': initial_anger,
        'add_anger_stat': 0,
        'dec_anger_stat': 0,
        'total_dmg': 0,
        'total_heal': 0,
        'buffs': [],
        'shield': 0,
        'shield_start': 0,
        'palsy_count_stat': 0,
        'stun_count_stat': 0,
        'silence_count_stat': 0,
        'realm': _int(source.get('realm'), _int(base.get('realm'), 0)),
    }
    if source.get('sex', source.get('gender')) is not None:
        unit['sex'] = source.get('sex', source.get('gender'))
    return unit


def _buff_event(buff, action_type, **changes):
    """Freeze event state so later duration/shield changes cannot rewrite history."""
    return {'action_type': action_type, 'buff': dict(buff), **changes}


def add_buff(unit, buff_id, eff_type, duration, caster, auto_id_seq):
    """Apply a buff; the same configuration id replaces its previous instance."""
    buff_id, eff_type, duration = _int(buff_id), _int(eff_type), _int(duration)
    if buff_id <= 0 or duration <= 0:
        raise ValueError('buff_id and duration must be positive')
    if eff_type not in CONTROL_BUFFS | SILENCE_BUFFS | DOT_BUFFS | SHIELD_BUFFS | {BUFF_HEAL}:
        raise ValueError('unsupported buff eff_type')
    buffs = unit.setdefault('buffs', [])
    for old in buffs[:]:
        if old['buff_id'] == buff_id:
            remove_buff(unit, old)
    caster_atk = max(0, _int(caster.get('atk')))
    buff = {
        'auto_id': auto_id_seq['v'], 'buff_id': buff_id, 'eff_type': eff_type,
        'stack': 1, 'duration': duration, 'duration_left': duration,
        'caster_id': caster['id'], 'caster_group': caster['group'],
        'caster_atk': caster_atk, 'value': 0,
    }
    if eff_type in DOT_BUFFS or eff_type == BUFF_HEAL:
        buff['value'] = caster_atk // 10
    elif eff_type in SHIELD_BUFFS:
        buff['value'] = caster_atk // 5
        unit['shield'] = unit.get('shield', 0) + buff['value']
    buffs.append(buff)
    auto_id_seq['v'] += 1
    unit.setdefault('_pending_buff_actions', []).append(
        _buff_event(buff, BUFF_ACTION_ADD, shield_after=unit.get('shield', 0)))
    return buff


def remove_buff(unit, buff):
    """Remove only this instance and only its unspent shield."""
    buffs = unit.get('buffs', [])
    if not any(active is buff for active in buffs):
        return None
    removed = 0
    if buff['eff_type'] in SHIELD_BUFFS:
        removed = min(unit.get('shield', 0), buff['value'])
        unit['shield'] = max(0, unit.get('shield', 0) - removed)
    buffs.remove(buff)
    event = _buff_event(buff, BUFF_ACTION_REMOVE, shield_removed=removed)
    unit.setdefault('_pending_buff_actions', []).append(event)
    return event


def is_controlled(unit):
    return any(b['eff_type'] in CONTROL_BUFFS for b in unit.get('buffs', []))


def is_silenced(unit):
    return any(b['eff_type'] in SILENCE_BUFFS for b in unit.get('buffs', []))


def apply_damage(target, damage):
    """Absorb damage in shield creation order, then return actual HP loss."""
    if target['hp'] <= 0:
        return 0
    damage = max(0, _int(damage))
    absorbed = min(damage, max(0, target.get('shield', 0)))
    target['shield'] = max(0, target.get('shield', 0) - absorbed)
    left = absorbed
    for buff in target.get('buffs', []):
        if buff['eff_type'] in SHIELD_BUFFS:
            spent = min(left, buff['value'])
            buff['value'] -= spent
            left -= spent
    actual = min(damage - absorbed, target['hp'])
    target['hp'] -= actual
    return actual


def tick_buffs(unit, expire=True):
    """Tick once at round start; battle defers expiry until after the action phase."""
    actions = []
    if unit['hp'] <= 0:
        return actions
    for buff in unit.get('buffs', [])[:]:
        buff['duration_left'] = max(0, buff['duration_left'] - 1)
        if unit['hp'] > 0 and buff['eff_type'] in DOT_BUFFS:
            before_shield = unit.get('shield', 0)
            damage = apply_damage(unit, buff['value'])
            actions.append(_buff_event(buff, BUFF_ACTION_TICK, damage=damage,
                                      shield_absorbed=before_shield - unit.get('shield', 0)))
        elif unit['hp'] > 0 and buff['eff_type'] == BUFF_HEAL:
            heal = max(0, min(buff['value'], unit['hp_max'] - unit['hp']))
            unit['hp'] += heal
            unit['total_heal'] = unit.get('total_heal', 0) + heal
            actions.append(_buff_event(buff, BUFF_ACTION_TICK, heal=heal))
        if expire and buff['duration_left'] == 0:
            actions.append(remove_buff(unit, buff))
    return actions


def choose_skill_and_rate(attacker):
    """满怒且配置了怒气技时释放大招，否则继续普攻。"""
    if not is_silenced(attacker) and attacker['anger'] >= MAX_ANGER and attacker['anger_skill'] > 0:
        return attacker['anger_skill'], ANGER_SKILL_RATE, True
    return attacker['normal_skill'], NORMAL_SKILL_RATE, False


def update_anger(unit, delta):
    """限制怒气范围，统计实际增减量并返回战报所需的变化值。"""
    old_anger = unit['anger']
    unit['anger'] = max(0, min(MAX_ANGER, old_anger + delta))
    actual_change = unit['anger'] - old_anger
    if actual_change > 0:
        unit['add_anger_stat'] += actual_change
    elif actual_change < 0:
        unit['dec_anger_stat'] -= actual_change
    return actual_change


def calculate_damage(attacker, target, skill_rate=NORMAL_SKILL_RATE, spell=False):
    """攻击力乘技能倍率，防御每点减伤 0.1%，最高减伤 75%，保底 1 点。
    物理伤害扣物理防御 (attr 29)，法术/策略伤害扣策略防御 (attr 30)。"""
    base_damage = _int(attacker.get('atk')) * skill_rate // 10000
    defense = _int(target.get('spell_def')) if spell else _int(target.get('def'))
    reduction = min(0.75, max(0.0, defense * 0.001))
    return max(1, int(base_damage * (1.0 - reduction)))


def _skill_info(skill_id, attacker=None):
    """将客户端技能描述解析为可执行的目标规则。

    skill.csv 在当前资源包中以 skill_data.skillData JSON 提供；描述是技能
    目标语义的唯一权威来源，act_type 只描述动画，不能用作目标范围。
    """
    try:
        row = gd.table('skill_data')['skillData'].get(str(_int(skill_id)), {})
    except (KeyError, FileNotFoundError):
        row = {}
    desc = str(row.get('desc') or '')
    info = {'desc': desc, 'scope': 'single', 'count': 1, 'heal': False,
            'priority': 'hp', 'rate': 10000, 'act_type': _int(row.get('act_type')),
            'spell': bool(re.search(r'(?:法术|策略)伤害', desc))}
    match = re.search(r'(?:造成|恢复|治疗)[^%]*?([0-9]+(?:\.[0-9]+)?)%', desc)
    if match:
        info['rate'] = int(float(match.group(1)) * 100)
    if '治疗己方' in desc and '造成' not in desc:
        info['heal'] = True
        if '全体' in desc:
            info.update(scope='ally_all', count=99)
        else:
            m = re.search(r'(\d+)名', desc)
            info.update(scope='ally_lowest', count=int(m.group(1)) if m else 1)
        return info
    clause = desc.split('，', 1)[0]
    info['clause'] = clause
    # Only parse the opening target clause; drain/fallback clauses describe
    # other recipients and must not change the primary attack scope.
    if '生命百分比最少' in clause:
        info['priority'] = 'hp_pct'
        m = re.search(r'生命百分比最少的(\d+)', desc)
        info['count'] = int(m.group(1)) if m else 1
        info['scope'] = 'priority'
    elif '生命最少' in clause:
        info['priority'] = 'hp'
        m = re.search(r'生命最少的(\d+)', desc)
        info['count'] = int(m.group(1)) if m else 1
        info['scope'] = 'priority'
    elif '怒气最少' in clause:
        info['priority'] = 'anger'
        m = re.search(r'怒气最少的(\d+)', desc)
        info['count'] = int(m.group(1)) if m else 1
        info['scope'] = 'priority'
    elif '攻击最高' in clause:
        info['priority'] = 'atk'
        m = re.search(r'攻击最高的(\d+)', desc)
        info['count'] = int(m.group(1)) if m else 1
        info['scope'] = 'priority'
        if '随机2名其他' in clause:
            info['scope'] = 'highest_random'
    elif '随机' in clause and re.search(r'随机\s*\d+名?单位|随机\s*\d+人', clause):
        m = re.search(r'随机\s*(\d+)', desc)
        info.update(scope='random', count=int(m.group(1)) if m else 3)
    elif '敌方全体' in clause or '敌方所有' in clause:
        info.update(scope='all', count=99)
    elif '两纵排' in clause:
        info.update(scope='two_rows', count=99)
    elif '纵排' in clause:
        info.update(scope='row', count=99)
    elif '前排' in clause:
        info.update(scope='front', count=99)
    elif '后排' in clause:
        info.update(scope='back', count=99)
    elif '及其周边' in clause:
        info.update(scope='around', count=99)
    if '单体' in clause:
        info['count'] = 1
    if '女性武将' in clause:
        info['gender'] = 2
    elif '男性武将' in clause:
        info['gender'] = 1
    return info


# heroBase has no sex field. This supplemental roster is keyed by the real IDs.
FEMALE_HERO_IDS = {102010, 104040, 105120, 105160, 204020, 205060, 205160,
                   304020, 304040, 305030, 305050, 305080, 305140,
                   404040, 405060, 405150}


def _is_gender(unit, gender):
    value = unit.get('sex', unit.get('gender'))
    if value is None:
        value = 2 if _int(unit.get('base_id')) in FEMALE_HERO_IDS else 1
    return _int(value) == gender


def _select_targets(attacker, candidates, skill_id):
    """按技能描述选择存活目标；随机技能使用无放回抽样。"""
    alive = [u for u in candidates if u.get('hp', 0) > 0]
    info = _skill_info(skill_id, attacker)
    if not alive:
        return [], info
    scoped = alive
    gender = info.get('gender')
    if gender:
        matching = [u for u in alive if _is_gender(u, gender)]
        if '未混乱' in info['clause']:
            matching = [u for u in matching if not any(b.get('eff_type') == 26
                                                       for b in u.get('buffs', []))]
        # 描述明确规定无匹配时的男性/女性回退目标。
        scoped = matching or [u for u in alive if _is_gender(u, 3 - gender)]
        if not scoped:
            return [], info
        if not matching:
            info['scope'], info['count'] = 'priority', 1
            info['priority'] = 'hp'
            if '生命百分比最少' in info['desc']:
                info['priority'], info['count'] = 'hp_pct', 3
    scope = info['scope']
    if scope == 'front':
        scoped = [u for u in scoped if _int(u.get('pos')) <= 3] or scoped
    elif scope == 'back':
        scoped = [u for u in scoped if _int(u.get('pos')) > 3] or scoped
    elif scope == 'row':
        anchor = min(scoped, key=lambda u: (u.get('hp', 0), u.get('pos', 99), u.get('id', 0)))
        col = (_int(anchor.get('pos'), 1) - 1) % 3
        scoped = [u for u in scoped if (_int(u.get('pos'), 1) - 1) % 3 == col]
    elif scope == 'two_rows':
        by_col = {c: [u for u in scoped if (_int(u.get('pos'), 1) - 1) % 3 == c]
                  for c in range(3)}
        cols = sorted(by_col, key=lambda c: (-len(by_col[c]), c))[:2]
        scoped = [u for c in cols for u in by_col[c]]
    elif scope == 'around':
        anchor = min(scoped, key=lambda u: (u.get('hp', 0), u.get('pos', 99), u.get('id', 0)))
        pos = _int(anchor.get('pos'), 1) - 1
        scoped = [u for u in scoped
                  if abs((_int(u.get('pos'), 1) - 1) // 3 - pos // 3)
                  + abs((_int(u.get('pos'), 1) - 1) % 3 - pos % 3) <= 1]
    elif scope == 'priority':
        key = {'hp': lambda u: (u.get('hp', 0), u.get('pos', 99), u.get('id', 0)),
               'hp_pct': lambda u: (u.get('hp', 0) / max(1, u.get('hp_max', 1)), u.get('pos', 99), u.get('id', 0)),
               'anger': lambda u: (u.get('anger', 0), u.get('pos', 99), u.get('id', 0)),
               'atk': lambda u: (-u.get('atk', 0), u.get('pos', 99), u.get('id', 0))}[info['priority']]
        return sorted(scoped, key=key)[:info['count']], info
    elif scope == 'random':
        return random.sample(scoped, min(len(scoped), info['count'])), info
    elif scope == 'highest_random':
        anchor = min(scoped, key=lambda u: (-u.get('atk', 0), u.get('pos', 99), u.get('id', 0)))
        others = [u for u in scoped if u is not anchor]
        return [anchor] + random.sample(others, min(2, len(others))), info
    elif scope == 'ally_lowest':
        return sorted(scoped, key=lambda u: (u['hp'], u.get('pos', 99), u.get('id', 0)))[:info['count']], info
    if scope == 'single' or (scope in ('front', 'back') and info['count'] == 1):
        return [min(scoped, key=lambda u: (u.get('hp', 0), u.get('pos', 99), u.get('id', 0)))], info
    return sorted(scoped, key=lambda u: (u.get('pos', 99), u.get('id', 0)))[:info['count']], info


def scale_enemy_units(our_heroes, enemy_count_from_config=6):
    """已废弃: 敌方数值以配置表为准 (见 _normalise_foes)。
    保留仅用于对比演示旧收敛行为 (tools/verify_damage.py)。"""
    our_count = max(1, len(our_heroes))
    enemy_count = min(6, max(1, _int(enemy_count_from_config, 6)), our_count + 1)
    total_hp = sum(max(1, _int(h.get('hp_max'), _int(h.get('hp'), 1))) for h in our_heroes)
    total_atk = sum(max(1, _int(h.get('atk'), 1)) for h in our_heroes)
    convergence = enemy_count / (enemy_count + 1)
    hp_each = max(1, int(total_hp * 0.35 * convergence) // enemy_count)
    atk_each = max(1, int((total_atk // our_count) * 0.08 * convergence))
    return {'count': enemy_count, 'hp_each': hp_each, 'atk_each': atk_each, 'def_each': 50}


def _stage_enemy_briefs(stage_id):
    """读取 city_mon 的位置和 hero_base_id，缺失时退回 mon_warehouse。"""
    stages = gd.table('main_guard_data').get('stageData', {})
    stage = stages.get(str(_int(stage_id)), {})
    briefs = []
    for item in str(stage.get('city_mon') or '').split(';'):
        pieces = item.split('#')
        if len(pieces) == 2 and _int(pieces[1]) > 0:
            briefs.append({'base_id': _int(pieces[1]), 'pos': _int(pieces[0], len(briefs) + 1)})
    if not briefs:
        ids = [_int(x) for x in str(stage.get('mon_warehouse') or '').split(';') if _int(x) > 0]
        briefs = [{'base_id': bid, 'pos': i + 1} for i, bid in enumerate(ids)]
    return sorted(briefs, key=lambda u: u['pos']), stage


def enemy_units_from_stage(stage_id):
    """主线用 city_mon 选择模板；unit_data 提供单位引用，不混用副本队伍。"""
    briefs, stage = _stage_enemy_briefs(stage_id)
    units = gd.table('unit_data')
    unit_id = _int(stage.get('unit_id'))
    if unit_id:
        return [dict(row) for row in units.get('hero', {}).values()
                if _int(row.get('id')) == unit_id]
    by_base = {}
    for row in units.get('unit', {}).values():
        by_base.setdefault(_int(row.get('hero_base_id')), row)
    result = []
    for brief in briefs[:6]:
        row = by_base.get(brief['base_id'], {})
        result.append({**brief, 'unit_id': _int(row.get('id')),
                       'lev': max(1, _int(stage.get('lev_limit'), 1)),
                       'star': max(1, _int(_base(brief['base_id']).get('star'), 1))})
    return result


def _unique_units(units, reserved_ids=()):
    """客户端按站位查演员，重复位置或同侧重复 id 会让战斗卡住。"""
    used_slots, used_ids = set(), set(reserved_ids)
    for unit in units:
        if unit['pos'] in used_slots:
            unit['pos'] = next(pos for pos in range(1, 7) if pos not in used_slots)
        used_slots.add(unit['pos'])
        if unit['id'] in used_ids:
            unit['id'] = 90000
            while unit['id'] in used_ids:
                unit['id'] += 1
        used_ids.add(unit['id'])
    return sorted(units, key=lambda u: u['pos'])


def _normalise_ours(our_heroes):
    units = [_make_unit(hero, 1, 1000 + index, index + 1)
             for index, hero in enumerate(our_heroes[:6])]
    return _unique_units(units)


def _normalise_foes(enemy_units, ours):
    raw = list(enemy_units or [])
    if not raw:
        return []
    # 敌方数值以配置表为准 (unit_data/hero_data 真实属性, 与玩家武将同一管线),
    # 不再按我方强度收敛 —— 之前的收敛把敌方血量压到我方总量的 ~5%/人,
    # 导致「伤害数字不高却直接秒杀」。仅保留人数上限 (我方人数+1),
    # 避免单武将阵容面对满编 6 人。
    count = min(6, len(raw), max(1, len(ours)) + 1)
    foes = []
    for index, item in enumerate(raw[:count]):
        unit = item if isinstance(item, dict) else {}
        foes.append(_make_unit(unit, 2, 90000 + index, index + 1, enemy=True))
    return _unique_units(foes, [u['id'] for u in ours])


def simulate_battle(ours, foes, max_round=MAX_ROUND, force_win=False):
    """执行回合循环，返回 (result, round_records, round_count)。"""
    rounds = []
    units = ours + foes
    for unit in units:
        # Older callers supply minimal dictionaries rather than _make_unit output.
        for key, value in (('anger', 0), ('anger_skill', 0), ('add_anger_stat', 0),
                           ('dec_anger_stat', 0), ('shield', 0), ('palsy_count_stat', 0),
                           ('stun_count_stat', 0), ('silence_count_stat', 0)):
            unit.setdefault(key, value)
        unit.setdefault('buffs', [])
        unit.setdefault('anger_start', unit['anger'])
        unit.setdefault('shield_start', 0)
    by_identity = {(u['group'], u['id']): u for u in units}
    for round_number in range(1, min(MAX_ROUND, max(0, max_round)) + 1):
        alive_ours = [u for u in ours if u['hp'] > 0]
        alive_foes = [u for u in foes if u['hp'] > 0]
        if not alive_ours or not alive_foes:
            break
        buff_actions = []
        for unit in alive_ours + alive_foes:
            pending = unit.pop('_pending_buff_actions', [])
            ticks = tick_buffs(unit, expire=False)
            for event in ticks:
                caster = by_identity.get((event['buff']['caster_group'], event['buff']['caster_id']))
                if caster is not None and 'damage' in event:
                    caster['total_dmg'] += event['damage']
            if pending or ticks:
                buff_actions.append({'unit': unit, 'actions': pending + ticks})
        alive_ours = [u for u in ours if u['hp'] > 0]
        alive_foes = [u for u in foes if u['hp'] > 0]
        # duration_left == 0 still protects/controls this last action phase.
        actions = []
        for attacker in sorted(alive_ours + alive_foes,
                               key=lambda u: (-u['speed'], u['group'], u['pos'], u['id'])):
            if attacker['hp'] <= 0:
                continue
            candidates = [u for u in (alive_foes if attacker['group'] == 1 else alive_ours)
                          if u['hp'] > 0]
            if not candidates:
                break
            active_types = {b['eff_type'] for b in attacker['buffs']}
            for eff_type, stat in ((BUFF_STUN, 'stun_count_stat'),
                                   (BUFF_PALSY, 'palsy_count_stat'),
                                   (BUFF_SILENCE, 'silence_count_stat')):
                if eff_type in active_types:
                    attacker[stat] += 1
            if is_controlled(attacker):
                continue
            skill_id, skill_rate, is_anger = choose_skill_and_rate(attacker)
            allies = ours if attacker['group'] == 1 else foes
            info = _skill_info(skill_id)
            targets, info = _select_targets(attacker, allies if info['heal'] else candidates, skill_id)
            if not targets:
                continue
            hits = []
            for target in targets:
                if info['heal']:
                    heal = min(target['hp_max'] - target['hp'], attacker['atk'] * info['rate'] // 10000)
                    heal = max(0, heal)
                    target['hp'] += heal
                    attacker['total_heal'] += heal
                    hits.append({'target': target, 'damage': 0, 'heal': heal, 'shield_absorbed': 0})
                else:
                    shield_before = target['shield']
                    damage = apply_damage(target, calculate_damage(
                        attacker, target, skill_rate, info.get('spell', False)))
                    attacker['total_dmg'] += damage
                    hits.append({'target': target, 'damage': damage,
                                 'shield_absorbed': shield_before - target['shield']})
            # Damage skills can also heal another ally or the caster. Those are
            # separate target entries, never replacements for the enemy targets.
            desc = info['desc']
            drain = re.search(r'其中(\d+)%比例会吸收为生命治疗(.*?)(?:，|\n|$)', desc)
            self_heal = re.search(r'并使自己生命恢复(\d+)%', desc)
            if not info['heal'] and (drain or self_heal):
                heal_candidates = [u for u in allies if u['hp'] > 0]
                if drain and '其他武将' in drain.group(2):
                    heal_candidates = [u for u in heal_candidates if u is not attacker]
                    heal_targets = sorted(heal_candidates, key=lambda u: (u['hp'], u['pos'], u['id']))[:1]
                else:
                    heal_targets = [attacker]
                amount = (sum(h['damage'] for h in hits) * int(drain.group(1)) // 100
                          if drain else attacker['hp_max'] * int(self_heal.group(1)) // 100)
                for target in heal_targets:
                    heal = max(0, min(amount, target['hp_max'] - target['hp']))
                    target['hp'] += heal
                    attacker['total_heal'] += heal
                    hits.append({'target': target, 'damage': 0, 'heal': heal, 'shield_absorbed': 0})
            self_anger_changes = []
            if is_anger:
                update_anger(attacker, -attacker['anger'])
                self_anger_changes.append({'key': EFF_ANGER_SET, 'val': 0})
            else:
                gained = update_anger(attacker, ANGER_PER_ACTION)
                if gained > 0:
                    self_anger_changes.append({'key': EFF_ANGER, 'val': gained})
            first = hits[0]
            actions.append({'order': len(actions) + 1, 'attacker': attacker,
                            'target': first['target'], 'damage': first['damage'],
                            'shield_absorbed': first['shield_absorbed'], 'hits': hits,
                            'skill_id': skill_id,
                            'self_anger_changes': self_anger_changes,
                            'target_anger_changes': []})
        buff_actions_end = []
        for unit in units:
            for buff in unit['buffs'][:]:
                if buff['duration_left'] == 0:
                    remove_buff(unit, buff)
            pending = unit.pop('_pending_buff_actions', [])
            if pending:
                buff_actions_end.append({'unit': unit, 'actions': pending})
        rounds.append({'round': round_number, 'actions': actions,
                       'buff_actions': buff_actions, 'buff_actions_end': buff_actions_end})
        if not any(u['hp'] > 0 for u in foes) or not any(u['hp'] > 0 for u in ours):
            break
    # 最后一个有效回合击杀也算胜利，不能被回合上限分支覆盖。
    result = 1 if (any(u['hp'] > 0 for u in ours) and
                   not any(u['hp'] > 0 for u in foes)) or force_win else 2
    return result, rounds, len(rounds)


def _hero_proto(unit):
    return {
        'id': unit['id'], 'base_id': unit['base_id'], 'name': unit['name'],
        # 战报在模拟结束后构造，必须保留开场怒气供客户端逐动作回放。
        'lev': unit['lev'], 'star': unit['star'], 'pos': unit['pos'], 'anger': unit['anger_start'],
        'hp': unit['hp_start'], 'hp_max': unit['hp_max'], 'hp_def': unit.get('shield_start', 0),
        'sworn': 0, 'realm': unit['realm'], 'skin_id': 0, 'wake_lev': 0, 'soul_id': 0,
    }


def _role_proto(role, group, units, name, role_type):
    role = role if isinstance(role, dict) else {}
    return {
        'id': _int(role.get('rid'), 0) if group == 1 else 0,
        'group': group, 'zone_id': _int(role.get('zone_id'), 1),
        'name': str(role.get('name') or name), 'sex': _int(role.get('sex'), 1),
        'type': role_type, 'halo_id': 0, 'hero_list': [_hero_proto(u) for u in units],
        'ga_list': [], 'looks': [],
    }


def _buff_action_proto(buff_actions_by_round, start_order=1):
    output = []
    for entry in buff_actions_by_round:
        unit = entry['unit']
        for event in entry['actions']:
            buff = event['buff']
            effects = []
            if 'damage' in event:
                effects.append({'key': EFF_BUFF_DAMAGE,
                                'val': -(event['damage'] + event.get('shield_absorbed', 0))})
            elif 'heal' in event:
                effects.append({'key': EFF_HP, 'val': event['heal']})
            elif event['action_type'] == BUFF_ACTION_ADD and buff['eff_type'] in SHIELD_BUFFS:
                effects.append({'key': EFF_SHIELD, 'val': event['shield_after']})
            output.append({'order': start_order + len(output), 'buff_play_list': [{
                'order': 0, 'sub_order': 1,
                'action_type': _BUFF_ACTION_WIRE[event['action_type']],
                **{key: buff[key] for key in ('auto_id', 'buff_id', 'stack', 'duration',
                                             'duration_left', 'caster_id', 'caster_group')},
                'target_id': unit['id'], 'target_group': unit['group'],
                'target_change_effs': effects,
            }]})
    return output


def _round_proto(round_records):
    output = []
    for record in round_records:
        skills = []
        buffs = []

        def append_buffs(entries):
            for entry in entries:
                unit = entry['unit']
                for event in entry['actions']:
                    order = len(skills) + len(buffs) + 1
                    buffs.extend(_buff_action_proto([{'unit': unit, 'actions': [event]}], order))
                    if event.get('shield_removed', 0) > 0:
                        # clear ignores shield keys; a skill_id=0 attribute frame can subtract it.
                        skills.append({'order': order + 1, 'skill_play_list': [{
                            'order': 0, 'sub_order': 1, 'action_type': 1,
                            'skill_id': 0, 'self_type': 1, 'self_id': unit['id'],
                            'self_group': unit['group'],
                            'self_change_effs': [{'key': EFF_SHIELD_CHANGE,
                                                  'val': -event['shield_removed']}],
                            'target_id': unit['id'], 'target_group': unit['group'],
                            'target_change_effs': [],
                        }]})

        append_buffs(record.get('buff_actions', []))
        for action in record['actions']:
            attacker = action['attacker']
            hits = action.get('hits', [action])
            plays = []
            # The client aggregates every play with the same (order, sub_order)
            # into one attack frame.  A multi-target skill therefore uses one
            # frame with repeated sub_order=1, causing simultaneous hit effects
            # while retaining one animation and one anger transaction.
            for index, hit in enumerate(hits, 1):
                target = hit['target']
                effects = ([{'key': EFF_HP, 'val': hit['heal']}] if 'heal' in hit else
                           [{'key': EFF_DAMAGE, 'val': -(hit['damage'] + hit.get('shield_absorbed', 0))}])
                plays.append({
                    'order': 0, 'sub_order': 1, 'action_type': 1,
                    'skill_id': action['skill_id'], 'self_type': 1,
                    'self_id': attacker['id'], 'self_group': attacker['group'],
                    'self_change_effs': action.get('self_anger_changes', []) if index == 1 else [],
                    'target_id': target['id'], 'target_group': target['group'],
                    'target_change_effs': effects + hit.get('target_anger_changes', []),
                })
            skills.append({
                'order': len(skills) + len(buffs) + 1,
                'skill_play_list': plays,
            })
        append_buffs(record.get('buff_actions_end', []))
        output.append({'round': record['round'], 'skill_action_list': skills,
                       'buff_action_list': buffs})
    return output


def _hero_stats(units):
    return [{
        'id': u['id'], 'group': u['group'], 'base_id': u['base_id'], 'name': u['name'],
        'lev': u['lev'], 'star': u['star'], 'total_dmg': u['total_dmg'],
        'total_heal': u['total_heal'], 'add_anger': u['add_anger_stat'],
        'dec_anger': u['dec_anger_stat'],
        'palsy_count': u.get('palsy_count_stat', 0),
        'stun_count': u.get('stun_count_stat', 0),
        'silence_count': u.get('silence_count_stat', 0),
        'is_die': 1 if u['hp'] <= 0 else 0, 'wake_lev': 0,
    } for u in units]


def run_battle(session, our_heroes, enemy_units, battle_type, stage_id,
               scene_id=101, force_win=False):
    """执行战斗并返回可直接传给 ``session.send(14002, record)`` 的战报。"""
    role = getattr(session, 'role', None)
    if role is None and isinstance(session, dict):
        role = session
    role = role or {}
    ours = _normalise_ours(our_heroes or [])
    if enemy_units is None:
        enemy_units = enemy_units_from_stage(stage_id)
    foes = _normalise_foes(enemy_units, ours)
    result, records, round_count = simulate_battle(ours, foes, force_win=force_win)
    return {
        'type': _int(battle_type), 'result': result, 'record_type': 0,
        'start_time': int(time.time()), 'round': round_count, 'max_round': MAX_ROUND,
        'scene_id': _int(scene_id, 101),
        'role_list': [_role_proto(role, 1, ours, str(role.get('name') or '玩家'), 0),
                      _role_proto({}, 2, foes, '敌军', 1)],
        'round_list': _round_proto(records),
        'hero_stat': _hero_stats(ours + foes), 'ga_stat': [], 'is_skip': 0,
    }
