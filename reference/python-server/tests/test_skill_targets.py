"""Independent expected target sets for real skill descriptions and wire replay."""
import copy
import os
import random
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from gamedata import gd
from proto.codec import Protocol
from systems import battle


def team(group=2):
    units = [battle._make_unit({'id': group * 100 + p, 'pos': p, 'base_id': 201010,
                               'hp': 10000, 'atk': 10, 'def': 0}, group, p)
             for p in range(1, 7)]
    for p, u in enumerate(units):
        u['hp'] = [1000, 4000, 3000, 2000, 5000, 6000][p]
        u['hp_max'] = 20000 if p == 4 else 10000
        u['anger'] = [3, 2, 3, 2, 0, 1][p]
        u['atk'] = [10, 20, 30, 40, 50, 60][p]
        u['sex'] = 2 if p in (1, 2, 4) else 1
    return units


class TargetTests(unittest.TestCase):
    def test_multi_target_is_one_client_frame_one_anger_transaction(self):
        actor = battle._make_unit({'id': 1, 'base_id': 205020, 'hp': 10000,
                                  'atk': 100, 'stage': 4, 'speed': 1000}, 1, 1)
        _, rounds, _ = battle.simulate_battle([actor], team(), max_round=1)
        plays = battle._round_proto(rounds)[0]['skill_action_list'][0]['skill_play_list']
        self.assertEqual({(p['order'], p['sub_order']) for p in plays}, {(0, 1)})
        self.assertEqual(len(plays), 3)
        self.assertEqual(len({(p['target_group'], p['target_id']) for p in plays}), 3)
        self.assertEqual({(p['self_group'], p['self_id'], p['skill_id']) for p in plays},
                         {(1, 1, 2050202)})
        effects = [eff for p in plays for eff in p['self_change_effs']]
        self.assertEqual(effects, [{'key': battle.EFF_ANGER_SET, 'val': 0}])
        self.assertEqual(actor['dec_anger_stat'], 4)
        self.assertEqual(actor['total_dmg'], sum(h['damage'] for h in rounds[0]['actions'][0]['hits']))

    def test_all_primary_descriptions_against_explicit_oracle(self):
        oracle = {
            '攻击敌方单体': [1], '攻击敌方前排': [1, 2, 3],
            '攻击敌方后排': [4, 5, 6], '攻击敌方后排单体': [4],
            '攻击敌方全体': [1, 2, 3, 4, 5, 6], '攻击敌方纵排': [1, 4],
            '攻击敌方两纵排（优先选择目标多的纵排）': [1, 2, 4, 5],
            '攻击敌方及其周边目标': [1, 2, 4],
            '攻击敌方生命最少的1名单位': [1], '攻击敌方生命最少的3名单位': [1, 4, 3],
            '攻击敌方生命百分比最少的1名单位': [1],
            '攻击敌方生命百分比最少的1名武将': [1],
            '攻击敌方生命百分比最少的2名单位': [1, 4],
            '攻击敌方生命百分比最少的3名单位': [1, 4, 5],
            '攻击敌方怒气最少的1名单位': [5], '攻击敌方怒气最少的2名单位': [5, 6],
            '攻击敌方攻击最高的2名单位': [6, 5],
            '攻击敌方单体女性武将': [3], '攻击敌方单体男性武将': [1],
            '攻击敌方全体未混乱的女性武将': [2, 3, 5],
            '攻击敌方全体男性武将': [1, 4, 6],
            '治疗己方生命最少的1名单位': [1], '治疗己方生命最少的3名单位': [1, 4, 3],
            '治疗己方全体': [1, 2, 3, 4, 5, 6],
        }
        for base in gd.table('hero_data')['heroBase'].values():
            for field in ('normal_skill', 'anger_skill'):
                sid = int(base[field])
                desc = gd.table('skill_data')['skillData'][str(sid)]['desc']
                clause = desc.split('，', 1)[0]
                with self.subTest(hero=base['name'], field=field, clause=clause):
                    targets, _ = battle._select_targets(team(1)[0], team(), sid)
                    positions = [u['pos'] for u in targets]
                    if '随机' in clause:
                        self.assertEqual(len(positions), 3)
                        self.assertEqual(len(set(positions)), 3)
                        self.assertTrue(set(positions) <= set(range(1, 7)))
                        if '攻击最高' in clause:
                            self.assertEqual(positions[0], 6)
                    else:
                        self.assertIn(clause, oracle)
                        self.assertEqual(positions, oracle[clause])

    def test_24_named_heroes_against_independent_expected_sets(self):
        expected = {
            2050202: [4, 5, 6], 2050702: [1], 2050802: [1, 2, 3],
            2050102: [1, 4], 2050502: [1, 4], 1050102: [1, 2, 3, 4, 5, 6],
            1050402: [4], 1050502: [1, 4, 3], 2050302: [1, 2, 3, 4, 5, 6],
            3050302: [1, 2, 3, 4, 5, 6], 4050302: [1, 2, 3, 4, 5, 6],
            1051302: [1, 4], 4051302: [1, 4, 3], 4051402: [5, 6],
            3051502: [6, 5], 1051402: [2, 3, 5], 3051402: [1, 4, 6],
            1051602: [1, 2, 4, 5], 2051402: [1, 2, 4, 5],
            1051102: [1, 2, 4], 2050602: [4], 3050402: [1],
        }
        actor = team(1)[0]
        for sid, positions in expected.items():
            with self.subTest(skill=sid):
                targets, _ = battle._select_targets(actor, team(), sid)
                self.assertEqual([u['pos'] for u in targets], positions)
        for sid in (1040302, 5060102):
            with self.subTest(skill=sid):
                random.seed(42)
                targets, _ = battle._select_targets(actor, team(), sid)
                self.assertEqual(len(targets), 3)
                self.assertEqual(len({u['id'] for u in targets}), 3)
                if sid == 5060102:
                    self.assertEqual(targets[0]['pos'], 6)

    def test_random_sampling_varies_and_never_repeats(self):
        outcomes = set()
        for seed in range(20):
            random.seed(seed)
            targets, _ = battle._select_targets(team(1)[0], team(), 1040302)
            outcomes.add(tuple(u['pos'] for u in targets))
            self.assertEqual(len({u['id'] for u in targets}), 3)
        self.assertGreater(len(outcomes), 1)

    def test_rows_dead_units_and_no_padding(self):
        foes = team()
        foes[4]['hp'] = 0
        targets, _ = battle._select_targets(team(1)[0], foes, 2050202)
        self.assertEqual([u['pos'] for u in targets], [4, 6])
        for u in foes[3:]:
            u['hp'] = 0
        targets, _ = battle._select_targets(team(1)[0], foes, 2050202)
        self.assertEqual([u['pos'] for u in targets], [1, 2, 3])
        sparse = [team()[1], team()[3], team()[4], team()[5]]
        targets, _ = battle._select_targets(team(1)[0], sparse, 1051602)
        self.assertEqual({u['pos'] for u in targets}, {2, 5, 4})

    def test_gender_fallback_and_confusion_filter(self):
        foes = team()
        for u in foes:
            u['sex'] = 1
        targets, _ = battle._select_targets(team(1)[0], foes, 1051402)
        self.assertEqual([u['pos'] for u in targets], [1, 4, 5])
        foes = team()
        foes[1]['buffs'] = [{'eff_type': 26}]
        targets, _ = battle._select_targets(team(1)[0], foes, 1051402)
        self.assertEqual([u['pos'] for u in targets], [3, 5])

    def test_100_heroes_200_skills_generate_valid_multitarget_wire(self):
        proto = Protocol()
        for bid, base in gd.table('hero_data')['heroBase'].items():
            for field in ('normal_skill', 'anger_skill'):
                with self.subTest(hero=base['name'], field=field):
                    sid = int(base[field])
                    actor = battle._make_unit({'id': 1, 'base_id': int(bid), 'hp': 10000,
                                              'atk': 10, 'def': 0, 'speed': 1000}, 1, 1)
                    actor['anger'] = 4 if field == 'anger_skill' else 0
                    ours, foes = [actor] + team(1)[1:], team()
                    _, rounds, _ = battle.simulate_battle(ours, foes, max_round=1)
                    action = rounds[0]['actions'][0]
                    self.assertEqual(action['skill_id'], sid)
                    self.assertTrue(action['hits'])
                    plays = battle._round_proto(rounds)[0]['skill_action_list'][0]['skill_play_list']
                    self.assertEqual({p['sub_order'] for p in plays}, {1})
                    self.assertTrue(all(p['self_change_effs'] == [] for p in plays[1:]))
                    self.assertTrue(all(h['target']['hp'] >= 0 for h in action['hits']))
                    record = battle.run_battle({}, [{'base_id': int(bid), 'stage': 4}] * 6,
                                               [{'base_id': 201010, 'pos': p} for p in range(1, 7)], 1, 1)
                    cmd, decoded = proto.decode_packet('recv', proto.encode_packet('recv', 14002, record))
                    self.assertEqual((cmd, decoded), (14002, record))


if __name__ == '__main__':
    unittest.main()
