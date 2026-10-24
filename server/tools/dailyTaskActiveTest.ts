/**
 * 验证日常任务修复：
 *   1. `R30501` 的 `active` 是否正确（活跃度条数据源）
 *   2. **不再发 `R30505`**（它会用 undefined 覆盖客户端的 curActive → 界面 0/100）
 *   3. `R30502` 进度推送正常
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

const before30505 = hits.get(30505) ?? 0;
const r = await ask(30501);
console.log(`① R30501: active=${r?.active} max_active=${r?.max_active}  任务数=${(r?.task_list ?? []).length}`);
console.log(`   宝箱状态: ${((r?.active_list ?? []) as any[]).map((b) => b.status).join(',')}  (0=不足 1=可领 2=已领)`);
const list = (r?.task_list ?? []) as any[];
console.log(`   非零进度的任务: ${list.filter((t) => t.progress > 0).map((t) => `#${t.task_id}=${t.progress}(st${t.status})`).join(' ')}`);

/** ★ 关键：30505 必须**没有**被发出来 */
await ask(30501);
await wait(500);
const after30505 = hits.get(30505) ?? 0;
console.log(`\n② ★ R30505 检查: 修前收到 ${before30505} 次，现在 ${after30505} 次`);
console.log(`   ${after30505 === before30505 ? '✅ 已不再发送（不会再把活跃度覆盖成 0）' : '❌ 还在发！'}`);

/** 做一次动作看 30502 */
console.log(`\n③ 触发一次进度上报（快速作战）`);
/** 先把快速作战次数补上（测试号可能已用完）—— 用**全量**重置 */
send(10110, { cmd: '重置每日次数' }, 10110);
await wait(600);
const before = hits.get(30502) ?? 0;
const hb = await ask(14105);
console.log(`   快速作战: res=${hb?.res} 剩余免费=${hb?.left_free_count} 剩余购买=${hb?.left_buy_count}`);
await wait(400);
const pushes = seq.filter((x) => x.cmd === 30502).slice(-4);
console.log(`   R30502 推送: ${pushes.map((p) => `#${(p.data as any).task_id}→${(p.data as any).progress}`).join(' ') || '(无)'}`);
console.log(`   ${(hits.get(30502) ?? 0) > before ? '✅ 进度实时推送正常' : '⚠️ 没有推送（可能快速作战没执行成功）'}`);

const r2 = await ask(30501);
console.log(`\n④ 再查面板: active=${r2?.active}（应随达标数变化）`);
const l2 = (r2?.task_list ?? []) as any[];
console.log(`   任务5 快速作战: ${l2.find((t) => t.task_id === 5)?.progress ?? 0}/5`);
client.close();
process.exit(0);
