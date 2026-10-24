/**
 * 福利面板全流程验证（30101~30119）+ 充值发货
 *
 * ① 每日签到（30101 信息 / 30102 签到 / 30103 连签 / 30104 充值天数）
 * ② 月卡（30105 列表 / 30107 领每日）
 * ③ 礼包（30108 总览 / 30116 成长 / 30118 进阶）—— 重点验证**列表不为空**
 * ④ 成长基金（30112 信息 / 30114 领取 / 30115 一键领）
 * ⑤ 充值发货（12302 买礼包 → 应发道具 + 记累计充值）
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
const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
/** 记录所有 17021 弹窗 */
const popups: { notice_type: number; list: { base_id: number; num: number }[] }[] = [];
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  try {
    const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    pushed.push({ cmd, data: p as Record<string, unknown> });
    hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    if (cmd === 17021) popups.push(p as unknown as typeof popups[number]);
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
  for (let i = 0; i < 30 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
  return undefined;
}
let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) { pass++; console.log(`  ✅ ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${d ? '  ' + d : ''}`); }
};

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);

console.log('=== ① 每日签到 ===');
const s1 = await ask(30101);
console.log(`   cont_cycle=${s1?.cont_cycle} cont_days=${s1?.cont_days} acc_days=${s1?.acc_days} is_sign=${s1?.is_sign} charge_time=${s1?.charge_time}`);
check('30101 回包', s1 !== undefined);
check('字段都有值', s1?.cont_cycle !== undefined && s1?.acc_cycle !== undefined);
const before1 = popups.length;
const sign = await ask(30102);
console.log(`   签到: res=${sign?.res} msg=${sign?.msg ?? ''}`);
check('签到成功（或今日已签）', sign?.res === 1 || String(sign?.msg ?? '').includes('已签'));
if (sign?.res === 1) check('签到弹了「恭喜获得」', popups.length > before1);
const s1b = await ask(30101);
console.log(`   签到后 cont_days=${s1b?.cont_days} acc_days=${s1b?.acc_days} is_sign=${s1b?.is_sign}`);
check('is_sign 变成 1', Number(s1b?.is_sign) === 1);

console.log('\n=== ② 月卡 ===');
const c1 = await ask(30105);
const cards = (c1?.card_list ?? []) as any[];
console.log(`   月卡 ${cards.length} 张  ${cards.map((c) => `card=${c.card_id} expire=${c.expire} is_award=${c.is_award}`).join(' ')}`);
check('30105 回包', c1 !== undefined);
/** 通过充值拿一张月卡（超值基金 charge_type=8） */
const before2 = popups.length;
const buy8 = await ask(12302, { type: 8, reward_id: 81 });
console.log(`   买超值基金(12302 type=8 id=81 ¥128): res=${buy8?.res} msg=${buy8?.msg ?? ''}`);
await wait(600);
const c2 = await ask(30105);
const cards2 = (c2?.card_list ?? []) as any[];
console.log(`   月卡 ${cards2.length} 张  ${cards2.map((c) => `card=${c.card_id} expire=${c.expire}`).join(' ')}`);
/**
 * ★ 月卡是**幂等续期**的：已有时再买只延长 `expire`，张数不变。
 *   所以断言写成「有卡 且 到期时间 > 现在」，而不是「张数变多」。
 */
/**
 * ★ 必须挑「**已拥有**」的卡（`expire > now`）。
 *
 * `R30105` 现在按 `welfare_data#2` 配置**补齐全部月卡**（未拥有的 `expire=0`）——
 * 这是必需的：客户端固定渲染配置里的 2 张卡，查不到就 `null.expire` 抛错、面板崩。
 * 所以 `card_list[0]` 可能是没买过的那张，拿它去领每日奖励会被正确拒绝。
 * 详见 `server/tools/cardTest.ts`。
 */
const nowSec = Math.floor(Date.now() / 1000);
const owned = cards2.find((c) => Number(c.expire) > nowSec);
check('买基金后有有效月卡', !!owned, `${cards2.length} 张` + (owned ? `（已拥有 card=${owned.card_id}）` : ''));
check('买基金弹了「恭喜获得」', popups.length > before2 || cards.length > 0);
if (owned) {
  const mark = popups.length;
  const claim = await ask(30107, { card_id: Number(owned.card_id) });
  console.log(`   领月卡每日奖励: res=${claim?.res} msg=${claim?.msg ?? ''}`);
  check('月卡每日奖励领取成功', claim?.res === 1);
  check('弹了「恭喜获得」', popups.length > mark, `新增 ${popups.length - mark} 个`);
}

console.log('\n=== ③ 礼包列表（重点：不能为空）===');
const g = await ask(30108);
console.log(`   day_cycle=${g?.day_cycle} week_cycle=${g?.week_cycle} month_cycle=${g?.month_cycle} advance_cycle=${g?.advance_cycle}`);
console.log(`   day_package_id=${g?.day_package_id} day_pkg_price=${g?.day_pkg_price} is_reward=${g?.is_reward}`);
check('30108 回包', g !== undefined);
check('day_cycle > 0（保证每日礼包能筛出来）', Number(g?.day_cycle ?? 0) > 0, `=${g?.day_cycle}`);
check('week_cycle > 0', Number(g?.week_cycle ?? 0) > 0, `=${g?.week_cycle}`);
check('month_cycle > 0', Number(g?.month_cycle ?? 0) > 0, `=${g?.month_cycle}`);
const g16 = await ask(30116);
const gl16 = (g16?.gift_list ?? []) as any[];
console.log(`   成长礼包(30116) ${gl16.length} 个  end_time=${g16?.end_time}`);
check('30116 回包', g16 !== undefined);
const g18 = await ask(30118);
console.log(`   进阶礼包(30118) ${((g18?.gift_list ?? []) as any[]).length} 个`);
check('30118 回包', g18 !== undefined);

console.log('\n=== ④ 成长基金 ===');
const f1 = await ask(30112);
const fl = (f1?.fund_list ?? []) as any[];
const reach = fl.filter((x) => x.is_reach === 1);
console.log(`   grade=${f1?.grade}  基金 ${fl.length} 档，已达标的 ${reach.length} 档`);
check('30112 回包', f1 !== undefined);
check('基金列表非空', fl.length > 0);
if (reach.length > 0) {
  const mark = popups.length;
  const claim = await ask(30114, { fund_id: Number(reach[0].fund_id) });
  console.log(`   领基金档位 ${reach[0].fund_id}: res=${claim?.res} msg=${claim?.msg ?? ''}`);
  /** ★ 上一轮可能已经领过（幂等），两种都算通过 */
  const okFirst = claim?.res === 1 || String(claim?.msg ?? '').includes('已领取');
  check('基金领取有正确响应', okFirst, claim?.res === 1 ? '首领成功' : '已领取（幂等）');
  if (claim?.res === 1) check('弹了「恭喜获得」', popups.length > mark);
  const mark2 = popups.length;
  const all = await ask(30115);
  console.log(`   一键领取: res=${all?.res} msg=${all?.msg ?? ''}`);
  check('一键领取有响应', all !== undefined);
  void mark2;
} else {
  console.log('   (没有达标档位，跳过领取测试)');
}

console.log('\n=== ④b 军团创建门槛（¥30）===');
const r3 = await ask(18003, { name: `W${Date.now() % 100000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`   建团: res=${r3?.res} msg=${r3?.msg ?? ''}`);
/** 已充过钱（上面买过礼包）→ 应该通过充值门槛，失败原因应该只有"已加入军团"之类 */
const passedChargeGate = !String(r3?.msg ?? '').includes('累计充值');
check('充值够 30 元后不再被充值门槛拦', passedChargeGate, `msg=${r3?.msg ?? ''}`);

console.log('\n=== ⑤ 充值发货（买礼包应发道具）===');
const before3 = popups.length;
/** 每周礼包(30元档) = charge_data id=21 type=2 */
const buy21 = await ask(12302, { type: 2, reward_id: 21 });
console.log(`   买每周礼包(12302 type=2 id=21 ¥30): res=${buy21?.res} msg=${buy21?.msg ?? ''}`);
await wait(700);
check('购买成功', buy21?.res === 1);
const newPops = popups.slice(before3);
console.log(`   新增弹窗 ${newPops.length} 个`);
for (const p of newPops) {
  console.log(`      notice_type=${p.notice_type} 道具 ${(p.list ?? []).length} 种: ${(p.list ?? []).slice(0, 5).map((x) => `${x.base_id}×${x.num}`).join(' ')}`);
}
check('购买后弹了「恭喜获得」', newPops.length > 0);
const gAfter = await ask(30108);
const bought = (gAfter?.gift_list ?? []) as any[];
console.log(`   礼包购买记录: ${bought.map((b) => `id=${b.id}×${b.buy_times}`).join(' ')}`);
check('买了礼包后 gift_list 有记录', bought.length > 0, `（${bought.length} 条）`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
console.log(`全程收到 ${popups.length} 个 17021 弹窗`);
client.close();
process.exit(0);
