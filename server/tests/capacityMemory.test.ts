import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCapacityMemorySeries } from '../tools/capacityMemory.mjs';

const usage = (mb: number) => ({ rss: mb * 1048576, heapUsed: mb * 524288, heapTotal: mb * 786432,
  external: mb * 262144, arrayBuffers: mb * 131072 });

test('capacity memory observations retain phase endpoints, one-second spacing and explicit units', () => {
  const memory = createCapacityMemorySeries(); memory.reset(100, usage(8));
  memory.observe(1000, usage(16)); memory.observe(1100, usage(12)); memory.observe(1500, usage(20));
  const result = memory.snapshot(1700, usage(10));
  assert.equal(result.unit, 'MiB'); assert.equal(result.intervalMs, 1000);
  assert.deepEqual(result.samples.map(p => p.elapsedMs), [0, 1000, 1600]);
  assert.deepEqual(result.samples[2], { elapsedMs: 1600, rssMB: 10, heapUsedMB: 5, heapTotalMB: 7.5, externalMB: 2.5, arrayBuffersMB: 1.25 });
  assert.equal(result.droppedSamples, 0);
});

test('long phases stay bounded and retain the last observation while reporting omitted samples', () => {
  const memory = createCapacityMemorySeries(); memory.reset(0, usage(1));
  for (let second = 1; second <= 1200; second++) memory.observe(second * 1000, usage(second));
  const result = memory.snapshot(1200500, usage(1201));
  assert.equal(result.samples.length, result.maxSamples); assert.equal(result.maxSamples, 601);
  assert.equal(result.droppedSamples, 601); assert.equal(result.samples[0].elapsedMs, 0);
  assert.equal(result.samples.at(-1)!.elapsedMs, 1200500); assert.equal(result.samples.at(-1)!.rssMB, 1201);
});

test('snapshots are detached and a new phase cannot reuse an earlier phase or its GC sawtooth', () => {
  const memory = createCapacityMemorySeries(); memory.reset(10, usage(30)); memory.observe(1010, usage(10));
  const old = memory.snapshot(1010, usage(10)); assert.equal(old.samples.length, 2);
  old.samples[0].rssMB = -1; assert.equal(memory.snapshot(1010, usage(10)).samples[0].rssMB, 30);
  memory.reset(10000, usage(5)); const fresh = memory.snapshot(10000, usage(6));
  assert.equal(fresh.samples.length, 1); assert.equal(fresh.samples[0].elapsedMs, 0); assert.equal(fresh.samples[0].rssMB, 6);
  assert.equal(fresh.droppedSamples, 0); assert.equal(old.samples.length, 2);
});
