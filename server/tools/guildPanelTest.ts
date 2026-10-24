/**
 * ★★★ **军团副本面板（18051/18052）与操作（18054~18057）+ 军团BOSS 模型 id** 回归测试。
 *
 *   node server/tools/guildPanelTest.ts ws://127.0.0.1:9001
 *
 * ## 为什么要有这份测试（用户实测反馈驱动）
 *
 * > 「军团 boss 没模型且打不了」「军团副本 boss 血量显示 nan」「捐献乱码」
 *
 * ### 根因 1：`S18051` / `S18052` 一个都没注册
 *
 * 上一轮把 `18051/18052/18055/18056/18057` 当成"军团 BOSS 的旧协议"**整段删掉**了，
 * 但客户端证据（`reference/main.beautified.js`）说明它们全是 **`GdDgnUi`（军团副本）** 在用：
 *
 * | 协议 | 客户端 | 后果（未注册时） |
 * |---|---|---|
 * | `S18051 {id}` | `updateSelectItem` 51187 → `sd18051Hdr` 51229 | `hp/hp_max` 拿不到 → `Math.ceil(hp/hp_max*100)` = **NaN%** |
 * | `S18052 {}` | `onShow` 51199 → `sd18052Hdr` 51255 | `_gdRoleInfo` 为 undefined ⇒ `btnClick` 的 `if (e)` 直接 return ⇒ **挑战/扫荡/购买/集结/鼓舞全部点不动** |
 *
 * ### 根因 2：`R31201.figure_id` 发了 `unit_data` 的 id
 *
 * ```js
 * setBossModel = function (t) {
 *   var e = SettingCtrl...getFigureConfigById(t);   // ← 查 figure_data#1 的 id
 *   var i = GlobalCtrl...getSkinModelRes(t, e.base_id.toString());   // e 为 null ⇒ 抛异常
 * ```
 * `guild_boss_data#2.unit_id` 是 `unit_data` 的 id（10001），`figure_data#1` 里没有
 * `id = 10001` 的行 ⇒ `setBossModel` 抛异常 ⇒ **BOSS 面板初始化中断：没模型、按钮全不响应**。
 *
 * ### 根因 3：`S14010` 不分 `sign`，副本布阵会覆盖主阵容
 *
 * 军团副本走 `sign = 10`（`embattleSecType.guildDungeon`）。原来 `formation.ts: onSave`
 * 一律写 `save.pos` ⇒ 玩家为副本保存一次，**主阵容就被换成副本那几个人**。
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
const figureData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/figure_data.json'), 'utf8')) as Record<
  string,
  Record<string, Record<string, unknown>>
>;
const figureIds = new Set(Object.values(figureData['1']).map((r) => Number(r.id)));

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
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
      seq.push({ cmd, data: p as Record<string, unknown> });
    }
  } catch {
    /* ignore */
  }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(8192);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 取**最后一次**收到的某个包（同号收发会互相覆盖，所以按接收时序找） */
const last = (cmd: number): any => {
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
};
/**
 * ★ `R12011`（角色全量数据，含元宝）是**服务端主动推**的，客户端没有对应的 S 包 ——
 *   所以只能读最后一次收到的推送，不能 `ask(12011)`（`send.json` 里没有 12011，会抛异常）。
 */
const wallet = (): Record<string, unknown> => last(12011) ?? {};
/** 取某个页签（career）的 6 格技能等级（`R18030.list[].pos_lev_list`） */
const levelsOf = (career: number, panel: any): number[] => {
  const row = (panel?.list ?? []).find((x: any) => Number(x.career) === career);
  const out = [0, 0, 0, 0, 0, 0];
  for (const p of row?.pos_lev_list ?? []) {
    const pos = Number(p.pos);
    if (pos >= 1 && pos <= 6) out[pos - 1] = Number(p.lev);
  }
  return out;
};
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 40 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  return last(cmd);
}
let pass = 0;
let fail = 0;
/** ★ 用 ASCII [OK]/[NG] —— emoji 过 PowerShell 管道会被吃掉（HANDOFF §4 第 8 条） */
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
}
const stamp = Date.now() % 1000000;
/** ★ `int64` 字段是 BigInt，`JSON.stringify` 会直接抛（HANDOFF §5 的坑）——统一用它打印 */
const js = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `gp_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `GP${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
/** 建团门槛：累计充值 ≥ 30 元（`GUILD_CREATE_MIN_CHARGE`） */
send(10110, { cmd: '模拟后台充值 30' }, 10110);
await wait(500);
send(10110, { cmd: '获得非绑元宝 5000000' }, 10110);
await wait(400);
send(10110, { cmd: '设等级 120' }, 10110);
await wait(400);
const r3 = await ask(18003, { name: `面板团${stamp % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
check('建团成功', Number(r3?.res) === 1, `msg=${r3?.msg ?? ''}`);

/* ================================================================== */
console.log('\n=== ① `S18052` 军团副本信息（原来没注册 ⇒ 面板按钮全点不动）===');
const t1 = await ask(18052, {});
check('`S18052` 有回包（`_gdRoleInfo` 的数据源）', t1 !== undefined);
console.log(`   fight_count=${t1?.fight_count} max_count=${t1?.max_count} buy_count=${t1?.buy_count} max_hurt=${t1?.max_hurt} gw_count=${t1?.gw_count}`);
check('fight_count = 0（今日还没打）', Number(t1?.fight_count) === 0, `${t1?.fight_count}`);
check('max_count = 3（基础次数）', Number(t1?.max_count) === 3, `${t1?.max_count}`);
check('buy_count = 0', Number(t1?.buy_count) === 0, `${t1?.buy_count}`);
check('max_hurt = 0（还没挑战过 ⇒ 扫荡按钮灰）', Number(t1?.max_hurt ?? 0) === 0, `${t1?.max_hurt}`);
check('gw_count = 0（未鼓舞）', Number(t1?.gw_count) === 0, `${t1?.gw_count}`);

/* ================================================================== */
console.log('\n=== ② `S18051` 血条：`hp_max` 必须 > 0（否则面板 NaN%）===');
const b1 = await ask(18051, { id: 1 });
check('`S18051` 有回包', b1 !== undefined);
const hpMax = Number(b1?.hp_max ?? 0);
const hp1 = Number(b1?.hp ?? -1);
console.log(`   id=${b1?.id} hp=${hp1}/${hpMax} is_fin=${b1?.is_fin} 排行=${(b1?.rank_list ?? []).length} 人`);
check('★★ hp_max > 0（`Math.ceil(hp/hp_max*100)` 不会 NaN）', hpMax > 0, `hp_max=${hpMax}`);
check('★ 满血：hp == hp_max', hp1 === hpMax, `${hp1}/${hpMax}`);
check('★ 百分比是有限数（客户端那行公式）', Number.isFinite(Math.ceil((hp1 / hpMax) * 100)), `${Math.ceil((hp1 / hpMax) * 100)}%`);
check('is_fin = 0（本章还没过）', Number(b1?.is_fin) === 0, `${b1?.is_fin}`);
check('rank_list 是数组（面板右侧排行）', Array.isArray(b1?.rank_list), `${JSON.stringify(b1?.rank_list)}`);

/* ================================================================== */
console.log('\n=== ③ 军团副本布阵（`sign=10`）**不能覆盖主阵容** ===');
const mainBefore = (await ask(14012, { type: 1, sign: 1 })) as { pos_list?: { pos: number; id: number }[] };
const heroList = ((await ask(20000, {}))?.list ?? []) as { id: number }[];
const heroIds = heroList.map((h) => Number(h.id)).slice(0, 3);
console.log(`   主阵容(前): ${JSON.stringify(mainBefore?.pos_list)}   拿 3 个武将=${heroIds.join(',')}`);
const save10 = await ask(14010, { type: 1, sign: 10, list: heroIds.map((id, i) => ({ pos: i + 1, id })) });
check('`S14010 {sign:10}` 保存成功', Number(save10?.res) === 1, `sign=${save10?.sign}`);
const mainAfter = (await ask(14012, { type: 1, sign: 1 })) as { pos_list?: { pos: number; id: number }[] };
check(
  '★★★ 主阵容（`sign=1`）保存前后**一模一样**（副本布阵不污染主线）',
  JSON.stringify(mainBefore?.pos_list ?? []) === JSON.stringify(mainAfter?.pos_list ?? []),
  `前 ${JSON.stringify(mainBefore?.pos_list)} → 后 ${JSON.stringify(mainAfter?.pos_list)}`
);
const q10 = (await ask(14012, { type: 1, sign: 10 })) as { sign?: number; pos_list?: { pos: number; id: number }[] };
check('★ `S14012 {sign:10}` 回的就是副本那套阵容', (q10?.pos_list ?? []).length === heroIds.length, `${(q10?.pos_list ?? []).length} 个`);

/* ================================================================== */
console.log('\n=== ④ 挑战 `S18053` → 血条/排行/次数都要动 ===');
const f1 = await ask(18053, { id: 1 });
check('挑战受理 res=1', Number(f1?.res) === 1, `msg=${f1?.msg ?? ''}`);
const hurt1 = Number(f1?.hurt ?? 0);
check('本次伤害 > 0', hurt1 > 0, `hurt=${hurt1}`);
const b2 = await ask(18051, { id: 1 });
check('★★ 血条变小（hp < hp_max）', Number(b2?.hp) < Number(b2?.hp_max), `${b2?.hp}/${b2?.hp_max}`);
check('★ 伤害排行里有自己（1 人）', (b2?.rank_list ?? []).length === 1, `${(b2?.rank_list ?? []).length} 人`);
const meRank = (b2?.rank_list ?? [])[0] as Record<string, unknown> | undefined;
check('排行条目字段齐全（role_name/role_lev/role_vip/total_hurt）',
  !!meRank && typeof meRank.role_name === 'string' && Number(meRank.role_lev) > 0 && Number(meRank.role_vip) >= 0 && Number(meRank.total_hurt) === hurt1,
  js(meRank));
const t2 = await ask(18052, {});
check('★★ `max_hurt` = 上次挑战伤害（扫荡按钮据此点亮）', Number(t2?.max_hurt) === hurt1, `max_hurt=${t2?.max_hurt} hurt1=${hurt1}`);
check('fight_count 递增到 1', Number(t2?.fight_count) === 1, `${t2?.fight_count}`);

/* ================================================================== */
console.log('\n=== ⑤ 扫荡 `S18054`（按上次伤害结算，消耗 1 次）===');
const sw1 = await ask(18054, { id: 1 });
check('扫荡受理 res=1', Number(sw1?.res) === 1, `msg=${sw1?.msg ?? ''}`);
const t3 = await ask(18052, {});
check('★ 扫荡消耗 1 次（fight_count = 2）', Number(t3?.fight_count) === 2, `${t3?.fight_count}`);
const b3 = await ask(18051, { id: 1 });
check('★ 扫荡后血条继续减少', Number(b3?.hp) < Number(b2?.hp), `${b2?.hp} → ${b3?.hp}`);
/** 第 3 次（扫荡）用掉最后一次 */
const sw2 = await ask(18054, { id: 1 });
check('第 3 次扫荡成功', Number(sw2?.res) === 1, `msg=${sw2?.msg ?? ''}`);
const sw3 = await ask(18054, { id: 1 });
check('★★ 次数用完后再扫荡被拒（res=0）', Number(sw3?.res) === 0, `msg=${sw3?.msg ?? ''}`);

/* ================================================================== */
console.log('\n=== ⑥ 购买次数 `S18057`（`#3` 价格，上限 4 次）===');
const goldBefore = Number(wallet().gold ?? 0);
const buy1 = await ask(18057, { type: 0 });
check('购买成功 res=1', Number(buy1?.res) === 1, `msg=${buy1?.msg ?? ''}`);
const t4 = await ask(18052, {});
check('★ buy_count = 1', Number(t4?.buy_count) === 1, `${t4?.buy_count}`);
check('★ max_count 跟着变成 4（基础 3 + 买 1）', Number(t4?.max_count) === 4, `${t4?.max_count}`);
const goldAfter = Number(wallet().gold ?? 0);
check('★ 扣了元宝（价格来自 `guild_dungeon_data#3`）', goldAfter < goldBefore, `${goldBefore} → ${goldAfter}（扣 ${goldBefore - goldAfter}）`);
for (let i = 0; i < 3; i++) await ask(18057, { type: 0 });
const buy5 = await ask(18057, { type: 0 });
check('★★ 买到第 5 次被拒（`10015` 上限 = 4）', Number(buy5?.res) === 0, `msg=${buy5?.msg ?? ''}`);

/* ================================================================== */
console.log('\n=== ⑦ 鼓舞 `S18055`（20 元宝 / 次，上限 10 次 = +20%）===');
const goldB2 = Number(wallet().gold ?? 0);
const gw1 = await ask(18055, {});
check('鼓舞成功 res=1', Number(gw1?.res) === 1, `msg=${gw1?.msg ?? ''}`);
const t5 = await ask(18052, {});
check('★ gw_count = 1', Number(t5?.gw_count) === 1, `${t5?.gw_count}`);
check('★ gw_end_time > now（客户端显示失效倒计时）', Number(t5?.gw_end_time) > Math.floor(Date.now() / 1000), `${t5?.gw_end_time}`);
const goldA2 = Number(wallet().gold ?? 0);
check('★ 每次扣 20 元宝（`10014` 原文）', goldB2 - goldA2 === 20, `扣了 ${goldB2 - goldA2}`);
for (let i = 0; i < 9; i++) await ask(18055, {});
const gw11 = await ask(18055, {});
check('★★ 第 11 次被拒（`10013` 鼓舞上限）', Number(gw11?.res) === 0, `msg=${gw11?.msg ?? ''}`);
const gwOk = await ask(18051, { id: 1 });
check('鼓舞后 `S18051` 依然可用（面板不崩）', gwOk !== undefined && Number(gwOk?.hp_max) > 0, `hp_max=${gwOk?.hp_max}`);

/* ================================================================== */
console.log('\n=== ⑧ 集结 `S18056`（1 小时全团冷却）===');
const ms1 = await ask(18056, {});
check('集结成功 res=1', Number(ms1?.res) === 1, `msg=${ms1?.msg ?? ''}`);
const t6 = await ask(18052, {});
check('★ next_mass_time > now（客户端 `10019` 倒计时）', Number(t6?.next_mass_time) > Math.floor(Date.now() / 1000), `${t6?.next_mass_time}`);
const ms2 = await ask(18056, {});
check('★★ 立刻再集结被拒（冷却中）', Number(ms2?.res) === 0, `msg=${ms2?.msg ?? ''}`);

/* ================================================================== */
console.log('\n=== ⑨ 军团 BOSS（31201）`figure_id` 必须能在 `figure_data#1` 里查到 ===');
const info = await ask(31201, {});
const figId = Number(info?.figure_id ?? 0);
console.log(`   figure_id=${figId} boss_times=${info?.boss_times} snatch_times=${info?.snatch_times}`);
check('★★ figure_id 命中 `figure_data#1`（否则客户端 `setBossModel` 抛异常 ⇒ 没模型 + 按钮全废）',
  figureIds.has(figId), `figure_id=${figId}（可用的 id 共 ${figureIds.size} 个）`);
check('★ figure_id 不是 unit_data 的 id（10001~10012 那批）', !(figId >= 10001 && figId <= 10012), `${figId}`);
check('挑战次数 > 0', Number(info?.boss_times ?? 0) > 0, `${info?.boss_times}`);
const figBase = Object.values(figureData['1']).find((r) => Number(r.id) === figId);
check('★ 该 figure 的 base_id 对应的就是 BOSS 单位（`unit_data#unit[10001].hero_base_id`）',
  !!figBase && Number(figBase.base_id) === 105010, `base_id=${figBase?.base_id} name=${figBase?.name}`);

/* ================================================================== */
console.log('\n=== ⑩ 军团贡献必须进 `R12011`（钱包属性）+ `S18031` 是**技能升级**（2026-10-04 修正）===');
/**
 * ★★★ 两个真 bug 一起守：
 *
 * 1. `role.ts: pushRoleData()` 先用 `player.row.contribution` 填，随后被 `RES_FIELDS` 里的
 *    `[RES_ATTR.contribution(-49), 'contribution']` **按钱包覆盖** ⇒ 只写角色列的话客户端贡献永远是 0。
 *    统一走 `guild.addContribution()`（钱包 + 列 + 成员记录）后必须看得到。
 *
 * 2. `S18031/S18032` 原来被当成「捐献」，但客户端证据（`main.beautified.js:51918`
 *    `send18031Msg(this.curCareer)` 在 `GdSkill` 面板里；52012 行重置后 `onHide()`）说明它们是
 *    **军团技能升级 / 重置**。真正的活动捐献走的是 `S19062`（`scmd19060Data`，另一套系统）。
 *    ⇒ 这里改为验证：祭祀把贡献写进钱包 ✓；`S18031` 按 1→6 顺序推进技能、并**扣**铜钱+贡献 ✓。
 */
const contribBeforeFete = Number(wallet().contribution ?? 0);
const fete = await ask(18036, { type: 3 });
check('祭祀档 3 成功（贡献 +800，走 addContribution → 钱包）', Number(fete?.res) === 1, `msg=${fete?.msg ?? ''}`);
await wait(400);
const contribAfterFete = Number(wallet().contribution ?? 0);
check(
  '★★ `R12011.contribution` 增加了（客户端「我的贡献」会动）',
  contribAfterFete > contribBeforeFete,
  `${contribBeforeFete} → ${contribAfterFete}`
);

const panelBefore = await ask(18030);
const lvBefore = levelsOf(1, panelBefore);
const coinBefore2 = Number(wallet().coin ?? 0);
const up = await ask(18031, { career: 1 });
await wait(400);
const panelAfter = await ask(18030);
const lvAfter = levelsOf(1, panelAfter);
const coinAfter2 = Number(wallet().coin ?? 0);
check('`S18031` 技能升级成功', Number(up?.res) === 1, `msg=${up?.msg ?? ''}`);
check(
  '★★ 按 1→6 顺序推进（第 1 格 +1）',
  lvAfter[0] === lvBefore[0] + 1 && lvAfter.slice(1).join(',') === '0,0,0,0,0',
  `[${lvBefore.join(',')}] → [${lvAfter.join(',')}]`
);
check(
  '★★ 升级**扣**铜钱 + 贡献（不再是"捐献给贡献"）',
  coinAfter2 < coinBefore2 && Number(wallet().contribution ?? 0) < contribAfterFete,
  `铜钱 ${coinBefore2} → ${coinAfter2}，贡献 ${contribAfterFete} → ${wallet().contribution}`
);


console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail === 0 ? 0 : 1);
