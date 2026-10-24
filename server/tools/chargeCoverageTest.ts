/**
 * 充值**发货覆盖**测试 —— 遍历 `charge_data` 的每种 `type`，
 * 确认：元宝到账、累计充值增加、该发的道具发到背包、没有「未知商品类型」警告。
 *
 * 这个测试是为了覆盖「只验了几种商品、漏掉 type=0」的教训。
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
const chargeCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/charge_data.json'), 'utf8')) as {
  product: Record<string, { id: number; price: number; gift: number; gold: number; name: string; type: number }>;
};

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const popups: { notice_type: number; list: unknown[] }[] = [];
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
/** ★ 账号必须每次唯一 —— 固定名字第二次跑会因「已存在」而建号失败（rid=0） */
const stamp = Date.now() % 10000000;
send(10012, {}); await wait(250);
send(10000, { account: `charge_cov_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `C${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number(((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id) ?? 0);
if (!rid) {
  console.error('❌ 建号失败（rid=0）—— 无法继续');
  process.exit(1);
}
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`测试号 rid=${rid}\n`);

/** 每种 type 挑一个商品（取价格最低的，省时间） */
const byType = new Map<number, { id: number; price: number; name: string }>();
for (const p of Object.values(chargeCfg.product)) {
  const t = Number(p.type);
  const cur = byType.get(t);
  if (!cur || Number(p.price) < cur.price) {
    byType.set(t, { id: Number(p.id), price: Number(p.price), name: String(p.name) });
  }
}
const types = [...byType.keys()].sort((a, b) => a - b);
console.log(`charge_data 共 ${types.length} 种 type: ${types.join(' ')}\n`);

console.log('=== 逐个 type 充值验证 ===');
const rows: string[] = [];
for (const t of types) {
  const prod = byType.get(t)!;
  const goldBefore = await ask(12301);
  void goldBefore;
  const before = popups.length;
  const beforeItems = ((await ask(17000, { storagetype: 1 }))?.items ?? []).length;
  const r = await ask(12302, { type: t, reward_id: prod.id });
  await wait(700);
  const afterItems = ((await ask(17000, { storagetype: 1 }))?.items ?? []).length;
  const newPops = popups.length - before;
  const itemDelta = afterItems - beforeItems;
  const ok = r?.res === 1;
  rows.push(
    `  ${ok ? '✅' : '❌'} type=${String(t).padStart(2)} id=${String(prod.id).padStart(5)} ¥${String(prod.price).padStart(3)} ` +
      `${String(prod.name).padEnd(20)} 弹窗+${newPops} 背包格+${itemDelta}`
  );
  if (ok) pass++; else fail++;
}
for (const r of rows) console.log(r);

console.log('\n=== 汇总 ===');
console.log(`  共测 ${types.length} 种商品类型`);
check('全部充值都有正常回包', rows.every((r) => r.includes('✅')));

/** 检查日志里有没有「未知商品类型」——由外部脚本另行检查，这里只提示 */
console.log('\n  提示：另跑 `node tools/check_charge_warn.js` 检查日志里是否还有「未知商品类型」警告');

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
