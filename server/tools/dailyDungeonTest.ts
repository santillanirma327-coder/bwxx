/**
 * 日常副本（`11021` 总览 / `11004` 类型详情 / `11001` 挑战 / `11005` 扫荡 / `11007` 买次数 / `11006` 宝箱）回归测试。
 *
 * ## 客户端口径（`main.min_e2686cb9.js`，2026-10-03 逐条核对）
 * ```
 * ① 面板 `dailyDungeonSysUi`：打开时 `exeAfterDailyDungeon` → `selectTab(page)` → `send11004(page + 2)`
 *    （**只在该界面第一次创建时发**，所以打完一场要服务端主动补推 11004）
 * ② 次数文案：`day_count - enter_count` > 0 → 「今日免费次数：N」
 *              否则 → 「今日剩余次数：total_buy_count + day_count - enter_count」
 *    ★ 所以 `enter_count` 必须是「**今日已用**」（参考实现同口径）
 * ③ 卡片按钮：`is_pass` → 扫荡；`is_tuijian`/等级战力够 → 挑战；`cost_money > 0`（没次数了）
 *    → 按钮变成「50 挑战 / 50 扫荡」→ 点下去发 **`S11007 {type:1|2}`**，
 *      成功后客户端**自己再发** `S11001`（挑战）/`S11005`（扫荡）
 * ④ 战斗：`on11001` 对 type 2~6 置 `dunFightSta`，战斗结束走
 *    `selectMainFunc(lilian)` + `openDDgn(dailyDungeonPage)`（= 回到本面板）
 * ```
 *
 * 用法: node server/tools/dailyDungeonTest.ts [ws://127.0.0.1:9001]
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
const dungeonCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/dungeon_data.json'), 'utf8')) as {
  baseConfig: Record<string, { id: number; type: number; name: string }>;
  costConfig: Record<string, { type: number; min_count: number; max_count: number; gold: number }>;
};
const type2Cost = Object.values(dungeonCfg.costConfig).find((c) => Number(c.type) === 2);
console.log('参考配置:');
console.log(`  type=2 关数=${Object.values(dungeonCfg.baseConfig).filter((r) => Number(r.type) === 2).length} 购买价=${JSON.stringify(type2Cost)}`);

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  try {
    const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
    if (p) {
      pushed.push({ cmd, data: p as Record<string, unknown> });
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    }
  } catch {
    /* ignore */
  }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(65536);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}, tries = 60): Promise<any> {
  const before = pushed.length;
  // 12011 is a server push; 12066 requests a fresh role snapshot.
  send(cmd === 12011 ? 12066 : cmd, data);
  for (let attempt = 0; attempt < tries; attempt++) {
    await wait(50);
    for (let i = pushed.length - 1; i >= before; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
  }
  return undefined;
}
let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) {
    pass++;
    console.log(`  ✅ ${n}${d ? '  ' + d : ''}`);
  } else {
    fail++;
    console.log(`  ❌ ${n}${d ? '  ' + d : ''}`);
  }
};
const lastPush = (cmd: number): any => pushed.filter((x) => x.cmd === cmd).pop()?.data;

const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `dd_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `DD${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(2200);
console.log(`\n新号 rid=${rid}`);
send(10110, { cmd: '一键角色' }); // 等级 200 / VIP15 / 元宝 1000 万
await wait(900);
const gold0 = Number(((await ask(12011, {})) as { gold?: number })?.gold ?? 0);
check('读取本次完整角色资源快照', gold0 >= 10_000_000);
console.log(`  元宝=${gold0}`);

/* ------------------------------------------------------------------ */
console.log('\n=== ① `S11021` 总览：11 种类型 + 次数口径（enter_count = 今日已用）===');
const ov = await ask(11021, {});
const ovList = (ov?.dungeon_list ?? []) as { type: number; enter_count: number; buy_count: number; pass: number; is_open: number; pass_limit: number }[];
check('★★ 总览返回 11 种类型', ovList.length === 11, `${ovList.length} 种`);
const t2 = ovList.find((x) => Number(x.type) === 2);
const t1 = ovList.find((x) => Number(x.type) === 1);
check('★★ 铜钱副本(2) 未打过 → enter_count=0（已用次数）', Number(t2?.enter_count) === 0, `${t2?.enter_count}`);
check('★★ 铜钱副本(2) 剩余可挑战 = 2（typeConfig.count）', Number(t2?.pass_limit) === 2, `${t2?.pass_limit}`);
check('★ 铜钱副本(2) is_open=1（等级条件满足）', Number(t2?.is_open) === 1, `${t2?.is_open}`);
check('★ 过关斩将(1) 也在总览里', Number(t1?.pass_limit) === 2, `${t1?.pass_limit}`);

console.log('\n=== ② `S11004 {type:2}` 类型详情 ===');
const d0 = await ask(11004, { type: 2 });
const d0list = (d0?.dungeon_list ?? []) as unknown[];
check('★★ 铜钱副本 9 个难度节点', d0list.length === 9, `${d0list.length} 个`);
check('★★ 未通关 → his_list 空（不是 1200 条）', ((d0?.his_list ?? []) as unknown[]).length === 0, `${((d0?.his_list ?? []) as unknown[]).length} 条`);
check('★★ enter_count = 今日已用 = 0', Number(d0?.enter_count) === 0, `${d0?.enter_count}`);
/**
 * ★★ `total_buy_count` = 购买**上限**，来源是 `vip_data#2` 的 `gold_dungeon_buy`
 *    （VIP2 才 +1，VIP13 = 3）—— 不是参考实现那个拍脑袋的 99（用户质疑过 ✓）
 */
check('★★ total_buy_count = 3（VIP15 → vip_data#2 gold_dungeon_buy = 3）', Number(d0?.total_buy_count) === 3, `${d0?.total_buy_count}`);
/**
 * ★★★ `R12401.vip_lv` = **唯一权威 VIP 等级**（`player.row.vip_lev`，2026-10-04 口径统一，
 * 见 `recharge.ts` 顶部「VIP 等级口径」）。`一键角色` 刚把它顶到表上限 13，
 * 所以面板这里**必须也是 13**；任务列表取 `vip_data#1[13].task_list`（满级档配置为空
 * ⇒ 客户端 `vip_lv == next_level` 走满级图标）。
 *
 * ⚠️ 旧断言写的是「任务等级 0（另一套 `vip_ach_lev`）」—— 那个分叉正是用户报的
 *    「我上面是大将军，下面是郎中令前一档」，**已废弃，别再改回去**。
 */
const vip0 = (await ask(12401, {})) as { vip_lv?: number; task_list?: { task_id: number; progress: number; status: number }[] } | undefined;
check('★ `R12401` 等级 = 权威等级 13（`一键角色` 刚设满）', Number(vip0?.vip_lv) === 13, `vip_lv=${vip0?.vip_lv}`);
check(
  '★ 满级档任务列表为空（`vip_data#1[13].task_list = ""`）',
  (vip0?.task_list ?? []).length === 0,
  (vip0?.task_list ?? []).map((t) => t.task_id).join(',')
);
check('★ day_count 走 typeConfig（2 次/天）', Number(d0?.pass_limit) === 2, `pass_limit=${d0?.pass_limit}`);

console.log('\n=== ③ `S11001` 挑战：要能打起来（战报 + 结算奖励 + 主动补推 11004）===');
const r14002Before = hits.get(14002) ?? 0;
const r11004Before = hits.get(11004) ?? 0;
const noticeBefore = pushed.filter((x) => x.cmd === 17021).length;
const f1 = await ask(11001, { dungeon_id: 1020001 });
check('★ 挑战受理 res=1', Number(f1?.res) === 1, f1?.msg ?? '');
for (let i = 0; i < 40 && (hits.get(14002) ?? 0) === r14002Before; i++) await wait(50);
const rec = lastPush(14002) as { type?: number; result?: number; round_list?: unknown[]; role_list?: { hero_list?: unknown[] }[] } | undefined;
check('★★ 推了 `R14002` 战报（否则客户端只停在"征战"页）', (hits.get(14002) ?? 0) > r14002Before, `type=${rec?.type}`);
check('★★ 战报 type=3（dungeon，客户端的 dunFightSta 分支在这条里）', Number(rec?.type) === 3, `${rec?.type}`);
check('★★ 战报判胜（服务端已无条件发奖）', Number(rec?.result) === 1, `result=${rec?.result}`);
check('★ 我方/敌方都有阵容', ((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length > 0 && ((rec?.role_list?.[1]?.hero_list ?? []) as unknown[]).length > 0, `我${((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length} 敌${((rec?.role_list?.[1]?.hero_list ?? []) as unknown[]).length}`);
const notice = pushed.filter((x) => x.cmd === 17021).slice(noticeBefore).pop()?.data as { notice_type?: number; list?: unknown[] } | undefined;
check('★★ 结算奖励走 `17021 notice_type=4`', Number(notice?.notice_type) === 4 && ((notice?.list ?? []) as unknown[]).length > 0, `notice_type=${notice?.notice_type} ${((notice?.list ?? []) as unknown[]).length} 项`);
/** 补推的 11004 在 R14002 之后几毫秒到达，等它一下再断言 */
for (let i = 0; i < 20 && (hits.get(11004) ?? 0) === r11004Before; i++) await wait(50);
check('★★ 主动补推本类型 `R11004`（打过的卡片立刻变"已通关"）', (hits.get(11004) ?? 0) > r11004Before && Number((lastPush(11004) as { type?: number })?.type) === 2, `补推 ${(hits.get(11004) ?? 0) - r11004Before} 次 type=${(lastPush(11004) as { type?: number })?.type}`);
const d1 = await ask(11004, { type: 2 });
check('★★ 通关记录写入（his_list 1 条）', ((d1?.his_list ?? []) as unknown[]).length === 1, `${((d1?.his_list ?? []) as unknown[]).length} 条`);
check('★★ enter_count 变 1（日常副本的挑战**要计次**）', Number(d1?.enter_count) === 1, `${d1?.enter_count}`);

console.log('\n=== ④ 免费次数用完后：挑战被拒 → `S11007` 花元宝买一次 → 再挑战 ===');
const f2 = await ask(11001, { dungeon_id: 1020002 });
check('★★ 第 2 次挑战成功（免费 2 次）', Number(f2?.res) === 1, f2?.msg ?? '');
const f3 = await ask(11001, { dungeon_id: 1020003 });
check('★★ 第 3 次被拒（今日次数用完）', Number(f3?.res) === 0, f3?.msg ?? '');
const goldBefore = Number(((await ask(12011, {})) as { gold?: number })?.gold ?? 0);
const buy = await ask(11007, { dungeon_type: 2, dungeon_id: 1020003, type: 1 });
check('★★ `S11007` 购买+挑战受理成功', Number(buy?.res) === 1, buy?.msg ?? '');
await wait(300);
const goldAfter = Number(((await ask(12011, {})) as { gold?: number })?.gold ?? 0);
check('★★ 扣了 50 元宝（costConfig type=2）', goldBefore - goldAfter === 50, `${goldBefore} -> ${goldAfter}`);
const dBuy = (lastPush(11004) as { buy_count?: number; total_buy_count?: number } | undefined) ?? {};
check('★ 买完 `buy_count` = 1、上限 3', Number(dBuy.buy_count) === 1 && Number(dBuy.total_buy_count) === 3, `buy_count=${dBuy.buy_count} total=${dBuy.total_buy_count}`);
const f4 = await ask(11001, { dungeon_id: 1020003 });
check('★★ 买完能接着挑战（客户端 on11007 成功后就是自己再发 11001）', Number(f4?.res) === 1, f4?.msg ?? '');
const goldAfterEnter = Number((await ask(12011, {}))?.gold ?? 0);
check('已购次数入场不重复扣元宝', goldAfterEnter === goldAfter, `${goldAfter} -> ${goldAfterEnter}`);
/** 把剩下的 2 次也买掉，验证上限真的卡在 3（用户质疑过 99） */
await ask(11007, { dungeon_type: 2, dungeon_id: 1020004, type: 0 });
await ask(11007, { dungeon_type: 2, dungeon_id: 1020005, type: 0 });
const over = await ask(11007, { dungeon_type: 2, dungeon_id: 1020006, type: 0 });
check('★★ 第 4 次购买被拒（VIP 上限 3）', Number(over?.res) === 0, over?.msg ?? '');

console.log('\n=== ⑤ `S11005` 扫荡（要求已通关 + 扣次数）===');
/** 上面已买了 3 次（VIP 上限）、用掉 1 次 → 还剩 2 次已购次数，够扫荡 ✓ */
const sw = await ask(11005, { dungeon_id: 1020001 });
check('★ 扫荡成功（用已购次数）', Number(sw?.res) === 1, sw?.msg ?? '');
const goldAfterSweep = Number((await ask(12011, {}))?.gold ?? 0);
check('已购次数扫荡不重复扣元宝', goldAfterSweep === goldAfterEnter - 100, `${goldAfterEnter} -> ${goldAfterSweep}（中途另买两次各50）`);
const swNew = await ask(11005, { dungeon_id: 1020009 });
check('★ 没通关的不能扫荡', Number(swNew?.res) === 0, swNew?.msg ?? '');
const d3 = await ask(11004, { type: 2 });
const used = Number(d3?.enter_count ?? 0);
check('★★ 扫荡也计入今日次数（2 免费 + 2 购买 = 4）', used === 4, `enter_count=${used}`);
console.log('\n=== ⑥ `S11006` 宝箱：日常副本没有 pass_award，要明确拒绝 ===');
const chest = await ask(11006, { dungeon_id: 1020001 });
check('★ 无宝箱的副本拒绝领取', Number(chest?.res) === 0, chest?.msg ?? '');

console.log('\n=== ⑦ 其它类型也走同一套（抽查经验副本 type=3）===');
const f5 = await ask(11001, { dungeon_id: 1030001 });
check('★★ 经验副本挑战成功 + 有战报', Number(f5?.res) === 1, f5?.msg ?? '');
const dType3 = await ask(11004, { type: 3 });
check('★★ type=3 的通关记录独立', ((dType3?.his_list ?? []) as unknown[]).length === 1, `${((dType3?.his_list ?? []) as unknown[]).length} 条`);
const ovAfter = await ask(11021, {});
const t2After = ((ovAfter?.dungeon_list ?? []) as { type: number; enter_count: number; pass: number }[]).find((x) => Number(x.type) === 2);
check('★★ 总览里铜钱副本 pass=3（打过的关数）', Number(t2After?.pass) === 3, `pass=${t2After?.pass} enter_count=${t2After?.enter_count}`);
console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail > 0 ? 1 : 0);
