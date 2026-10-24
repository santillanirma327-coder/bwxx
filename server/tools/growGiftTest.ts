/**
 * 成长礼包（`grow_gift_data#1`）回归测试 —— 用户截图那两个面板。
 *
 * 覆盖两个真 bug：
 *  ① `onCharge` **从来没加过 `RES_ATTR.money`** → 客户端 `roleInfo.money` 永远 0
 *     → `getGrowGiftList(money)` 的 `t >= show_price` 全不满足 → 面板显示「累计充值0元」
 *  ② 面板的 `gift_id` 是 **999xxx**（`grow_gift_data`），
 *     但服务端原来去 `welfare_data#3` 按价格找 → 找不到 → 「该礼包不存在」
 *
 * 用法: node server/tools/growGiftTest.ts [ws://127.0.0.1:9001]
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
type Row = Record<string, unknown>;
const grow = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/grow_gift_data.json'), 'utf8')) as Record<string, unknown>;
const rows = Object.values(grow['1'] as Record<string, Row>) as Row[];
const nowSec = Math.floor(Date.now() / 1000);
/** 未过期的那一组（opentime_max > now），按 id 排序 */
const alive = rows.filter((r) => Number(r.opentime_max ?? 0) > nowSec).sort((a, b) => Number(a.id) - Number(b.id));
console.log(`grow_gift_data#1 共 ${rows.length} 行，未过期 ${alive.length} 行`);
console.log('前 4 档（未过期组）:');
for (const r of alive.slice(0, 4)) {
  console.log(
    `   gift_id=${r.gift_id} price=${r.price}(累计充值门槛) show_price=${r.show_price} ` +
      `present_price=${r.present_price}(元宝) original=${r.original_price} purchase_time=${r.purchase_time}`
  );
}
/** 免费档（present_price=0）与第一个付费档 */
const freeRow = alive.find((r) => Number(r.present_price) === 0 && Number(r.show_price) === 0);
const paidRow = alive.find((r) => Number(r.present_price) > 0);

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const popups: unknown[] = [];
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
    if (cmd === 17021) popups.push(p);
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
  if (ok) { pass++; console.log(`  ✅ ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${d ? '  ' + d : ''}`); }
};
type Gift = { id: number; buy_times: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `grow_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `W${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

console.log('\n=== ① 成长礼包列表（S30116 → R30116）应是 999xxx ===');
const l1 = await ask(30116, {});
const g1 = (l1?.gift_list ?? []) as Gift[];
console.log(`   ${g1.length} 项: ${g1.map((x) => x.id).join(',')}`);
check('R30116 有回包', l1 !== undefined);
check('★ gift_id 是 999xxx（grow_gift_data，不是 welfare_data#3 的 91~97）', g1.length > 0 && g1.every((x) => Number(x.id) >= 999000), g1.slice(0, 3).map((x) => x.id).join(','));
check('★ 只发未过期的组（14 档）', g1.length === alive.length / 1 || g1.length === 14, `${g1.length} 项`);

console.log('\n=== ② 快速成长必备礼包列表（S30118 → R30118）同源 999xxx ===');
const l2 = await ask(30118, {});
const g2 = (l2?.gift_list ?? []) as Gift[];
console.log(`   ${g2.length} 项: ${g2.map((x) => x.id).join(',')}`);
check('R30118 有回包', l2 !== undefined);
check('★ 也是 999xxx', g2.length > 0 && g2.every((x) => Number(x.id) >= 999000));

console.log('\n=== ③ ★ 买付费档（S30119，模拟"快速成长必备礼包"面板）===');
if (paidRow) {
  /** 先不给钱 → 应被"累计充值"门槛或"元宝不足"拦（不是"该礼包不存在"） */
  const b0 = await ask(30119, { gift_id: BigInt(Number(paidRow.gift_id)) });
  console.log(`   没钱时: res=${b0?.res} msg=${b0?.msg ?? ''}`);
  check('★ 不再回「该礼包不存在」', !String(b0?.msg ?? '').includes('不存在'), `msg=${b0?.msg ?? ''}`);
  check('被门槛/元宝拦住（合理拒绝）', Number(b0?.res) === 0, `msg=${b0?.msg ?? ''}`);

  /** 充钱把 money 顶上去（`type=0` 普通充值），再给元宝 */
  await ask(12302, { type: 0, reward_id: 7 });   // ¥648 → money=648
  await wait(600);
  send(10110, { cmd: '获得非绑元宝 999999' }); await wait(700);

  const before = popups.length;
  const b1 = await ask(30119, { gift_id: BigInt(Number(paidRow.gift_id)) });
  console.log(`   充钱后: gift_id=${paidRow.gift_id} res=${b1?.res} msg=${b1?.msg ?? ''} buy_times=${b1?.buy_times}`);
  check('★ 购买成功', Number(b1?.res) === 1, `msg=${b1?.msg ?? ''}`);
  check('buy_times=1', Number(b1?.buy_times) === 1);
  await wait(400);
  check('弹了「恭喜获得」', popups.length > before, `新增 ${popups.length - before} 个`);

  console.log('\n=== ④ 再买一次 → 限购（purchase_time=1）应拒 ===');
  const wrap = await ask(30119, { gift_id: BigInt(Number(paidRow.gift_id)) });
  console.log(`   res=${wrap?.res} msg=${wrap?.msg ?? ''}`);
  check('重复购买被拒', Number(wrap?.res) === 0, `msg=${wrap?.msg ?? ''}`);
}

console.log('\n=== ⑤ ★ 累计充值 money 是否已随充值增长 ===');
/**
 * ⚠️ 角色数据是 **`S12011`**（`role.ts` 的 `pushRoleData` 发 `R12011`）。
 *    `12020` 在协议表里**没有 schema**，拿它读 `money` 只会得到 `undefined`
 *    （`Number(undefined)` 打印出来还像 0，很容易误判成"没写入"）。
 */
const role = await ask(12011, {});
const money = Number((role as { money?: number } | undefined)?.money ?? -1);
console.log(`   R12011.money = ${money}  charge = ${(role as { charge?: number })?.charge}`);
check('★ money > 0（修前永远 0）', money > 0, `money=${money}`);
check('★ money = 累计充值（¥648）', money >= 648, `money=${money}`);

console.log('\n=== ⑥ 免费档（present_price=0）应能直接领 ===');
if (freeRow) {
  const f = await ask(30119, { gift_id: BigInt(Number(freeRow.gift_id)) });
  console.log(`   gift_id=${freeRow.gift_id} res=${f?.res} msg=${f?.msg ?? ''}`);
  check('免费档领取成功', Number(f?.res) === 1, `msg=${f?.msg ?? ''}`);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
