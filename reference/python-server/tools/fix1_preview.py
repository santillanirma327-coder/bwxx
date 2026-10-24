"""Run the real game handlers against a copied, disposable save for UI verification."""
import copy
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from save import store

role = copy.deepcopy(store.get_role('yxsytj'))
if not role:
    raise RuntimeError('Missing task test account yxsytj')
role['name'] = 'FIX1-test'
for key in ('arena', 'rgman', 'dungeon', 'hangup'):
    role.pop(key, None)
store.data = {'accounts': {'fix1_visual': {'role': role}}, 'next_rid': role['rid'] + 1}
store.path = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'tests', 'output', 'FIX-1', 'preview-saves.json')

import main

from systems import arena, dungeon, pvp2

original_heartbeat = main.systems.HANDLERS[10010]
control_path = os.path.join(os.path.dirname(store.path), 'preview-control.json')
consumed = set()


async def preview_heartbeat(session, data):
    await original_heartbeat(session, data)
    if not session.role or not os.path.isfile(control_path):
        return
    with open(control_path, encoding='utf-8') as control:
        command = json.load(control)
    token = command['token']
    if token in consumed:
        return
    consumed.add(token)
    scenario = command['scenario']
    main.log.info('FIX1 preview trigger: %s', scenario)
    if scenario == 'arena-loss':
        await arena.arena_base_info(session, {})
        state = session.role['arena']
        foe = state['enemies'][0]
        foe['fc'] = 10**8
        state['cd_end'] = 0
        await arena.arena_challenge(session, {'order': foe['order'], 'id': foe['id']})
    elif scenario == 'dungeon':
        await dungeon.dungeon_fight(session, {'dungeon_id': 1020001})
    elif scenario == 'hard':
        await pvp2.rgman_fight(session, {'id': 1})
    else:
        raise ValueError('Unknown preview scenario')


main.systems.HANDLERS[10010] = preview_heartbeat

if __name__ == '__main__':
    main.main()
