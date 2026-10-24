/** 军团捐献 + 技能树验证 */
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
const pushes: { cmd: number; data: Record<string, unknown> }[] = [];
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    log.set(cmd, p);
    if ([18022, 18024, 18027, 18010].includes(cmd)) pushes.push({ cmd, data: p });
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(1024);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** ★ BigInt 不能直接 `JSON.stringify`（会抛 "Do not know how to serialize a BigInt"） */
const js = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);

/* 先入团（团主是别的号，这里用申请+直接加入的团） */
send(18000, {}); await wait(400);
let info = log.get(18000) as any;
console.log(`当前状态: guild_id=${info?.guild_id} name="${info?.name}"`);
if (!Number(info?.guild_id ?? 0)) {
  // 建一个自由加入的团
  send(10110, { cmd: '获得非绑元宝 500000' }, 10110); await wait(300);
  send(10110, { cmd: '获得非绑铜钱 5000000' }, 10110); await wait(300);
  send(18003, { name: `捐献团${Date.now() % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
  await wait(600);
  send(18000, {}); await wait(400);
  info = log.get(18000) as any;
  console.log(`已建团: id=${info?.guild_id} name="${info?.name}" lev=${info?.lev}`);
}

send(10110, { cmd: '获得非绑铜钱 5000000' }, 10110); await wait(300);

/* ① 技能树 */
send(18030, {}); await wait(500);
const sk = log.get(18030) as any;
const careers = (sk?.list ?? []) as any[];
console.log(`\n① R18030 技能树: ${careers.length} 个职业  reset_count=${sk?.reset_count}`);
for (const c of careers.slice(0, 2)) {
  console.log(`   career=${c.career} 技能位: ${(c.pos_lev_list ?? []).map((p: any) => `pos${p.pos}=Lv${p.lev}`).join(' ')}`);
}

/* ② 普通捐献 */
pushes.length = 0;
send(18031, { career: 1 }); await wait(600);
const d1 = log.get(18031) as any;
console.log(`\n② 18031 普通捐献(career=1): res=${d1?.res} msg=${d1?.msg ?? ''}`);
for (const p of pushes) console.log(`   推送 ${p.cmd}: ${js(p.data)}`);

/* ③ 高级捐献 */
pushes.length = 0;
send(18032, { career: 2 }); await wait(600);
const d2 = log.get(18032) as any;
console.log(`\n③ 18032 高级捐献(career=2): res=${d2?.res} msg=${d2?.msg ?? ''}`);
for (const p of pushes) console.log(`   推送 ${p.cmd}: ${js(p.data)}`);

/* ④ 技能树变化 */
send(18030, {}); await wait(400);
const sk2 = log.get(18030) as any;
console.log(`\n④ 捐献后技能树:`);
for (const c of (sk2?.list ?? []).slice(0, 2)) {
  console.log(`   career=${c.career} pos1=Lv${(c.pos_lev_list ?? [])[0]?.lev}`);
}

/* ⑤ 军团经验/等级 */
send(18000, {}); await wait(400);
const info2 = log.get(18000) as any;
console.log(`\n⑤ 军团: lev=${info2?.lev} exp=${info2?.exp}`);
client.close();
process.exit(0);
