/**
 * ★★★ 首充/连充奖励（`S12302 {type:1|2|3}`）回归测试。
 *
 * ## 用户实测抓到的严重 bug
 *
 * 点首充面板的「领取」→ 客户端发 `S12302 {type:3, reward_id:7}`，
 * 而 `reward_id=7` **撞上 `charge_data` 的商品 id=7（普通充值 648 元）** →
 * 服务端当成"购买 ¥648" → **每点一次「领取」就真买一次 648 元**，
 * 元宝 +7778、累计充值 +648。
 *
 * `chargeType` 枚举（客户端 `RechargeConst.chargeType`）= 首充奖励档，
 * 与 `charge_data.type` **是两个东西**。
 *
 * 用法: node server/tools/firstChargeTest.ts [ws://127.0.0.1:9001]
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
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/charge_first_acc_data.json'), 'utf8')) as Record<string, unknown>;
const tiers = (Object.values(cfg['1'] as Record<string, Row>) as Row[]).sort((a, b) => Number(a.type) - Number(b.type));
const awards = Object.values(cfg['2'] as Record<string, Row>) as Row[];
/** type3 档（用户点的那个；award_id 是裸的 7） */
const t3 = tiers.find((r) => Number(r.type) === 3)!;

console.log('=== charge_first_acc_data#1 ===');
for (const r of tiers) {
  console.log(`  type=${r.type} charge=${r.charge}元 award_id="${r.award_id}"`);
}
console.log(`\n★ 用户点的档: type=${t3.type}（今日需充 ${t3.charge} 元）award_id=${t3.award_id}`);
const t3Ids = String(t3.award_id).split(',').map((x) => Number(x.trim()));
/** 验证"撞车"：charge_data 里 id = 该 award_id 的商品价格 */
const charge = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/charge_data.json'), 'utf8')) as { product: Record<string, { id: number; price: number; name: string; type: number }> };
for (const id of t3Ids) {
  const p = Object.values(charge.product).find((x) => Number(x.id) === id);
  if (p) console.log(`  ⚠️ award_id=${id} 撞上 charge_data 商品: ¥${p.price} ${p.name}（type=${p.type}）`);
}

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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `fc_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `F${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

const moneyOf = async (): Promise<number> => {
  const r = await ask(12011, {});
  return Number((r as { money?: number })?.money ?? -1);
};

console.log('\n=== ① ★ 今日未充值就点「领取」→ 必须被拒，且**不能**变成购买 ===');
const m0 = await moneyOf();
const goldBefore = Number((await ask(12011, {}))?.gold ?? 0);
const r1 = await ask(12302, { type: 3, reward_id: 7 });
console.log(`   res=${r1?.res} msg=${r1?.msg ?? ''}`);
check('★ 被拒（修前会当成买 ¥648 并成功）', Number(r1?.res) === 0, `msg=${r1?.msg ?? ''}`);
check('★ 提示是"需满N元"，不是充值成功', String(r1?.msg ?? '').includes('需满'), `msg=${r1?.msg ?? ''}`);
await wait(500);
const m1 = await moneyOf();
const goldAfter = Number((await ask(12011, {}))?.gold ?? 0);
console.log(`   累计充值 ${m0} → ${m1}   元宝 ${goldBefore} → ${goldAfter}`);
check('★★ 累计充值**没有增加**（没买到 ¥648）', m1 === m0, `${m0} → ${m1}`);
check('★★ 元宝**没有增加 7778**', goldAfter - goldBefore < 1000, `+${goldAfter - goldBefore}`);

console.log('\n=== ② 充够 18 元（type=0 商品，¥18 档）→ 再领应成功 ===');
/** charge_data 里 type=0 price=18 的商品（id=14） */
const p18 = Object.values(charge.product).find((x) => Number(x.type) === 0 && Number(x.price) === 18);
console.log(`   用 charge_data id=${p18?.id} ¥18 充值`);
await ask(12302, { type: 0, reward_id: Number(p18?.id ?? 14) });
await wait(700);
const m2 = await moneyOf();
console.log(`   累计充值 = ${m2}`);
const p2 = popups.length;
const r2 = await ask(12302, { type: 3, reward_id: 7 });
console.log(`   res=${r2?.res} msg=${r2?.msg ?? ''} reward_id=${r2?.reward_id}`);
check('领取成功', Number(r2?.res) === 1, `msg=${r2?.msg ?? ''}`);
await wait(400);
check('弹了「恭喜获得」', popups.length > p2, `新增 ${popups.length - p2} 个`);
const m3 = await moneyOf();
check('★ 领奖不会再加累计充值', m3 === m2, `${m2} → ${m3}`);

console.log('\n=== ③ 再领一次（同日同档）→ 应被拒 ===');
const r3 = await ask(12302, { type: 3, reward_id: 7 });
console.log(`   res=${r3?.res} msg=${r3?.msg ?? ''}`);
check('重复领取被拒', Number(r3?.res) === 0, `msg=${r3?.msg ?? ''}`);

console.log('\n=== ④ type=1（需充 6 元）未被满足时不能领 ===');
/** 上面只充了 18 元 —— type1 需 6 元，已满足；这里验证"越权"用 type2(100元) */
const r4 = await ask(12302, { type: 2, reward_id: 4 });
console.log(`   type=2（需100元）res=${r4?.res} msg=${r4?.msg ?? ''}`);
check('★ 未达该档门槛被拒', Number(r4?.res) === 0, `msg=${r4?.msg ?? ''}`);
const m4 = await moneyOf();
check('★ 依然没有偷偷充值', m4 === m3, `${m3} → ${m4}`);

console.log('\n=== ⑤ 越权：type=3 传别的档的 reward_id（如 1）→ 应走**正常购买**而不是发别的档奖励 ===');
await wait(300);
/** `(type=3, reward_id=1)` 不命中首充配置（type3 只允许 7）→ 应落回商品购买路径 */
const r5 = await ask(12302, { type: 3, reward_id: 1 });
console.log(`   res=${r5?.res} msg=${r5?.msg ?? ''} reward_id=${r5?.reward_id}`);
check('不会发出别的档的首充奖励', !String(r5?.msg ?? '').includes('首充') && Number(r5?.reward_id) !== 7,
  `msg=${r5?.msg ?? ''} reward_id=${r5?.reward_id}`);

console.log('\n=== ⑥ ★ 买礼包不能被误判成首充领奖（`type` 值域重叠）===');
/** `welfare_data#3` 里有 `gift_type` = 2 的礼包；购买时也发 `S12302 {type:2, reward_id:<商品id>}` */
const giftRows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/welfare_data.json'), 'utf8')) as Record<string, unknown>;
const g3 = Object.values(giftRows['3'] as Record<string, { id: number; gift_type: number; price: number }>) as { id: number; gift_type: number; price: number }[];
const t2gift = g3.find((r) => Number(r.gift_type) === 2);
if (t2gift) {
  console.log(`   用 type=${t2gift.gift_type} reward_id=${t2gift.id}（weekly 礼包）购买`);
  const r6 = await ask(12302, { type: Number(t2gift.gift_type), reward_id: Number(t2gift.id) });
  console.log(`   res=${r6?.res} msg=${r6?.msg ?? ''}`);
  check('★ 走正常购买路径（不是"请领取第 N 天奖励"）',
    !String(r6?.msg ?? '').includes('天奖励'), `msg=${r6?.msg ?? ''}`);
} else {
  console.log('   配置里没有 gift_type=2 的礼包，跳过');
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
