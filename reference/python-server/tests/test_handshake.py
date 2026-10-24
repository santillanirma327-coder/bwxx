# 模拟客户端握手序列, 验证服务器登录/创角/进游戏/心跳链路
import asyncio
import json
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import websockets
from proto.codec import Protocol, PacketStream

proto = Protocol()


async def expect(stream, ws, cmd, timeout=5):
    """等到指定的响应包。"""
    async def _wait():
        while True:
            msg = await ws.recv()
            for rcmd, payload in stream.feed(msg):
                data = proto.decode_payload('recv', rcmd, payload)
                print(f'  <<< {proto.name_of(rcmd, "recv") or rcmd}: '
                      f'{json.dumps(data, ensure_ascii=False)[:200]}')
                if rcmd == cmd:
                    return data
    return await asyncio.wait_for(_wait(), timeout)


async def send(ws, cmd, data):
    print(f'  >>> {proto.name_of(cmd, "send") or cmd}: '
          f'{json.dumps(data, ensure_ascii=False)[:200]}')
    await ws.send(proto.encode_packet('send', cmd, data))


async def main():
    uri = 'ws://127.0.0.1:55010'
    import time
    account = f'testclient_{int(time.time())}'  # 每次全新账号, 避免存档干扰
    async with websockets.connect(uri) as ws:
        stream = PacketStream()

        print('1. 登录 S10000 (新账号, 应返回空 roles)')
        await send(ws, 10000, {
            'account': account, 'tstamp': 1790837217000, 'ticket': '', 'pf': 'release',
            'zoneid': 1, 'channel_reg': '73_0', 'dispense': '', 'device_id': 'test-dev-001',
            'device_type': 1, 'sign': '', 'cli_ver': '1.01.92',
        })
        r = await expect(stream, ws, 10000)
        assert r['code'] == 1 and r['roles'] == [], f'登录失败: {r}'

        print('2. 创角 S10004')
        role_name = '君主' + account[-6:]
        await send(ws, 10004, {
            'realm': 1, 'career': 1, 'sex': 1, 'name': role_name,
            'reg_pf': 'release', 'zone_id': 1, 'sdkuid': '',
        })
        r = await expect(stream, ws, 10004)
        assert r['code'] == 1 and r['id'] > 0, f'创角失败: {r}'
        rid = r['id']

        print('3. 进游戏 S10006')
        await send(ws, 10006, {'rid': rid, 'time': 1790837217, 'ticket': '', 'currentpf': 'release'})
        r = await expect(stream, ws, 10006)
        assert r['code'] == 1, f'进游戏失败: {r}'

        print('4. 心跳 S10010')
        await send(ws, 10010, {})
        r = await expect(stream, ws, 10010)
        assert r['now'] > 0

        print('5. 服务器时间 S10012')
        await send(ws, 10012, {})
        r = await expect(stream, ws, 10012)
        assert r['now'] > 0

    # 第二个连接: 同账号应看到已创建的角色
    async with websockets.connect(uri) as ws:
        stream = PacketStream()
        print('6. 二次登录同账号 (应返回已有角色)')
        await send(ws, 10000, {
            'account': account, 'tstamp': 1790837217000, 'ticket': '', 'pf': 'release',
            'zoneid': 1, 'channel_reg': '73_0', 'dispense': '', 'device_id': 'test-dev-001',
            'device_type': 1, 'sign': '', 'cli_ver': '1.01.92',
        })
        r = await expect(stream, ws, 10000)
        assert r['code'] == 1 and len(r['roles']) == 1 and r['roles'][0]['rid'] == rid, \
            f'存档读取失败: {r}'
        assert r['roles'][0]['name'] == role_name

    print()
    print('全部通过: 登录/创角/进游戏/心跳/存档 链路正常')


asyncio.run(main())
