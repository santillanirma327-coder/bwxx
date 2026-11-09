// Bounded, request-phase-local observations. Never forces GC in the measured server.
export function createCapacityMemorySeries() {
  const intervalMs = 1000, maxSamples = 601;
  let started = 0, next = 0, dropped = 0, samples = [];
  const round = n => Math.round(n * 100) / 100;
  const point = (at, usage) => ({ elapsedMs: round(Math.max(0, at - started)),
    rssMB: round(usage.rss / 1048576), heapUsedMB: round(usage.heapUsed / 1048576),
    heapTotalMB: round(usage.heapTotal / 1048576), externalMB: round(usage.external / 1048576),
    arrayBuffersMB: round(usage.arrayBuffers / 1048576) });
  return {
    reset(at, usage) {
      started = at; next = at + intervalMs; dropped = 0; samples = [point(at, usage)];
    },
    observe(at, usage) {
      if (at < next) return;
      next = at + intervalMs;
      // Reserve the final slot for the phase-end observation, even after a long login.
      if (samples.length < maxSamples - 1) samples.push(point(at, usage));
      else dropped++;
    },
    snapshot(at, usage) {
      const copy = samples.map(sample => ({ ...sample })), last = point(at, usage);
      if (copy.at(-1)?.elapsedMs === last.elapsedMs) copy[copy.length - 1] = last;
      else copy.push(last);
      return { unit: 'MiB', intervalMs, maxSamples, droppedSamples: dropped, samples: copy };
    },
  };
}
