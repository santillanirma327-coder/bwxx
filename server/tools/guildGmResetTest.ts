/**
 * 验证：
 *   1. GM `重置每日次数 军团` 能重置军团副本/BOSS 次数
 *   2. `dungeon.chapter` 跨重启保留（这次重启前已是 chapter=2）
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

const g0 = await ask(18000);
console.log(`① 重启后军团: id=${g0?.guild_id} "${g0?.name}" post=${g0?.post}`);

/** ★ 关键：重启后章节是否保留 */
const p1 = await ask(18050);
const gd1 = await ask(18040);
console.log(`\n② ★ 重启后副本进度: 当前章节=${p1?.cur_id}  已通关=${((p1?.list ?? []) as any[]).filter((x) => x.is_fin).length}/65`);
console.log(`   剩余次数=${gd1?.count}/${gd1?.max_count}  （重启前是 chapter=2, used=1）`);
console.log(`   ${Number(p1?.cur_id ?? 0) >= 2 ? '✅ 章节跨重启保留（不再回到第 1 章）' : '❌ 回到了第 1 章'}`);

/** ② GM 重置 */
console.log(`\n③ GM 重置每日次数 军团`);
send(10110, { cmd: '重置每日次数 军团' }, 10110); await wait(700);
const p2 = await ask(18040);
console.log(`   重置后剩余次数=${p2?.count}/${p2?.max_count}`);

/** ③ 打一次看进度推进 */
const r51a = await ask(18051, { id: Number(p1?.cur_id ?? 1) });
console.log(`\n④ R18051 第${r51a?.id}章: hp=${r51a?.hp} hp_max=${r51a?.hp_max} → ${Math.ceil((Number(r51a?.hp ?? 0) / Math.max(1, Number(r51a?.hp_max ?? 1))) * 100)}%`);
const f = await ask(18053, { id: 0 });
console.log(`   挑战: res=${f?.res} 伤害=${f?.hurt} msg=${f?.msg ?? ''}`);
const p3 = await ask(18050);
const gd3 = await ask(18040);
console.log(`   挑战后: 章节=${p3?.cur_id}  剩余次数=${gd3?.count}/${gd3?.max_count}`);
const r51b = await ask(18051, { id: Number(p3?.cur_id ?? 1) });
console.log(`   R18051 新的当前章(${r51b?.id}): hp=${r51b?.hp}/${r51b?.hp_max}  → ${Math.ceil((Number(r51b?.hp ?? 0) / Math.max(1, Number(r51b?.hp_max ?? 1))) * 100)}%`);
client.close();
process.exit(0);
