/**
 * 成长礼包**免费档**回归测试（`grow_gift_data#1`）。
 *
 * ## ★ 这个测试的前身是错的（已重写）
 *
 * 我最早以为"免费档"是 **`welfare_data#3` 里 `gift_type=103, gift_id=0`** 那行，
 * 于是实现了 `onFreeGift` 去查 `welfare_data#3`。
 * 但客户端面板（`RechargeGrowUpGiftNewItem.onBtnClick`）**只发 `send30119`**，
 * 传的是 **`grow_gift_data#1.gift_id`（999xxx）** —— `welfare_data#3` 里根本没有这些 id。
 *
 * 真正的免费档 = `grow_gift_data#1` 里 **`price=0` 且 `present_price=0`** 的那行
 * （实测 `gift_id=999986`：无累计充值门槛、免元宝、`purchase_time=1`）。
 *
 * 用法: node server/tools/freeGiftTest.ts [ws://127.0.0.1:9001]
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
const all = Object.values(grow['1'] as Record<string, Row>) as Row[];
const nowSec = Math.floor(Date.now() / 1000);
/** 未过期 + 无门槛 + 免元宝 = 真正的免费档 */
const free = all
  .filter((r) => Number(r.opentime_max ?? 0) > nowSec)
  .sort((a, b) => Number(a.id) - Number(b.id))
  .find((r) => Number(r.price) === 0 && Number(r.present_price) === 0);
if (!free) { console.error('配置里找不到免费档'); process.exit(1); }
const freeId = Number(free.gift_id);
const awardItems = Object.values((free.award ?? {}) as Record<string, Record<string, unknown>>)
  .filter((a) => a.label === 'item')
  .map((a) => ({ base_id: Number(a.base_id), num: Number(a.num) }));
console.log(`免费档: gift_id=${freeId} price=${free.price}(累计充值门槛) present_price=${free.present_price}(元宝) purchase_time=${free.purchase_time}`);
console.log(`  奖励: ${awardItems.map((a) => `${a.base_id}×${a.num}`).join(' ')}`);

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
send(10000, { account: `free_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `F${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

console.log('\n=== ① 拉成长礼包列表（S30116）===');
const l1 = await ask(30116, {});
const list = (l1?.gift_list ?? []) as Gift[];
console.log(`   ${list.length} 项，含免费档 ${freeId}: ${list.some((x) => Number(x.id) === freeId)}`);
check('列表非空', list.length > 0, `${list.length} 项`);
check('★ 含免费档（grow_gift_data 的 gift_id）', list.some((x) => Number(x.id) === freeId));
check('免费档初始 buy_times=0', Number(list.find((x) => Number(x.id) === freeId)?.buy_times) === 0);

console.log(`\n=== ② 领免费档（S30119 {gift_id:${freeId}}）→ 应成功 ===`);
const before = popups.length;
const r1 = await ask(30119, { gift_id: BigInt(freeId) });
console.log(`   res=${r1?.res} msg=${r1?.msg ?? ''} gift_id=${r1?.gift_id} buy_times=${r1?.buy_times}`);
check('领取成功 res=1', Number(r1?.res) === 1, `msg=${r1?.msg ?? ''}`);
check('回传 gift_id 一致', Number(r1?.gift_id) === freeId);
check('回传 buy_times=1', Number(r1?.buy_times) === 1);
await wait(400);
check('弹了「恭喜获得」', popups.length > before, `新增 ${popups.length - before} 个`);
const got = ((popups[popups.length - 1] as { list?: { base_id?: number; num?: number }[] })?.list ?? []);
console.log(`   奖励: ${got.map((g) => `${g.base_id}×${g.num}`).join(' ')}`);
for (const a of awardItems.slice(0, 2)) {
  check(`奖励含 ${a.base_id}×${a.num}（配置一致）`, got.some((g) => Number(g.base_id) === a.base_id && Number(g.num) === a.num));
}

console.log('\n=== ③ 再领一次 → 应被拒（purchase_time=1）===');
const r2 = await ask(30119, { gift_id: BigInt(freeId) });
console.log(`   res=${r2?.res} msg=${r2?.msg ?? ''}`);
check('重复领取被拒', Number(r2?.res) === 0, `msg=${r2?.msg ?? ''}`);

console.log('\n=== ④ 列表里免费档应变成 buy_times=1 ===');
const l2 = await ask(30116, {});
const g2 = ((l2?.gift_list ?? []) as Gift[]).find((x) => Number(x.id) === freeId);
check('buy_times 已置 1', Number(g2?.buy_times) === 1, `buy_times=${g2?.buy_times}`);

console.log('\n=== ⑤ 不存在的 gift_id → 应回「该礼包不存在」 ===');
const r3 = await ask(30119, { gift_id: BigInt(123456) });
console.log(`   res=${r3?.res} msg=${r3?.msg ?? ''}`);
check('未知礼包被拒', Number(r3?.res) === 0, `msg=${r3?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
