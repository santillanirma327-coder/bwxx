import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

function fixture() {
  const source = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8').split('/* BWXX_USER_ACTIVITY_V1 */')[1];
  assert.ok(source);
  const listeners = new Map<string, Function>(), sent: number[] = [];
  let now = 10000, callback: Function | undefined, connected = true, role = true;
  const context = {document: {addEventListener: (name: string, fn: Function) => listeners.set(name, fn)},
    Date: {now: () => now}, setTimeout: (fn: Function) => {callback = fn; return 1;}, clearTimeout: () => {callback = undefined;},
    NetMgr: {gInst: () => ({isSocketConnect: () => connected, sendMsg: (cmd: number) => sent.push(cmd)})},
    RoleCtrl: {gInst: () => ({getRoleInfo: () => role ? {} : undefined})}, GProtoSendMsg: {}};
  vm.runInNewContext(source, context);
  return {sent, context, event: (name: string, trusted = true) => listeners.get(name)!({isTrusted: trusted}),
    advance: (ms: number) => {now += ms; const pending = callback; callback = undefined; pending?.();},
    disconnect: () => {connected = false;}, noRole: () => {role = false;}};
}

test('real pointer, keyboard, touch and wheel events notify activity without periodic traffic', () => {
  const f = fixture(); assert.deepEqual(f.sent, []);
  for (const kind of ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel']) {f.event(kind); f.advance(1000);}
  assert.equal(f.sent.length, 5); assert.ok(f.sent.every(cmd => cmd === 10016));
  f.advance(10000); assert.equal(f.sent.length, 5);
});
test('synthetic events do not renew activity and bursts retain a bounded trailing notification', () => {
  const f = fixture(); f.event('pointerdown', false); assert.equal(f.sent.length, 0);
  f.event('pointerdown'); for (let i = 0; i < 100; i++) f.event('pointermove');
  assert.equal(f.sent.length, 1); f.advance(1000); assert.equal(f.sent.length, 2);
});
test('activity before login or after disconnect cannot keep a session alive', () => {
  const f = fixture(); f.noRole(); f.event('keydown'); assert.equal(f.sent.length, 0);
  const next = fixture(); next.event('pointerdown'); next.event('pointermove'); next.disconnect(); next.advance(1000);
  assert.equal(next.sent.length, 1);
});
test('both distributed client files carry exactly the same activity extension', () => {
  const a = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8').split('/* BWXX_USER_ACTIVITY_V1 */');
  const b = fs.readFileSync('data/acceptance-client/js/main.min_e2686cb9.js', 'utf8').split('/* BWXX_USER_ACTIVITY_V1 */');
  assert.equal(a.length, 2); assert.equal(b.length, 2); assert.equal(a[1], b[1]);
});
