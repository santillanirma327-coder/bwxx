/**
 * ★★★ **军团「援助 / 求援」回归测试**（`18040~18044`，面板 = `GdHpUi`）。
 *
 *   node server/tools/guildAidTest.ts ws://127.0.0.1:9001
 *
 * ## 用户截图暴露的三个问题（本测试逐个钉死）
 *
 * 1. **「免费援助次数」显示的分子分母都不对** —— `R18040.count` 我原来发的是**剩余**，
 *    而客户端（`main.beautified.js:51618`）是这么用的：
 *    ```js
 *    t.max_count > t.count
 *      ? (text = (max_count - count) + "/" + max_count, label = gLang("10032"))   // 免费援助次数：
 *      : (text = (max_vip_count - vip_count) + "/" + max_vip_count, label = gLang("10033")); // 元宝援助次数：
 *    ```
 *    ⇒ **`count` 是"已用"**，`max_count` 是上限；发成剩余会让显示整体错位。
 * 2. **上限拍脑袋写的** —— 真实值全在 `guild_data#cfg`：
 *    每天免费援助次数 **7**、收费援助次数 **10**（每次 **10** 元宝）、
 *    援助成功获得军团贡献 **30**、求援位被援助次数 **5**、求援位个数 **2**、
 *    求援物品列表 `[100030,100040,100050,100060]`（5★魏/蜀/吴/群碎片）。
 * 3. **`S18042` 被实现成"借将并复制到我自己的位"** —— 实际是**援助别人**：
 *    给对方的求援位 +1 次被援助，给**援助者** +30 贡献。
 *    而 `S18043 {pos}` 是**领取**（客户端按钮只在 `be_count > reward_count` 时可点，
 *    文案「可领取:N」），不是"卸下"。
 *
 * 用法：两个号（A 团长 / B 团员），A 设两个求援位，B 反复援助 → A 领取。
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
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
/** ★ ASCII [OK]/[NG]（emoji 过 PowerShell 管道会被吃掉） */
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
};
/** `int64` 是 BigInt，`JSON.stringify` 会抛 */
const js = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));

function mkClient() {
  const seq: { cmd: number; data: Record<string, unknown> }[] = [];
  const hits = new Map<number, number>();
  const c = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
  c.on('message', (frame: Buffer) => {
    const total = frame.readUInt32LE(0);
    const cmd = frame.readUInt16LE(4);
    const schema = recvTable[cmd];
    if (!schema) return;
    try {
      const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
      if (p) {
        seq.push({ cmd, data: p as Record<string, unknown> });
        hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
      }
    } catch {
      /* ignore */
    }
  });
  const send = (cmd: number, data: Record<string, unknown> = {}): void => {
    const schema = sendTable[cmd];
    if (!schema) return;
    const w = new ByteWriter(16384);
    encode(schema, data, w, { fillDefaults: true });
    c.sendBinary(packFrame(cmd, w.toBuffer()));
  };
  const last = (cmd: number): any => {
    for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
    return undefined;
  };
  const ask = async (cmd: number, data: Record<string, unknown> = {}): Promise<any> => {
    const before = hits.get(cmd) ?? 0;
    send(cmd, data);
    for (let i = 0; i < 24 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
    return last(cmd);
  };
  return { c, send, ask, last, seq };
}

async function login(cl: ReturnType<typeof mkClient>, account: string, name: string): Promise<number> {
  await cl.c.connect();
  cl.send(10012, {});
  await wait(250);
  cl.send(10000, { account, pf: 'release', zoneid: 1 });
  await wait(500);
  cl.send(10004, { realm: 0, career: 0, sex: 1, name, reg_pf: 'release', zone_id: 1 });
  await wait(500);
  const rid = Number((cl.last(10004) as { id?: bigint })?.id ?? 0);
  cl.send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
  await wait(1800);
  return rid;
}

const stamp = Date.now() % 1000000;
const A = mkClient();
const B = mkClient();
const ridA = await login(A, `ga_a_${stamp}`, `团A${stamp % 10000}`);
const ridB = await login(B, `ga_b_${stamp}`, `团B${stamp % 10000}`);
console.log(`A rid=${ridA}   B rid=${ridB}`);
for (const [cl, who] of [
  [A, 'A'],
  [B, 'B'],
] as const) {
  cl.send(10110, { cmd: '获得非绑元宝 5000000' }, 10110);
  await wait(300);
  cl.send(10110, { cmd: '设等级 120' }, 10110);
  await wait(300);
  /** 建团门槛：累计充值 ≥ 30 元 */
  cl.send(10110, { cmd: '模拟后台充值 30' }, 10110);
  await wait(300);
  console.log(`  ${who} 准备完成（元宝 + 等级120 + 累计充值30）`);
}

/* ================= 建团 + B 入团 ================= */
const gname = `援${stamp % 100000}`;
const r3 = await A.ask(18003, { name: gname, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
check('A 建团', Number(r3?.res) === 1, `msg=${r3?.msg ?? ''}`);
const gid = Number((A.last(18000) as any)?.guild_id ?? 0);
check('拿到 guild_id', gid > 0, `gid=${gid}`);
await B.ask(18004, { id: BigInt(gid) });
const bIn = await B.ask(18000);
check('B 入团（自由加入）', Number(bIn?.guild_id ?? 0) === gid, `B guild_id=${bIn?.guild_id}`);

/* ================= ① R18040 的次数口径 ================= */
console.log('\n=== ① `R18040` 次数口径：count = **已用**，max_count = cfg 的 7 ===');
const i0 = await A.ask(18040);
console.log(`   count=${i0?.count} max_count=${i0?.max_count} vip_count=${i0?.vip_count} max_vip_count=${i0?.max_vip_count}`);
check('count = 0（已用免费援助次数）', Number(i0?.count) === 0, `${i0?.count}`);
check('★★ max_count = 7（cfg「每天免费援助次数」）', Number(i0?.max_count) === 7, `${i0?.max_count}`);
check('★ max_vip_count = 10（cfg「收费援助次数」）', Number(i0?.max_vip_count) === 10, `${i0?.max_vip_count}`);
check('vip_count = 0（还没用过收费援助）', Number(i0?.vip_count) === 0, `${i0?.vip_count}`);
check('is_final_reward = 0', Number(i0?.is_final_reward) === 0, `${i0?.is_final_reward}`);

/* ================= ② 设求援位 ================= */
console.log('\n=== ② `S18041` 设求援位（位置 1~2、物品必须来自「求援物品列表」）===');
const bad1 = await A.ask(18041, { pos: 3, base_id: 100030 });
check('★★ pos=3 被拒（cfg「求援位个数」= 2）', Number(bad1?.res) === 0, `msg=${bad1?.msg ?? ''}`);
const bad2 = await A.ask(18041, { pos: 1, base_id: 999999 });
check('★★ 非求援物品被拒', Number(bad2?.res) === 0, `msg=${bad2?.msg ?? ''}`);
const d1 = await A.ask(18041, { pos: 1, base_id: 100030 });
const d2 = await A.ask(18041, { pos: 2, base_id: 100040 });
check('pos=1 设「5星魏国碎片(100030)」成功', Number(d1?.res) === 1, `msg=${d1?.msg ?? ''}`);
check('pos=2 设「5星蜀国碎片(100040)」成功', Number(d2?.res) === 1, `msg=${d2?.msg ?? ''}`);
const i1 = await A.ask(18040);
const my1 = (i1?.my_list ?? []) as { pos: number; base_id: number; be_count: number; max_count: number; reward_count: number }[];
console.log(`   my_list: ${js(my1)}`);
check('我的求援位 = 2 个', my1.length === 2, `${my1.length}`);
check('★★ 每个位 max_count = 5（cfg「求援位被援助次数」）', my1.every((x) => Number(x.max_count) === 5), my1.map((x) => x.max_count).join(','));
check('全团列表里能看到我的两个位（B 要用它来援助）', ((i1?.list ?? []) as unknown[]).length === 2, `${((i1?.list ?? []) as unknown[]).length}`);

/* ================= ③ B 援助 A ================= */
console.log('\n=== ③ `S18042` 援助别人：给对方的位 +1、援助者 +30 贡献 ===');
/**
 * ★ 贡献**以军团成员列表（`18001.members[].value`）为准**——服务端两处都会加
 *   （`role.contribution` + 成员记录的 `value/daily_value`），但 `R12011` 是**推送**、
 *   时序上不一定刚好在这一刻回来（实测用 `18001` 最稳）。数据库里也能查到（`role.contribution`）。
 */
const mlBefore = (await B.ask(18001)) as { members?: { role_id: unknown; value: number }[] };
const valBefore = Number((mlBefore?.members ?? []).find((m) => Number(m.role_id) === ridB)?.value ?? 0);
const h1 = await B.ask(18042, { id: BigInt(ridA), pos: 1 });
check('援助成功 res=1', Number(h1?.res) === 1, `msg=${h1?.msg ?? ''}`);
check('回包里的 be_count = 1', Number(h1?.be_count) === 1, `${h1?.be_count}`);
const i2 = await B.ask(18040);
check('★★ B 的 count = 1（**已用** 1 次免费援助，不是"剩余"）', Number(i2?.count) === 1, `${i2?.count}`);
const mlAfter = (await B.ask(18001)) as { members?: { role_id: unknown; value: number }[] };
const valAfter = Number((mlAfter?.members ?? []).find((m) => Number(m.role_id) === ridB)?.value ?? 0);
await wait(300);
const contribR12011 = Number((B.last(12011) as { contribution?: number })?.contribution ?? 0);
check(
  '★ 援助者 +30 军团贡献（cfg「援助成功获得军团贡献」）',
  valAfter - valBefore === 30 && contribR12011 === 30,
  `成员列表 value ${valBefore} → ${valAfter}；R12011.contribution=${contribR12011}`
);
const iA1 = await A.ask(18040);
const slot1 = ((iA1?.my_list ?? []) as { pos: number; be_count: number; reward_count: number }[]).find((x) => Number(x.pos) === 1);
check('A 的 pos1 be_count = 1 / reward_count = 0', Number(slot1?.be_count) === 1 && Number(slot1?.reward_count) === 0, js(slot1));
const self = await B.ask(18042, { id: BigInt(ridB), pos: 1 });
check('不能援助自己（res=0）', Number(self?.res) === 0, `msg=${self?.msg ?? ''}`);

/* ================= ④ A 领取求援奖励 ================= */
console.log('\n=== ④ `S18043` 领取求援奖励（客户端「可领取:N」按钮）===');
const c0 = await A.ask(18043, { pos: 1 });
check('领取 res=1', Number(c0?.res) === 1, `msg=${c0?.msg ?? ''}`);
check('★★ **成功时 msg 必须非空**（`sd18043Hdr` 会 `showErrorMsg(e.msg)`，空串会弹空框）',
  String(c0?.msg ?? '').length > 0, `msg=${c0?.msg ?? ''}`);
const iA2 = await A.ask(18040);
const slot1b = ((iA2?.my_list ?? []) as { pos: number; be_count: number; reward_count: number }[]).find((x) => Number(x.pos) === 1);
check('★ 领完 reward_count = be_count = 1', Number(slot1b?.reward_count) === 1 && Number(slot1b?.be_count) === 1, js(slot1b));
const c1 = await A.ask(18043, { pos: 1 });
check('没有可领的再领被拒（res=0）', Number(c1?.res) === 0, `msg=${c1?.msg ?? ''}`);

/* ================= ⑤ 免费 7 次用完 → 收费援助（10 元宝/次） ================= */
console.log('\n=== ⑤ 免费 7 次用完 → 收费援助（cfg「收费援助需要消耗x元宝」= 10）===');
/** pos1 已经 1 次，再援助 4 次 = 5（满）；pos2 再援助 2 次 → 共 7 次（免费正好用完） */
for (let i = 0; i < 4; i++) await B.ask(18042, { id: BigInt(ridA), pos: 1 });
for (let i = 0; i < 2; i++) await B.ask(18042, { id: BigInt(ridA), pos: 2 });
const i3 = await B.ask(18040);
check('免费次数恰好用满：count = 7 = max_count', Number(i3?.count) === 7 && Number(i3?.max_count) === 7, `${i3?.count}/${i3?.max_count}`);
const iA3 = await A.ask(18040);
const s1 = ((iA3?.my_list ?? []) as { pos: number; be_count: number; max_count: number }[]).find((x) => Number(x.pos) === 1);
check('★ A 的 pos1 已满：be_count = max_count = 5', Number(s1?.be_count) === 5 && Number(s1?.max_count) === 5, js(s1));
const over = await B.ask(18042, { id: BigInt(ridA), pos: 1 });
check('★★ 已满的位再援助被拒', Number(over?.res) === 0, `msg=${over?.msg ?? ''}`);
const goldBefore = Number((B.last(12011) as { gold?: number })?.gold ?? 0);
const paid = await B.ask(18042, { id: BigInt(ridA), pos: 2 });
const goldAfter = Number((B.last(12011) as { gold?: number })?.gold ?? 0);
check('免费用完后的援助仍然成功（走收费）', Number(paid?.res) === 1, `msg=${paid?.msg ?? ''}`);
check('★★ 每次扣 10 元宝', goldBefore - goldAfter === 10, `${goldBefore} → ${goldAfter}（扣 ${goldBefore - goldAfter}）`);
const i4 = await B.ask(18040);
check('★ vip_count = 1（收费援助已用）', Number(i4?.vip_count) === 1, `${i4?.vip_count}`);

/* ================= ⑥ 求援最终奖励（两个位都满才能领） ================= */
console.log('\n=== ⑥ `S18044` 求援最终奖励（两位都满才给，发 cfg「求援最终奖励」）===');
const f0 = await A.ask(18044);
check('★ 还没全满 → 被拒（res=0）', Number(f0?.res) === 0, `msg=${f0?.msg ?? ''}`);
/** pos1 在只剩 1 次援助时就领过一次，后面又收到 4 次 ⇒ 要再领一次才"满" */
await A.ask(18043, { pos: 1 });
/** pos2 需要再援助到 5 次并领取 → 用 B 继续（免费用完了，走收费 10 元宝/次） */
for (let i = 0; i < 3; i++) await B.ask(18042, { id: BigInt(ridA), pos: 2 });
const iA4 = await A.ask(18040);
check('pos2 也满了（be_count = 5）', Number(((iA4?.my_list ?? []) as { pos: number; be_count: number }[]).find((x) => Number(x.pos) === 2)?.be_count) === 5, js(iA4?.my_list));
await A.ask(18043, { pos: 2 });
const iA5 = await A.ask(18040);
check('两位都已领取（reward_count 都 = 5）',
  ((iA5?.my_list ?? []) as { reward_count: number }[]).every((x) => Number(x.reward_count) === 5), js(iA5?.my_list));
const f1 = await A.ask(18044);
check('★★ 两位都满 → 领取成功 res=1', Number(f1?.res) === 1, `msg=${f1?.msg ?? ''}`);
const iA6 = await A.ask(18040);
check('is_final_reward = 1（客户端宝箱变已领）', Number(iA6?.is_final_reward) === 1, `${iA6?.is_final_reward}`);
const f2 = await A.ask(18044);
check('重复领取被拒', Number(f2?.res) === 0, `msg=${f2?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
A.c.close();
B.c.close();
process.exit(fail === 0 ? 0 : 1);
