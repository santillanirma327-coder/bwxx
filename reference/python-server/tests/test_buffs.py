"""B9 buff unit, replay, binary protocol and websocket integration tests.

Run from server: python tests/test_buffs.py
Set B9_EVIDENCE_DIR to write a deterministic example record and combat log.
"""
import asyncio
import json
import os
import sys
import unittest
from collections import defaultdict
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gamedata import gd
from proto.codec import Protocol
from systems import battle
from systems.hero import new_hero


def make_unit(hid, group, hp=5000, atk=100, speed=100, pos=1):
    return battle._make_unit({'id': hid, 'base_id': 101010, 'hp_max': hp,
                              'atk': atk, 'def': 0, 'speed': speed,
                              'normal_skill': 1010101, 'anger_skill': 0,
                              'pos': pos}, group, hid, pos)


def config_id(eff_type):
    return next(int(key) for key, row in gd.table('skill_buff_data')['buffData'].items()
                if int(row['eff_type']) == eff_type)


def replay(test, record):
    """Consume the actual wire enums and shield-first damage semantics."""
    states = {(role['group'], hero['id']):
              {'hp': hero['hp'], 'max_hp': hero['hp_max'], 'shield': hero['hp_def'],
               'anger': hero['anger'], 'buffs': {}}
              for role in record['role_list'] for hero in role['hero_list']}
    dealt, healed = defaultdict(int), defaultdict(int)
    trace = []
    for rnd in record['round_list']:
        frames = [(a['order'], 'skill', a['skill_play_list']) for a in rnd['skill_action_list']]
        frames += [(a['order'], 'buff', a['buff_play_list']) for a in rnd['buff_action_list']]
        frames.sort()
        test.assertEqual([f[0] for f in frames], list(range(1, len(frames) + 1)))
        for order, kind, plays in frames:
            test.assertEqual([p['sub_order'] for p in plays], [1])
            for play in plays:
                target_key = (play['target_group'], play['target_id'])
                target = states[target_key]
                if kind == 'skill':
                    source_key = (play['self_group'], play['self_id'])
                    if play['skill_id']:
                        test.assertGreater(states[source_key]['hp'], 0)
                    for eff in play['self_change_effs']:
                        source = states[source_key]
                        if eff['key'] == 4:
                            source['anger'] = min(4, source['anger'] + eff['val'])
                        elif eff['key'] == 12:
                            source['anger'] = eff['val']
                        elif eff['key'] == 44:
                            source['shield'] = max(0, source['shield'] + eff['val'])
                else:
                    source_key = (play['caster_group'], play['caster_id'])
                    action_type = play['action_type']
                    if action_type == 1:
                        test.assertNotIn(play['auto_id'], target['buffs'])
                        target['buffs'][play['auto_id']] = play['buff_id']
                    elif action_type == 0:
                        test.assertEqual(target['buffs'].pop(play['auto_id']), play['buff_id'])
                    else:
                        test.assertEqual(action_type, 2)
                        test.assertIn(play['auto_id'], target['buffs'])
                for eff in play['target_change_effs']:
                    key, value = eff['key'], eff['val']
                    if key in (2, 27) and value < 0:
                        absorbed = min(-value, target['shield'])
                        target['shield'] -= absorbed
                        damage = min(-value - absorbed, target['hp'])
                        target['hp'] -= damage
                        dealt[source_key] += damage
                    elif key == 5:
                        heal = min(value, target['max_hp'] - target['hp'])
                        target['hp'] += heal
                        healed[target_key] += heal
                    elif key == 42:
                        target['shield'] = value
                    elif key == 4:
                        target['anger'] = min(4, target['anger'] + value)
                trace.append({'round': rnd['round'], 'order': order, 'kind': kind,
                              'action_type': play['action_type'], 'target': list(target_key),
                              'hp': target['hp'], 'shield': target['shield']})
    for stat in record['hero_stat']:
        key = (stat['group'], stat['id'])
        test.assertEqual(stat['is_die'], int(states[key]['hp'] <= 0))
        test.assertEqual(stat['total_dmg'], dealt[key])
        test.assertEqual(stat['total_heal'], healed[key])
    return states, trace


class BuffTests(unittest.TestCase):
    def setUp(self):
        self.seq = {'v': 0}
        self.caster = make_unit(1, 1, atk=1000)
        self.target = make_unit(2, 2)

    def add(self, target, eff_type, duration=3, buff_id=None, caster=None):
        return battle.add_buff(target, buff_id or config_id(eff_type), eff_type,
                               duration, caster or self.caster, self.seq)

    def test_unit_fields_and_validation(self):
        self.assertEqual(self.target['buffs'], [])
        for key in ('shield', 'stun_count_stat', 'palsy_count_stat', 'silence_count_stat'):
            self.assertEqual(self.target[key], 0)
        for bid, eff, duration in ((0, 2, 1), (1, 99, 1), (1, 2, 0), (1, 2, -1)):
            with self.assertRaises(ValueError):
                battle.add_buff(self.target, bid, eff, duration, self.caster, self.seq)
        self.assertEqual(self.seq['v'], 0)

    def test_dot_types_three_ticks_and_attack_snapshot(self):
        for eff_type in (battle.BUFF_POISON, battle.BUFF_BURN):
            with self.subTest(eff_type=eff_type):
                target = make_unit(2, 2)
                caster = make_unit(1, 1, atk=1000)
                buff = self.add(target, eff_type, caster=caster)
                caster['atk'] = 9000
                events = []
                for remaining in (2, 1, 0):
                    events += battle.tick_buffs(target)
                    self.assertEqual(buff['duration_left'], remaining)
                self.assertEqual(target['hp'], 4700)
                self.assertEqual(target['buffs'], [])
                self.assertEqual([e['damage'] for e in events if 'damage' in e], [100] * 3)
                self.assertEqual(events[0]['buff']['duration_left'], 2)
                self.assertEqual(events[-1]['action_type'], battle.BUFF_ACTION_REMOVE)

    def test_heal_caps_at_max_and_does_not_revive(self):
        self.target['hp'] -= 150
        self.add(self.target, battle.BUFF_HEAL)
        heals = [battle.tick_buffs(self.target)[0]['heal'] for _ in range(3)]
        self.assertEqual(heals, [100, 50, 0])
        self.assertEqual(self.target['total_heal'], 150)
        self.target['hp'] = 0
        self.add(self.target, battle.BUFF_HEAL)
        self.assertEqual(battle.tick_buffs(self.target), [])
        self.assertEqual(self.target['hp'], 0)

    def test_lethal_dot_prevents_later_heal_and_retains_terminal_round(self):
        self.target['hp'] = self.target['hp_start'] = 50
        self.add(self.target, battle.BUFF_POISON, 1)
        self.add(self.target, battle.BUFF_HEAL, 1)
        result, rounds, count = battle.simulate_battle([self.caster], [self.target])
        self.assertEqual((result, count), (1, 1))
        self.assertEqual(rounds[0]['actions'], [])
        self.assertEqual(self.target['hp'], 0)
        self.assertEqual(self.caster['total_dmg'], 50)
        proto = battle._round_proto(rounds)[0]
        self.assertEqual(proto['skill_action_list'], [])
        self.assertTrue(proto['buff_action_list'])

    def test_control_duration_one_and_three_rounds(self):
        for eff_type, stat in ((battle.BUFF_STUN, 'stun_count_stat'),
                               (battle.BUFF_PALSY, 'palsy_count_stat')):
            for duration in (1, 3):
                with self.subTest(eff_type=eff_type, duration=duration):
                    actor = make_unit(2, 2)
                    self.add(actor, eff_type, duration)
                    _, rounds, _ = battle.simulate_battle([make_unit(1, 1, atk=1)], [actor],
                                                         max_round=duration + 1)
                    for rnd in rounds[:duration]:
                        self.assertNotIn(2, [a['attacker']['id'] for a in rnd['actions']])
                    self.assertIn(2, [a['attacker']['id'] for a in rounds[-1]['actions']])
                    self.assertEqual(actor[stat], duration)
                    self.assertFalse(battle.is_controlled(actor))

    def test_duplicate_control_counts_once_per_round(self):
        self.add(self.target, battle.BUFF_STUN, 2, buff_id=111)
        self.add(self.target, battle.BUFF_STUN, 2, buff_id=112)
        self.add(self.target, battle.BUFF_PALSY, 1)
        battle.simulate_battle([make_unit(1, 1, atk=1)], [self.target], max_round=2)
        self.assertEqual((self.target['stun_count_stat'], self.target['palsy_count_stat']), (2, 1))

    def test_all_controlled_round_progresses_with_buff_only_frames(self):
        self.add(self.caster, battle.BUFF_STUN, 2)
        self.add(self.target, battle.BUFF_PALSY, 2)
        _, rounds, count = battle.simulate_battle([self.caster], [self.target], max_round=3)
        self.assertEqual(count, 3)
        self.assertEqual([r['actions'] for r in rounds[:2]], [[], []])
        self.assertTrue(rounds[-1]['actions'])
        self.assertEqual(self.caster['stun_count_stat'], 2)

    def test_silence_preserves_full_anger_until_expiry(self):
        actor = make_unit(2, 2, atk=1)
        actor['anger'] = actor['anger_start'] = battle.MAX_ANGER
        actor['anger_skill'] = 1010102
        self.add(actor, battle.BUFF_SILENCE, 3)
        self.assertEqual(battle.choose_skill_and_rate(actor), (1010101, 10000, False))
        _, rounds, _ = battle.simulate_battle([make_unit(1, 1, atk=1)], [actor], max_round=4)
        actor_actions = [next(a for a in r['actions'] if a['attacker'] is actor) for r in rounds]
        self.assertEqual([a['skill_id'] for a in actor_actions], [1010101] * 3 + [1010102])
        self.assertEqual(actor['silence_count_stat'], 3)
        self.assertEqual(actor['dec_anger_stat'], 4)
        self.assertEqual(battle._hero_stats([actor])[0]['silence_count'], 3)

    def test_shield_types_absorb_and_never_change_max_hp(self):
        for eff_type in battle.SHIELD_BUFFS:
            target = make_unit(2, 2)
            buff = self.add(target, eff_type, 2)
            self.assertEqual(buff['value'], 200)
            self.assertEqual(battle.apply_damage(target, 150), 0)
            self.assertEqual((target['shield'], buff['value']), (50, 50))
            self.assertEqual(battle.apply_damage(target, 500), 450)
            self.assertEqual((target['shield'], target['hp'], target['hp_max']), (0, 4550, 5000))
            self.assertEqual(battle.apply_damage(target, -10), 0)

    def test_multiple_shields_partial_expiry_keeps_other_shield(self):
        first = self.add(self.target, battle.BUFF_SHIELD_1, 1)
        second = self.add(self.target, battle.BUFF_SHIELD_2, 3)
        self.assertEqual(battle.apply_damage(self.target, 250), 0)
        self.assertEqual((first['value'], second['value'], self.target['shield']), (0, 150, 150))
        battle.tick_buffs(self.target)
        self.assertEqual(self.target['shield'], 150)
        self.assertEqual(self.target['buffs'], [second])
        battle.remove_buff(self.target, second)
        self.assertEqual(self.target['shield'], 0)

    def test_same_id_replacement_and_remove_identity(self):
        old = self.add(self.target, battle.BUFF_SHIELD_1, 3)
        battle.apply_damage(self.target, 50)
        new = self.add(self.target, battle.BUFF_SHIELD_1, 2)
        self.assertEqual(len(self.target['buffs']), 1)
        self.assertEqual(self.target['shield'], 200)
        self.assertNotEqual(old['auto_id'], new['auto_id'])
        self.assertIsNone(battle.remove_buff(self.target, dict(new)))
        self.assertIsNone(battle.remove_buff(self.target, old))
        self.assertEqual(self.target['shield'], 200)
        events = self.target['_pending_buff_actions']
        self.assertEqual([e['action_type'] for e in events], [1, 2, 1])
        self.assertEqual(events[1]['shield_removed'], 150)
        self.assertEqual(events[0]['buff']['value'], 200)

    def test_one_round_shield_protects_action_phase_then_expires(self):
        self.add(self.target, battle.BUFF_SHIELD_1, 1)
        _, rounds, _ = battle.simulate_battle([make_unit(1, 1, atk=50)], [self.target], max_round=2)
        first, second = [r['actions'][0] for r in rounds]
        self.assertEqual((first['damage'], first['shield_absorbed']), (0, 50))
        self.assertEqual((second['damage'], second['shield_absorbed']), (50, 0))
        wire = battle._round_proto(rounds)[0]
        expiry = next(a for a in wire['skill_action_list'] if a['skill_play_list'][0]['skill_id'] == 0)
        self.assertEqual(expiry['skill_play_list'][0]['self_change_effs'], [{'key': 44, 'val': -150}])

    def test_dot_consumes_shield_and_credits_caster_hp_damage(self):
        self.add(self.target, battle.BUFF_SHIELD_1, 3)
        self.add(self.target, battle.BUFF_POISON, 3)
        attacker = make_unit(1, 1, atk=1)
        _, rounds, _ = battle.simulate_battle([attacker], [self.target], max_round=3)
        ticks = [e for r in rounds for entry in r['buff_actions'] for e in entry['actions']
                 if e['action_type'] == battle.BUFF_ACTION_TICK]
        self.assertEqual([e['damage'] for e in ticks], [0, 1, 100])
        self.assertEqual([e['shield_absorbed'] for e in ticks], [100, 99, 0])
        self.assertEqual(attacker['total_dmg'], 103)

    def test_dead_caster_still_credits_dot(self):
        self.caster['hp'] = 0
        self.add(self.target, battle.BUFF_POISON, 1)
        survivor = make_unit(3, 1, atk=1, pos=2)
        battle.simulate_battle([self.caster, survivor], [self.target], max_round=1)
        self.assertEqual(self.caster['total_dmg'], 100)

    def test_full_wire_replay_with_refresh_shields_control_dot_and_heal(self):
        ours = [make_unit(1, 1, atk=80), make_unit(3, 1, atk=50, pos=2)]
        foes = [make_unit(2, 2, atk=60), make_unit(4, 2, atk=30, pos=2)]
        caster = ours[0]
        self.add(ours[0], battle.BUFF_SHIELD_1, 1, caster=caster)
        self.add(ours[0], battle.BUFF_SHIELD_2, 3, caster=caster)
        self.add(ours[0], battle.BUFF_SHIELD_1, 2, caster=caster)
        self.add(ours[0], battle.BUFF_HEAL, 4, caster=caster)
        self.add(foes[0], battle.BUFF_POISON, 3, caster=caster)
        self.add(foes[0], battle.BUFF_BURN, 2, caster=caster)
        self.add(foes[1], battle.BUFF_STUN, 1, caster=caster)
        self.add(ours[1], battle.BUFF_SILENCE, 2, caster=foes[0])
        result, rounds, count = battle.simulate_battle(ours, foes, max_round=5)
        record = {'type': 1, 'result': result, 'record_type': 0, 'start_time': 0,
                  'round': count, 'max_round': 50, 'scene_id': 103,
                  'role_list': [battle._role_proto({}, 1, ours, 'ours', 0),
                                battle._role_proto({}, 2, foes, 'foes', 1)],
                  'round_list': battle._round_proto(rounds),
                  'hero_stat': battle._hero_stats(ours + foes), 'ga_stat': [], 'is_skip': 0}
        proto = Protocol()
        decoded = proto.decode_packet('recv', proto.encode_packet('recv', 14002, record))[1]
        self.assertEqual(decoded, record)
        states, trace = replay(self, decoded)
        for unit in ours + foes:
            state = states[unit['group'], unit['id']]
            self.assertEqual((state['hp'], state['shield'], state['anger']),
                             (unit['hp'], unit['shield'], unit['anger']))
            self.assertEqual(state['buffs'], {})
        self.assertGreater(ours[0]['total_heal'], 0)
        evidence_dir = os.environ.get('B9_EVIDENCE_DIR')
        if evidence_dir:
            os.makedirs(evidence_dir, exist_ok=True)
            for name, data in (('battle-record.json', decoded), ('battle-log.json', trace)):
                with open(os.path.join(evidence_dir, name), 'w', encoding='utf-8') as output:
                    json.dump(data, output, ensure_ascii=False, indent=2)

    def test_run_battle_and_websocket_challenge_with_manual_buffs(self):
        import websockets
        from main import Session, proto
        original_simulate = battle.simulate_battle

        def simulate_with_buffs(ours, foes, **kwargs):
            sequence = {'v': 0}
            for target, eff_type in ((ours[0], battle.BUFF_SHIELD_1),
                                      (ours[0], battle.BUFF_HEAL),
                                      (foes[0], battle.BUFF_POISON),
                                      (foes[0], battle.BUFF_STUN)):
                battle.add_buff(target, config_id(eff_type), eff_type, 1, ours[0], sequence)
            return original_simulate(ours, foes, **kwargs)

        async def exercise():
            received = []

            async def connection(ws):
                session = Session(ws)
                session.role = {'rid': 42, 'name': 'buff-test', 'lev': 1,
                                'heroes': [new_hero(1, 101010)],
                                'embattle': {'1': {'1': 1}}}
                session.save_role = lambda: None
                async for packet in ws:
                    for cmd, payload in session.stream.feed(packet):
                        await session.handle(cmd, payload)

            async with websockets.serve(connection, '127.0.0.1', 0) as server:
                port = server.sockets[0].getsockname()[1]
                async with websockets.connect(f'ws://127.0.0.1:{port}') as ws:
                    await ws.send(proto.encode_packet('send', 14102, {}))
                    for _ in range(3):
                        received.append(proto.decode_packet('recv', await asyncio.wait_for(ws.recv(), 5)))
            self.assertEqual([cmd for cmd, _ in received], [14102, 14002, 14101])
            record = received[1][1]
            self.assertEqual(record['result'], 1)
            self.assertTrue(record['round_list'][0]['buff_action_list'])
            replay(self, record)

        with patch.object(battle, 'simulate_battle', side_effect=simulate_with_buffs):
            asyncio.run(exercise())


if __name__ == '__main__':
    unittest.main(verbosity=2)
