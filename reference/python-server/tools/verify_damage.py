# CRITICAL-2 数值系统验证脚本
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tools\verify_damage.py
#
# 验证内容:
#   1. 伤害公式 (calculate_damage): 倍率/防御减伤/75%上限/保底 1 点
#   2. 物理 vs 法术: 法术伤害应扣策略防御 (attr 30), 物理扣物理防御 (attr 29)
#   3. 护盾: 先扣护盾再扣血
#   4. 克制体系: 本游戏是阵营斩杀/抗性 (attr 142~149), 不是五行; 引擎未实现但裸装为 0
#   5. 「低伤害秒杀」根因验证: 修复后敌方血量来自配置表, 不再按我方强度收敛
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gamedata import gd
from systems import battle
from systems.hero import hero_attrs, new_hero

PASS = []


def check(name, cond, detail=''):
    assert cond, f'{name} 失败 {detail}'
    PASS.append(f'{name} {detail}')
    print(f'  OK {name} {detail}')


def unit(atk=1000, defense=100, spell_def=100, hp=10000):
    return {'atk': atk, 'def': defense, 'spell_def': spell_def, 'hp': hp,
            'hp_max': hp, 'shield': 0, 'buffs': []}


def main():
    print('== 1. 伤害公式: 攻击 x 倍率, 防御每点减伤 0.1%, 上限 75%, 保底 1 ==')
    # 攻击1000 防御100 倍率100%: 1000 * (1 - 0.1) = 900
    check('普攻 atk1000/def100', battle.calculate_damage(unit(), unit()) == 900)
    # 怒气技 235%: 1000*2.35 = 2350, 防御100 减 10% => 2115
    check('怒气技235% atk1000/def100',
          battle.calculate_damage(unit(), unit(), battle.ANGER_SKILL_RATE) == 2115)
    # 防御 750 = 75% 减伤上限: 1000*0.25 = 250
    check('防御上限75% def750', battle.calculate_damage(unit(), unit(defense=750)) == 250)
    # 防御 10000 超过上限仍 75%: 250 (有保底, 不为 0/负)
    check('防御超限仍75% def10000',
          battle.calculate_damage(unit(), unit(defense=10000)) == 250)
    check('保底1点 atk0', battle.calculate_damage(unit(atk=0), unit()) == 1)
    check('负防御不减伤', battle.calculate_damage(unit(), unit(defense=-10)) == 1000)

    print('== 2. 物理/法术分防 (配置: attr29=物理防御 attr30=策略防御) ==')
    t = unit(defense=700, spell_def=0)
    # 1-0.7 浮点尾数 => int 截断为 299
    check('物理用phy_def(减70%)', battle.calculate_damage(unit(), t) == 299)
    check('法术用spell_def(减0%)', battle.calculate_damage(unit(), t, spell=True) == 1000)
    # 配置表交叉验证: 技能描述确实分物理/法术
    skills = gd.table('skill_data')['skillData']
    phy = sum(1 for v in skills.values() if '物理伤害' in str(v.get('desc')))
    spell = sum(1 for v in skills.values()
                if '法术伤害' in str(v.get('desc')) or '策略伤害' in str(v.get('desc')))
    check('配置表物理/法术技能并存', phy > 100 and spell > 50, f'物理{phy}/法术{spell}')
    # _skill_info 能识别法术技能
    check('_skill_info识别法术', battle._skill_info(1030101)['spell'] is True)
    check('_skill_info识别物理', battle._skill_info(1010101)['spell'] is False)

    print('== 3. 护盾: 先扣护盾再扣血 ==')
    t = unit(hp=1000)
    t['shield'] = 300
    actual = battle.apply_damage(t, 500)
    check('护盾吸收300', actual == 200 and t['shield'] == 0 and t['hp'] == 800)

    print('== 4. 克制体系核查 (本游戏为阵营斩杀/抗性, 非五行) ==')
    # 客户端 AttrNameConst: kill_wei=142 kang_wei=143 ... kill_qun=148 kang_qun=149
    # 引擎未实现这些加成, 但武将基础属性不含它们 (全 0), 不是秒杀原因
    bases = gd.table('hero_data')['heroBase']
    bad = [b for b, r in bases.items()
           if isinstance(r, dict) and any(str(k) in (r.get('attr') or {})
                                          for k in range(142, 150))]
    check('武将基础属性不含阵营斩杀/抗性(全0)', not bad)
    # 伤害公式不含 realm 系数 (按 MVP 设计): 同攻防换 realm 伤害不变
    a, d = unit(), unit()
    a['realm'], d['realm'] = 1, 2
    check('伤害与realm无关(MVP)', battle.calculate_damage(a, d) == 900)

    print('== 5. 「低伤害秒杀」根因: 修复后敌方属性=配置表真实值 ==')
    # 过关斩将1层 (unit 101001, 配置 lev 20) 敌方配置直算血量
    enemies = [dict(r) for r in gd.table('unit_data')['hero'].values()
               if int(r.get('id') or 0) == 101001]
    expect_hp = hero_attrs({'base_id': enemies[0]['hero_base_id'],
                            'lev': enemies[0]['lev'], 'star': enemies[0]['star']})[11]

    # 案例 A: 新玩家 1 个 20 级武将 (秒杀场景) —— 旧收敛把敌方血量压到 719
    h = new_hero(1, 105010)
    h['lev'] = 20
    ours_units = [battle._make_unit(h, 1, 1000)]
    old_a = battle.scale_enemy_units(ours_units, len(enemies))
    foes = battle._normalise_foes(enemies, ours_units)
    print(f'  [A] 我方1人血量={ours_units[0]["hp_max"]}: 旧收敛敌方血量='
          f'{old_a["hp_each"]}, 修复后={foes[0]["hp_max"]}, 配置直算={expect_hp}')
    check('A 旧收敛血量远低于配置', old_a['hp_each'] < expect_hp // 3)
    check('A 修复后=配置直算', foes[0]['hp_max'] == expect_hp)
    check('A 修复后防御=配置值(非固定50)', foes[0]['def'] != 50)
    # 怒气技 235% 对比: 旧血量 1 刀秒, 新血量要打多刀
    skill_dmg = battle.calculate_damage(ours_units[0], foes[0], battle.ANGER_SKILL_RATE)
    print(f'  [A] 我方怒气技伤害={skill_dmg}: 旧血量{old_a["hp_each"]}一刀秒,'
          f' 新血量{foes[0]["hp_max"]}需{-(-foes[0]["hp_max"]//skill_dmg)}刀')
    check('A 修复后不再一刀秒', foes[0]['hp_max'] > skill_dmg)

    # 案例 B: 中期 6 人满编队 (收敛反而放大敌方) —— 证明旧逻辑与配置完全脱钩
    ours6 = []
    for i in range(6):
        h6 = new_hero(i + 1, 105010)
        h6['lev'] = 100
        ours6.append(battle._make_unit(h6, 1, 1000 + i))
    old_b = battle.scale_enemy_units(ours6, 6)
    our_total_hp = sum(u['hp_max'] for u in ours6)
    foes6 = battle._normalise_foes(enemies, ours6)
    print(f'  [B] 我方6人总血量={our_total_hp}: 旧收敛敌方血量={old_b["hp_each"]},'
          f' 修复后={foes6[0]["hp_max"]} (配置={expect_hp})')
    check('B 修复后=配置直算', foes6[0]['hp_max'] == expect_hp)

    # 端到端: 关卡战报里敌方 hp_max 必须与配置一致
    class S:
        role = {'rid': 1, 'name': 't'}
    rec = battle.run_battle(S(), [new_hero(1, 105010)], enemies, 3, 1010001,
                            force_win=True)
    wire_hp = rec['role_list'][1]['hero_list'][0]['hp_max']
    check('战报敌方hp_max=配置值', wire_hp == expect_hp, f'{wire_hp}=={expect_hp}')

    print()
    print(f'全部 {len(PASS)} 项验证通过')


main()
