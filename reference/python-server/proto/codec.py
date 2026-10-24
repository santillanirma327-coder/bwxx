# 霸王雄心 协议编解码库
# 协议格式: uint32 包长(含命令号 2 字节) + uint16 命令号 + 负载, 全部小端序
# 字段类型定义来自客户端 GProtoSendMsg / GProtoRecvMsg, 编码规则对应 StreamParse
import json
import struct
import os

_SPEC_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'protocol.json')

T_BYTE, T_STRING = 'byte', 'string'
T_I8, T_UI8 = 'int8', 'uint8'
T_I16, T_UI16 = 'int16', 'uint16'
T_I32, T_UI32 = 'int32', 'uint32'
T_I64, T_ARRAY = 'int64', 'array'

_INT_FMT = {
    T_I8: ('<b', 1), T_UI8: ('<B', 1),
    T_I16: ('<h', 2), T_UI16: ('<H', 2),
    T_I32: ('<i', 4), T_UI32: ('<I', 4),
}


class ProtoError(Exception):
    pass


class Protocol:
    """加载 protocol.json, 提供消息编解码。"""

    def __init__(self, spec_path=_SPEC_PATH):
        with open(spec_path, encoding='utf-8') as f:
            spec = json.load(f)
        self.send = {int(k): v for k, v in spec['send'].items()}
        self.recv = {int(k): v for k, v in spec['recv'].items()}
        self._names = {}
        for tbl in (self.send, self.recv):
            for cmd, m in tbl.items():
                if m['name']:
                    self._names.setdefault(cmd, m['name'])

    def name_of(self, cmd, direction=None):
        if direction:
            tbl = getattr(self, direction)
            if cmd in tbl and tbl[cmd]['name']:
                return tbl[cmd]['name']
        return self._names.get(cmd, '')

    # ---- 编码 ----

    def encode_fields(self, fields, data, buf, direction):
        for f in fields:
            name, ftype = f['name'], f['type']
            if name not in data or data[name] is None:
                raise ProtoError(f'缺少字段: {name}')
            val = data[name]
            if ftype == T_BYTE:
                # 客户端 byte 非对称: encode 只写 1 字节, decode 读 int32 长度+字节块
                # 服务端视角: 发(recv 方向)写长度前缀; 收(send 方向)读 1 字节
                if direction == 'recv':
                    raw = bytes(val)
                    buf += struct.pack('<i', len(raw))
                    buf += raw
                else:
                    buf += struct.pack('<b', int(val) if not isinstance(val, (bytes, bytearray)) else (val[0] if len(val) else 0))
            elif ftype in _INT_FMT:
                fmt, size = _INT_FMT[ftype]
                bits = size * 8
                val = int(val) & ((1 << bits) - 1)  # 与 JS 一致截断溢出位
                if fmt[1] in 'bih' and val >= (1 << (bits - 1)):
                    val -= 1 << bits
                buf += struct.pack(fmt, val)
            elif ftype == T_I64:
                low = val & 0xFFFFFFFF
                high = (val >> 32) & 0xFFFFFFFF
                if high & 0x80000000:
                    high -= 0x100000000
                buf += struct.pack('<I', low)
                buf += struct.pack('<i', high)
            elif ftype == T_STRING:
                raw = val.encode('utf-8')
                buf += struct.pack('<H', len(raw))
                buf += raw
            elif ftype == T_ARRAY:
                if not isinstance(val, (list, tuple)):
                    raise ProtoError(f'字段 {name} 需要数组')
                buf += struct.pack('<h', len(val))
                for item in val:
                    buf = self.encode_fields(f['fields'], item, buf, direction)
            else:
                raise ProtoError(f'未知类型: {ftype}')
        return buf

    def encode_payload(self, direction, cmd, data):
        """direction: 'send' (客户端->服务器) 或 'recv' (服务器->客户端)。"""
        tbl = getattr(self, direction)
        if cmd not in tbl:
            raise ProtoError(f'{direction} 表中没有协议 {cmd}')
        return self.encode_fields(tbl[cmd]['fields'], data, b'', direction)

    def encode_packet(self, direction, cmd, data):
        payload = self.encode_payload(direction, cmd, data or {})
        return struct.pack('<I', len(payload) + 2) + struct.pack('<H', cmd) + payload

    # ---- 解码 ----

    def decode_fields(self, fields, buf, pos, direction):
        out = {}
        for f in fields:
            if pos >= len(buf):
                raise ProtoError(f'负载长度不足, 字段: {f["name"]}')
            name, ftype = f['name'], f['type']
            if ftype == T_BYTE:
                if direction == 'send':
                    # 客户端 encode byte 只写 1 字节
                    (val,) = struct.unpack_from('<b', buf, pos)
                    pos += 1
                else:
                    (ln,) = struct.unpack_from('<i', buf, pos)
                    pos += 4
                    val = buf[pos:pos + ln] if ln > 0 else None
                    pos += max(ln, 0)
            elif ftype in _INT_FMT:
                fmt, size = _INT_FMT[ftype]
                (val,) = struct.unpack_from(fmt, buf, pos)
                pos += size
            elif ftype == T_I64:
                (low,) = struct.unpack_from('<I', buf, pos)
                (high,) = struct.unpack_from('<i', buf, pos + 4)
                pos += 8
                val = (high << 32) | low
            elif ftype == T_STRING:
                (ln,) = struct.unpack_from('<H', buf, pos)
                pos += 2
                val = buf[pos:pos + ln].decode('utf-8')
                pos += ln
            elif ftype == T_ARRAY:
                (count,) = struct.unpack_from('<h', buf, pos)
                pos += 2
                val = []
                for _ in range(max(count, 0)):
                    item, pos = self.decode_fields(f['fields'], buf, pos, direction)
                    val.append(item)
            else:
                raise ProtoError(f'未知类型: {ftype}')
            out[name] = val
        return out, pos

    def decode_payload(self, direction, cmd, payload):
        tbl = getattr(self, direction)
        if cmd not in tbl:
            raise ProtoError(f'{direction} 表中没有协议 {cmd}')
        fields = tbl[cmd]['fields']
        if not fields:
            return {}
        data, _ = self.decode_fields(fields, payload, 0, direction)
        return data

    def decode_packet(self, direction, packet):
        """解完整包, 返回 (cmd, data)。"""
        (ln, cmd) = struct.unpack_from('<IH', packet, 0)
        if ln != len(packet) - 4:
            raise ProtoError(f'包长不符: 声明 {ln}, 实际 {len(packet) - 4}')
        return cmd, self.decode_payload(direction, cmd, packet[6:])


class PacketStream:
    """流式解包器: 喂字节, 吐出 (cmd, payload) 完整包。"""

    def __init__(self):
        self._buf = bytearray()

    def feed(self, data):
        self._buf += data
        packets = []
        while True:
            if len(self._buf) < 4:
                break
            (ln,) = struct.unpack_from('<I', self._buf, 0)
            total = 4 + ln
            if len(self._buf) < total:
                break
            (cmd,) = struct.unpack_from('<H', self._buf, 4)
            packets.append((cmd, bytes(self._buf[6:total])))
            del self._buf[:total]
        return packets
