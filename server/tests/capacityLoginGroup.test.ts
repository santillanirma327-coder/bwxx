import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withLoginKeepAlive } from '../tools/capacityLoginGroup.mjs';

test('group login heartbeats skip unfinished clients, never overlap and drain before returning', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let finish: () => void, complete: () => void, calls = 0, returned = false;
  const client = { loginReady: true, request(cmd: number) { assert.equal(cmd, 10010); calls++; return new Promise<void>(r => { finish = r; }); } };
  const waiting = { loginReady: false, request() { throw Error('login still owns heartbeat waiter'); } };
  const run = withLoginKeepAlive([client, waiting], () => new Promise<void>(r => { complete = r; })).then(() => { returned = true; });
  t.mock.timers.tick(2000); await Promise.resolve(); assert.equal(calls, 1);
  t.mock.timers.tick(6000); await Promise.resolve(); assert.equal(calls, 1);
  complete!(); await Promise.resolve(); assert.equal(returned, false);
  finish!(); await run; assert.equal(returned, true);
  t.mock.timers.tick(6000); await Promise.resolve(); assert.equal(calls, 1);
});

test('group login propagates heartbeat errors after draining', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let finish: () => void;
  const run = withLoginKeepAlive([{ loginReady: true, request: () => Promise.reject(Error('heartbeat failed')) }],
    () => new Promise<void>(r => { finish = r; }));
  const rejected = assert.rejects(run, /heartbeat failed/);
  t.mock.timers.tick(2000); await Promise.resolve(); finish!(); await rejected;
});

test('group login clears its timer when the login operation fails', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let calls = 0;
  await assert.rejects(withLoginKeepAlive([{ loginReady: true, request() { calls++; } }], () => Promise.reject(Error('login failed'))), /login failed/);
  t.mock.timers.tick(10000); await Promise.resolve(); assert.equal(calls, 0);
});
