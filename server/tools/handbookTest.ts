/** 战法图鉴 + 激活条件 验证 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WsClient } from '../src/net/wsClient.ts';
import { ByteReader, ByteWriter, decode, encode, packFrame } from '../src/net/codec.ts';
import type { SchemaTable } from '../src/net/codec.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const sendTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/send.json'), 'utf8')) as SchemaTable;
const recvTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/recv.json'), 'utf8')) as SchemaTable;
const log = new Map<number, Record<string, unknown>>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) log.set(cmd, p);
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(512);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1300);

console.log('=== ① 激活条件校验（color=5 红色，需要「资质10」的武将）===');
for (let i = 0; i < 3; i++) {
  send(12702, { color: 5 }); await wait(350);
  const r = log.get(12702) as any;
  console.log(`  #${i + 1}: res=${r?.res} base_id=${r?.base_id} msg=${r?.msg ?? ''}`);
}

console.log('\n=== ② 战法图鉴 R12708 ===');
send(12708, {}); await wait(500);
const r8 = log.get(12708) as any;
for (const b of r8?.book_list ?? []) {
  console.log(`  图鉴${b.base_id}: status=${b.status} 战法=[${(b.tactics_list ?? []).map((t: any) => t.base_id).join(',')}]`);
}
console.log((r8?.book_list ?? []).length > 0 ? '  ✅ 图鉴有数据了' : '  ❌ 图鉴还是空');

console.log('\n=== ③ 领取图鉴奖励 R12709 ===');
if ((r8?.book_list ?? []).length) {
  const first = (r8?.book_list ?? [])[0];
  send(12709, { base_id: first.base_id }); await wait(400);
  const r9 = log.get(12709) as any;
  console.log(`  领取图鉴${first.base_id}: res=${r9?.res} msg=${r9?.msg ?? ''}`);
  send(12708, {}); await wait(400);
  const after = (log.get(12708) as any)?.book_list ?? [];
  console.log(`  领取后 status: ${after.map((b: any) => b.base_id + ':' + b.status).join(' ')}`);
}
client.close();
process.exit(0);
