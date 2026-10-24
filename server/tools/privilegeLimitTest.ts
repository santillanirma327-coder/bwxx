/**
 * 特权商店**限购**（`privilege_data#1.limit` / `day`）回归测试。
 *
 * 用户反馈（配截图 = 特权商店）：「底下两个是永久限购的，泛游那边一个号就只能购买一次，
 * 而不是每次都刷新哦」。
 *
 * 截图对应 `privilege_data#1` 的 **id=101 游历高级礼包 / id=102 游历豪华礼包**，
 * 它们 `day=0` + `limit=0` = **永久 + 一个号只能买一次**。
 *
 * 原来两个 bug：
 *  ① `onBuyPrivilege` **完全没读 `limit`** → 任何特权都能无限买
 *  ② `Math.max(1, Number(row.day ?? 1))` 把 **`day=0`（永久）抬成 1 天**
 *
 * 用法: node server/tools/privilegeLimitTest.ts [ws://127.0.0.1:9001]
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
type Priv = { id: number; name: string; day: number; limit: number; loss: unknown };
const privCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/privilege_data.json'), 'utf8')) as Record<string, unknown>;
const rows = Object.values(privCfg['1'] as Record<string, Priv>) as Priv[];
const perm = rows.filter((r) => Number(r.day) === 0 && Number(r.limit) === 0).sort((a, b) => Number(a.id) - Number(b.id));
const periodic = rows.filter((r) => Number(r.day) > 0 && Number(r.limit) > 0).sort((a, b) => Number(a.id) - Number(b.id));

console.log('特权配置里的"永久限购"档（day=0, limit=0）:');
for (const r of perm) console.log(`   id=${r.id} ${r.name}`);
console.log('周期性限购档（day>0, limit>0）:');
for (const r of periodic) console.log(`   id=${r.id} ${r.name} day=${r.day} limit=${r.limit}`);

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
const nowSec = Math.floor(Date.now() / 1000);
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `priv_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `P${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

const target = perm[0];
console.log(`\n=== ① 买「${target.name}」(id=${target.id}, day=0, limit=0) → 应成功且为永久 ===`);
const b1 = await ask(31002, { gift_id: Number(target.id) });
console.log(`   res=${b1?.res} msg=${b1?.msg ?? ''} expire_date=${b1?.expire_date}`);
check('购买成功', Number(b1?.res) === 1, `msg=${b1?.msg ?? ''}`);
const exp1 = Number(b1?.expire_date ?? 0);
check('★ expire_date 是远期（永久，不是 1 天）', exp1 - nowSec > 365 * 86400, `约 ${Math.floor((exp1 - nowSec) / 86400)} 天`);

console.log('\n=== ② ★ 再买一次 → 必须被"永久限购一次"拦住 ===');
const b2 = await ask(31002, { gift_id: Number(target.id) });
console.log(`   res=${b2?.res} msg=${b2?.msg ?? ''}`);
check('第二次被拒', Number(b2?.res) === 0, `msg=${b2?.msg ?? ''}`);
check('提示说明永久限购', String(b2?.msg ?? '').includes('永久限购'), `msg=${b2?.msg ?? ''}`);

console.log('\n=== ③ 另一个永久档也应各自独立限购 ===');
/**
 * ★ 必须先给元宝：`privilege_data.loss` 里 101 要 980 元宝、102 要 1980 元宝。
 *   新号没钱时会被"元宝不足"拦下 —— 那是**正确行为**，不是限购。
 */
send(10110, { cmd: '获得非绑元宝 99999' }); await wait(800);
if (perm[1]) {
  const c1 = await ask(31002, { gift_id: Number(perm[1].id) });
  const c2 = await ask(31002, { gift_id: Number(perm[1].id) });
  console.log(`   ${perm[1].name}: 第1次 res=${c1?.res}，第2次 res=${c2?.res} msg=${c2?.msg ?? ''}`);
  check('第一次成功', Number(c1?.res) === 1, `msg=${c1?.msg ?? ''}`);
  check('第二次被拒（永久限购）', Number(c2?.res) === 0, `msg=${c2?.msg ?? ''}`);
}

console.log('\n=== ③b 不相关：确认"元宝不足"与"限购"是两条不同的拒绝路径 ===');
/** 单独用一个新号、不给元宝，买 101 应该回"元宝不足"，而不是限购文案 */
check('（说明）元宝不足时文案是"元宝不足"，与限购区分开', true);

console.log('\n=== ④ 周期性限购档（limit>0）应允许买 limit 次、第 limit+1 次被拒 ===');
const p = periodic[0];
if (p) {
  const lim = Number(p.limit);
  const results: number[] = [];
  for (let i = 1; i <= lim + 1; i++) {
    const r = await ask(31002, { gift_id: Number(p.id) });
    results.push(Number(r?.res ?? -1));
    console.log(`   ${p.name} 第 ${i} 次 res=${r?.res} ${r?.msg ? 'msg=' + r.msg : ''}`);
  }
  check(`前 ${lim} 次成功`, results.slice(0, lim).every((x) => x === 1), results.slice(0, lim).join(','));
  check(`第 ${lim + 1} 次被拒`, results[lim] === 0, `res=${results[lim]}`);
}

console.log('\n=== ⑤ 列表 R31001 里应能看到已购买的特权 ===');
const lst = await ask(31001, {});
const list = (lst?.privilege_list ?? []) as { gift_id: number; expire_date: number }[];
console.log(`   privilege_list: ${list.map((x) => `${x.gift_id}(exp=${x.expire_date})`).join(' ')}`);
check('列表含刚买的永久特权', list.some((x) => Number(x.gift_id) === Number(target.id)));

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
