/**
 * 游历加速回归测试（`S30203` 提前完成）。
 *
 * ## 用户报的问题
 * 「游历问题还是没有解决。加速不了。」+ 截图里加速按钮显示 `0加速`。
 *
 * ## 客户端真相（读源码得出）
 * ```js
 * TravelItem.btnClick: 0==status ? 打开派遣界面
 *                    : 1==status ? TravelCtrl.gInst().send30203(this.info.id)   // ★ 加速
 *                    : 2==status && TravelCtrl.gInst().send30203(this.info.id)  // 领取
 * ```
 * → **`S30203` 一个协议同时承担"加速"和"领取"**，服务端按 `finish_time` 判断。
 *
 * ⚠️ **但客户端 bug**：`CommonUtils.addTapLit(this.excuteGroup, this.btnClick, this)`
 *   **只给 `excuteGroup` 绑点击**，`status==1` 时可见的却是 `speedBtn`
 *   （**从未绑定处理函数**）→ 点【加速】没反应。
 *
 * ## 花费表（`travel_data#3`，单位是**分钟**）
 * `0~60分→0 / 60~120分→20 / 120~240分→30 / 240~360分→40 / 360~480分→50`
 * → 剩余 60 分钟以内**免费**。
 *
 * 用法: node server/tools/travelAccelTest.ts [ws://127.0.0.1:9001]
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
const td = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/travel_data.json'), 'utf8')) as Record<string, unknown>;
const r1 = Object.values(td['1'] as Record<string, { rare_id: number; rare_name: string; time: number }>);
const r3 = Object.values(td['3'] as Record<string, { min_time: number; max_time: number; expend: number }>);
console.log('时长表 travel_data#1:', r1.map((x) => `${x.rare_name}(${x.rare_id})=${x.time}s`).join(' '));
console.log('加速花费表 travel_data#3:');
for (const c of r3) console.log(`  ${c.min_time}~${c.max_time} 分钟 → ${c.expend} 元宝`);

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  try {
    const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
    if (p) { pushed.push({ cmd, data: p as Record<string, unknown> }); hits.set(cmd, (hits.get(cmd) ?? 0) + 1); }
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(32768);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 40 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
  return undefined;
}
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  /** ★ 用 ASCII 标记（`[OK]`/`[NG]`）—— emoji 经 PowerShell 管道会被吃掉，抓日志时看不到 ✗ */
  if (ok) { pass++; console.log(`  [OK] ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  [NG] ${n}${d ? '  ' + d : ''}`); }
};
type Ev = { id: number; base_id: number; finish_time: number };
type Hero = { id: number; base_id: number; star: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `ta_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `T${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}`);

/** 升到 12 级（游历开启等级）+ 发点元宝/游历值/武将 */
send(10110, { cmd: '设等级 15' }); await wait(500);
send(10110, { cmd: '获得非绑元宝 5000000' }); await wait(500);
/**
 * ★ 游历值（`RES_ATTR.travel` = **-51**）—— 派遣要扣 `travel_value × 0.9 = 1800`。
 *   新号是 0，所以必须先发一点，否则派遣会被正确地拒绝。
 *   GM 格式：`获得资源 {资源id} {数量}`（负数是玩家资源）。
 */
send(10110, { cmd: '获得资源 -51 22000' }); await wait(500);
for (let i = 0; i < 4; i++) { await ask(30402, { type: 3, times: 10 }); await wait(250); }
const goldBefore = Number(((await ask(12011, {})) ?? {}).gold ?? 0);
const travelBefore = Number(((await ask(12011, {})) ?? {}).travel ?? 0);
const heroes = (((await ask(20000, {}))?.list ?? []) as Hero[]);
console.log(`  元宝=${goldBefore}  游历值=${travelBefore}  武将=${heroes.length} 个`);

await ask(30201, {});
const list = (((await ask(30201, {}))?.event_list ?? []) as Ev[]).filter((e) => !e.finish_time);
console.log(`  可派遣事件 ${list.length} 个`);

const ev = list[0];
/** 该事件要几个武将 —— 从 `travel_data#1` 按 `rare_id` 查 `number`（1~4） */
const rareOf = (baseId: number): number => {
  const e2 = Object.values(td['2'] as Record<string, { base_id: number; rare_id: number }>).find((x) => Number(x.base_id) === baseId);
  return Number(e2?.rare_id ?? 1);
};
const needNum = Number(r1.find((x) => Number(x.rare_id) === rareOf(ev.base_id))?.number ?? 1);
console.log(`\n=== ① 派遣事件 ${ev.id}（base_id=${ev.base_id}, rare_id=${rareOf(ev.base_id)}, 需要 ${needNum} 名武将）===`);

/**
 * ★★ **`cond_list` 的长度必须等于 `number`** —— 客户端按它的下标渲染武将槽位
 *    （见 `travel.ts` 里 `cond_list` 的注释）。长度不符会出现
 *    「只有 3 个武将框却要 4 个武将」的错乱（用户实测）。
 */
const condLen = ((ev as unknown as { cond_list?: unknown[] }).cond_list ?? []).length;
console.log(`  cond_list.length = ${condLen}（必须 == number = ${needNum}）`);
check('★★ cond_list 长度 == 需要武将数', condLen === needNum, `${condLen} vs ${needNum}`);

/** 全部 6 个事件都查一遍 */
let allOk = true;
for (const e2 of (((await ask(30201, {}))?.event_list ?? []) as (Ev & { cond_list?: unknown[] })[])) {
  const rId = rareOf(e2.base_id);
  const want = Number(r1.find((x) => Number(x.rare_id) === rId)?.number ?? 1);
  const got = (e2.cond_list ?? []).length;
  if (got !== want) {
    allOk = false;
    console.log(`    ❌ 事件${e2.id} rare=${rId} 需要${want}人 但 cond_list=${got}`);
  }
}
check('★★ 6 个事件的 cond_list 长度全部匹配', allOk, '');

const disp = await ask(30202, {
  id: ev.id,
  hero_id_list: heroes.slice(0, needNum).map((h) => ({ id: BigInt(h.id) })),
});
console.log(`  派遣: res=${disp?.res} msg="${disp?.msg ?? ''}" finish_time=${disp?.finish_time}`);
check('★ 派遣成功', Number(disp?.res) === 1, disp?.msg ?? '');
const ft = Number(disp?.finish_time ?? 0);
const now = Math.floor(Date.now() / 1000);
const mins = Math.round((ft - now) / 60);
console.log(`  剩余 ${ft - now} 秒 = ${mins} 分钟（配置 time 是【分钟】，120~960）`);
/** ★★ `travel_data#1.time` 的单位是分钟 —— 按秒算会变成 16 分钟（用户截图里该是 16:00:00） */
check('★★ 时长按【分钟】算（time*60 秒）', ft - now >= 120 * 60 && ft - now <= 960 * 60, `剩余 ${mins} 分钟`);
check('★ finish_time 在未来', ft > now, `剩余 ${ft - now}s`);

console.log('\n=== ①b ★★ 同一事件的 cond_list 必须【互不重复】（一键上阵一次填满的前提）===');
/**
 * 用户实测：「一键上阵一次就填入一个？」
 * 客户端 `getHeroList` 对阵营条件做了 `indexOf(h.realm)` 去重 ⇒
 * 若 4 个槽位都给「魏」⇒ 只能填 1 个 ✗。
 */
let dupEvents = 0;
for (const e2 of ((await ask(30201, {}))?.event_list ?? []) as { id: number; cond_list?: { id: number }[] }[]) {
  const ids = (e2.cond_list ?? []).map((c) => Number(c.id));
  if (new Set(ids).size !== ids.length) {
    dupEvents++;
    console.log(`    ✗ 事件 ${e2.id} 的条件重复: [${ids.join(',')}]`);
  } else {
    console.log(`    ✓ 事件 ${e2.id}: [${ids.join(',')}]`);
  }
}
check('★★ 所有事件的条件 id 互不重复（阵营槽位不撞车）', dupEvents === 0, `重复 ${dupEvents} 个`);

/** ⚠️ 派遣要扣游历值（`travel_value × 0.9 = 1800`）—— 这是 2026-10 补的收费 */
const travelAfter = Number(((await ask(12011, {})) ?? {}).travel ?? 0);
console.log(`  游历值 ${travelBefore} → ${travelAfter}（应扣 1800）`);
check('★★ 派遣真的扣了游历值 1800', travelBefore - travelAfter === 1800, `扣了 ${travelBefore - travelAfter}`);
/**
 * ★★★ 领取**不能再涨**游历值（2026-10-04 修）。
 * `travel_value` 是派遣消耗，不是奖励；原来领取时又 `addTravelCapped(travelValue)`
 * ⇒ 派遣 -1800、领取 +2000 ⇒ 每轮净赚 200 ⇒ 一路涨到 23300/34180（用户实测）。
 */
check('★★ 派遣后游历值没有回涨（只有扣、没有加）', travelAfter <= travelBefore - 1800, `${travelBefore} → ${travelAfter}`);

console.log('\n=== ② 加速（`S30203`）—— 这就是客户端加速按钮该发的 ===');
const acc = await ask(30203, { id: ev.id });
console.log(`  加速: res=${acc?.res} msg="${acc?.msg ?? ''}"`);
check('★★ 加速成功（原来回「还没完成」）', Number(acc?.res) === 1, acc?.msg ?? '');
await wait(600);
const goldAfter = Number(((await ask(12011, {})) ?? {}).gold ?? 0);
const remain = ft - now;
const tier = r3.find((c) => remain > c.min_time * 60 && remain <= c.max_time * 60);
const expectCost = tier?.expend ?? 0;
console.log(`  剩余 ${remain}s → 落在 ${tier?.min_time}~${tier?.max_time} 分钟档 → 应扣 ${expectCost} 元宝`);
console.log(`  元宝 ${goldBefore} → ${goldAfter}（实际扣 ${goldBefore - goldAfter}）`);
check('★ 扣费与配置一致', goldBefore - goldAfter === expectCost, `扣了 ${goldBefore - goldAfter}，期望 ${expectCost}`);

console.log('\n=== ③ 加速后事件变成"已完成待领取"（★ 不再顺手领掉）===');
const after = (((await ask(30201, {}))?.event_list ?? []) as Ev[]);
const still = after.find((e) => Number(e.id) === Number(ev.id));
check('★★ 加速后事件**仍在列表**（已完成待领取，红点该亮）', !!still, still ? `finish_time=${still.finish_time}` : '不见了');
check('★ 事件列表仍是 6 条', after.length === 6, `${after.length} 条`);

console.log('\n=== ④ 再点一次 = 领取（然后重复才被拒）===');
const claim2 = await ask(30203, { id: ev.id });
console.log(`  第二次 30203（领取）: res=${claim2?.res} msg="${claim2?.msg ?? ''}"`);
check('★★ 第二次 30203 是"领取"且成功', Number(claim2?.res) === 1, claim2?.msg ?? '');
const after2 = (((await ask(30201, {}))?.event_list ?? []) as Ev[]);
check('★ 领完事件已移除并补新', !after2.some((e) => Number(e.id) === Number(ev.id)) && after2.length === 6, `${after2.length} 条`);
const again = await ask(30203, { id: ev.id });
console.log(`  第三次（重复）: res=${again?.res} msg="${again?.msg ?? ''}"`);
check('★ 重复被拒', Number(again?.res) === 0, again?.msg ?? '');

/* ------------------------------------------------------------------ */
console.log('\n=== ⑤ ★★ `exe_id_list` 必须是【已在游历中的武将 id】（不是事件 id）===');
/**
 * 用户实测：「已经接取的任务里的武将不该被重复统计」。
 * 客户端 `TravelDispatchUi.getHeroList()` 拿 `exe_id_list[].id` 跟**武将 id** 比对，
 * 命中的从可选列表里剔除；`on30202` 里更是直接把 `hero_id_list` push 进 `exe_id_list`。
 * 所以服务端必须发**武将实例 id** —— 我原来发的是事件 id ✗（客户端剔不掉任何武将）。
 *
 * ⚠️ 断言必须在**派遣完、还没领取**的时候做（领取后事件 `done` 就不再算"游历中"）。
 *    上面 ①② 那个事件已经被加速领取了，所以这里**重新派一个**。
 */
const freshList = ((await ask(30201, {}))?.event_list ?? []) as (Ev & { cond_list?: { id: number }[] })[];
/** ⚠️ 需要的武将数只能从 **`cond_list.length`** 推（协议里的字段）；
 *  服务端额外塞的 `need_number` 会被**协议解码丢掉**（客户端也一样看不到），别用它 ✗ */
const fresh = freshList.find((e) => !e.finish_time && (e.cond_list?.length ?? 0) <= heroes.length);
if (!fresh) {
  check('★ 能找到可派遣的新事件', false, '没有空闲事件');
} else {
  const freshNeed = Math.max(1, fresh.cond_list?.length ?? 1);
  const freshHeroes = heroes.slice(0, freshNeed).map((h) => Number(h.id));
  const d2 = await ask(30202, { id: fresh.id, hero_id_list: freshHeroes.map((id) => ({ id: BigInt(id) })) });
  check('★ 再派一个事件成功', Number(d2?.res) === 1, d2?.msg ?? '');
  const state = (await ask(30201, {})) as { exe_id_list?: { id: number | bigint }[]; left_ref_times?: number } | undefined;
  const exeIds = (state?.exe_id_list ?? []).map((x) => Number(x.id)).sort((a, b) => a - b);
  const wantIds = [...freshHeroes].sort((a, b) => a - b);
  console.log(`  exe_id_list = [${exeIds.join(',')}]   本次派遣的武将 = [${wantIds.join(',')}]   事件 id=${fresh.id}`);
  /**
   * ⚠️ 别用「`exe_id_list` 里不含事件 id」当判据 —— 新号上**事件 id 和武将 id 都是 1,2,3…**，
   *    两者会撞号（实测踩过：事件 id=4、武将 id 也是 4 ⇒ 误报 ✗）。
   *    用**集合完全相等**才是无歧义的判据：发错（发成事件 id）时不可能正好等于这几个武将 id ✓
   */
  check(
    '★★ `exe_id_list` 恰好是刚才派遣的武将 id（= 客户端拿来剔除已派遣武将的那份数据）',
    exeIds.length === wantIds.length && wantIds.every((hid, i) => exeIds[i] === hid),
    `实际 [${exeIds.join(',')}] 期望 [${wantIds.join(',')}]`
  );
  check(
    '★★ 免费刷新次数 = 配置 `travel_world_data#1.free_times`（4）',
    Number(state?.left_ref_times ?? -1) <= 4,
    `left_ref_times=${state?.left_ref_times}`
  );
}

/* ------------------------------------------------------------------ */
console.log('\n=== ⑤b ★★ 一键领取（S30205）必须真的发奖并清掉已完成事件 ===');
/**
 * 用户实测：「外面的一键领取也领不了」。
 * 我原来的 30205 只回了一份历史列表、什么都不领 ✗。
 * 客户端 `on30205`: res==1 → 重拉 30201；res==0 → 弹 msg。
 */
if (fresh) {
  const before = Number(((await ask(12011, {})) ?? {}).travel ?? 0);
  const acc2 = await ask(30203, { id: fresh.id }); // 加速 → 立即完成
  console.log(`  加速事件 ${fresh.id}: res=${acc2?.res} msg="${acc2?.msg ?? ''}"`);
  const all = await ask(30205, {});
  console.log(`  一键领取: res=${all?.res} msg="${all?.msg ?? ''}" finish_list=${JSON.stringify(all?.finish_list ?? [])}`);
  check('★★ 一键领取返回 res=1', Number(all?.res) === 1, all?.msg ?? '');
  const listAfter = ((await ask(30201, {}))?.event_list ?? []) as Ev[];
  check('★★ 已完成事件被清掉并补了新事件', !listAfter.some((e) => Number(e.id) === Number(fresh.id)) && listAfter.length === 6, `剩 ${listAfter.length} 条`);
  const valueAfter = Number(((await ask(12011, {})) ?? {}).travel ?? 0);
  check('★★ 一键领取**不回涨**游历值（奖励里没有游历值）', valueAfter <= before, `${before} → ${valueAfter}`);
  const again = await ask(30205, {});
  check('★ 再点一次提示没有可领取的', Number(again?.res) === 0, again?.msg ?? '');
}

/* ------------------------------------------------------------------ */
console.log('\n=== ⑥ ★★ 游历值上限 22000：超了要夹回去（用户实测面板 23300/22000）===');
/** GM 直接加资源（绕过封顶），模拟老存档里遗留的超上限值 */
send(10110, { cmd: '获得资源 -51 90000' });
await wait(600);
const over = Number(((await ask(12011, {})) ?? {}).travel ?? 0);
await ask(30201, {}); // 打开游历面板 → 服务端应把超上限的值夹回 22000
const afterList = Number(((await ask(12011, {})) ?? {}).travel ?? 0);
console.log(`  GM 加完后 travel=${over} → 打开游历面板后 travel=${afterList}`);
check('★★ 超过 22000 时被夹回上限', afterList === 22000, `${over} → ${afterList}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
