"""Battle simulation, binary protocol, replay and S14102 integration tests.

Run from server: python tests/test_battle.py
"""
import asyncio
import copy
import os
import sys
import unittest
from collections import defaultdict
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gamedata import gd
from proto.codec import Protocol
from systems import battle
from systems.embattle import get_embattle_heroes
from systems.hangup import challenge_stage, get_hangup
from systems.hero import hero_attrs, new_hero


class FakeSession:
    def __init__(self, role=None):
        self.role = role or {'rid': 42, 'name': 'battle-tester', 'lev': 1, 'sex': 1}
        self.sent = []
        self.saved = 0
        self.proto = Protocol()

    async def send(self, cmd, data):
        packet = self.proto.encode_packet('recv', cmd, data)
        decoded_cmd, decoded = self.proto.decode_packet('recv', packet)
        assert decoded_cmd == cmd and decoded == data
        self.sent.append((cmd, data))

    def save_role(self):
        self.saved += 1


def unit(hid, group, hp=100, atk=10, speed=100, pos=1):
    return {'id': hid, 'group': group, 'hp': hp, 'hp_max': hp,
            'atk': atk, 'def': 0, 'speed': speed, 'pos': pos,
            'normal_skill': 1010101, 'anger_skill': 0, 'anger': 2,
            'anger_start': 2, 'add_anger_stat': 0, 'dec_anger_stat': 0,
            'total_dmg': 0, 'total_heal': 0}


def replay_record(test, record):
    """Replay damage and anger effects and compare final statistics."""
    heroes = {(role['group'], h['id']): h for role in record['role_list']
              for h in role['hero_list']}
    hp = {key: h['hp'] for key, h in heroes.items()}
    anger = {key: h['anger'] for key, h in heroes.items()}
    damage = defaultdict(int)
    healing = defaultdict(int)
    added_anger = defaultdict(int)
    consumed_anger = defaultdict(int)
    initial_anger = dict(anger)
    test.assertEqual(record['round'], len(record['round_list']))
    test.assertLessEqual(record['round'], 50)
    for number, rnd in enumerate(record['round_list'], 1):
        test.assertEqual(rnd['round'], number)
        actions = rnd['skill_action_list']
        test.assertTrue(actions)
        test.assertEqual([a['order'] for a in actions], list(range(1, len(actions) + 1)))
        for action in actions:
            plays = action['skill_play_list']
            test.assertEqual({p['sub_order'] for p in plays}, {1})
            for index, play in enumerate(plays):
                test.assertEqual(play['action_type'], 1)
                test.assertEqual(play['self_type'], 1)
                if index:
                    test.assertEqual(play['self_change_effs'], [])
                source = (play['self_group'], play['self_id'])
                target = (play['target_group'], play['target_id'])
                test.assertIn(source, hp)
                test.assertIn(target, hp)
                test.assertGreater(hp[source], 0)
                test.assertGreater(hp[target], 0)
                effect = play['target_change_effs'][0]
                if effect['key'] == battle.EFF_HP:
                    test.assertEqual(source[0], target[0])
                    test.assertGreaterEqual(effect['val'], 0)
                    test.assertLessEqual(hp[target] + effect['val'], heroes[target]['hp_max'])
                    healing[source] += effect['val']
                else:
                    test.assertEqual(effect['key'], battle.EFF_DAMAGE)
                    test.assertNotEqual(source[0], target[0])
                    test.assertLess(effect['val'], 0)
                    test.assertLessEqual(-effect['val'], hp[target])
                    damage[source] -= effect['val']
                hp[target] += effect['val']
                for key, effects in ((source, play['self_change_effs']),
                                     (target, play['target_change_effs'][1:])):
                    for effect in effects:
                        old = anger[key]
                        if effect['key'] == battle.EFF_ANGER:
                            test.assertGreater(hp[key], 0)
                            anger[key] += effect['val']
                        else:
                            test.assertEqual(effect['key'], battle.EFF_ANGER_SET)
                            test.assertEqual(key, source)
                            test.assertEqual(old, battle.MAX_ANGER)
                            test.assertEqual(effect['val'], 0)
                            anger[key] = effect['val']
                        test.assertGreaterEqual(anger[key], 0)
                        test.assertLessEqual(anger[key], battle.MAX_ANGER)
                        added_anger[key] += max(0, anger[key] - old)
                        consumed_anger[key] += max(0, old - anger[key])
    test.assertEqual(len(record['hero_stat']), len(heroes))
    for stat in record['hero_stat']:
        key = (stat['group'], stat['id'])
        test.assertEqual(stat['total_dmg'], damage[key])
        test.assertEqual(stat['is_die'], int(hp[key] == 0))
        test.assertEqual(stat['total_heal'], healing[key])
        test.assertEqual(stat['add_anger'], added_anger[key])
        test.assertEqual(stat['dec_anger'], consumed_anger[key])
        test.assertEqual(anger[key], initial_anger[key] + stat['add_anger'] - stat['dec_anger'])
    return hp


class BattleTests(unittest.TestCase):
    def test_anger_system(self):
        for stage, lev, expected in ((None, 100, 2), (0, 100, 2), (3, 100, 2),
                                     (4, 1, 4), (5, 100, 4), ('4', 80, 4)):
            with self.subTest(stage=stage, lev=lev):
                hero = {'id': 1, 'base_id': 101010, 'lev': lev, 'stage': stage}
                generated = battle._make_unit(hero, 1, 1)
                self.assertEqual(generated['anger'], expected)
                self.assertEqual(generated['anger_start'], expected)
                self.assertEqual(generated['add_anger_stat'], 0)
                self.assertEqual(generated['dec_anger_stat'], 0)
        generated = battle._make_unit({'base_id': 101010}, 1, 1)
        base = gd.table('hero_data')['heroBase']['101010']
        self.assertEqual(generated['anger_skill'], int(base['anger_skill']))
        self.assertGreater(generated['anger_skill'], 0)
        self.assertEqual(battle.update_anger(generated, 2), 2)
        self.assertEqual(generated['anger'], 4)

    def test_anger_clamping_and_actual_statistics(self):
        actor = unit(1, 1)
        for delta, change, value in ((1, 1, 3), (2, 1, 4), (2, 0, 4),
                                     (-1, -1, 3), (-10, -3, 0), (-2, 0, 0)):
            self.assertEqual(battle.update_anger(actor, delta), change)
            self.assertEqual(actor['anger'], value)
        self.assertEqual((actor['add_anger_stat'], actor['dec_anger_stat']), (2, 4))

    def test_anger_skill_selection_and_missing_skill_fallback(self):
        actor = unit(1, 1)
        actor['anger_skill'] = 1010102
        self.assertEqual(battle.choose_skill_and_rate(actor), (1010101, 10000, False))
        battle.update_anger(actor, 2)
        self.assertEqual(battle.choose_skill_and_rate(actor), (1010102, 23500, True))
        for skill in (0, -1):
            actor['anger_skill'] = skill
            self.assertEqual(battle.choose_skill_and_rate(actor), (1010101, 10000, False))
        generated = battle._make_unit({'base_id': 101010, 'anger_skill': 0, 'stage': 4}, 1, 1)
        self.assertEqual(battle.choose_skill_and_rate(generated)[1:], (10000, False))
        missing = battle._make_unit({'base_id': 0, 'stage': 4}, 1, 1)
        self.assertEqual(missing['anger_skill'], 0)
        self.assertFalse(battle.choose_skill_and_rate(missing)[2])

    def test_anger_damage_multiplier(self):
        actor, target = unit(1, 1, atk=1000), unit(2, 2)
        self.assertEqual(battle.calculate_damage(actor, target), 1000)
        self.assertEqual(battle.calculate_damage(actor, target, battle.ANGER_SKILL_RATE), 2350)
        target['def'] = 100
        self.assertEqual(battle.calculate_damage(actor, target, battle.ANGER_SKILL_RATE), 2115)
        target['def'] = 100000
        self.assertEqual(battle.calculate_damage(actor, target, battle.ANGER_SKILL_RATE), 587)

    def test_anger_action_sequence_and_same_round_retaliation(self):
        ours, foes = [unit(1, 1, hp=10000, atk=100)], [unit(2, 2, hp=10000, atk=100)]
        for actor in ours + foes:
            actor['anger_skill'] = 1010102
        _, rounds, count = battle.simulate_battle(ours, foes, max_round=3)
        self.assertEqual(count, 3)
        actions = [a for rnd in rounds for a in rnd['actions']]
        # 修正：被攻击者不回怒气
        # 回合1: 我方普攻(2+2=4) 敌方普攻(2+2=4)
        # 回合2: 我方大招(4-4=0) 敌方大招(4-4=0)
        # 回合3: 我方普攻(0+2=2) 敌方普攻(0+2=2)
        self.assertEqual([a['skill_id'] for a in actions],
                         [1010101, 1010101, 1010102, 1010102, 1010101, 1010101])
        self.assertEqual([a['damage'] for a in actions], [100, 100, 235, 235, 100, 100])
        self.assertEqual(actions[0]['self_anger_changes'], [{'key': 4, 'val': 2}])
        self.assertEqual(actions[0]['target_anger_changes'], [])  # 被攻击者不回怒气
        self.assertEqual(actions[2]['self_anger_changes'], [{'key': 12, 'val': 0}])
        self.assertEqual(actions[2]['target_anger_changes'], [])
        self.assertEqual((ours[0]['anger'], ours[0]['add_anger_stat'], ours[0]['dec_anger_stat']),
                         (2, 4, 4))
        self.assertEqual((foes[0]['anger'], foes[0]['add_anger_stat'], foes[0]['dec_anger_stat']),
                         (2, 4, 4))

    def test_full_anger_fallback_does_not_emit_or_count_overflow(self):
        ours, foes = [unit(1, 1)], [unit(2, 2)]
        for actor in ours + foes:
            actor['anger'] = 4
        _, rounds, _ = battle.simulate_battle(ours, foes, max_round=1)
        for action in rounds[0]['actions']:
            self.assertEqual(action['skill_id'], 1010101)
            self.assertEqual(action['self_anger_changes'], [])
            self.assertEqual(action['target_anger_changes'], [])
        self.assertEqual([a['add_anger_stat'] for a in ours + foes], [0, 0])

    def test_lethal_anger_skill_consumes_anger_without_victim_gain(self):
        actor, target = unit(1, 1, atk=100), unit(2, 2, hp=150)
        actor.update(anger=4, anger_skill=1010102)
        result, rounds, count = battle.simulate_battle([actor], [target])
        action, = rounds[0]['actions']
        self.assertEqual((result, count, action['damage']), (1, 1, 150))
        self.assertEqual(action['self_anger_changes'], [{'key': 12, 'val': 0}])
        self.assertEqual(action['target_anger_changes'], [])
        self.assertEqual((actor['anger'], actor['add_anger_stat'], actor['dec_anger_stat']), (0, 0, 4))
        self.assertEqual((target['anger'], target['add_anger_stat']), (2, 0))

    def test_initial_anger_and_anger_effects_binary_replay(self):
        for stage, initial in ((3, 2), (4, 4)):
            with self.subTest(stage=stage):
                hero = {'id': 1, 'base_id': 101010, 'stage': stage,
                        'hp': 10000, 'atk': 100, 'def': 0}
                record = battle.run_battle(FakeSession(), [hero],
                                           [{'id': 2, 'base_id': 201010, 'stage': 4}], 1, 1)
                proto = Protocol()
                cmd, decoded = proto.decode_packet('recv', proto.encode_packet('recv', 14002, record))
                self.assertEqual((cmd, decoded), (14002, record))
                self.assertEqual(decoded['role_list'][0]['hero_list'][0]['anger'], initial)
                self.assertEqual(decoded['role_list'][1]['hero_list'][0]['anger'], 4)
                first = decoded['round_list'][0]['skill_action_list'][0]['skill_play_list'][0]
                base = gd.table('hero_data')['heroBase']['101010']
                skill_key = 'anger_skill' if stage == 4 else 'normal_skill'
                self.assertEqual(first['skill_id'], int(base[skill_key]))
                replay_record(self, decoded)
                self.assertTrue(any(stat['dec_anger'] > 0 for stat in decoded['hero_stat']))

    def test_damage_formula_and_minimum(self):
        self.assertEqual(battle.calculate_damage({'atk': 1000}, {'def': 100}), 900)
        self.assertEqual(battle.calculate_damage({'atk': 1000}, {'def': 750}), 250)
        self.assertEqual(battle.calculate_damage({'atk': 1000}, {'def': 100000}), 250)
        self.assertEqual(battle.calculate_damage({'atk': 1000}, {'def': -10}), 1000)
        self.assertEqual(battle.calculate_damage({'atk': 0}, {'def': 100}), 1)

    def test_speed_order_and_lowest_hp_target(self):
        ours = [unit(1, 1, speed=50), unit(2, 1, speed=150, pos=2)]
        foes = [unit(3, 2, hp=200, speed=100), unit(4, 2, hp=100, speed=100, pos=2)]
        _, rounds, _ = battle.simulate_battle(ours, foes, max_round=1)
        actions = rounds[0]['actions']
        self.assertEqual([a['attacker']['id'] for a in actions], [2, 3, 4, 1])
        self.assertEqual(actions[0]['target']['id'], 4)

    def test_dead_actor_skipped_and_orders_remain_contiguous(self):
        ours = [unit(1, 1, hp=100, atk=100, speed=150)]
        foes = [unit(2, 2, hp=1, speed=125), unit(3, 2, hp=200, speed=100, pos=2)]
        _, rounds, _ = battle.simulate_battle(ours, foes, max_round=1)
        self.assertEqual([a['attacker']['id'] for a in rounds[0]['actions']], [1, 3])
        self.assertEqual([a['order'] for a in rounds[0]['actions']], [1, 2])
        self.assertEqual(ours[0]['total_dmg'], 1)

    def test_victory_rounds_have_no_extra_empty_round(self):
        result, rounds, count = battle.simulate_battle([unit(1, 1, atk=100)], [unit(2, 2)])
        self.assertEqual((result, count), (1, 1))
        self.assertEqual(len(rounds[0]['actions']), 1)

    def test_last_round_victory_and_timeout(self):
        result, _, count = battle.simulate_battle([unit(1, 1, hp=1000, atk=1)],
                                                  [unit(2, 2, hp=50, atk=1)])
        self.assertEqual((result, count), (1, 50))
        result, rounds, count = battle.simulate_battle([unit(1, 1, hp=1000, atk=1)],
                                                       [unit(2, 2, hp=1000, atk=1)])
        self.assertEqual((result, count, len(rounds)), (2, 50, 50))

    def test_defeat_force_win_and_empty_teams(self):
        for forced, expected in ((False, 2), (True, 1)):
            result, _, _ = battle.simulate_battle([unit(1, 1, hp=1)],
                                                  [unit(2, 2, atk=100, speed=200)],
                                                  force_win=forced)
            self.assertEqual(result, expected)
        self.assertEqual(battle.simulate_battle([], [unit(2, 2)])[0:3:2], (2, 0))
        self.assertEqual(battle.simulate_battle([unit(1, 1)], [])[0:3:2], (1, 0))
        self.assertEqual(battle.simulate_battle([], [])[0], 2)
        self.assertEqual(battle.simulate_battle([], [], force_win=True)[0], 1)

    def test_scaling_one_vs_six(self):
        scale = battle.scale_enemy_units([{'hp_max': 1600, 'atk': 240}], 6)
        self.assertEqual(scale, {'count': 2, 'hp_each': 186, 'atk_each': 12, 'def_each': 50})
        self.assertEqual(battle.scale_enemy_units([{'hp_max': 1600, 'atk': 240}] * 6, 20)['count'], 6)
        self.assertEqual(battle.scale_enemy_units([])['hp_each'], 1)

    def test_real_unit_generation_and_local_growth(self):
        hero = new_hero(1, 101010)
        hero['lev'] = 20
        hero['pos'] = 5
        attrs = hero_attrs(hero)
        record = battle.run_battle(FakeSession(), [hero], battle.enemy_units_from_stage(1), 3, 1)
        ours, foes = record['role_list']
        self.assertEqual(ours['hero_list'][0]['hp_max'], attrs[11])
        self.assertEqual(ours['hero_list'][0]['pos'], 5)
        self.assertEqual(foes['hero_list'][0]['base_id'], 403010)
        self.assertEqual(foes['hero_list'][0]['pos'], 2)
        self.assertEqual(record['result'], 1)
        replay_record(self, record)

    def test_binary_roundtrip_initial_hp_and_source_immutability(self):
        # 我方 100 级 vs 过关斩将1层的 20 级敌人 (unit_data.hero 真实数值):
        # 双方都用配置表属性, 我方能真实全歼敌方
        ours = []
        for i, bid in enumerate((101010, 201010, 301010), 1):
            h = new_hero(i, bid)
            h['lev'] = 100
            ours.append(h)
        foes = [dict(r) for r in gd.table('unit_data')['hero'].values()
                if int(r.get('id') or 0) == 101001][:3]
        original = copy.deepcopy((ours, foes))
        record = battle.run_battle(FakeSession(), ours, foes, 3, 1)
        proto = Protocol()
        cmd, decoded = proto.decode_packet('recv', proto.encode_packet('recv', 14002, record))
        self.assertEqual((cmd, decoded), (14002, record))
        self.assertEqual((ours, foes), original)
        for role in record['role_list']:
            for h in role['hero_list']:
                self.assertEqual(h['hp'], h['hp_max'])
        hp = replay_record(self, decoded)
        self.assertTrue(all(value == 0 for key, value in hp.items() if key[0] == 2))

    def test_duplicate_positions_and_ids_are_normalised(self):
        ours = [{**new_hero(1, 101010), 'pos': 255}] * 7
        foes = [{'id': 1, 'hero_base_id': 105010, 'pos': 255}] * 7
        record = battle.run_battle(FakeSession(), ours, foes, 3, 1)
        all_ids = []
        for role in record['role_list']:
            positions = [h['pos'] for h in role['hero_list']]
            self.assertEqual(len(positions), 6)
            self.assertEqual(set(positions), set(range(1, 7)))
            all_ids.extend(h['id'] for h in role['hero_list'])
        self.assertEqual(len(set(all_ids)), 12)
        replay_record(self, record)

    def test_unit_id_input_and_optional_stage_lookup(self):
        record = battle.run_battle(FakeSession(), [new_hero(1, 101010)],
                                   [dict(gd.table('unit_data')['unit']['10001'])], 3, 1)
        self.assertEqual(record['role_list'][1]['hero_list'][0]['base_id'], 105010)
        record = battle.run_battle(FakeSession(), [new_hero(1, 101010)], None, 1, 1)
        self.assertEqual(record['role_list'][1]['hero_list'][0]['base_id'], 403010)

    def test_speed_defaults_and_attr33(self):
        self.assertEqual(battle._make_unit(new_hero(1, 101010), 1, 1)['speed'], 100)
        base = {'attr': {'11': '1600', '13': '240', '29': '80', '33': '250'}, 'normal_skill': 1010101}
        with patch.object(battle, '_base', return_value=base):
            self.assertEqual(battle._make_unit(new_hero(1, 101010), 1, 1)['speed'], 250)

    def test_formation_matches_saved_positions_and_does_not_edit_hero(self):
        s = FakeSession({'rid': 1, 'heroes': [new_hero(1, 101010), new_hero(2, 201010)],
                         'embattle': {'1': {'2': 2, '5': 1, '6': 999}}})
        self.assertEqual([(h['id'], h['pos']) for h in get_embattle_heroes(s)], [(2, 2), (1, 5)])
        self.assertNotIn('pos', s.role['heroes'][0])

    def test_challenge_sends_battle_and_keeps_original_rewards(self):
        s = FakeSession({'rid': 42, 'name': 't', 'lev': 1, 'heroes': [new_hero(7, 101010)],
                         'embattle': {'1': {'5': 7}}})
        original = copy.deepcopy(s.role['heroes'])
        asyncio.run(challenge_stage(s, {}))
        self.assertEqual([cmd for cmd, _ in s.sent], [14102, 14002, 14101])
        record = s.sent[1][1]
        self.assertEqual((record['type'], record['scene_id'], record['result']), (1, 103, 1))
        self.assertEqual(record['role_list'][0]['hero_list'][0]['pos'], 5)
        self.assertEqual(s.role['hangup']['cur_id'], 2)
        self.assertEqual((s.role['lev'], s.role['exp'], s.role['coin']), (2, 90, 2200))
        self.assertEqual(s.role['heroes'], original)
        replay_record(self, record)

    def test_validation_failure_sends_no_battle_or_rewards(self):
        s = FakeSession()
        get_hangup(s.role)['cur_id'] = 80
        asyncio.run(challenge_stage(s, {}))
        self.assertEqual([cmd for cmd, _ in s.sent], [14102])
        self.assertEqual(s.sent[0][1]['res'], 2)
        self.assertEqual(s.role['hangup']['cur_id'], 80)
        self.assertNotIn('coin', s.role)

    def test_missing_enemies_rejected_before_rewards(self):
        s = FakeSession()
        with patch.object(battle, 'enemy_units_from_stage', return_value=[]):
            asyncio.run(challenge_stage(s, {}))
        self.assertEqual([cmd for cmd, _ in s.sent], [14102])
        self.assertEqual(s.sent[0][1]['res'], 2)
        self.assertEqual(s.role['hangup']['cur_id'], 1)
        self.assertNotIn('coin', s.role)

    def test_all_main_stages_have_playable_models_and_skills(self):
        bases = gd.table('hero_data')['heroBase']
        skills = gd.table('skill_data')['skillData']
        proto = Protocol()
        session = FakeSession()
        for sid in gd.table('main_guard_data')['stageData']:
            enemies = battle.enemy_units_from_stage(int(sid))
            self.assertTrue(enemies, sid)
            for enemy in enemies:
                base = bases[str(enemy['base_id'])]
                self.assertIn(str(base['normal_skill']), skills)
            # 敌方数值修复后与配置一致, 1 级单武将不再稳赢高阶段关卡;
            # 与生产线 hangup 一致传 force_win=True, 这里验证的是可编码性与回放一致性
            record = battle.run_battle(session, [new_hero(1, 101010)], enemies, 1,
                                       int(sid), force_win=True)
            self.assertEqual(record['result'], 1, sid)
            self.assertLessEqual(len(record['role_list'][1]['hero_list']), 2)
            self.assertEqual(proto.decode_packet('recv', proto.encode_packet('recv', 14002, record))[1], record)
            replay_record(self, record)

    def test_real_session_websocket_dispatch_and_transmission(self):
        import websockets
        from main import Session, proto

        async def exercise():
            received = []

            async def connection(ws):
                s = Session(ws)
                s.role = {'rid': 42, 'name': 'socket-test', 'lev': 1,
                          'heroes': [new_hero(1, 101010)],
                          'embattle': {'1': {'1': 1}}}
                # The test role is isolated from the production save store.
                s.save_role = lambda: None
                async for packet in ws:
                    for cmd, payload in s.stream.feed(packet):
                        await s.handle(cmd, payload)

            async with websockets.serve(connection, '127.0.0.1', 0) as server:
                port = server.sockets[0].getsockname()[1]
                async with websockets.connect(f'ws://127.0.0.1:{port}') as ws:
                    await ws.send(proto.encode_packet('send', 14102, {}))
                    for _ in range(3):
                        received.append(proto.decode_packet('recv', await asyncio.wait_for(ws.recv(), 5)))
            self.assertEqual([cmd for cmd, _ in received], [14102, 14002, 14101])
            self.assertEqual(received[0][1]['next_id'], 2)
            self.assertEqual(received[1][1]['result'], 1)
            replay_record(self, received[1][1])

        asyncio.run(exercise())


if __name__ == '__main__':
    unittest.main(verbosity=2)
