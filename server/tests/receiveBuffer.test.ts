import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Duplex } from 'node:stream';
import { ByteQueue } from '../src/net/byteQueue.ts';
import { WebSocketConnection } from '../src/net/wsServer.ts';
import { Gateway, createRegistry } from '../src/net/gateway.ts';

class Socket extends Duplex {
  sent: Buffer[] = [];
  _read() {}
  _write(data: Buffer, _encoding: string, done: () => void) { this.sent.push(Buffer.from(data)); done(); }
  setNoDelay() { return this; }
}
function frame(payload: Buffer, opcode = 2, fin = true): Buffer {
  const n = payload.length, header = Buffer.alloc(n < 126 ? 6 : n < 65536 ? 8 : 14);
  header[0] = (fin ? 0x80 : 0) | opcode;
  header[1] = 0x80 | (n < 126 ? n : n < 65536 ? 126 : 127);
  if (n >= 65536) header.writeBigUInt64BE(BigInt(n), 2); else if (n >= 126) header.writeUInt16BE(n, 2);
  const mask = Buffer.from([1, 7, 13, 29]); mask.copy(header, header.length - 4);
  const masked = Buffer.from(payload); for (let i = 0; i < n; i++) masked[i] ^= mask[i % 4];
  return Buffer.concat([header, masked]);
}

test('segmented buffers preserve data across headers, partial reads, compaction and retained slices', () => {
  const q = new ByteQueue(); const inputs = Array.from({ length: 2500 }, (_, i) => Buffer.from([i % 256]));
  inputs.forEach(b => q.append(b));
  assert.deepEqual(q.peek(17), Buffer.concat(inputs.slice(0, 17)));
  assert.equal(q.length, 2500);
  const retained = q.read(1); q.discard(1233);
  assert.deepEqual(q.read(1266), Buffer.concat(inputs.slice(1234)));
  assert.equal(q.length, 0); q.append(Buffer.from([9, 8])); assert.deepEqual([...retained], [0]);
  assert.deepEqual([...q.read(2)], [9, 8]); assert.throws(() => q.read(1), RangeError);
});

for (const size of [0, 1, 125, 126, 65535, 65536, 200000]) test(`WebSocket masked payload survives TCP fragmentation: ${size} bytes`, t => {
  const socket = new Socket(), conn = new WebSocketConnection(socket, 'test'); t.after(() => conn.destroy());
  const payload = Buffer.alloc(size); for (let i = 0; i < size; i++) payload[i] = i % 251;
  const received: Buffer[] = []; conn.on('message', b => received.push(b));
  const encoded = frame(payload);
  // Split every byte of the header, then use tiny TCP body fragments.
  for (let i = 0; i < Math.min(14, encoded.length); i++) socket.emit('data', encoded.subarray(i, i + 1));
  for (let i = 14; i < encoded.length; i += 257) socket.emit('data', encoded.subarray(i, i + 257));
  assert.equal(received.length, 1); assert.deepEqual(received[0], payload); assert.equal(conn.closed, false);
});

test('WebSocket continuation, interleaved ping and coalesced frames preserve message order', t => {
  const socket = new Socket(), conn = new WebSocketConnection(socket, 'test'); t.after(() => conn.destroy());
  const received: string[] = []; let pings = 0;
  conn.on('message', b => received.push(b.toString())); conn.on('ping', () => pings++);
  const data = Buffer.concat([frame(Buffer.from('part1'), 2, false), frame(Buffer.from('ping'), 9),
    frame(Buffer.from('part2'), 0), frame(Buffer.from('next'))]);
  for (let i = 0; i < data.length; i += 3) socket.emit('data', data.subarray(i, i + 3));
  assert.deepEqual(received, ['part1part2', 'next']); assert.equal(pings, 1); assert.equal(socket.sent[0][0], 0x8a);
});

test('gateway accepts split game headers, split bodies and multiple frames without modifying retained data', t => {
  const socket = new Socket(), conn = new WebSocketConnection(socket, 'test'); t.after(() => conn.destroy());
  const seen: unknown[] = [], registry = createRegistry(); registry.set(123, ctx => { seen.push(ctx.data); });
  const gateway = new Gateway({ config: { maxFramesPerSecond: 0, defaultReply: false } as any,
    protocol: { sendSchema: () => [{ name: 'n', type: 'uint32' }], name: () => 'test' } as any, registry });
  (gateway as any).onConnection(conn);
  const make = (n: number) => { const b = Buffer.alloc(10); b.writeUInt32LE(6); b.writeUInt16LE(123, 4); b.writeUInt32LE(n, 6); return b; };
  const all = Buffer.concat([make(1), make(2), make(3)]);
  for (let i = 0; i < 13; i++) conn.emit('message', all.subarray(i, i + 1));
  conn.emit('message', all.subarray(13));
  assert.deepEqual(seen, [{ n: 1 }, { n: 2 }, { n: 3 }]);
});
