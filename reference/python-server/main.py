# 霸王雄心 局域网私服 - 游戏服务器 (分发层)
# 用法: python main.py [--host 0.0.0.0] [--port 55010]
# 系统处理器在 systems/ 下, 未注册的协议由自动空响应器兜底。
import argparse
import asyncio
import json
import logging
import os

import websockets

import systems
from proto.codec import Protocol, PacketStream, ProtoError
from save import store

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UNK_LOG = os.path.join(BASE_DIR, 'data', 'unknown_msgs.jsonl')

logging.basicConfig(level=logging.INFO,
                    format='%(asctime)s [%(levelname)s] %(message)s')
log = logging.getLogger('bwxx')

proto = Protocol()
systems.load_all()
log.info('已注册协议处理器 %d 个', len(systems.HANDLERS))


def now_s():
    import time
    return int(time.time())


class Session:
    def __init__(self, ws):
        self.ws = ws
        self.stream = PacketStream()
        self.account = None
        self.role = None

    async def send(self, cmd, data):
        packet = proto.encode_packet('recv', cmd, data)
        await self.ws.send(packet)
        log.info('>>> %s %s', proto.name_of(cmd, 'recv') or cmd,
                 json.dumps(data, ensure_ascii=False)[:200])

    def save_role(self):
        store.save()

    async def handle(self, cmd, payload):
        name = proto.name_of(cmd, 'send') or str(cmd)
        try:
            data = proto.decode_payload('send', cmd, payload)
        except ProtoError as e:
            log.warning('<<< %s 解码失败: %s', name, e)
            return
        log.info('<<< %s %s', name, json.dumps(data, ensure_ascii=False)[:200])

        handler = systems.HANDLERS.get(cmd)
        if handler:
            await handler(self, data)
        else:
            answered = await self._auto_respond(cmd)
            with open(UNK_LOG, 'a', encoding='utf-8') as f:
                f.write(json.dumps({'t': now_s(), 'cmd': cmd, 'name': name,
                                    'account': self.account, 'data': data,
                                    'auto_answered': answered},
                                   ensure_ascii=False) + '\n')

    # ---- 自动空响应: 未实现的系统界面回空数据 (code/res=1, 其余零值) ----

    def _auto_response_cmd(self, cmd):
        for cand in (cmd, cmd + 1, cmd + 2):
            if cand in proto.recv:
                return cand
        return None

    def _zero_data(self, fields):
        out = {}
        for f in fields:
            t = f['type']
            if f['name'] in ('code', 'res'):
                out[f['name']] = 1
            elif t == 'string':
                out[f['name']] = ''
            elif t == 'byte':
                out[f['name']] = 0
            elif t == 'array':
                out[f['name']] = []
            else:
                out[f['name']] = 0
        return out

    async def _auto_respond(self, cmd):
        rcmd = self._auto_response_cmd(cmd)
        if rcmd is None:
            return False
        await self.send(rcmd, self._zero_data(proto.recv[rcmd]['fields']))
        log.info('    (自动空响应 R%s)', rcmd)
        return True


async def client_conn(ws):
    session = Session(ws)
    peer = ws.remote_address
    log.info('连接建立: %s', peer)
    try:
        async for message in ws:
            if isinstance(message, str):
                log.warning('收到文本帧(忽略): %s', message[:100])
                continue
            for cmd, payload in session.stream.feed(message):
                try:
                    await session.handle(cmd, payload)
                except Exception:
                    log.exception('处理协议 %s 出错', cmd)
    except websockets.ConnectionClosed:
        pass
    finally:
        if session.role:
            import online
            online.unregister(session.role['rid'], session)
        log.info('连接断开: %s (账号: %s)', peer, session.account)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', default='0.0.0.0')
    ap.add_argument('--port', type=int, default=55010)
    args = ap.parse_args()

    async def run():
        async with websockets.serve(client_conn, args.host, args.port):
            log.info('游戏服务器已启动: ws://%s:%s', args.host, args.port)
            await asyncio.Future()

    asyncio.run(run())


if __name__ == '__main__':
    main()
