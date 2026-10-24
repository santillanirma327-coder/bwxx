/**
 * 验证「刷新掉军团」修复：
 *   1. 建号 → 建团（自动 18014 申请列表）
 *   2. 反复发 18014（模拟每次打开军团面板）→ **军团必须还在**
 *   3. 设阵型（S14010）→ 挑战副本（S18053）→ 不应再提示「请先布阵」
 *   4. 顺便核对 role.guild_job 是否为团长(2)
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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `fx_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `修${stamp % 10000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((seq.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1700);
send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
send(10110, { cmd: '设等级 120' }, 10110); await wait(500);
// 满足建团累计充值条件；只作用于脚本新建的测试账号。
const charge = await ask(12302, { type: 0, reward_id: 8 });
if (Number(charge?.res) !== 1) throw new Error('建团测试充值准备失败');

const gname = `修复团${stamp % 10000}`;
const r3 = await ask(18003, { name: gname, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`rid=${rid}  建团 res=${r3?.res}`);
if (Number(r3?.res) !== 1) throw new Error(`建团失败: ${r3?.msg}`);

let r = await ask(18000);
console.log(`建团后 R18000: id=${r?.guild_id} name="${r?.name}" post=${r?.post}（客户端团长职位为100）`);

/* ★ 核心：反复发 18014（模拟每次打开军团面板） */
console.log(`\n★ 连续发 5 次 18014（模拟打开军团面板 5 次）`);
for (let i = 1; i <= 5; i++) {
  const a = await ask(18014);
  const info = await ask(18000);
  const alive = Number(info?.guild_id ?? 0) > 0;
  console.log(`  第 ${i} 次: R18014 申请列表=${(a?.list ?? []).length} 条  →  军团 ${alive ? '还在 ✅' : '没了 ❌'} (id=${info?.guild_id})`);
  if (!alive) throw new Error('读取申请列表导致军团丢失');
}

/* 设阵型（客户端点「挑战」前的 S14010） */
const heroes = seq.filter(x => x.cmd === 20000).pop()?.data.list as { id: number }[];
if (!heroes?.length) throw new Error('缺少测试武将');
const formation = await ask(14010, { type: 1, sign: 0, list: heroes.slice(0, 3).map((h, i) => ({ pos: i + 1, id: h.id })) });
if (Number(formation?.res) !== 1) throw new Error('测试布阵失败');

/* 不布阵（st.deploy 为空）直接挑战 —— 应该用基础阵型放行 */
const f = await ask(18053, { id: 1 });
console.log(`\n★ 挑战副本（st.deploy 为空，但基础阵型有 3 人）`);
console.log(`  → res=${f?.res} 伤害=${f?.hurt} msg=${f?.msg ?? ''}`);
console.log(`  ${f?.res === 1 ? '✅ 不再提示「请先布阵」' : '❌ 仍然失败: ' + (f?.msg ?? '')}`);
if (Number(f?.res) !== 1) throw new Error(`军团挑战失败: ${f?.msg}`);

/* 再确认军团还在 */
r = await ask(18000);
console.log(`\n最终 R18000: id=${r?.guild_id} name="${r?.name}" post=${r?.post}`);
console.log(`申请列表协议 18014 收到 ${hits.get(18014) ?? 0} 次推送（不再有"退出军团"副作用）`);
client.close();
process.exit(0);
