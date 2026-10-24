/**
 * 活跃度宝箱验证（下标 1-based）：
 *   账号当前 active=30 → 只有第 1 个宝箱（门槛 25）可领
 *   点第 1 个（index=1）应成功；点第 2 个（index=2）应「活跃度不足」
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
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(8192);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 20 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

let r = await ask(30501);
console.log(`面板: active=${r?.active}/${r?.max_active}`);
console.log(`宝箱状态(0-based 数组顺序): ${((r?.active_list ?? []) as any[]).map((b, i) => `[${i}]status=${b.status}`).join(' ')}`);
console.log(`客户端点第 1 个宝箱 → 发 index=1；点第 4 个 → index=4`);

/* ① 点第 1 个宝箱（门槛 25，active ≥ 25 应成功） */
console.log(`\n① 领取第 1 个宝箱（S30504 index=1，门槛 25）`);
let res = await ask(30504, { index: 1 });
console.log(`   res=${res?.res} msg=${res?.msg ?? ''} index=${res?.index}`);
console.log(`   ${res?.res === 1 ? '✅ 成功（修前会去查门槛 50 的箱子 → 活跃度不足）' : '❌ ' + (res?.msg ?? '')}`);

r = await ask(30501);
console.log(`   宝箱状态: ${((r?.active_list ?? []) as any[]).map((b, i) => `[${i}]${b.status}`).join(' ')}  (2=已领)`);

/* ② 再点同一个 → 应「已领取」 */
console.log(`\n② 重复领取第 1 个宝箱`);
res = await ask(30504, { index: 1 });
console.log(`   res=${res?.res} msg=${res?.msg ?? ''}  ${res?.res === 0 ? '✅ 正确拒绝' : '⚠️ 应拒绝'}`);

/* ③ 点第 2 个（门槛 50，active=30 应不足） */
console.log(`\n③ 领取第 2 个宝箱（index=2，门槛 50，active=${r?.active}）`);
res = await ask(30504, { index: 2 });
console.log(`   res=${res?.res} msg=${res?.msg ?? ''}  ${res?.res === 0 ? '✅ 正确拒绝（活跃度不足）' : '⚠️ 不该成功'}`);

/* ④ 越界 */
console.log(`\n④ 越界 index=9`);
res = await ask(30504, { index: 9 });
console.log(`   res=${res?.res} msg=${res?.msg ?? ''}  ${res?.res === 0 ? '✅ 正确拒绝' : '⚠️'}`);
client.close();
process.exit(0);
