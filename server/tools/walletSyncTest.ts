/**
 * 验证「获得资源后客户端顶栏自动刷新」。
 *
 * 复现用户的 bug：领奖提示给了铜钱，但顶部还显示 0，**必须刷新页面**才对。
 *
 * 做法：
 *   1. 记录当前 coin
 *   2. 触发一次会给资源的操作（GM 加铜钱 / 领成就）
 *   3. **不刷新**，直接数收到几个 `R12011`，看里面的 coin 是不是新值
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
const seq: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
/** 所有收到的 12011（角色数据）快照 */
const roleDatas: { at: number; gold: number; coin: number; exp: number }[] = [];
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    seq.push({ cmd, data: p });
    hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    if (cmd === 12011) {
      roleDatas.push({
        at: Date.now(),
        gold: Number((p as { gold?: number }).gold ?? 0),
        coin: Number((p as { coin?: number }).coin ?? 0),
        exp: Number((p as { exp?: bigint }).exp ?? 0),
      });
    }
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
  for (let i = 0; i < 24 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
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
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

console.log('=== 基线：进场时的 R12011 ===');
const base = roleDatas[roleDatas.length - 1];
console.log(`   收到 ${roleDatas.length} 个 R12011，最新 gold=${base?.gold} coin=${base?.coin}`);
check('进场收到 R12011', roleDatas.length > 0);

console.log('\n=== ① GM 加铜钱 → 应自动推 R12011 ===');
const before1 = roleDatas.length;
await wait(300);
/**
 * ★ 用 `获得非绑铜钱` 而不是 `获得资源 4` ——
 *   `获得资源 {id}` 里的 id 是**属性 id**，`4` 不是铜钱（铜钱是 `-2`）。
 *   写成 `获得资源 4` 加的是 `attr_4`，看起来"没生效"其实是我用错了 id。
 */
send(10110, { cmd: '获得非绑铜钱 123456' }, 10110);
await wait(1400);
const after1 = roleDatas.slice(before1);
const last1 = after1[after1.length - 1];
console.log(`   新增 ${after1.length} 个 R12011`);
check('收到了新的 R12011', after1.length > 0, last1 ? `coin: ${base?.coin} → ${last1.coin}` : '（没收到 → 顶部不会更新）');
check('coin 确实变大了', (last1?.coin ?? 0) > (base?.coin ?? 0));
check('只推了 1 个包（合并生效）', after1.length === 1, `实际 ${after1.length} 个`);

console.log('\n=== ② 连续加元宝 + 铜钱 → 应合并成 1~2 个 ===');
const before2 = roleDatas.length;
send(10110, { cmd: '获得非绑元宝 5000' }, 10110);
await wait(40);
send(10110, { cmd: '获得非绑铜钱 7777' }, 10110);
await wait(1400);
const after2 = roleDatas.slice(before2);
const last2 = after2[after2.length - 1];
console.log(`   新增 ${after2.length} 个 R12011  gold=${last2?.gold} coin=${last2?.coin}`);
check('gold 更新了', (last2?.gold ?? 0) > (last1?.gold ?? 0), `${last1?.gold} → ${last2?.gold}`);
check('coin 更新了', (last2?.coin ?? 0) > (last1?.coin ?? 0), `${last1?.coin} → ${last2?.coin}`);
check('合并生效（≤2 个包）', after2.length <= 2, `实际 ${after2.length} 个`);

console.log('\n=== ③ 领成就奖励 → 顶栏同步 ===');
/** 先重置领取状态，保证有可领的 */
send(10110, { cmd: '重置领取状态 成就' }, 10110);
await wait(900);
const before3 = roleDatas.length;
const ac = await ask(12501);
const acReady = ((ac?.achieve_list ?? []) as any[]).find((x) => x.status === 1);
if (acReady) {
  await ask(12503, { id: Number(acReady.id) });
  await wait(1200);
  const after3 = roleDatas.slice(before3);
  console.log(`   领成就 #${acReady.id} 后新增 ${after3.length} 个 R12011`);
  check('领奖后推了 R12011', after3.length > 0, after3.length ? `coin=${after3[after3.length - 1].coin}` : '（没推 → 又要刷新页面）');
} else {
  console.log('   (没有可领成就，跳过)');
}

console.log('\n=== ④ 消耗资源（买集市）也要同步 ===');
const before4 = roleDatas.length;
const mk = await ask(12110, { type: 3 });
const items = ((mk?.list ?? []) as any[]).filter((x) => !x.is_buy);
if (items.length > 0) {
  const cheapest = [...items].sort((a, b) => a.price - b.price)[0];
  await ask(12111, { type: 3, pos: cheapest.pos });
  await wait(1200);
  const after4 = roleDatas.slice(before4);
  const latest = after4[after4.length - 1];
  console.log(`   购买后新增 ${after4.length} 个 R12011  gold=${latest?.gold} coin=${latest?.coin}`);
  check('购买后推了 R12011', after4.length > 0);
} else {
  console.log('   (集市无货，跳过)');
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
console.log(`总共收到 ${roleDatas.length} 个 R12011`);
client.close();
process.exit(0);
