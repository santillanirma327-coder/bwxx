"""Disposable real-client target audit: HTTP 9001, WS 55011.

Copy the supplied test role, preserve the live save, and deliver controlled
R14002 records through the real WebSocket/codec. control.json chooses a scene.
"""
import asyncio
import copy
import functools
import http.server
import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from save import store
from systems import battle

OUT = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'tests', 'output', 'CRITICAL-1')
os.makedirs(OUT, exist_ok=True)
role = copy.deepcopy(store.get_role('yxsytj'))
if not role:
    raise RuntimeError('Task account yxsytj was not found')
store.data = {'accounts': {'yxsytj': {'role': role}}, 'next_rid': role['rid'] + 1}
store.path = os.path.join(OUT, 'preview-saves.json')

import main
import web

SCENES = {
    'rear': [205020, 205070, 205080, 205010],
    'ranges': [205050, 105010, 105040, 104030],
    'healers': [105050, 205030, 305030, 405030],
    'priority': [105130, 405130, 405140, 305150],
    'special': [105140, 305140, 105160, 506010],
    'extra': [205140, 105110, 205060, 305040],
}


def scene_record(name, baseline=False):
    ids = SCENES[name]
    ours = [battle._make_unit({'id': i + 1, 'base_id': bid, 'pos': i + 1,
                              'stage': 4, 'hp': 8000, 'atk': 200,
                              'def': 0, 'speed': 200 - i}, 1, i + 1)
            for i, bid in enumerate(ids)]
    foes = [battle._make_unit({'id': 90001 + i, 'base_id': bid, 'pos': i + 1,
                              'hp': 8000, 'atk': 10, 'def': 0, 'speed': 50 - i},
                             2, 90001 + i)
            for i, bid in enumerate([201010, 205060, 105160, 101010, 305050, 401010])]
    # Distinct HP/HP%/anger/attack priorities expose incorrect selectors.
    for i, u in enumerate(ours):
        u['hp'] = u['hp_start'] = 3000 + 700 * i
    for i, u in enumerate(foes):
        u['hp'] = u['hp_start'] = 2500 + 300 * i
        u['hp_max'] = 12000 if i == 4 else 8000
        u['anger'] = u['anger_start'] = [3, 2, 3, 2, 0, 1][i]
        u['atk'] = 100 if i == 5 else 10
    original = battle._select_targets
    if baseline:
        def old_selector(attacker, candidates, skill_id):
            enemies = foes if attacker['group'] == 1 else ours
            alive = [u for u in enemies if u['hp'] > 0]
            return [min(alive, key=lambda u: (u['hp'], u['pos'], u['id']))], {'desc': '', 'heal': False}
        battle._select_targets = old_selector
    try:
        result, rounds, count = battle.simulate_battle(ours, foes, max_round=1, force_win=True)
    finally:
        battle._select_targets = original
    return {'type': 1, 'result': result, 'record_type': 0, 'start_time': int(time.time()),
            'round': count, 'max_round': 1, 'scene_id': 103,
            'role_list': [battle._role_proto(role, 1, ours, role['name'], 0),
                          battle._role_proto({}, 2, foes, 'Target audit', 1)],
            'round_list': battle._round_proto(rounds),
            'hero_stat': battle._hero_stats(ours + foes), 'ga_stat': [], 'is_skip': 0}


original_send = main.Session.send


async def capture_send(self, cmd, data):
    await original_send(self, cmd, data)
    if cmd == 14002:
        stamp = getattr(self, 'audit_token', 'manual')
        packet = main.proto.encode_packet('recv', cmd, data)
        path = os.path.join(OUT, stamp)
        with open(path + '-R14002.bin', 'wb') as f:
            f.write(packet)
        with open(path + '-R14002.json', 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        with open(os.path.join(OUT, 'ws-capture.jsonl'), 'a', encoding='utf-8') as f:
            json.dump({'token': stamp, 'direction': 'server-to-browser', 'cmd': cmd,
                       'byte_length': len(packet), 'time': time.time()}, f)
            f.write('\n')


main.Session.send = capture_send
heartbeat = main.systems.HANDLERS[10010]
consumed = set()


async def audit_heartbeat(session, data):
    await heartbeat(session, data)
    path = os.path.join(OUT, 'control.json')
    if not session.role or not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as f:
        command = json.load(f)
    if command['token'] in consumed:
        return
    consumed.add(command['token'])
    session.audit_token = command['token']
    record = scene_record(command['scene'], command.get('baseline', False))
    await session.send(14102, {'res': 1, 'msg': '', 'next_id': 206, 'pass_all': 0})
    await session.send(14002, record)


main.systems.HANDLERS[10010] = audit_heartbeat


def serve_http():
    web.Handler.game_port = 55011
    handler = functools.partial(web.Handler, directory=web.GAME_ROOT)
    with http.server.ThreadingHTTPServer(('127.0.0.1', 9001), handler) as server:
        server.serve_forever()


if __name__ == '__main__':
    threading.Thread(target=serve_http, daemon=True).start()
    sys.argv = [sys.argv[0], '--host', '127.0.0.1', '--port', '55011']
    main.main()
