/**
 * 月卡面板回归测试（`30105` / `30106` / 买卡后刷新）。
 *
 * 覆盖上一轮修掉的三个 bug：
 *  ① `R30105` 只发"玩家已拥有的卡" → 客户端按配置固定渲染 2 张，
 *     查不到的那张返回 `null` → `null.expire` 抛 TypeError → 面板崩。
 *  ② 买卡（走 `S12302` → `deliverChargeProduct`）**从不回 `R30106`** →
 *     客户端不刷新，永远只显示原状态（用户报的"没反应、不显示剩余天数"）。
 *  ③ `deliverChargeProduct` 的 `chargeType===8` 分支提前 `return`，
 *     导致外层包装函数的 `pushGiftOverview` / `pushCards` 被跳过。
 *
 * 用法: node server/tools/cardTest.ts [ws://127.0.0.1:9001]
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
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/welfare_data.json'), 'utf8')) as Record<string, unknown>;
/** 客户端固定渲染的月卡（`getMonthCardList()` 读这里） */
const cardCfg = (Object.values(cfg['2'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[])
  .sort((a, b) => Number(a.month_id) - Number(b.month_id));
/** 超值基金 ¥128 档 → 月卡映射（`charge_fund_data#1`） */
const fundCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/charge_fund_data.json'), 'utf8')) as Record<string, unknown>;
const funds = Object.values(fundCfg['1'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];
const fund = funds.find((f) => Number(f.price) === 128) ?? funds[0];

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
  const w = new ByteWriter(16384);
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
  if (ok) { pass++; console.log(`  ✅ ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${d ? '  ' + d : ''}`); }
};
type Card = { card_id: number; buy_times: number; expire: number; is_award: number; charge: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `card_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `C${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`新号 rid=${rid}（0 充值、0 月卡）`);
console.log(`配置里客户端固定渲染 ${cardCfg.length} 张卡: ${cardCfg.map((c) => c.month_id).join(', ')}`);

console.log('\n=== ① 新号拉月卡列表（S30105 → R30105）===');
const r1 = await ask(30105, {});
const list1 = (r1?.card_list ?? []) as Card[];
console.log(`   card_list 共 ${list1.length} 张: ${list1.map((c) => `${c.card_id}(expire=${c.expire},bt=${c.buy_times})`).join(' ')}`);
check('发出了 R30105', r1 !== undefined);
check('★ 张数 = 配置张数（少了会崩）', list1.length === cardCfg.length, `${list1.length} vs ${cardCfg.length}`);

console.log('\n=== ② 模拟客户端渲染逻辑（逐张查表，null 会抛错）===');
let crash = 0;
for (const c of cardCfg) {
  const found = list1.find((x) => Number(x.card_id) === Number(c.month_id)) ?? null;
  if (found === null) {
    console.log(`   month_id=${c.month_id} → null → ★ 会抛 TypeError`);
    crash++;
  } else {
    const owned = found.expire >= Math.floor(Date.now() / 1000);
    console.log(`   month_id=${c.month_id} → 找到，${owned ? '已购买' : `未购买（显示 ${c.price} 元 + 充值按钮）`}`);
  }
}
check('★ 每张配置卡都查得到（不会崩）', crash === 0, `崩 ${crash} 张`);
check('新号两张卡 expire 都是 0', list1.every((c) => Number(c.expire) === 0));
/**
 * ★ 客户端 `updateProgress()` **硬编码了 `e[0]` / `e[1]` 两个格子**
 *   （`chargeProgress1/2`、`labelFunction` 里也各查一次），
 *   所以每张卡都必须带 `charge` 字段，缺了会在进度条那步再崩一次。
 */
check('★ 正好 2 张（客户端硬编码 e[0]/e[1]）', list1.length === 2, `${list1.length} 张`);
check('★ 每张卡都有 charge 字段（进度条要用）', list1.every((c) => c.charge !== undefined));

console.log(`\n=== ③ 买超值基金 ¥${fund.price}（S12302 type=8）→ 必须回 R30106 ===`);
const before106 = hits.get(30106) ?? 0;
const before105 = hits.get(30105) ?? 0;
const buy = await ask(12302, { type: 8, reward_id: Number(fund.fund_id) });
console.log(`   R12302 res=${buy?.res} msg=${buy?.msg ?? ''}`);
check('充值成功', Number(buy?.res) === 1, `res=${buy?.res}`);
await wait(600);
check('★ 收到了 R30106（缺它客户端不刷新）', (hits.get(30106) ?? 0) > before106, `收到 ${(hits.get(30106) ?? 0) - before106} 个`);
check('★ 收到新的 R30105（整表刷新）', (hits.get(30105) ?? 0) > before105, `收到 ${(hits.get(30105) ?? 0) - before105} 个`);

const r106 = pushed.filter((x) => x.cmd === 30106).pop()?.data as Card | undefined;
console.log(`   R30106: card_id=${r106?.card_id} buy_times=${r106?.buy_times} expire=${r106?.expire}`);
check('R30106 指向配置映射的月卡', Number(r106?.card_id) === Number(fund.month_id), `${r106?.card_id} vs ${fund.month_id}`);
check('R30106 buy_times=1（首次购买）', Number(r106?.buy_times) === 1);
check('R30106 expire 在未来', Number(r106?.expire ?? 0) > Math.floor(Date.now() / 1000));

console.log('\n=== ④ 再拉列表：该卡应变成"已购买 + 剩余天数" ===');
const r2 = await ask(30105, {});
const list2 = (r2?.card_list ?? []) as Card[];
const owned = list2.find((c) => Number(c.card_id) === Number(fund.month_id));
const left = Math.floor((Number(owned?.expire ?? 0) - Math.floor(Date.now() / 1000)) / 86400);
console.log(`   card_id=${owned?.card_id} 剩余 ${left} 天  is_award=${owned?.is_award}`);
check('仍有 2 张卡（未购买的那张不能被丢掉）', list2.length === cardCfg.length, `${list2.length} 张`);
check('★ 剩余天数 ≈ 30 天', left >= 29 && left <= 30, `${left} 天`);
check('R30106 后 is_award=0（今天可领）', Number(owned?.is_award) === 0);

console.log('\n=== ⑤ 续期：再买一次 → 剩余天数应累加 ===');
const buy2 = await ask(12302, { type: 8, reward_id: Number(fund.fund_id) });
await wait(600);
const r3 = await ask(30105, {});
const owned3 = ((r3?.card_list ?? []) as Card[]).find((c) => Number(c.card_id) === Number(fund.month_id));
const left3 = Math.floor((Number(owned3?.expire ?? 0) - Math.floor(Date.now() / 1000)) / 86400);
console.log(`   第二次购买 res=${buy2?.res}，现剩余 ${left3} 天 buy_times=${owned3?.buy_times}`);
check('续期后约 60 天', left3 >= 59 && left3 <= 60, `${left3} 天`);
check('buy_times=2', Number(owned3?.buy_times) === 2);

console.log('\n=== ⑥ 领月卡每日奖励（S30107 → R30107）===');
const daily = await ask(30107, { card_id: Number(fund.month_id) });
console.log(`   res=${daily?.res} msg=${daily?.msg ?? ''}`);
check('领取成功', Number(daily?.res) === 1, `msg=${daily?.msg ?? ''}`);
await wait(300);
const r4 = await ask(30105, {});
const owned4 = ((r4?.card_list ?? []) as Card[]).find((c) => Number(c.card_id) === Number(fund.month_id));
check('领完 is_award=1（按钮变"已领取"）', Number(owned4?.is_award) === 1, `is_award=${owned4?.is_award}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
