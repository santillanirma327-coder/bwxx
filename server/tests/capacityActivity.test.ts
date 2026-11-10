import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CapacityClient} from '../tools/capacityClient.mjs';

test('capacity default clients never fabricate a user-activity signal', () => {
  const client = new CapacityClient('unused', 1, {}, () => {});
  client.entered = true; client.send = () => {throw Error('default activity must be silent');};
  client.noteSyntheticActivity(); assert.equal(client.syntheticActivitySignals, 0);
});

test('explicit active bots send real S10016 only after entry and at the declared frequency', t => {
  let now = 10000; t.mock.method(Date, 'now', () => now);
  const sent: number[] = [], client = new CapacityClient('unused', 1, {}, () => {}, {simulateActivity: true, activityIntervalMs: 1000});
  client.send = (cmd: number) => {sent.push(cmd);};
  client.noteSyntheticActivity(); assert.deepEqual(sent, []);
  client.entered = true; client.noteSyntheticActivity(); client.noteSyntheticActivity();
  now += 999; client.noteSyntheticActivity(); assert.deepEqual(sent, [10016]);
  now++; client.noteSyntheticActivity(); assert.deepEqual(sent, [10016, 10016]); assert.equal(client.syntheticActivitySignals, 2);
  now--; client.noteSyntheticActivity(); assert.equal(client.syntheticActivitySignals, 2);
});

test('a failed activity send is not counted and a later real retry can send it', t => {
  t.mock.method(Date, 'now', () => 10000);
  const client = new CapacityClient('unused', 1, {}, () => {}, {simulateActivity: true}); client.entered = true;
  client.send = () => {throw Error('closed socket');}; assert.throws(() => client.noteSyntheticActivity(), /closed socket/);
  assert.equal(client.syntheticActivitySignals, 0); client.send = () => {}; client.noteSyntheticActivity(); assert.equal(client.syntheticActivitySignals, 1);
});
