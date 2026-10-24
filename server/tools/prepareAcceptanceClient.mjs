// Generate an isolated browser client without modifying the live client assets.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, '../client');
const output = path.join(root, 'data/acceptance-client');
const origin = 'http://127.0.0.1:19000';
const prefix = '/sgh5/formal/mling/mini/';
const offline = process.argv.includes('--offline');
let servers;
if (offline) {
  servers = JSON.parse(await fs.readFile(path.join(source, 'resource/config/d1d02e59.json'), 'utf8'));
  for (const server of [servers.message.default_zone, ...servers.message.server_list]) {
    server.ip = '127.0.0.1';
    server.port2 = '19001';
  }
} else {
  const response = await fetch(`${origin}/index.php/server/lists`);
  assert.equal(response.status, 200);
  servers = await response.json();
}
assert.equal(String(servers.message.default_zone.port2), '19001');
assert.ok(servers.message.server_list.length > 0);
assert.ok(servers.message.server_list.every(s => s.ip === '127.0.0.1' && String(s.port2) === '19001'));

const files = ['js/main.min_e2686cb9.js', 'resource/config/d1d02e59.json'];
for (const rel of files) {
  const original = await fs.readFile(path.join(source, rel), 'utf8');
  const content = rel.endsWith('.js')
    ? original.replaceAll('http://127.0.0.1:9000', origin)
    : JSON.stringify(servers);
  assert.ok(!content.includes('http://127.0.0.1:9000'));
  await fs.mkdir(path.dirname(path.join(output, rel)), { recursive: true });
  await fs.writeFile(path.join(output, rel), content);
  if (!offline) {
    const served = await fetch(`${origin}${prefix}${rel}`);
    assert.equal(served.status, 200);
    assert.equal(await served.text(), content, `Server must use isolated override: ${rel}`);
  }
  console.log(`${offline ? 'Prepared offline' : 'Verified isolated HTTP asset'}: ${rel}`);
}
console.log(offline
  ? 'Files prepared. Run again without --offline after startup to verify actual HTTP routing.'
  : 'HTTP routing verified. Browser WebSocket connection still requires separate verification.');
