/**
 * 礼包**限购**（`welfare_data#3.purchase_time`）回归测试。
 *
 * 用户反馈：「底下两个是永久限购的，泛游那边一个号就只能购买一次，而不是每次都刷新」。
 *
 * `gift_type=103`（成长礼包，截图那个页签）实测：**8 行全部 `purchase_time=1`、
 * `cycle=1~9999`（永久）** → 一个号只能买一次。
 * 但服务端原来在 `deliverChargeProduct` 里**只按价格匹配就发奖，从不校验限购**，
 * 于是同一个礼包能无限次买。
 *
 * 用法: node server/tools/giftLimitTest.ts [ws://127.0.0.1:9001]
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
type Prod = { id: number; price: number; name: string; type: number; gold: number };
const chargeCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/charge_data.json'), 'utf8')) as {
  product: Record<string, Prod>;
};
const wf = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/welfare_data.json'), 'utf8')) as Record<string, unknown>;
const giftRows = Object.values(wf['3'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];

/** 取「成长礼包」68 元那档（截图里那个永久限购礼包） */
const target = Object.values(chargeCfg.product).find((p) => Number(p.type) === 9 && Number(p.price) === 68);
if (!target) { console.error('配置里找不到 成长礼包(68元档)'); process.exit(1); }
const cfgRow = giftRows.find((r) => Number(r.gift_type) === 103 && Number(r.price) === 68);
console.log(`目标商品: id=${target.id} name=${target.name} ¥${target.price} type=${target.type}`);
console.log(`对应配置: gift_type=103 gift_id=${cfgRow?.gift_id} purchase_time=${cfgRow?.purchase_time} cycle=${cfgRow?.cycle_start}~${cfgRow?.cycle_end}`);
console.log(`★ 期望：一个号只能买 1 次（purchase_time=${cfgRow?.purchase_time}、cycle 永久）`);

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const popups: number[] = [];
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
    if (cmd === 17021) popups.push(cmd);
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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `lim_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `L${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`新号 rid=${rid}`);

console.log('\n=== ① 成长礼包列表（S30116）===');
/**
 * ⚠️ **`S30116` 现在返回的是 `grow_gift_data#1`（gift_id 999xxx）**，不是 `welfare_data#3`。
 *    本节只用于确认列表正常（详情见 `growGiftTest.ts`）。
 *    本测试真正要验的是 **`S12302 type=9`（welfare_data#3 的 68 元档）的 `purchase_time` 限购**。
 */
const l1 = await ask(30116, {});
const g1all = (l1?.gift_list ?? []) as { id: number; buy_times: number }[];
console.log(`   列表 ${g1all.length} 项（grow_gift_data）: ${g1all.slice(0, 4).map((g) => g.id).join(',')}…`);
check('列表非空', g1all.length > 0, `${g1all.length} 项`);
check('★ S30116 现在来自 grow_gift_data（999xxx）', g1all.every((g) => Number(g.id) >= 999000), g1all.slice(0, 3).map((g) => g.id).join(','));

console.log('\n=== ② 第 1 次购买（S12302）→ 应发货 ===');
const p1 = popups.length;
const b1 = await ask(12302, { type: 9, reward_id: Number(target.id) });
console.log(`   R12302 res=${b1?.res}`);
check('充值成功', Number(b1?.res) === 1);
await wait(600);
check('弹了「恭喜获得」', popups.length > p1, `新增 ${popups.length - p1} 个`);

console.log('\n=== ②b 上一次购买已弹窗（确认发货成功）===');
check('第 1 次购买弹了「恭喜获得」', popups.length > p1, `新增 ${popups.length - p1} 个`);

console.log('\n=== ③ ★ 第 2 次购买 → 必须被限购拦住、不发奖 ===');
const p2 = popups.length;
const b2 = await ask(12302, { type: 9, reward_id: Number(target.id) });
console.log(`   R12302 res=${b2?.res} msg=${b2?.msg ?? ''}`);
await wait(600);
/** 服务端会回 R30117/R30119 带 res=0 + 原因 */
const r30119 = pushed.filter((x) => x.cmd === 30119 || x.cmd === 30117).pop()?.data as { res?: number; msg?: string; buy_times?: number } | undefined;
console.log(`   礼包包 res=${r30119?.res} msg=${r30119?.msg ?? ''} buy_times=${r30119?.buy_times}`);
check('★ 回了礼包包且 res=0（客户端会弹提示）', Number(r30119?.res) === 0, `msg=${r30119?.msg ?? ''}`);
check('★ 提示里说明是限购/售完', /限购|售完/.test(String(r30119?.msg ?? '')), `msg=${r30119?.msg ?? ''}`);
check('★ 没有多弹「恭喜获得」（没白送东西）', popups.length === p2, `新增 ${popups.length - p2} 个`);

console.log('\n=== ⑤ 换一个不同档（128 元）→ 限购是按 gift_id 分开算的，应能买 ===');
const t128 = Object.values(chargeCfg.product).find((p) => Number(p.type) === 9 && Number(p.price) === 128);
if (t128) {
  const b3 = await ask(12302, { type: 9, reward_id: Number(t128.id) });
  console.log(`   128 元档 (id=${t128.id}) res=${b3?.res}`);
  check('另一档不受影响，可购买', Number(b3?.res) === 1);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
