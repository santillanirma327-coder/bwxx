/** 战法验证（12701 列表 / 12702 激活 / 12704 武将战法） */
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

send(12701, {}); await wait(500);
let r = log.get(12701) as any;
console.log(`① R12701: 已激活 ${(r?.tactics_list ?? []).length} 条`);
console.log(`   progress_list 品质档位: ${(r?.progress_list ?? []).map((p: any) => `${p.color}(${p.active_num}/${p.active_num_max})`).join(' ')}`);
console.log((r?.progress_list ?? []).length > 0 ? '   ✅ 列表非空（原来数组是空的）' : '   ❌ 还是空');

// 连点激活 3 次
for (let i = 0; i < 3; i++) {
  send(12702, { color: 0 }); await wait(400);
  const rr = log.get(12702) as any;
  console.log(`② 激活 #${i + 1}: res=${rr?.res} base_id=${rr?.base_id} msg=${rr?.msg ?? ''}`);
}
send(12701, {}); await wait(400);
r = log.get(12701) as any;
console.log(`③ 激活后: 已激活 ${(r?.tactics_list ?? []).length} 条 → ${(r?.tactics_list ?? []).map((t: any) => t.base_id).join(' ')}`);

const first = (r?.tactics_list ?? [])[0];
if (first) {
  send(12705, { base_id: first.base_id, hero_id: 1, pos: 1 }); await wait(400);
  const r5 = log.get(12705) as any;
  console.log(`④ 穿到武将1: res=${r5?.res} base_id=${r5?.base_id} pos=${r5?.pos}`);
  send(12704, { hero_id: 1 }); await wait(400);
  const r4 = log.get(12704) as any;
  console.log(`⑤ R12704 武将1 的战法: ${JSON.stringify(r4?.list)}`);
}
client.close();
process.exit(0);
