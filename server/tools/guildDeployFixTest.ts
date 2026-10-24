/**
 * 精确验证「请先布阵」修复：用**测试号真实拥有的武将 id** 设阵型。
 * （之前的测试发了 44/129/31，但新号只有 1 个武将，全被过滤 → pos 空 → 误判为测试失败）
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
  /** ★ 协议表里没有这个号就别发（否则 codec 会抛 "schema is not iterable"） */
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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `dp_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `阵${stamp % 10000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((seq.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1700);
send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
send(10110, { cmd: '设等级 120' }, 10110); await wait(500);
/** 抽/给几个武将，凑够能上阵的 */
send(10110, { cmd: '获得武将 44' }, 10110); await wait(400);
send(10110, { cmd: '获得武将 129' }, 10110); await wait(400);
send(10110, { cmd: '获得武将 31' }, 10110); await wait(400);

/** 读真实武将 id */
const heroes = await ask(12201);
const ids = ((heroes?.heroes ?? heroes?.list ?? []) as any[]).map((h) => Number(h.id)).slice(0, 3);
console.log(`rid=${rid}  实际武将 id: ${ids.join(' ') || '(无)'}`);

const r3 = await ask(18003, { name: `阵团${stamp % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`建团 res=${r3?.res}`);

/* 用真实武将 id 设阵型 */
if (ids.length > 0) {
  const list = ids.map((id, i) => ({ pos: i + 1, id }));
  const r10 = await ask(14010, { sign: 10, list });
  console.log(`\nS14010 设阵型 ${list.length} 人 → res=${r10?.res}`);
  /** 读回确认 */
  const back = await ask(14012, { type: 1, sign: 10 });
  const pos = (back?.list ?? []) as any[];
  console.log(`R14012 回读: ${pos.length} 人  ${pos.map((p: any) => `pos${p.pos}=${p.id}`).join(' ')}`);
} else {
  console.log('\n⚠️ 没有武将可用，改用副本布阵位 (18041) 验证');
}

/* ① 只用基础阵型挑战（st.deploy 为空） */
const f1 = await ask(18053, { id: 0 });
console.log(`\n① 挑战（st.deploy 为空，基础阵型有 ${ids.length} 人）`);
console.log(`   → res=${f1?.res} 伤害=${f1?.hurt} msg=${f1?.msg ?? ''}`);

/* ② 再用副本布阵位（18041）后挑战 */
for (let pos = 1; pos <= Math.min(3, ids.length); pos++) await ask(18041, { pos, base_id: 100000 + pos });
const gd = await ask(18040);
console.log(`\n② 用 18041 布阵后: 我的布阵=${(gd?.my_list ?? []).length} 个  剩余次数=${gd?.count}/${gd?.max_count}`);
const f2 = await ask(18053, { id: 1 });
console.log(`   挑战 → res=${f2?.res} 伤害=${f2?.hurt} msg=${f2?.msg ?? ''}`);

const gd2 = await ask(18040);
console.log(`\n③ 剩余次数=${gd2?.count}/${gd2?.max_count}（应从 3 递减）`);
client.close();
process.exit(0);
