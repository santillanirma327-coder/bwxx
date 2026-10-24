/** 充值 + VIP + 特权商城 验证 */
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
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1400);

console.log('=== ① 充值概况 R12301 ===');
send(12301, {}); await wait(500);
let r = log.get(12301) as any;
console.log(`  is_reward_dfc=${r?.is_reward_dfc} six_time=${r?.six_time} hundred_time=${r?.hundred_time} 奖励记录=${(r?.reward_his ?? []).length}`);
console.log((r ? '  ✅ 有数据（原来走默认兜底全是 0）' : '  ❌ 没回包'));

console.log('\n=== ② 执行充值 S12302（商品 1 = 6元档）===');
const goldBefore = 0;
send(12302, { type: 0, reward_id: 1 }); await wait(600);
r = log.get(12302) as any;
console.log(`  res=${r?.res} reward_id=${r?.reward_id} msg=${r?.msg ?? ''}`);

console.log('\n=== ③ VIP 面板 R12401 ===');
send(12401, {}); await wait(500);
r = log.get(12401) as any;
console.log(`  vip_lv=${r?.vip_lv} 任务数=${(r?.task_list ?? []).length} 已购礼包=${(r?.buy_list ?? []).length}`);
for (const t of (r?.task_list ?? []).slice(0, 4)) console.log(`     task ${t.task_id}: progress=${t.progress} status=${t.status}`);

console.log('\n=== ④ 特权商城 R31001 ===');
send(31001, {}); await wait(400);
r = log.get(31001) as any;
console.log(`  已购特权 ${(r?.privilege_list ?? []).length} 个`);

console.log('\n=== ⑤ 购买特权（挂机快速作战的「前往激活」走这里）S31002 ===');
send(31002, { gift_id: 72 }); await wait(500);
r = log.get(31002) as any;
console.log(`  res=${r?.res} gift_id=${r?.gift_id} expire_date=${r?.expire_date} msg=${r?.msg ?? ''}`);
send(31001, {}); await wait(400);
r = log.get(31001) as any;
console.log(`  购买后: ${JSON.stringify(r?.privilege_list)}`);
void goldBefore;
client.close();
process.exit(0);
