/**
 * 军团副本「挑战」完整链路 —— **完全照客户端真实时序**：
 *
 *   18040 (面板数据) → 18041 (布阵) → 18040 (刷新)
 *   → 14012 (取上阵) → 14010 (保存阵型, sign=guildDungeon=10)
 *   → 18053 (挑战)  → 18050 (进度)
 *
 * ★ 关键验证点：`18053` 必须走**军团副本**（不能像修前那样被送去打 BOSS）。
 *   客户端在 `scmd14010Handler` 里检查 `m_embattleSgin == embattleSecType.guildDungeon(10)`，
 *   而 `dgnChallenge` 传的是 (embattleType.guildDungeon, embattleSecType.guildDungeon)。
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
    if (p) {
      seq.push({ cmd, data: p });
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    }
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
send(10000, { account: `gdf_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `链${stamp % 10000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((seq.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1700);
send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
send(10110, { cmd: '设等级 120' }, 10110); await wait(500);
/**
 * ★ 建团门槛：累计充值 ≥ 30 元（`guild.ts: GUILD_CREATE_MIN_CHARGE`，用户要求"不充钱不能建团"）。
 *   漏了这一步 → `18003` 回 `res=0` → 后面全是"未加入军团"（本脚本以前就是这样空跑的）。
 */
send(10110, { cmd: '模拟后台充值 30' }, 10110); await wait(500);
const r3 = await ask(18003, { name: `链团${stamp % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`rid=${rid}  建团 res=${r3?.res} msg=${r3?.msg ?? ''}`);

/* ① 面板数据 */
let r = await ask(18040);
console.log(`\n① R18040: 剩余次数=${r?.count}/${r?.max_count}  我的布阵=${(r?.my_list ?? []).length}  全团=${(r?.list ?? []).length}`);
console.log(`   注意字段: count=${r?.count} max_count=${r?.max_count}（客户端用 max_count-fight_count 判断能否挑战）`);

/** 客户端 dgnChallenge 的判断：max_count - fight_count > 0。
 *  客户端把 fight_count 算成 max_count - count。 */
const fightCount = Number(r?.max_count ?? 0) - Number(r?.count ?? 0);
console.log(`   推算 fight_count=${fightCount}  →  可挑战=${Number(r?.max_count ?? 0) - fightCount > 0}`);

/* ② 布阵（客户端走 18041） */
for (let pos = 1; pos <= 3; pos++) await ask(18041, { pos, base_id: 100000 + pos });
r = await ask(18040);
console.log(`\n② 布阵后: 我的 ${(r?.my_list ?? []).length} 个  全团 ${(r?.list ?? []).length} 个`);
console.log(`   ${(r?.my_list ?? []).map((d: any) => `pos${d.pos}=${d.base_id}`).join(' ')}`);

/* ③ 客户端点「挑战」前的两步：14012 → 14010 */
const r12 = await ask(14012, { type: 1, sign: 10 });
console.log(`\n③ S14012(type=base, sign=guildDungeon=10) → sign=${r12?.sign} 上阵 ${(r12?.pos_list ?? []).length} 人`);

/** dgnChallenge 传的是 (embattleType.guildDungeon=1?, embattleSecType.guildDungeon=10)。
 *  客户端 S14010 的 sign 用 m_embattleSgin（=10）。
 *  ⚠️ 上的将必须是**自己拥有的**武将实例 id，否则 `formation.ts` 会过滤掉 → 空阵 → 「请先布阵」。 */
const myHeroes = (((await ask(20000, {}))?.list ?? []) as { id: number }[]).map((h) => Number(h.id));
const r10 = await ask(14010, { sign: 10, list: myHeroes.slice(0, 3).map((id, i) => ({ pos: i + 1, id })) });
console.log(`   S14010(sign=10, ${myHeroes.slice(0, 3).length} 人) → res=${r10?.res} sign=${r10?.sign}   ◀ 客户端据此决定是否发 18053`);

/* ④ 真正的挑战 —— 未选章节时客户端传 id=0 */
const r53a = await ask(18053, { id: 0 });
console.log(`\n④ S18053 {id:0}（未选章节，客户端 _selId 初值 0）`);
console.log(`   → res=${r53a?.res} 本次伤害=${r53a?.hurt} msg=${r53a?.msg ?? ''}`);

/* ⑤ 选了章节（_selId=1）再打 */
const r53b = await ask(18053, { id: 1 });
console.log(`\n⑤ S18053 {id:1}（已选第一章）`);
console.log(`   → res=${r53b?.res} 本次伤害=${r53b?.hurt}`);

/* ⑥ 进度 */
const p = await ask(18050);
console.log(`\n⑥ R18050 进度: 当前章节=${p?.cur_id}  已通关 ${(p?.list ?? []).filter((x: any) => x.is_fin).length}/${(p?.list ?? []).length}`);
r = await ask(18040);
console.log(`   剩余次数=${r?.count}/${r?.max_count}`);

/* ⑦ ★ 关键：确认 BOSS 没有被误打 */
/**
 * ⚠️ 2026-10-04 纠正：`S18052` 是**军团副本**的次数（`fight_count/max_count/buy_count/max_hurt/gw_*`），
 *   军团 BOSS 的次数在 `31201 {boss_times/snatch_times}`（`boss.ts`）。
 *   所以这里两边都看：副本用掉 2 次、**BOSS 必须还是满的 3 次**。
 */
send(18052); await wait(700);
let gb: any;
for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === 18052) { gb = seq[i].data; break; }
const bi = await ask(31201, {});
console.log(`\n⑦ 副本次数: 已用 ${gb?.fight_count}/${gb?.max_count}（打了两场 ⇒ 期望 2/3）`);
console.log(`   ★ BOSS 未被误打: boss_times=${bi?.boss_times}（期望仍是 3）   snatch_times=${bi?.snatch_times}`);

console.log(`\n(收到的 18xxx: ${[...new Set(seq.filter((x) => x.cmd >= 18000 && x.cmd < 19000).map((x) => x.cmd))].sort((a, b) => a - b).join(' ')})`);
client.close();
process.exit(0);
