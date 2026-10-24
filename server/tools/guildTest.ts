/** 军团系统验证：创建 → 搜索 → 申请 → 成员 → 公告 → 退出 */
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

/** 一个"玩家"= 一条连接 */
function mkClient(): { client: WsClient; log: Map<number, Record<string, unknown>>; send: (c: number, d?: Record<string, unknown>) => void } {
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
  const send = (cmd: number, data: Record<string, unknown> = {}): void => {
    const schema = sendTable[cmd];
    if (!schema) return;
    const w = new ByteWriter(1024);
    encode(schema, data, w, { fillDefaults: true });
    client.sendBinary(packFrame(cmd, w.toBuffer()));
  };
  return { client, log, send };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 建号并进场 */
async function login(account: string, name: string): Promise<{ c: ReturnType<typeof mkClient>; rid: number }> {
  const c = mkClient();
  await c.client.connect();
  c.send(10012, {}); await wait(250);
  c.send(10000, { account, pf: 'release', zoneid: 1 }); await wait(450);
  c.send(10004, { realm: 0, career: 0, sex: 1, name, reg_pf: 'release', zone_id: 1 }); await wait(450);
  const rid = Number((c.log.get(10004) as { id?: bigint })?.id ?? 0);
  c.send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1400);
  return { c, rid };
}

const stamp = Date.now() % 1000000;
const A = await login(`gu_a_${stamp}`, `团${stamp % 10000}`);
console.log(`玩家A rid=${A.rid}`);
A.c.send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
A.c.send(10110, { cmd: '设等级 60' }, 10110); await wait(400);

/* ① 空面板 */
A.c.send(18000, {}); await wait(400);
let r = A.c.log.get(18000) as any;
console.log(`\n① 未入团 R18000: guild_id=${r?.guild_id} name="${r?.name}" max_mem=${r?.max_mem_num}`);

/* ② 创建军团 */
const gname = `测试军团${stamp % 1000}`;
A.c.send(18003, { name: gname, board: '欢迎加入', join_type: 1, need_lev: 1, flag_id: 1, banner: '' }); await wait(600);
let r3 = A.c.log.get(18003) as any;
console.log(`② 创建军团「${gname}」: res=${r3?.res} msg=${r3?.msg ?? ''}`);

A.c.send(18000, {}); await wait(400);
r = A.c.log.get(18000) as any;
console.log(`   创建后 R18000: id=${r?.guild_id} name="${r?.name}" lev=${r?.lev} 人数=${r?.mem_num}/${r?.max_mem_num} post=${r?.post}`);

/* ③ 搜索 */
A.c.send(18002, { name: '测试军团' }); await wait(400);
const r2 = A.c.log.get(18002) as any;
console.log(`③ 搜索「测试军团」: 命中 ${(r2?.guild_list ?? []).length} 个  ${(r2?.guild_list ?? []).map((g: any) => g.name + '(id=' + g.guild_id + ')').join(' ')}`);

/* ④ 成员列表 */
A.c.send(18001, {}); await wait(400);
const r1 = A.c.log.get(18001) as any;
console.log(`④ 成员列表: ${(r1?.members ?? []).length} 人  ${(r1?.members ?? []).map((m: any) => `${m.name}(post=${m.post},fc=${m.fc})`).join(' ')}`);

/* ⑤ 改公告 */
A.c.send(18012, { content: '公告已更新 test' }); await wait(400);
const r12 = A.c.log.get(18012) as any;
console.log(`⑤ 改公告: res=${r12?.res} content="${r12?.content}"`);

/* ⑥ 玩家B 申请（审批制） */
const B = await login(`gu_b_${stamp}`, `员${stamp % 10000}`);
console.log(`\n玩家B rid=${B.rid}`);
B.c.send(18002, { name: gname }); await wait(400);
const gid = Number(((B.c.log.get(18002) as any)?.guild_list ?? [])[0]?.guild_id ?? 0);
B.c.send(18004, { id: BigInt(gid) }); await wait(500);
const r4 = B.c.log.get(18004) as any;
console.log(`⑥ B 申请加入(id=${gid}): res=${r4?.res} msg=${r4?.msg ?? ''}`);
B.c.send(18000, {}); await wait(400);
const bInfo = B.c.log.get(18000) as any;
console.log(`   B 的 R18000: guild_id=${bInfo?.guild_id} name="${bInfo?.name}"（审批制应还没进）`);

/* ⑦ 团长同意 */
A.c.send(18005, {}); await wait(600);
const r5 = A.c.log.get(18005) as any;
console.log(`⑦ 团长同意: res=${r5?.res} msg=${r5?.msg ?? ''}`);
A.c.send(18001, {}); await wait(400);
const r1b = A.c.log.get(18001) as any;
console.log(`   成员列表: ${(r1b?.members ?? []).map((m: any) => `${m.name}(post=${m.post})`).join(' ')}`);

/* ⑧ 退出 */
B.c.send(18014, {}); await wait(500);
const r14 = B.c.log.get(18014) as any;
console.log(`⑧ B 退出: R18014 回 list=${(r14?.list ?? []).length} 人  ${JSON.stringify((r14?.list ?? []).map((x: any) => x.name))}`);

A.c.send(18001, {}); await wait(400);
const r1c = A.c.log.get(18001) as any;
console.log(`   退出后人数: ${(r1c?.members ?? []).length}`);

A.c.client.close();
B.c.client.close();
process.exit(0);
