/**
 * 军团副本（18040~18054）+「军团 BOSS 走 312xx」的手工探针（**只看输出，不做断言**）。
 * 流程：建号 → 建团 → 布阵 → 挑战副本 → 看伤害 → 进度 → 打 BOSS → 排行
 *
 * ⚠️ **2026-10-04 纠正本文件里的老标签**：
 * - `18051/18052/18055/18057` 不是"军团 BOSS"，它们是 **`GdDgnUi`（军团副本）** 的协议
 *   （`18051` 血条、`18052` 面板信息、`18055` 鼓舞、`18056` 集结、`18057` 买次数、`18054` 扫荡）。
 * - 军团 BOSS 的协议是 **`31201~31213`**（`boss.ts`），本文件第 ⑦ 步发的 `18053 {id:0}` 走的是副本分流。
 * - **带断言的正式回归见 `server/tools/guildPanelTest.ts`（46/0）**；这份只用来肉眼看数值。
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
const log = new Map<number, Record<string, unknown>>();
const hits = new Map<number, number>();
/**
 * ★ 收发包**同号**时会互相覆盖（如 `S18053`/`R18053`），
 *   所以额外按**时序**存一份，测试里用 `last()` 取最近收到的那个包。
 */
const seq: { cmd: number; data: Record<string, unknown> }[] = [];
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) {
      log.set(cmd, p);
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
      seq.push({ cmd, data: p });
    }
  } catch { /* ignore */ }
});
/** 取最后一次收到的某个包 */
const last = (cmd: number): any => {
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
};
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(4096);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}, ms = 800): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 16 && (hits.get(cmd) ?? 0) === before; i++) await wait(ms / 16);
  return log.get(cmd) as any;
}
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `gd_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `团${stamp % 10000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((log.get(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1600);
console.log(`rid=${rid}`);
send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
send(10110, { cmd: '设等级 120' }, 10110); await wait(500);
/** ★ 建团门槛：累计充值 ≥ 30 元（`GUILD_CREATE_MIN_CHARGE`）—— 少了这步 `18003` 会回 res=0 */
send(10110, { cmd: '模拟后台充值 30' }, 10110); await wait(500);

/* 建团 */
const gname = `副本团${stamp % 10000}`;
const r3 = await ask(18003, { name: gname, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`\n建团: res=${r3?.res}`);

/* ① 军团副本信息 */
let r = await ask(18040);
console.log(`\n① R18040 军团副本:`);
console.log(`   剩余次数=${r?.count}/${r?.max_count}  特权次数=${r?.vip_count}/${r?.max_vip_count}  最终奖励=${r?.is_final_reward}`);
console.log(`   我的布阵: ${(r?.my_list ?? []).length} 个   全团布阵: ${(r?.list ?? []).length} 个`);

/* ② 布阵（5 个位置） */
for (let pos = 1; pos <= 3; pos++) {
  const rr = await ask(18041, { pos, base_id: 100000 + pos });
  console.log(`\n② 布阵 pos=${pos}: res=${rr?.res} base_id=${rr?.base_id}`);
}
r = await ask(18040);
console.log(`   布阵后: 我的 ${(r?.my_list ?? []).length} 个 / 全团 ${(r?.list ?? []).length} 个`);
console.log(`   ${(r?.my_list ?? []).map((d: any) => `pos${d.pos}=${d.base_id}(被借${d.be_count}/${d.max_count})`).join(' ')}`);

/* ③ 挑战副本 */
await ask(18053, { id: 1 });
const f1 = last(18053);
console.log(`\n③ 挑战副本 id=1: res=${f1?.res} 本次伤害=${f1?.hurt} msg=${f1?.msg ?? ''}`);

/* ④ 进度 */
const p = await ask(18050);
console.log(`\n④ R18050 副本进度: 当前章节=${p?.cur_id}  已通关 ${(p?.list ?? []).filter((x: any) => x.is_fin).length}/${(p?.list ?? []).length}`);

/* ⑤ 连打几次（看伤害累积 + 次数消耗） */
for (let i = 0; i < 3; i++) {
  await ask(18053, { id: 1 });
  const x = last(18053);
  if (x?.res !== 1) { console.log(`\n⑤ 第 ${i + 2} 次挑战: res=${x?.res} msg=${x?.msg ?? ''}`); break; }
  console.log(`⑤ 第 ${i + 2} 次挑战: 伤害=${x?.hurt}`);
}
const p2 = await ask(18050);
console.log(`   进度: 章节=${p2?.cur_id}  已通关 ${(p2?.list ?? []).filter((x: any) => x.is_fin).length} 章`);
r = await ask(18040);
console.log(`   剩余次数=${r?.count}`);

/* ⑥ 军团副本面板数据（18052/18051 —— 原来这两个协议一个都没注册） */
send(18021, {});
await wait(900);
const gb = log.get(18052) as any;
console.log(`\n⑥ R18052 军团副本: 已用=${gb?.fight_count}/${gb?.max_count} 已购=${gb?.buy_count} 鼓舞=${gb?.gw_count} 最高伤害=${gb?.max_hurt}`);
const rd = log.get(18051) as any;
console.log(`   R18051 第 ${rd?.id} 章: hp=${rd?.hp}/${rd?.hp_max} 已通关=${rd?.is_fin} 排行 ${(rd?.rank_list ?? []).length} 人`);

/* ⑦ 再打一次副本（`18053` 只服务副本，军团 BOSS 另外走 31204） */
await ask(18053, { id: 0 });
const b1 = last(18053);
console.log(`\n⑦ 再挑战副本: res=${b1?.res} 伤害=${b1?.hurt} msg=${b1?.msg ?? ''}`);
const rd2 = await ask(18051, { id: 1 });
console.log(`   第 1 章: hp=${rd2?.hp}/${rd2?.hp_max}  排行 ${(rd2?.rank_list ?? []).length} 人`);
for (const m of (rd2?.rank_list ?? []).slice(0, 3)) {
  console.log(`     ${m.role_name}(lev=${m.role_lev}) 伤害=${m.total_hurt}`);
}

/* ⑧ 鼓舞（`18055`，20 元宝/次，全团攻击 +2%，上限 +20%） */
const b2 = await ask(18055);
console.log(`\n⑧ 鼓舞: res=${b2?.res} msg=${b2?.msg ?? ''}`);

/* ⑨ 购买挑战次数（`18057 {type}`，价格来自 `guild_dungeon_data#3`，每日上限 4 次） */
const s1 = await ask(18057, { type: 1 });
console.log(`\n⑨ 购买次数: res=${s1?.res} type=${s1?.type} msg=${s1?.msg ?? ''}`);

console.log(`\n(收到的 18xxx 包: ${[...log.keys()].filter((k) => k >= 18000 && k < 19000).sort((a, b) => a - b).join(' ')})`);
client.close();
process.exit(0);
