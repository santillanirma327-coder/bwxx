/** 大汉皇陵验证：进界面 → 网格 → 选武将 → 探索 → 挑战 → 采集 → 答题 → 猜拳 */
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
  const w = new ByteWriter(2048);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const js = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);

/* ① 进界面（全量快照） */
send(11060, { sign: 1 }); await wait(700);
const s = log.get(11060) as any;
console.log(`① R11060 快照: sign=${s?.sign} 层=${s?.cur_layer} 击杀=${s?.kill_num} 结束时间=${s?.end_time}`);
console.log(`   网格: ${(s?.grid_list ?? []).length} 格`);
const grid = (s?.grid_list ?? []) as any[];
const byType = new Map<number, number>();
for (const g of grid) byType.set(g.etype, (byType.get(g.etype) ?? 0) + 1);
console.log(`   事件分布: ${[...byType.entries()].sort((a, b) => a[0] - b[0]).map(([t, n]) => `etype${t}×${n}`).join(' ')}`);
console.log(`   已解锁: ${grid.filter((g) => g.is_open).length} 格`);
console.log(`   武将: ${(s?.hero_list ?? []).length} 人  ${(s?.hero_list ?? []).map((h: any) => `${h.name}(hp=${h.hp}/${h.hp_max})`).join(' ')}`);
console.log(`   药水: 生命${s?.life_potion} 灵魂${s?.soul_potion} 商贩令${s?.call_shop}`);
console.log(`   击杀进度: ${(s?.kill_process_list ?? []).length} 档`);

/* ② 网格增量包 */
const g64 = log.get(11064) as any;
console.log(`\n② R11064 网格增量: ${(g64?.grid_list ?? []).length} 格`);

/* ③ 选武将 */
const h0 = (s?.hero_list ?? [])[0];
if (h0) {
  send(11075, { hero_id: Number(h0.id) }); await wait(500);
  const r = log.get(11075) as any;
  const r76 = log.get(11076) as any;
  console.log(`\n③ 选武将 ${h0.name}(id=${h0.id}): res=${r?.res}  列表${(r76?.hero_list ?? []).length} 人  select=${r76?.select_hero_id}`);
}

/* ④ 探索一个已解锁的非战斗格 */
const openable = grid.find((g) => g.is_open && g.etype !== 1 && g.etype !== 8 && !g.is_fin);
if (openable) {
  send(11063, { grid_id: openable.id }); await wait(500);
  const r = log.get(11063) as any;
  console.log(`\n④ 探索 grid=${openable.id}(etype=${openable.etype}): res=${r?.res} msg=${r?.msg ?? ''}`);
  const g2 = log.get(11064) as any;
  console.log(`   探索后解锁: ${(g2?.grid_list ?? []).filter((g: any) => g.is_open).length} 格`);
} else console.log('\n④ 没有可探索的格子');

/* ⑤ 挑战守陵卫 */
const guard = grid.find((g) => g.etype === 1 || g.etype === 8);
if (guard) {
  /* 先解锁它（借探索相邻格） */
  send(11063, { grid_id: guard.id }); await wait(400);
  let rg = log.get(11063) as any;
  console.log(`\n⑤ 挑战守陵卫 grid=${guard.id}: 首次 = res=${rg?.res} msg=${rg?.msg ?? ''}`);
  send(11077, { grid_id: guard.id }); await wait(600);
  rg = log.get(11077) as any;
  console.log(`   挑战结果: res=${rg?.res} msg=${rg?.msg ?? ''}`);
  const prog = log.get(11085) as any;
  console.log(`   击杀进度: kill_num=${prog?.kill_num} 档位=${(prog?.kill_process_list ?? []).length}`);
} else console.log('\n⑤ 本层没有守陵卫');

/* ⑥ 采集 */
const coll = grid.find((g) => g.etype === 2 && g.is_open && !g.is_fin);
if (coll) {
  send(11091, { grid_id: coll.id }); await wait(500);
  const r = log.get(11091) as any;
  console.log(`\n⑥ 采集 grid=${coll.id}: res=${r?.res} msg=${r?.msg ?? ''}`);
} else console.log('\n⑥ 没有可采集的格子（已解锁范围内）');

/* ⑦ 答题 */
const quiz = grid.find((g) => g.etype === 3 && g.is_open);
if (quiz) {
  send(11069, { grid_id: quiz.id }); await wait(500);
  const q = log.get(11069) as any;
  console.log(`\n⑦ 答题 grid=${quiz.id}: 题干="${String(q?.desc ?? '').slice(0, 30)}" 选项=${[q?.option1, q?.option2, q?.option3, q?.option4].filter(Boolean).join('/')}`);
  if (q?.desc) {
    send(11070, { grid_id: quiz.id, answer: 1 }); await wait(500);
    const a = log.get(11070) as any;
    console.log(`   提交答案1: res=${a?.res} 正确答案=${a?.real_answer} msg=${a?.msg ?? ''}`);
  }
} else console.log('\n⑦ 没有可答题的格子（已解锁范围内）');

/* ⑧ 猜拳 */
const rps = grid.find((g) => g.etype === 5 && g.is_open);
if (rps) {
  send(11074, { grid_id: rps.id, bet: 1, guess: 0 }); await wait(500);
  const r = log.get(11074) as any;
  console.log(`\n⑧ 猜拳 grid=${rps.id}: res=${r?.res} 对手出=${r?.tar_guess} msg=${r?.msg ?? ''}`);
} else console.log('\n⑧ 没有可猜拳的格子（已解锁范围内）');

console.log(`\n(调试) 收到的包: ${[...log.keys()].sort((a, b) => a - b).join(' ')}`);
void js;
client.close();
process.exit(0);
