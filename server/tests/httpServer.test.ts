import assert from 'node:assert/strict';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HttpApi } from '../src/http/httpServer.ts';

async function httpFixture(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'bwxx-http-'));
  const roots = {
    game: path.join(dir, 'game'),
    override: path.join(dir, 'override'),
    apk: path.join(dir, 'apk'),
    placeholders: path.join(dir, 'placeholders'),
  };
  await Promise.all(Object.values(roots).map(root => mkdir(root, { recursive: true })));
  await Promise.all(['assets', 'config', 'channelres'].map(name => mkdir(path.join(roots.apk, name))));
  const sentMails: unknown[][] = [];
  const api = new HttpApi({
    config: {
      gameWebRoot: roots.game,
      gameOverrideRoot: roots.override,
      apkFallbackRoot: roots.apk,
      placeholderDir: roots.placeholders,
      zoneId: 1,
      zoneName: 'test',
      platform: 'release',
      publicHost: '127.0.0.1',
      wsPort: 9001,
      clientVersion: '',
      gmKey: 'test',
    } as any,
    world: { onlineCount: 0, sessions: new Map(), startedAt: Date.now(), sendSystemMail: (...args: unknown[]) => { sentMails.push(args); return 7; } } as any,
    repo: {} as any,
    data: { sizeInfo: () => ({ tables: 0, cached: 0 }) } as any,
  });
  await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
  const address = api.address();
  assert.ok(address && typeof address === 'object');
  t.after(async () => {
    await new Promise<void>(resolve => api.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });
  return { roots, sentMails, origin: `http://127.0.0.1:${address.port}`, url: `http://127.0.0.1:${address.port}/sgh5/formal/mling/mini/` };
}

test('static resources stream the override before the base file and preserve HTTP metadata', async t => {
  const f = await httpFixture(t);
  await mkdir(path.join(f.roots.game, 'js'));
  await mkdir(path.join(f.roots.override, 'js'));
  await writeFile(path.join(f.roots.game, 'js', 'app.js'), 'base');
  await writeFile(path.join(f.roots.override, 'js', 'app.js'), 'patched');

  const response = await fetch(f.url + 'js/app.js');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'patched');
  assert.equal(response.headers.get('content-type'), 'application/javascript; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

  const head = await fetch(f.url + 'js/app.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), '7');
  assert.equal(await head.text(), '');
});

test('missing primary resources use the flat APK fallback and existing placeholders', async t => {
  const f = await httpFixture(t);
  await writeFile(path.join(f.roots.apk, 'config', 'abcdef.json'), '{"real":true}');
  await writeFile(path.join(f.roots.placeholders, 'blank.png'), Buffer.from([1, 2, 3, 4]));

  const apk = await fetch(f.url + 'resource/config/abcdef.json');
  assert.equal(apk.status, 200);
  assert.equal(await apk.text(), '{"real":true}');

  const image = await fetch(f.url + 'resource/assets/missing.png');
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile(path.join(f.roots.placeholders, 'blank.png')));

  const audio = await fetch(f.url + 'resource/assets/missing.m4a');
  assert.equal(audio.status, 404);
  const json = await fetch(f.url + 'resource/config/missing.json');
  assert.equal(json.status, 404);

  const missingMap = await fetch(f.url + 'resource/assets/missing.jmap');
  assert.equal(missingMap.status, 404);
  await writeFile(path.join(f.roots.placeholders, 'synthetic.jmap'), Buffer.from([9, 8, 7]));
  const map = await fetch(f.url + 'resource/assets/missing.jmap');
  assert.equal(map.status, 200);
  assert.deepEqual(Buffer.from(await map.arrayBuffer()), Buffer.from([9, 8, 7]));
});

test('decoded traversal paths cannot escape configured roots', async t => {
  const f = await httpFixture(t);
  await writeFile(path.join(path.dirname(f.roots.game), 'outside.bin'), 'outside');
  const escaped = encodeURIComponent('..\\outside.bin');
  const response = await fetch(f.url + escaped);
  assert.equal(response.status, 403);
});

test('body-dependent login and GM routes still parse request bodies', async t => {
  const f = await httpFixture(t);
  const login = await fetch(f.origin + '/api.php/pf/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userToken: 'body-token' }),
  });
  assert.equal((await login.json() as any).msg.userId, 'body-token');

  const mail = await fetch(f.origin + '/gm/mail?key=test&rid=42', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items: [{ base_id: 1000010, num: 2 }] }),
  });
  assert.equal((await mail.json() as any).mailId, 7);
  assert.deepEqual(f.sentMails, [[42, '系统补偿', 'GM 发放', [{ base_id: 1000010, num: 2 }]]]);
});

test('body-independent routes respond without waiting for an ignored request body', async t => {
  const f = await httpFixture(t);
  const address = new URL(f.origin);
  const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request({
      hostname: address.hostname,
      port: Number(address.port),
      path: '/health',
      method: 'POST',
      headers: { 'content-length': '100' },
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        req.destroy();
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.setTimeout(1000, () => reject(new Error('health route waited for an ignored request body')));
    req.on('error', reject);
    req.write('x');
  });
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).ok, true);
});

test('gzip is negotiated without changing decoded assets or hiding live file updates', async t => {
  const f = await httpFixture(t), filename = path.join(f.roots.game, 'app.js');
  const raw = Buffer.from('console.log("原始字节");\n'.repeat(300));
  await writeFile(filename, raw);
  const get = (encoding: string, method = 'GET') => new Promise<any>((resolve, reject) => {
    const req = http.request(f.url + 'app.js', { method, headers: { 'accept-encoding': encoding } }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject); req.end();
  });
  const zipped = await get('br, gzip');
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers.vary, 'Accept-Encoding');
  assert.deepEqual(gunzipSync(zipped.body), raw);
  assert.ok(zipped.body.length < raw.length / 2);
  for (const enc of ['identity', 'gzip;q=0', '*;q=1, gzip;q=0']) {
    const response = await get(enc);
    assert.equal(response.headers['content-encoding'], undefined);
    assert.equal(Number(response.headers['content-length']), raw.length);
    assert.deepEqual(response.body, raw);
  }
  const head = await get('gzip', 'HEAD');
  assert.equal(head.headers['content-encoding'], 'gzip'); assert.equal(head.body.length, 0);
  await writeFile(filename, Buffer.from('updated();\n'.repeat(300)));
  assert.deepEqual(gunzipSync((await get('gzip')).body), await readFile(filename));
});

test('static file streams survive concurrent downloads and client aborts', async t => {
  const f = await httpFixture(t), raw = Buffer.alloc(2 * 1024 * 1024, 17);
  await writeFile(path.join(f.roots.game, 'large.bin'), raw);
  await new Promise<void>((resolve, reject) => {
    const req = http.get(f.url + 'large.bin', res => {
      res.once('data', () => { res.destroy(); req.destroy(); resolve(); });
      res.on('error', () => {});
    }); req.on('error', reject);
  });
  await Promise.all(Array.from({ length: 8 }, async () => {
    const response = await fetch(f.url + 'large.bin');
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), raw);
  }));
  assert.equal((await fetch(f.origin + '/health')).status, 200);
});
