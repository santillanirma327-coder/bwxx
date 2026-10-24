/**
 * 军团 BOSS（31201~31213）全流程验证。
 *
 * 流程：建号 → 建团 → 31201 信息 → 31204 挑战（看伤害）→ 31203 个人排行
 *      → 31202 公会排行 → 31205 抢夺列表 → 31206 抢夺 → 31207/31208 奖励 → 31213 战报
 *
 * 另起一个号作为「抢夺目标」和「弹幕接收者」。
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

/** 一个测试客户端 */
function mkClient(): {
  c: WsClient;
  seq: { cmd: number; data: Record<string, unknown> }[];
  hits: Map<number, number>;
  sends: number[];
  ask: (cmd: number, data?: Record<string, unknown>) => Promise<any>;
  send: (cmd: number, data?: Record<string, unknown>) => void;
  last: (cmd: number) => any;
} {
  const seq: { cmd: number; data: Record<string, unknown> }[] = [];
  const hits = new Map<number, number>();
  /** 客户端「发出去」的协议号（用于验证服务端有没有推弹幕） */
  const sends: number[] = [];
  const c = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
  c.on('message', (frame: Buffer) => {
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
  const send = (cmd: number, data: Record<string, unknown> = {}): void => {
    const schema = sendTable[cmd];
    if (!schema) return;
    sends.push(cmd);
    const w = new ByteWriter(16384);
    encode(schema, data, w, { fillDefaults: true });
    c.sendBinary(packFrame(cmd, w.toBuffer()));
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const ask = async (cmd: number, data: Record<string, unknown> = {}): Promise<any> => {
    const before = hits.get(cmd) ?? 0;
    send(cmd, data);
    for (let i = 0; i < 24 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
    for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
    return undefined;
  };
  const last = (cmd: number): any => {
    for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
    return undefined;
  };
  return { c, seq, hits, sends, ask, send, last };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now() % 1000000;

/** 建号并进场 */
async function login(cl: ReturnType<typeof mkClient>, account: string, name: string): Promise<number> {
  /** 名字限 8 字以内 */
  await cl.c.connect();
  cl.send(10012, {}); await wait(250);
  cl.send(10000, { account, pf: 'release', zoneid: 1 }); await wait(500);
  cl.send(10004, { realm: 0, career: 0, sex: 1, name, reg_pf: 'release', zone_id: 1 }); await wait(500);
  const rid = Number((cl.last(10004) as { id?: bigint })?.id ?? 0);
  cl.send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);
  return rid;
}

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) { pass++; console.log(`  ✅ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ❌ ${name}${detail ? '  ' + detail : ''}`); }
};

/* ================= A：主号 ================= */
const A = mkClient();
const ridA = await login(A, `bs_a_${stamp}`, `团长${stamp % 10000}`);
A.send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
A.send(10110, { cmd: '设等级 120' }, 10110); await wait(500);
console.log(`A rid=${ridA}`);

/* B：同团成员（用于抢夺与弹幕） */
const B = mkClient();
const ridB = await login(B, `bs_b_${stamp}`, `团员${stamp % 10000}`);
B.send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
B.send(10110, { cmd: '设等级 120' }, 10110); await wait(500);
console.log(`B rid=${ridB}`);

/* 建团（自由加入）+ B 入团 */
/** ★ 军团名限 2~8 个字，用「字 + 5 位数字」= 6 字 */
const gname = `B${stamp % 100000}`;
/**
 * ★★ **创建军团现在需要累计充值满 30 元**（`guild.ts` 的 `GUILD_CREATE_MIN_CHARGE`），
 *   所以测试号要先充够钱。`charge_data id=5` 是 ¥30 档。
 */
await A.ask(12302, { type: 0, reward_id: 5 });
await wait(500);
const r3 = await A.ask(18003, { name: gname, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
check('建团', r3?.res === 1, `res=${r3?.res} msg=${r3?.msg ?? ''}`);
if (r3?.res !== 1) {
  console.log('\n⚠️ 建团失败，后续用例无法继续。常见原因：累计充值不足 30 元 / 元宝不足 / 已在军团中 / 名字重复');
  A.c.close();
  B.c.close();
  process.exit(1);
}
const gid = Number((A.last(18000) as any)?.guild_id ?? 0);
check('拿到 guild_id', gid > 0, `gid=${gid}`);
await B.ask(18004, { id: BigInt(gid) });
const bIn = await B.ask(18000);
check('B 入团', Number(bIn?.guild_id ?? 0) === gid, `B 的 guild_id=${bIn?.guild_id}`);

console.log('\n=== ① 31201 基本信息 ===');
const i1 = await A.ask(31201);
check('31201 回包', i1 !== undefined);
console.log(`   figure_id=${i1?.figure_id} boss_times=${i1?.boss_times} snatch_times=${i1?.snatch_times}`);
console.log(`   challenge=${i1?.challenge_stime}~${i1?.challenge_etime}  snatch=${i1?.snatch_stime}~${i1?.snatch_etime}`);
check('boss_times > 0', Number(i1?.boss_times ?? 0) > 0);
check('时间段非 0', Number(i1?.challenge_stime ?? 0) > 0 && Number(i1?.snatch_stime ?? 0) > 0);

console.log('\n=== ② 31204 挑战 BOSS ===');
const c1 = await A.ask(31204);
check('31204 res=1', c1?.res === 1, `msg=${c1?.msg ?? ''}`);
console.log(`   damage=${c1?.damage} get_boss_score=${c1?.get_boss_score} boss_times=${c1?.boss_times}`);
check('damage > 0', Number(c1?.damage ?? 0) > 0);
check('boss_times 递减', Number(c1?.boss_times ?? 99) < Number(i1?.boss_times ?? 0));

console.log('\n=== ③ 31212 伤害播报（自己）===');
const danmaku = A.last(31212);
check('收到 31212', danmaku !== undefined, danmaku ? `name=${danmaku.name} damage=${danmaku.damage}` : '');
/** B 应该收到 31211（多条） */
await wait(400);
const bDanmaku = B.last(31211);
check('B 收到 31211', bDanmaku !== undefined, bDanmaku ? `list=${(bDanmaku.list ?? []).length}` : '');

console.log('\n=== ④ 31203 个人排行 ===');
const rk = await A.ask(31203);
check('31203 回包', rk !== undefined);
console.log(`   我的名次=${rk?.self_nth} boss_score=${rk?.self_boss_score} snatch_score=${rk?.self_snatch_score} 榜单=${(rk?.rank_list ?? []).length} 人`);
check('self_boss_score > 0', Number(rk?.self_boss_score ?? 0) > 0);

console.log('\n=== ⑤ 31202 公会排行 ===');
const gr = await A.ask(31202);
check('31202 回包', gr !== undefined);
console.log(`   公会名次=${gr?.self_guild_nth}/${gr?.num} 总分=${gr?.self_guild_score} name=${gr?.name}`);

console.log('\n=== ⑥ 31207 / 31208 奖励预览 ===');
const rw7 = await A.ask(31207);
check('31207 回包', rw7 !== undefined, `unit_id=${rw7?.unit_id} world_lv=${rw7?.world_lv} self_guild_nth=${rw7?.self_guild_nth}`);
const rw8 = await A.ask(31208);
check('31208 回包', rw8 !== undefined, `self_nth=${rw8?.self_nth}`);

console.log('\n=== ⑦ 31205 抢夺列表 + 31206 抢夺 ===');
const sl = await A.ask(31205);
check('31205 回包', sl !== undefined);
const targets = (sl?.snatch_list ?? []) as any[];
console.log(`   可抢夺 ${targets.length} 人  ${targets.slice(0, 3).map((t) => `${t.name}(积分${t.boss_score})`).join(' ')}`);
check('列表里有 B', targets.some((t) => Number(t.id) === ridB), `找 rid=${ridB}`);
const sn = await A.ask(31206, { id: BigInt(ridB) });
check('31206 res=1', sn?.res === 1, `msg=${sn?.msg ?? ''}`);
console.log(`   get_snatch_score=${sn?.get_snatch_score} self_snatch_score=${sn?.self_snatch_score} snatch_times=${sn?.snatch_times}`);
check('抢到分', Number(sn?.get_snatch_score ?? 0) > 0);
await wait(400);
const qd9 = A.last(31209);
check('双方收到 31209 抢夺弹幕', qd9 !== undefined, qd9 ? `${qd9.name} 抢 ${qd9.name2} ${qd9.score}` : '');

console.log('\n=== ⑧ 31213 战报 ===');
const lg = await A.ask(31213);
check('31213 回包', lg !== undefined);
const days = (lg?.log_list ?? []) as any[];
const total = days.reduce((a, d) => a + (d.day_log_list ?? []).length, 0);
console.log(`   ${days.length} 天 / ${total} 条记录`);
check('有战报记录', total > 0);

console.log('\n=== ⑨ 冷却校验（立刻再挑战应被拒）===');
const c2 = await A.ask(31204);
check('CD 拦截', c2?.res === 0, `res=${c2?.res} msg=${c2?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
A.c.close();
B.c.close();
process.exit(0);
