/**
 * 日常任务 / 成就领奖的「恭喜获得」弹窗（先重置领取状态再验）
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
function report(tag: string, from: number): boolean {
  const n1 = popups.slice(from).filter((p) => p.notice_type === 1);
  if (n1.length > 0) {
    const p = n1[0];
    console.log(`  ✅ ${tag}: 弹窗 ${n1.length} 个，道具 ${(p.list ?? []).length} 种 (${(p.list ?? []).slice(0, 5).map((x) => `${x.base_id}×${x.num}`).join(' ')})`);
    return true;
  }
  console.log(`  ❌ ${tag}: 没有 notice_type=1 弹窗`);
  return false;
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

/** 先把已领取的重置成可领取 */
console.log('重置领取状态…');
send(10110, { cmd: '重置领取状态' }, 10110);
await wait(900);

let ok = 0;
let fail = 0;

/* ① 日常任务领奖 */
let mark = popups.length;
const t = await ask(30501);
const claimable = ((t?.task_list ?? []) as any[]).filter((x) => x.status === 1);
console.log(`\n① 日常任务可领取 ${claimable.length} 条`);
if (claimable.length > 0) {
  const r = await ask(30503, { task_id: claimable[0].task_id });
  console.log(`   领取 #${claimable[0].task_id}: res=${r?.res} msg=${r?.msg ?? ''}`);
  report('日常任务领奖', mark) ? ok++ : fail++;
} else {
  console.log('   (仍无，跳过)');
}

/* ② 活跃宝箱 */
mark = popups.length;
const t2 = await ask(30501);
console.log(`\n② 活跃度=${t2?.active}/100  宝箱状态=${((t2?.active_list ?? []) as any[]).map((b) => b.status).join(',')}`);
const idx = ((t2?.active_list ?? []) as any[]).findIndex((b) => b.status !== 2);
if (idx >= 0) {
  const r = await ask(30504, { index: idx + 1 });
  console.log(`   领第 ${idx + 1} 个宝箱: res=${r?.res} msg=${r?.msg ?? ''}`);
  if (r?.res === 1) report('活跃宝箱', mark) ? ok++ : fail++;
} else {
  console.log('   (全部已领，跳过)');
}

/* ③ 成就领奖 */
mark = popups.length;
const ac = await ask(12501);
const acList = (ac?.achieve_list ?? []) as any[];
const acReady = acList.filter((x) => x.status === 1);
console.log(`\n③ 成就可领取 ${acReady.length} 条（共 ${acList.length}）`);
if (acReady.length > 0) {
  const r = await ask(12503, { id: Number(acReady[0].id) });
  console.log(`   领取 #${acReady[0].id}: res=${r?.res} msg=${r?.msg ?? ''}`);
  report('成就领奖', mark) ? ok++ : fail++;
} else {
  console.log('   (无，跳过)');
}

console.log(`\n=== 本轮 ${ok} 通过 / ${fail} 失败 ===`);
console.log(`累计收到 ${popups.length} 个 17021 包`);
client.close();
process.exit(0);
