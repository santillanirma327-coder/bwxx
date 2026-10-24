/**
 * 「恭喜获得」弹窗覆盖验证（R17021 notice_type=1）
 * 覆盖：神器搜寻 / 集市购买 / 日常任务领奖 / 活跃宝箱 / 副本通关 / 成就领奖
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
const popups: { notice_type: number; list: { base_id: number; num: number }[] }[] = [];
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    seq.push({ cmd, data: p });
    hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    if (cmd === 17021) popups.push(p as unknown as { notice_type: number; list: { base_id: number; num: number }[] });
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
let ok = 0;
let fail = 0;
function report(tag: string, from: number): void {
  const newOnes = popups.slice(from);
  const n1 = newOnes.filter((p) => p.notice_type === 1).length;
  if (n1 > 0) {
    ok++;
    const p = newOnes.find((x) => x.notice_type === 1)!;
    console.log(`  ✅ ${tag}: 弹窗 ${n1} 个，道具 ${(p.list ?? []).length} 种 (${(p.list ?? []).slice(0, 4).map((x) => `${x.base_id}×${x.num}`).join(' ')})`);
  } else {
    fail++;
    console.log(`  ⚠️ ${tag}: 没有 notice_type=1 弹窗`);
  }
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);
send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
send(10110, { cmd: '重置每日次数' }, 10110); await wait(700);

console.log('=== 「恭喜获得」弹窗覆盖检查 ===');

/* ① 神器搜寻 */
let mark = popups.length;
await ask(31402, { type: 1 });
report('神器搜寻', mark);

/* ② 集市购买 */
mark = popups.length;
const mk = await ask(12110, { type: 3 });
const items = ((mk?.list ?? []) as any[]).filter((x) => !x.is_buy);
if (items.length > 0) {
  const cheapest = [...items].sort((a, b) => a.price - b.price)[0];
  await ask(12111, { type: 3, pos: cheapest.pos });
  report('集市购买', mark);
} else {
  console.log('  - 集市无可买商品，跳过');
}

/* ③ 日常任务领奖 */
mark = popups.length;
const t = await ask(30501);
const claimable = ((t?.task_list ?? []) as any[]).filter((x) => x.status === 1);
if (claimable.length > 0) {
  await ask(30503, { task_id: claimable[0].task_id });
  report('日常任务领奖', mark);
} else {
  console.log('  - 日常任务没有可领取的，跳过');
}

/* ④ 活跃宝箱 */
mark = popups.length;
const t2 = await ask(30501);
const boxReady = ((t2?.active_list ?? []) as any[]).findIndex((b) => b.status === 1);
if (boxReady >= 0) {
  await ask(30504, { index: boxReady + 1 });
  report('活跃宝箱', mark);
} else {
  console.log(`  - 没有可领宝箱（active=${t2?.active}），跳过`);
}

/* ⑤ 副本通关（type=2 金币副本） */
mark = popups.length;
await ask(10110, { cmd: '重置每日次数 副本' });
await wait(400);
const d = await ask(11004, { type: 2 });
const dun = ((d?.dungeon_list ?? []) as any[])[0];
if (dun) {
  const r = await ask(11001, { dungeon_id: Number(dun.dungeon_id) });
  report(`副本通关(id=${dun.dungeon_id}, res=${r?.res})`, mark);
} else {
  console.log('  - 副本列表为空，跳过');
}

/* ⑥ 成就领奖 */
mark = popups.length;
const ac = await ask(12501);
const acList = (ac?.achieve_list ?? []) as any[];
const acReady = acList.find((x) => x.status === 1);
if (acReady) {
  await ask(12503, { id: Number(acReady.id) });
  report('成就领奖', mark);
} else {
  console.log(`  - 没有可领成就（共 ${acList.length} 条），跳过`);
}

console.log(`\n=== 结果: ${ok} 项通过 / ${fail} 项无弹窗 ===`);
console.log(`共收到 ${popups.length} 个 17021 包，notice_type: ${[...new Set(popups.map((p) => p.notice_type))].sort().join(',')}`);
client.close();
process.exit(0);
