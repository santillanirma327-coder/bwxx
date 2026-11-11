import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseDuanMirrorEvent, configuredDuanMirrorEvent} from '../src/core/duanMirrorConfig.ts';
import {loadConfig} from '../src/core/config.ts';

const event = {id: 'local-mirror-202611', start: 1794412800, end: 1794499200};
function environment(value: string | undefined, action: () => void) {
  const previous = process.env.DUAN_MIRROR_EVENT;
  if (value === undefined) delete process.env.DUAN_MIRROR_EVENT; else process.env.DUAN_MIRROR_EVENT = value;
  try {action();} finally {
    if (previous === undefined) delete process.env.DUAN_MIRROR_EVENT; else process.env.DUAN_MIRROR_EVENT = previous;
  }
}
test('default loader accepts an explicit environment event without changing its world or clock configuration', () => {
  environment(undefined, () => {
    const original = loadConfig();
    environment(JSON.stringify(event), () => {
      const configured = loadConfig();
      assert.deepEqual(configured.duanMirrorEvent, event);
      assert.equal(configured.openTime, original.openTime);
      assert.equal(configured.worldLevel, original.worldLevel);
    });
  });
});
test('default loader rejects malformed environment scheduling before any service can start', () => {
  environment('{broken', () => assert.throws(() => loadConfig(), /镜像段位赛排期/));
});
test('environment overrides a file event, while explicitnull disables it and an empty environment retains it', () => {
  const next = {...event, id: 'next-event', start: event.end, end: event.end + 86400};
  assert.deepEqual(configuredDuanMirrorEvent(event, undefined), event);
  assert.deepEqual(configuredDuanMirrorEvent(event, ''), event);
  assert.deepEqual(configuredDuanMirrorEvent(event, JSON.stringify(next)), next);
  assert.equal(configuredDuanMirrorEvent(event, 'null'), undefined);
  assert.throws(() => configuredDuanMirrorEvent(event, '{bad'), /镜像段位赛排期/);
});
test('missing or explicitly disabled scheduling does not create or repeat an event', () => {
  for (const value of [undefined, null, 'null']) assert.equal(parseDuanMirrorEvent(value), undefined);
});
test('config objects and environment JSON yield the same detached event', () => {
  const source = Object.freeze({...event});
  const parsed = parseDuanMirrorEvent(source)!;
  assert.deepEqual(parsed, event);
  assert.deepEqual(parseDuanMirrorEvent(JSON.stringify(source)), event);
  parsed.start++;
  assert.deepEqual(source, event);
});
test('original signed timestamp boundaries are exact and past schedules remain valid for recovery', () => {
  assert.deepEqual(parseDuanMirrorEvent({id: 'old', start: 0, end: 1}), {id: 'old', start: 0, end: 1});
  assert.equal(parseDuanMirrorEvent({...event, end: 0x7fffffff})!.end, 0x7fffffff);
});
for (const input of ['', '{bad', 'true', 1, [], {}, {...event, id: ''}, {...event, id: 'bad:id'}, {...event, id: 'a'.repeat(81)},
  {...event, start: '1794412800'}, {...event, start: -1}, {...event, start: 1.5}, {...event, start: NaN},
  {...event, end: event.start}, {...event, end: event.start - 1}, {...event, end: Infinity}, {...event, end: 0x80000000},
  {...event, ends: event.end}, {id: 'inherited', end: event.end}, {...event, ignored: true}]) {
  test('malformed schedule is rejected before an event can be opened: ' + JSON.stringify(input), () => {
    assert.throws(() => parseDuanMirrorEvent(input), /镜像段位赛排期/);
  });
}
