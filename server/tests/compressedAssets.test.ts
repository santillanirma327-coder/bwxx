import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, open, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CompressedAssets } from '../src/http/compressedAssets.ts';

test('compression coalesces concurrent reads, validates file changes, and evicts bounded entries', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bwxx-compression-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cache = new CompressedAssets(2048, 65536, 1);
  const file = path.join(dir, 'a.js'), second = path.join(dir, 'b.js');
  const body = Buffer.from('old();'.repeat(500));
  await writeFile(file, body); await writeFile(second, 'other();'.repeat(500));
  let reads = 0;
  async function get(name: string) {
    const handle = await open(name, 'r');
    const original = handle.createReadStream.bind(handle);
    handle.createReadStream = options => { reads++; return original(options); };
    try { return await cache.get(name, handle, await handle.stat()); }
    finally { await handle.close(); }
  }
  const values = await Promise.all(Array.from({ length: 12 }, () => get(file)));
  assert.equal(reads, 1); values.forEach(value => assert.deepEqual(gunzipSync(value!), body));
  await get(file); assert.equal(reads, 1);
  const changed = Buffer.from('newer();'.repeat(600)); await writeFile(file, changed);
  assert.deepEqual(gunzipSync((await get(file))!), changed); assert.equal(reads, 2);
  await get(second); await get(file); assert.equal(reads, 4, 'one-entry cache evicts the previous path');
  await writeFile(file, Buffer.alloc(65537, 1)); assert.equal(await get(file), undefined);
  assert.equal(reads, 4, 'oversized sources use the uncached stream path');
});
