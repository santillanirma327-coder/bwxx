/**
 * 游历面板（`S30201` → `R30201`）实际回包 dump。
 * 用户报「点进去会变成乱屏」——先看服务端数据本身是否合理。
 *
 * 用法: node server/tools/travelDump.ts [ws://127.0.0.1:9001]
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

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  try {
    const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
    if (p) { pushed.push({ cmd, data: p as Record<string, unknown> }); hits.set(cmd, (hits.get(cmd) ?? 0) + 1); }
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(32768);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 40 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
  return undefined;
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
const rid = Number((pushed.filter((x) => x.cmd === 10000).pop()?.data as { rid?: bigint })?.rid ?? 100000000027);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`登录 rid=${rid}（用户号）\n`);

console.log('=== ① R30201 原始回包 ===');
const r = await ask(30201, {});
console.log(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2));

console.log('\n=== ② 回包顺序核对（★ 排序：未派遣在前 → rare_id 从高到低）===');
const evCfg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data/config/config/travel_data.json'), 'utf8')
) as Record<string, unknown>;
const ev2 = Object.values(evCfg['2'] as Record<string, { base_id: number; rare_id: number; event_name: string }>);
const ev1 = Object.values(evCfg['1'] as Record<string, { rare_id: number; travel_value: number; time: number }>);
console.log(`  travel_data#2（事件名）${ev2.length} 条, #1（稀有度）${ev1.length} 条`);
const list = ((r as { event_list?: { id: number; base_id: number; finish_time: number }[] })?.event_list ?? []);
let lastBusy = -1;
let sortedOk = true;
let prevRare = 99;
for (const e of list) {
  const cfg = ev2.find((x) => Number(x.base_id) === Number(e.base_id));
  const rare = Number(cfg?.rare_id ?? 0);
  const busy = e.finish_time > 0 ? 1 : 0;
  if (busy < lastBusy) sortedOk = false;
  if (busy === 0) {
    if (rare > prevRare) sortedOk = false;
    prevRare = rare;
  } else {
    prevRare = 99;
  }
  lastBusy = Math.max(lastBusy, busy);
  console.log(
    `  事件 id=${e.id} ${cfg?.event_name ?? '?'} 稀有度=★${rare} ` +
      `${busy ? '【已派遣】' : '可执行'} finish_time=${e.finish_time}`
  );
}
console.log(`  ★ event_list 长度=${list.length}`);
console.log(`  ★ 排序检查: ${sortedOk ? '✅ 正确（未派遣在前 + 品质高到低）' : '❌ 顺序不对'}`);
console.log(`  exe_id_list=${JSON.stringify((r as { exe_id_list?: unknown[] })?.exe_id_list)}`);
console.log(`  left_ref_times=${(r as { left_ref_times?: number })?.left_ref_times}  is_activity_open=${(r as { is_activity_open?: number })?.is_activity_open}`);

client.close();
process.exit(0);
