# 编解码库自检: 各类型的编码->解码往返必须一致
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from proto.codec import Protocol, PacketStream

p = Protocol()
failures = []


def make_data(fields, i64=1):
    """按协议定义自动生成测试数据。"""
    data = {}
    for f in fields:
        t = f['type']
        if t == 'string':
            data[f['name']] = '测试str'
        elif t == 'byte':
            data[f['name']] = b'\x01\x02\xff'
        elif t == 'array':
            data[f['name']] = [make_data(f['fields'], i64), make_data(f['fields'], i64)]
        elif t == 'int64':
            data[f['name']] = i64
        else:
            data[f['name']] = 1
    return data


def check(label, direction, cmd, data):
    try:
        packet = p.encode_packet(direction, cmd, data)
        rcmd, out = p.decode_packet(direction, packet)
        assert rcmd == cmd, f'命令号不符 {rcmd} != {cmd}'
        # byte 空值编码为长度0, 解码为 None, 归一后再比
        norm = {k: (b'' if v is None and isinstance(data[k], bytes) else v)
                for k, v in out.items()}
        assert norm == data, f'数据不符\n  原: {data}\n  解: {out}'
        print(f'[OK] {label} ({p.name_of(cmd) or cmd})')
    except Exception as e:
        failures.append((label, cmd, e))
        print(f'[FAIL] {label} ({cmd}): {e}')


# 1. 登录请求 S10000 (string/int32/int8 混合)
check('登录请求', 'send', 10000, make_data(p.send[10000]['fields']))

# 2. 登录响应 R10000 (int8/string/array 嵌套)
check('登录响应', 'recv', 10000, make_data(p.recv[10000]['fields']))

# 3. 空字段协议 (心跳类)
check('空负载心跳', 'send', 10002, {})

# 4. int64 极值: 最大值/负值/零
for i64, tag in ((0x7FFFFFFFFFFFFFFF, '最大值'), (-1, '负一'), (0, '零')):
    check(f'int64 {tag}', 'send', 10000, make_data(p.send[10000]['fields'], i64=i64))

# 5. 空数组: 找一个含 array 的 recv 协议, 把数组置空
arr_cmd = next(c for c, m in p.recv.items() if any(f['type'] == 'array' for f in m['fields']))
data = make_data(p.recv[arr_cmd]['fields'])
for f in p.recv[arr_cmd]['fields']:
    if f['type'] == 'array':
        data[f['name']] = []
check('空数组', 'recv', arr_cmd, data)

# 6. 流式解包: 粘包 + 半包
s = PacketStream()
pkt1 = p.encode_packet('send', 10002, {})
pkt2 = p.encode_packet('send', 10000, make_data(p.send[10000]['fields']))
blob = pkt1 + pkt2
got = s.feed(blob[:5])
assert got == [], '半包不应产出'
got = s.feed(blob[5:])
assert len(got) == 2 and got[0][0] == 10002 and got[1][0] == 10000, f'流式解包错误: {got}'
print('[OK] 流式解包 (粘包+半包)')

# 7. 全表冒烟: 2200 条协议全部零值编码->解码往返
smoke_fail = 0
for direction in ('send', 'recv'):
    tbl = getattr(p, direction)
    for cmd, m in tbl.items():
        data = {}
        for f in m['fields']:
            t = f['type']
            data[f['name']] = '' if t == 'string' else (0 if t == 'byte' else ([] if t == 'array' else 0))
        try:
            packet = p.encode_packet(direction, cmd, data)
            _, out = p.decode_packet(direction, packet)
            assert out == data, f'往返不一致: {out} != {data}'
        except Exception as e:
            smoke_fail += 1
            failures.append((f'冒烟{direction}', cmd, e))
if smoke_fail == 0:
    print(f'[OK] 全表冒烟通过 ({len(p.send) + len(p.recv)} 条)')
else:
    print(f'[FAIL] 冒烟失败 {smoke_fail} 条')

print()
if failures:
    print(f'共 {len(failures)} 项失败')
    sys.exit(1)
print('全部测试通过')
