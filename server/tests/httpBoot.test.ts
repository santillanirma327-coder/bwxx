import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import fs from 'node:fs';
import { loadConfig } from '../src/core/config.ts';
import { HttpApi } from '../src/http/httpServer.ts';

test('browser entry and packaged server list use the running isolated server', async () => {
  const config = { ...loadConfig(), httpPort: 19010, wsPort: 19011, publicHost: 'localhost' };
  const api = new HttpApi({ config, world: {} as never, repo: {} as never, data: {} as never });
  await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
  try {
    const address = api.address();
    assert.ok(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`;
    for (const route of ['/', '/index.html', '/sgh5/formal/mling/mini', '/sgh5/formal/mling/mini/']) {
      const res = await fetch(origin + route + '?account=local', { redirect: 'manual' });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), '/sgh5/formal/mling/mini/index.html?account=local');
    }
    const html = await fetch(origin + '/index.html');
    assert.equal(html.status, 200);
    assert.match(await html.text(), /data-entry-class="Main"/);
    for (const route of ['/index.php/server/lists', '/sgh5/formal/mling/mini/resource/config/d1d02e59.json',
      '/sgh5/formal/mling/mini/resource/config/global/InsideListConfig.json']) {
      const res = await fetch(origin + route);
      assert.equal(res.status, 200);
      const payload = await res.json();
      assert.equal(payload.message.default_zone.port2, '19011');
      assert.ok(payload.message.server_list.every((server: any) => server.ip === 'localhost' && server.port2 === '19011'));
    }
    const missing = await fetch(origin + '/api.php/unknown/action');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).success, false);
    const manifest = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../client/resource/1_01.92_version.json'), 'utf8'));
    for (const id of [13040011,13040021,13040031,13040041,13040051,13040061,13040071]) {
      const hash = manifest[`model/godweapon/${id}_ske.json`];
      const res = await fetch(origin + `/sgh5/formal/mling/mini/resource/assets/${hash}.json`);
      assert.equal(res.status, 200);
      const bones = await res.json();
      assert.ok(bones.armature.some((a: any) => a.name === String(id)), `transformed artifact ${id} must build by its requested armature name`);
      assert.ok(bones.armature[0].animation.some((a: any) => a.name === 'stand'));
    }
  } finally { await new Promise<void>(resolve => api.close(resolve)); }
});

test('isolated log directory does not share the live server logs', () => {
  const previous = process.env.LOG_DIR;
  try {
    process.env.LOG_DIR = 'data/runtime-verification/logs';
    assert.equal(loadConfig().logDir, path.resolve(import.meta.dirname, '../data/runtime-verification/logs'));
  } finally {
    if (previous === undefined) delete process.env.LOG_DIR;
    else process.env.LOG_DIR = previous;
  }
});
