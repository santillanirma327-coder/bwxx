/**
 * 充值系统回归测试（本轮新修的两块）。
 *
 * 覆盖：
 *  ① `S12406` → `R12406 {reward_list}` —— 充值面板每档"赠送元宝"
 *     （原来服务端**完全没注册** → `m_rechargeGifts` 空 → giveValue1..7 不显示数字）
 *  ② `S12303` → `R12303 {fund_list, status, buy_*} ` —— **超值基金**面板
 *     （文档里一直标"没接"）
 *  ③ `S12304 {reward_id}` → 领超值基金每日奖励（含顺序/重复/未购买校验）
 *
 * 用法: node server/tools/rechargeFlowTest.ts [ws://127.0.0.1:9001]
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
const CFG = path.join(ROOT, 'data/config/config');

const charge = JSON.parse(fs.readFileSync(path.join(CFG, 'charge_data.json'), 'utf8')) as { product: Record<string, { id: number; price: number; gift: number; gold: number; name: string; type: number }> };
const products = Object.values(charge.product);
/** `gift > 0` 的档 = 有"赠送元宝"的档（实测 7 个，全是 type=0） */
const gifted = products.filter((p) => Number(p.gift) > 0).sort((a, b) => a.id - b.id);
const fundCfg = JSON.parse(fs.readFileSync(path.join(CFG, 'charge_fund_data.json'), 'utf8')) as Record<string, unknown>;
const fundRows = Object.values(fundCfg['1'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];
const awardRows = Object.values(fundCfg['2'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];
/** ¥128 档的超值基金 */
const fund = fundRows.find((f) => Number(f.price) === 128)!;
const fundProduct = products.find((p) => Number(p.type) === 8 && Number(p.price) === 128)!;
const fundDaily = awardRows
  .filter((r) => Number(r.fund_id) === Number(fund.fund_id) && Number(r.term_id) === 0)
  .sort((a, b) => Number(a.day) - Number(b.day));

console.log(`有赠送的档（charge_data.gift>0）: ${gifted.length} 个 → id ${gifted.map((g) => g.id).join(',')}`);
console.log(`赠送额: ${gifted.map((g) => `${g.id}:${g.gift}`).join(' ')}`);
console.log(`超值基金: fund_id=${fund.fund_id} ¥${fund.price} → month_id=${fund.month_id}，每日奖励 ${fundDaily.length} 天（行 id ${fundDaily[0]?.id}~${fundDaily[fundDaily.length - 1]?.id}）`);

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
send(10000, { account: `rc_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `R${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

console.log('\n=== ① S12406 → R12406（充值面板"赠送元宝"）===');
const g = await ask(12406, {});
const list = (g?.reward_list ?? []) as { id: number }[];
console.log(`   reward_list: ${list.map((x) => x.id).join(',')}`);
check('R12406 有回包', g !== undefined);
check('★ 档位数 = 配置里 gift>0 的档数', list.length === gifted.length, `${list.length} vs ${gifted.length}`);
check('★ id 与配置完全一致', list.map((x) => Number(x.id)).sort((a, b) => a - b).join(',') === gifted.map((x) => x.id).join(','), list.map((x) => x.id).join(','));
check('★ 有赠送的档都能在下发列表里找到（giveValue 会显示数字）', gifted.every((x) => list.some((y) => Number(y.id) === x.id)));

console.log('\n=== ② S12303 → R12303（超值基金面板）===');
const f0 = await ask(12303, {});
const fl0 = (f0?.fund_list ?? []) as any[];
console.log(`   status=${f0?.status}  fund_list=${fl0.length} 项: ${fl0.map((x) => `${x.id}(term=${x.term_id},day=${x.day})`).join(' ')}`);
check('R12303 有回包', f0 !== undefined);
check('★ 覆盖全部配置 fund（缺了页签会空白）', fl0.length === fundRows.length, `${fl0.length} vs ${fundRows.length}`);
/**
 * ⚠️ 不要断言 `owned` 字段 —— 协议表 `recv.json` 的 `12303` 里**没有**这个字段，
 *    加了也会被编码丢弃。未购买/已购买的区分看顶层 `status`。
 */
check('未购买时 status=1', Number(f0?.status) === 1, `status=${f0?.status}`);
check('未购买时 day 全为 0', fl0.every((x) => Number(x.day) === 0));
check('未购买时 reward_his 全为空', fl0.every((x) => (x.reward_his ?? []).length === 0));

console.log(`\n=== ③ 买超值基金 ¥${fund.price}（S12302 type=8）===`);
const buy = await ask(12302, { type: 8, reward_id: Number(fundProduct.id) });
console.log(`   R12302 res=${buy?.res}`);
check('充值成功', Number(buy?.res) === 1);
await wait(700);

const f1 = await ask(12303, {});
const fl1 = (f1?.fund_list ?? []) as any[];
const mine = fl1.find((x) => Number(x.id) === Number(fund.fund_id));
console.log(`   status=${f1?.status}  fund=${mine?.id} term=${mine?.term_id} day=${mine?.day} reward_his=${(mine?.reward_his ?? []).length}`);
check('★ 买后 status=2（客户端据此显示主城入口）', Number(f1?.status) === 2, `status=${f1?.status}`);
check('★ 仍覆盖全部配置 fund', fl1.length === fundRows.length);
check('term_id=0（档期能从配置查到 30 天奖励）', Number(mine?.term_id) === 0, `term_id=${mine?.term_id}`);
check('刚买时 day=0（还没领）', Number(mine?.day) === 0);

console.log('\n=== ④ S12304 领第 1 天奖励 ===');
const first = fundDaily[0];
const before = popups.length;
const c1 = await ask(12304, { reward_id: Number(first.id) });
console.log(`   第${first.day}天 行id=${first.id} → res=${c1?.res} msg=${c1?.msg ?? ''}`);
check('领取成功', Number(c1?.res) === 1, `msg=${c1?.msg ?? ''}`);
await wait(400);
check('弹了「恭喜获得」', popups.length > before, `新增 ${popups.length - before} 个`);

const f2 = await ask(12303, {});
const mine2 = ((f2?.fund_list ?? []) as any[]).find((x) => Number(x.id) === Number(fund.fund_id));
console.log(`   领后 day=${mine2?.day} reward_his=${(mine2?.reward_his ?? []).length}`);
check('★ day 进度 +1', Number(mine2?.day) === 1, `day=${mine2?.day}`);
check('★ reward_his 有记录（客户端据此标"已领取"）', (mine2?.reward_his ?? []).length === 1);

console.log('\n=== ⑤ 重复领同一天 → 应被拒 ===');
const c2 = await ask(12304, { reward_id: Number(first.id) });
console.log(`   res=${c2?.res} msg=${c2?.msg ?? ''}`);
check('重复领取被拒', Number(c2?.res) === 0 && String(c2?.msg ?? '').includes('已领取'), `msg=${c2?.msg ?? ''}`);

console.log('\n=== ⑥ 跳着领第 3 天 → 应被拒（要求按顺序）===');
const third = fundDaily[2];
const c3 = await ask(12304, { reward_id: Number(third.id) });
console.log(`   第${third.day}天 → res=${c3?.res} msg=${c3?.msg ?? ''}`);
check('跳领被拒', Number(c3?.res) === 0 && String(c3?.msg ?? '').includes('先领取'), `msg=${c3?.msg ?? ''}`);

console.log('\n=== ⑦ 按顺序领第 2 天 → 应成功 ===');
const second = fundDaily[1];
const c4 = await ask(12304, { reward_id: Number(second.id) });
console.log(`   第${second.day}天 → res=${c4?.res} msg=${c4?.msg ?? ''}`);
check('第 2 天领取成功', Number(c4?.res) === 1, `msg=${c4?.msg ?? ''}`);

console.log('\n=== ⑧ 未购买的另一档，领它的奖励 → 应被拒 ===');
const otherFund = fundRows.find((f) => Number(f.fund_id) !== Number(fund.fund_id));
const otherRow = awardRows.find((r) => Number(r.fund_id) === Number(otherFund?.fund_id));
const c5 = await ask(12304, { reward_id: Number(otherRow?.id) });
console.log(`   fund=${otherFund?.fund_id} 行=${otherRow?.id} → res=${c5?.res} msg=${c5?.msg ?? ''}`);
check('未购买被拒', Number(c5?.res) === 0, `msg=${c5?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
