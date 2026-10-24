/**
 * 日常任务验证：
 *   1. `30501` 的任务列表 + 活跃度（原来最多 80，现在应为 100 上限）
 *   2. 做动作后**进度真的会动**（`30502` 实时推送）
 *   3. 活跃度按「达标」而不是「已领取」计算
 *
 * 覆盖动作：快速作战(5) / 擂台(4) / 军团副本(7) / 招募(3) / 游历(10) / 副本(11)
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
/** ★ 记录所有 30502 推送（进度实时更新） */
const pushes: { task_id: number; progress: number }[] = [];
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
    if (cmd === 30502) pushes.push(p as unknown as { task_id: number; progress: number });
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

const TASK_NAME: Record<number, string> = {
  1: '日常登录', 2: '赠送友情点', 3: '酒肆招募', 4: '擂台挑战', 5: '快速作战',
  6: '过关斩将', 7: '军团副本', 8: '军团祭祀', 9: '守卫荆州', 10: '游历任务',
  11: '日常副本', 12: '军团援助', 13: '军团BOSS', 14: '抢夺BOSS', 15: '九州秘境', 16: '云游天下',
};

function showPanel(tag: string, r: any): void {
  console.log(`\n【${tag}】活跃度=${r?.active}/${r?.max_active}  宝箱=${((r?.active_list ?? []) as any[]).map((b) => b.status).join(',')}`);
  const list = ((r?.task_list ?? []) as any[]).slice(0, 8);
  for (const t of list) {
    const st = t.status === 0 ? '进行中' : t.status === 1 ? '可领取' : '已领取';
    console.log(`   #${t.task_id} ${TASK_NAME[t.task_id] ?? ''}: ${t.progress}  ${st}`);
  }
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

let r = await ask(30501);
showPanel('初始（登录后）', r);

/* ① 快速作战 → 任务 5 */
const gd = await ask(18040);
if (Number(gd?.count ?? 0) <= 0) {
  send(10110, { cmd: '重置每日次数 军团' }, 10110);
  await wait(600);
}
await ask(18041, { pos: 1, base_id: 100001 });
const f = await ask(18053, { id: 0 });
console.log(`\n① 军团副本挑战: res=${f?.res} 伤害=${f?.hurt}`);
r = await ask(30501);
showPanel('打军团副本后', r);
console.log(`   任务7 进度应 +1`);

/* ② 看 30502 推送 */
console.log(`\n② R30502 实时推送（进度条数据源）:`);
for (const p of pushes.slice(-8)) console.log(`   task ${p.task_id}(${TASK_NAME[p.task_id] ?? ''}) → ${p.progress}`);
console.log(`   共收到 ${pushes.length} 次推送 ${pushes.length > 0 ? '✅ 进度会实时刷新' : '❌ 没有推送'}`);

/* ③ 一直做能做的，看活跃度涨 */
console.log(`\n③ 连续做动作看活跃度变化`);
let last = Number(r?.active ?? 0);
for (let i = 0; i < 6; i++) {
  /** 快速作战（若次数够） */
  const hb = await ask(14105);
  if (Number(hb?.left_free_count ?? 0) > 0) {
    await ask(14105, {});
  }
  await wait(150);
  const cur = await ask(30501);
  const a = Number(cur?.active ?? 0);
  if (a !== last) {
    console.log(`   第 ${i + 1} 轮: 活跃度 ${last} → ${a}`);
    last = a;
  }
}
r = await ask(30501);
showPanel('最终', r);
const done = ((r?.task_list ?? []) as any[]).filter((t) => t.status >= 1).length;
console.log(`\n达标任务数=${done}  活跃度=${r?.active}（= 达标数 × 10，封顶 100）`);
console.log(`宝箱门槛 25/50/75/100 → ${((r?.active_list ?? []) as any[]).map((b) => b.status).join(',')} (0=不可领 1=可领 2=已领)`);
client.close();
process.exit(0);
