"""Regression coverage for replay delivery, using real binary protocol encoding."""
import asyncio
import copy
import json
import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from proto.codec import Protocol
from gamedata import gd
from save import store
from systems import arena, dungeon, pvp2
from systems.hero import new_hero
from systems.hangup import challenge_stage


class Session:
    def __init__(self):
        self.role = {'rid': 42, 'name': 'playback-test', 'lev': 200, 'sex': 1,
                     'heroes': [new_hero(i + 1, 105010) for i in range(6)],
                     'embattle': {'1': {str(i + 1): i + 1 for i in range(6)}}}
        self.sent = []

    async def send(self, cmd, data):
        proto = Protocol()
        decoded_cmd, decoded = proto.decode_packet('recv', proto.encode_packet('recv', cmd, data))
        assert decoded_cmd == cmd and decoded == data
        self.sent.append((cmd, copy.deepcopy(decoded)))

    def save_role(self):
        pass


class PlaybackTests(unittest.TestCase):
    def assert_replay(self, session, kind):
        record = next(data for cmd, data in reversed(session.sent) if cmd == 14002)
        self.assertEqual(record['type'], kind)
        self.assertEqual(record['record_type'], 0)
        self.assertTrue(record['round_list'])
        identities = {(r['group'], h['id']) for r in record['role_list'] for h in r['hero_list']}
        for rnd in record['round_list']:
            actions = rnd['skill_action_list'] + rnd['buff_action_list']
            self.assertEqual(sorted(a['order'] for a in actions), list(range(1, len(actions) + 1)))
            for action in rnd['skill_action_list']:
                self.assertEqual({p['sub_order'] for p in action['skill_play_list']}, {1})
                for play in action['skill_play_list']:
                    self.assertGreater(play['skill_id'], 0)
                    self.assertIn((play['self_group'], play['self_id']), identities)
                    self.assertIn((play['target_group'], play['target_id']), identities)
        output = os.environ.get('FIX1_EVIDENCE_DIR')
        if output:
            os.makedirs(output, exist_ok=True)
            with open(os.path.join(output, f'type-{kind}-result-{record["result"]}.json'), 'w', encoding='utf-8') as f:
                json.dump(session.sent, f, ensure_ascii=False, indent=2)
        return record

    def test_main_and_dungeon_response_precedes_replay(self):
        for handler, data, response, kind in ((challenge_stage, {}, 14102, 1),
                                              (dungeon.dungeon_fight, {'dungeon_id': 1010001}, 11001, 3)):
            with self.subTest(kind=kind):
                session = Session()
                asyncio.run(handler(session, data))
                self.assert_replay(session, kind)
                cmds = [cmd for cmd, _ in session.sent]
                self.assertLess(cmds.index(response), cmds.index(14002))

    def test_arena_win_and_loss_both_deliver_replay_after_settlement(self):
        for win in (True, False):
            with self.subTest(win=win), patch.object(store, 'data', {'accounts': {}}):
                session = Session()
                asyncio.run(arena.arena_base_info(session, {}))
                state = session.role['arena']
                foe = state['enemies'][0]
                foe['fc'] = 1 if win else 10**8
                session.sent.clear()
                asyncio.run(arena.arena_challenge(session, {'order': foe['order'], 'id': foe['id']}))
                record = self.assert_replay(session, 7)
                self.assertEqual(record['result'], 1 if win else 2)
                settlement = next(data for cmd, data in session.sent if cmd == 14206)
                for reward in settlement['award']:
                    self.assertIn(str(reward['base_id']), gd.table('item_data')['get_data'])
                cmds = [cmd for cmd, _ in session.sent]
                self.assertLess(cmds.index(14206), cmds.index(14002))
                self.assertEqual(state['logs'][0]['result'], record['result'])
                self.assertEqual(state['free_count'], 4)

    def test_hard_stage_second_replay_waits_for_confirmation(self):
        session = Session()
        with patch.dict(pvp2._PENDING_HARD_FIGHT, {}, clear=True):
            asyncio.run(pvp2.rgman_fight(session, {'id': 1}))
            self.assert_replay(session, 32)
            self.assertEqual(sum(cmd == 14002 for cmd, _ in session.sent), 1)
            session.sent.clear()
            asyncio.run(pvp2.rgman_fight_step(session, {'id': 1, 'index': 1}))
            self.assertFalse(any(cmd == 14002 for cmd, _ in session.sent))
            asyncio.run(pvp2.rgman_fight_step(session, {'id': 1, 'index': 2}))
            self.assert_replay(session, 32)
            self.assertEqual(sum(cmd == 14002 for cmd, _ in session.sent), 1)
            session.sent.clear()
            asyncio.run(pvp2.rgman_fight_step(session, {'id': 1, 'index': 2}))
            self.assertFalse(any(cmd == 14002 for cmd, _ in session.sent))


if __name__ == '__main__':
    unittest.main(verbosity=2)
