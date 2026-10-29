import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Duplex } from 'node:stream';
import { Gateway, createRegistry } from '../src/net/gateway.ts';
import { WebSocketConnection } from '../src/net/wsServer.ts';
import {encodeFrame} from '../src/net/codec.ts';

const MESSAGE_LIMIT = 16 * 1024 * 1024;

test('protocol diagnostics redact authentication material before formatting logs', t => {
  const f = fixture(t), logs: string[] = [];
  const schema = ['account', 'ticket', 'sign', 'token'].map(name => ({name, type: 'string'}));
  (f.gateway as any).opts.protocol.sendSchema = () => schema;
  t.mock.method((f.gateway as any).log, 'debug', (message: string) => logs.push(message));
  f.conn.emit('message', encodeFrame(123, schema as never, {account: 'alice', ticket: 'private-login-ticket', sign: 'private-signature', token: 'private-token'}));
  assert.ok(logs.some(message => message.includes('account=alice') && message.includes('ticket=<redacted>')));
  assert.equal(logs.some(message => message.includes('private-')), false);
});
class Socket extends Duplex {
  _read() {}
  _write(_data: Buffer, _encoding: string, done: () => void) { done(); }
  setNoDelay() { return this; }
}

function packet(n: number, bytes = 10): Buffer {
  const result = Buffer.alloc(bytes);
  result.writeUInt32LE(bytes - 4);
  result.writeUInt16LE(123, 4);
  result.writeUInt32LE(n, 6);
  return result;
}

function fixture(t: TestContext, fps = 2) {
  const socket = new Socket();
  const conn = new WebSocketConnection(socket, 'test');
  t.after(() => conn.destroy());
  const seen: number[] = [], warnings: string[] = [], closes: number[] = [];
  const registry = createRegistry();
  registry.set(123, ctx => { seen.push(Number(ctx.data.n)); });
  const gateway = new Gateway({
    config: { maxFramesPerSecond: fps, defaultReply: false } as any,
    protocol: { sendSchema: () => [{ name: 'n', type: 'uint32' }], name: () => 'test' } as any,
    registry,
  });
  t.mock.method((gateway as any).log, 'warn', (message: string) => warnings.push(message));
  const close = conn.close.bind(conn);
  t.mock.method(conn, 'close', (code: number, reason: string) => { closes.push(code); close(code, reason); });
  (gateway as any).onConnection(conn);
  return { gateway, conn, socket, registry, seen, warnings, closes };
}

test('coalescing many protocol packets cannot bypass the per-connection frame quota', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const f = fixture(t);
  f.conn.emit('message', Buffer.concat(Array.from({ length: 20 }, (_, i) => packet(i))));
  assert.deepEqual(f.seen, [0, 1]);
  assert.equal(f.warnings.length, 1, 'one warning per over-limit window, not per dropped frame');
  f.conn.emit('message', packet(20));
  assert.deepEqual(f.seen, [0, 1]);
  assert.equal(f.warnings.length, 1);
  now += 1000;
  f.conn.emit('message', packet(21));
  assert.deepEqual(f.seen, [0, 1, 21]);
  assert.equal(f.conn.closed, false);
});

test('splitting a valid game packet across WebSocket messages consumes only one quota slot', t => {
  const f = fixture(t, 1), bytes = packet(7);
  for (let i = 0; i < bytes.length; i++) f.conn.emit('message', bytes.subarray(i, i + 1));
  assert.deepEqual(f.seen, [7]);
  assert.equal(f.warnings.length, 0);
});

test('frame quotas are isolated per connection and zero still means unlimited', t => {
  const a = fixture(t, 1), b = fixture(t, 1), unlimited = fixture(t, 0);
  a.conn.emit('message', Buffer.concat([packet(1), packet(2)]));
  b.conn.emit('message', packet(3));
  unlimited.conn.emit('message', Buffer.concat(Array.from({ length: 10 }, (_, i) => packet(i))));
  assert.deepEqual(a.seen, [1]);
  assert.deepEqual(b.seen, [3]);
  assert.equal(unlimited.seen.length, 10);
});

test('oversized inner length is rejected from the header before accumulating its body', t => {
  for (const total of [MESSAGE_LIMIT - 3, 0xffffffff]) {
    const f = fixture(t, 0), header = Buffer.alloc(6);
    header.writeUInt32LE(total);
    header.writeUInt16LE(123, 4);
    f.conn.emit('message', header.subarray(0, 5));
    assert.equal(f.conn.closed, false);
    f.conn.emit('message', header.subarray(5));
    assert.deepEqual(f.closes, [1009]);
    const state = (f.gateway as any).states.get(f.conn.id);
    assert.equal(state.buffer.length, 0);
    assert.equal(state.dropped, true);
    f.conn.emit('message', packet(8));
    assert.deepEqual(f.seen, []);
  }
});

test('a game packet exactly at the existing transport limit remains valid across messages', t => {
  const f = fixture(t, 0), bytes = packet(42, MESSAGE_LIMIT);
  f.conn.emit('message', bytes.subarray(0, 6));
  f.conn.emit('message', bytes.subarray(6));
  assert.deepEqual(f.seen, [42]);
  assert.equal(f.conn.closed, false);
  assert.equal((f.gateway as any).states.get(f.conn.id).buffer.length, 0);
});

test('malformed lengths drop and release state before later messages arrive', t => {
  const f = fixture(t), header = Buffer.alloc(6);
  header.writeUInt32LE(1);
  f.conn.emit('message', header);
  f.conn.emit('message', packet(7));
  assert.deepEqual(f.closes, [1002]);
  assert.equal((f.gateway as any).states.get(f.conn.id).buffer.length, 0);
  assert.equal((f.gateway as any).states.get(f.conn.id).dropped, true);
  assert.deepEqual(f.seen, []);
});

test('closing inside a handler prevents later coalesced game commands from executing', t => {
  const f = fixture(t, 0);
  f.registry.set(124, () => f.conn.close());
  const first = packet(0); first.writeUInt16LE(124, 4);
  f.conn.emit('message', Buffer.concat([first, packet(99)]));
  assert.deepEqual(f.seen, []);
  assert.equal((f.gateway as any).states.get(f.conn.id).buffer.length, 0);
});

test('a WebSocket close frame stops parsing later data in the same TCP chunk', t => {
  const socket = new Socket(), conn = new WebSocketConnection(socket, 'test');
  t.after(() => conn.destroy());
  const received: Buffer[] = [];
  conn.on('message', payload => received.push(payload));
  // Masked empty close, followed by masked binary data using a zero mask.
  socket.emit('data', Buffer.from([0x88, 0x80, 0, 0, 0, 0, 0x82, 0x81, 0, 0, 0, 0, 7]));
  assert.equal(conn.closed, true);
  assert.deepEqual(received, []);
  assert.equal((conn as any).pending.length, 0);
});

test('empty continuation fragments preserve message semantics without retaining empty buffers', t => {
  const socket = new Socket(), conn = new WebSocketConnection(socket, 'test');
  t.after(() => conn.destroy());
  const received: Buffer[] = [];
  conn.on('message', payload => received.push(payload));
  const masked = (opcode: number, fin: boolean, body = Buffer.alloc(0)) =>
    Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | body.length, 0, 0, 0, 0]), body]);
  socket.emit('data', masked(2, false));
  for (let i = 0; i < 10000; i++) socket.emit('data', masked(0, false));
  assert.equal((conn as any).fragments.length, 0, 'empty chunks must not accumulate metadata indefinitely');
  socket.emit('data', masked(0, true));
  assert.deepEqual(received, [Buffer.alloc(0)]);
  socket.emit('data', masked(2, false, Buffer.from([1])));
  socket.emit('data', masked(0, false));
  socket.emit('data', masked(0, true, Buffer.from([2])));
  assert.deepEqual(received, [Buffer.alloc(0), Buffer.from([1, 2])]);
  assert.equal(conn.closed, false);
});
