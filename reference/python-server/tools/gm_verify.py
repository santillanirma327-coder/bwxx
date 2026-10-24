# GM 系统真机验证脚本 (GM-1 任务): 连真实服务器执行 GM 指令并记录结果
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tools\gm_verify.py
# 默认连 ws://192.168.1.7:55010, 账号 yxsytj (角色 朱提郡煜祺); 可用 argv 覆盖 uri
import asyncio
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import websockets
from proto.codec import Protocol, PacketStream

proto = Protocol()

URI = sys.argv[1] if len(sys.argv) > 1 else 'ws://192.168.1.7:55010'
ACCOUNT = 'yxsytj'
ROLE_NAME = '朱提郡煜祺'

# 待测指令: 全部为非破坏性 (只加资源/只读), 不改动等级/关卡/背包
GM_CASES = [
    ('当前服务器时间', '只读: 返回服务器时间'),
    ('获得非绑元宝 1000', '元宝 +1000'),
    ('获得非绑铜钱 100000', '铜钱 +10万'),
    ('获得武将经验 100000', '武将经验 +10万'),
    ('获得将魂 500', '将魂 +500'),
    ('获得物品 1000050 10', '进阶丹 x10 入包'),
    ('获得全部货币 100', '八种货币各 +100'),
    ('跳过引导', 'gm_data 里有但服务端未实现: 应回暂未实现'),
]


async def expect(stream, ws, cmd, timeout=8, quiet=()):
    """等到指定响应包; quiet 里的协议不打印。"""
    async def _wait():
        while True:
            msg = await ws.recv()
            for rcmd, payload in stream.feed(msg):
                data = proto.decode_payload('recv', rcmd, payload)
                if rcmd not in quiet:
                    print(f'  <<< {proto.name_of(rcmd, "recv") or rcmd}: '
                          f'{json.dumps(data, ensure_ascii=False)[:160]}')
                if rcmd == cmd:
                    return data
    return await asyncio.wait_for(_wait(), timeout)


async def send(ws, cmd, data):
    print(f'  >>> {proto.name_of(cmd, "send") or cmd}: '
          f'{json.dumps(data, ensure_ascii=False)[:160]}')
    await ws.send(proto.encode_packet('send', cmd, data))


async def enter_game(ws, stream):
    """登录 + 进游戏, 返回 rid。"""
    await send(ws, 10000, {
        'account': ACCOUNT, 'tstamp': int(time.time() * 1000), 'ticket': '',
        'pf': 'release', 'zoneid': 1, 'channel_reg': '73_0', 'dispense': '',
        'device_id': 'gm-verify-001', 'device_type': 1, 'sign': '',
        'cli_ver': '1.01.92',
    })
    r = await expect(stream, ws, 10000)
    assert r['code'] == 1, f'登录失败: {r}'
    role = next((x for x in r['roles'] if x.get('name') == ROLE_NAME), None)
    assert role, f'找不到角色 {ROLE_NAME}: {r["roles"]}'
    rid = role['rid']
    await send(ws, 10006, {'rid': rid, 'time': int(time.time()),
                           'ticket': '', 'currentpf': 'release'})
    r = await expect(stream, ws, 10006, quiet=(12011, 12001, 12002, 12003, 12010))
    assert r['code'] == 1, f'进游戏失败: {r}'
    return rid


async def main():
    results = []
    ws = await websockets.connect(URI)
    stream = PacketStream()

    print(f'== 1. 登录 + 进游戏 (账号 {ACCOUNT}) ==')
    rid = await enter_game(ws, stream)
    print(f'  角色 rid={rid} 已进入游戏')

    print('== 2. GM 指令搜索 S10100 (match_str=空, 全量) ==')
    await send(ws, 10100, {'match_str': ''})
    r = await expect(stream, ws, 10100, quiet=(10404,))
    n_all = len(r['cmds'])
    print(f'  指令总数: {n_all}')
    results.append(('S10100 全量搜索', f'{n_all} 条指令'))

    print('== 3. GM 指令搜索 S10100 (match_str=元宝) ==')
    await send(ws, 10100, {'match_str': '元宝'})
    r = await expect(stream, ws, 10100)
    names = [c['cmd'] for c in r['cmds']]
    print(f'  命中 {len(names)} 条: {names}')
    results.append(('S10100 搜索"元宝"', f'{len(names)} 条: {names}'))

    for i, (cmd, note) in enumerate(GM_CASES, 4):
        print(f'== {i}. S10110 执行: {cmd} ({note}) ==')
        for attempt in (1, 2):  # 被顶号(R12021/断线)则重连一次
            try:
                await send(ws, 10110, {'cmd': cmd})
                r = await expect(stream, ws, 10110, quiet=(10404, 12001))
                results.append((f'S10110 {cmd}', r.get('msg', '')))
                break
            except Exception as e:
                if attempt == 2:
                    raise
                print(f'  连接中断 ({type(e).__name__}), 重连...')
                ws = await websockets.connect(URI)
                stream = PacketStream()
                await enter_game(ws, stream)
    await ws.close()

    print()
    print('=' * 60)
    print('GM 验证结果汇总')
    print('=' * 60)
    for name, msg in results:
        print(f'  {name} -> {msg}')
    print()
    print('VERIFY_DONE')


asyncio.run(main())
