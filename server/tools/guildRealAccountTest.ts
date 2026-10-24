/**
 * 用真实账号（account=1, rid=100000000027）验证：
 *   1. 军团还在（反复发 18014 不掉团）
 *   2. 军团副本能挑战（用已有的基础阵型）
 */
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
const seq: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) { seq.push({ cmd, data: p }); hits.set(cmd, (hits.get(cmd) ?? 0) + 1); }
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(4096);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 18 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

let r = await ask(18000);
console.log(`① 当前军团: id=${r?.guild_id} name="${r?.name}" post=${r?.post} 人数=${r?.mem_num}/${r?.max_mem_num}`);

console.log(`\n② 连续发 3 次 18014（模拟打开军团面板）`);
for (let i = 1; i <= 3; i++) {
  const a = await ask(18014);
  const info = await ask(18000);
  console.log(`   第 ${i} 次: 申请列表=${(a?.list ?? []).length} 条 → 军团 ${Number(info?.guild_id ?? 0) > 0 ? '还在 ✅' : '没了 ❌'}`);
}

console.log(`\n③ 军团副本状态`);
const gd = await ask(18040);
console.log(`   剩余次数=${gd?.count}/${gd?.max_count}  我的布阵=${(gd?.my_list ?? []).length} 个`);

console.log(`\n④ 挑战副本`);
const f = await ask(18053, { id: 0 });
console.log(`   S18053 {id:0} → res=${f?.res} 伤害=${f?.hurt} msg=${f?.msg ?? ''}`);
const f2 = await ask(18053, { id: 1 });
console.log(`   S18053 {id:1} → res=${f2?.res} 伤害=${f2?.hurt} msg=${f2?.msg ?? ''}`);

const gd2 = await ask(18040);
console.log(`\n⑤ 挑战后剩余次数=${gd2?.count}/${gd2?.max_count}`);
r = await ask(18000);
console.log(`   军团: id=${r?.guild_id} name="${r?.name}"（应保持不变）`);
client.close();
process.exit(0);
