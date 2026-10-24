/**
 * 验证「拿了东西立刻可见」——各系统数据变更后自动推送，无需刷新页面。
 *
 * 覆盖：
 *   ① 抽卡（招募）→ 应自动收到 R20000（武将列表，含新武将）
 *   ② GM 发道具 → 应自动收到 R17001（背包）
 *   ③ GM 加资源 → 应自动收到 R12011（顶栏）
 *   ④ 领成就 → 应自动收到 R12501（成就） + R12011 + R17001
 *   ⑤ 神器搜寻 → 应自动收到 R31401（神器信息）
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

/** 收到的所有推送（用于判断"哪些协议被自动推了"） */
const pushed: { cmd: number; data: Record<string, unknown>; at: number }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    pushed.push({ cmd, data: p, at: Date.now() });
    hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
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
  for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
  return undefined;
}
let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) { pass++; console.log(`  ✅ ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${d ? '  ' + d : ''}`); }
};
/** 某个协议的自动推送次数（不含 ask 触发的那次响应，用时间窗近似） */
function pushesOf(cmd: number, fromIdx: number): { cmd: number; data: Record<string, unknown> }[] {
  return pushed.slice(fromIdx).filter((x) => x.cmd === cmd);
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

console.log('=== ① 招募抽卡 → 武将列表应自动推 R20000 ===');
const heroList0 = await ask(20000);
const heroCount0 = ((heroList0?.list ?? []) as unknown[]).length;
console.log(`   抽卡前武将数 ${heroCount0}`);
let mark = pushed.length;
/** 招募：先重置次数再抽 */
await ask(10110, { cmd: '重置每日次数' });
await ask(10110, { cmd: '获得非绑元宝 500000' });
await wait(300);
const rec = await ask(30402, { type: 1 });
console.log(`   招募 res=${rec?.res} msg=${rec?.msg ?? ''}`);
await wait(1200);
const heroPush = pushesOf(20000, mark);
console.log(`   自动收到 R20000 ${heroPush.length} 次`);
const heroList1 = heroPush.length ? heroPush[heroPush.length - 1].data : undefined;
const heroCount1 = ((heroList1?.list ?? []) as unknown[]).length;
check('抽卡后自动推了 R20000', heroPush.length > 0, heroPush.length ? '' : '（没推 → 武将列表里看不到新武将，要刷新）');
if (heroPush.length) check('武将数增加了', heroCount1 > heroCount0, `${heroCount0} → ${heroCount1}`);

console.log('\n=== ② GM 发道具 → 背包应自动推 R17001 ===');
await ask(17000, { storagetype: 1 }); await wait(300);
mark = pushed.length;
send(10110, { cmd: '获得物品 1000050 5' }, 10110);
await wait(1200);
const bagPush = pushesOf(17001, mark);
console.log(`   自动收到 R17001 ${bagPush.length} 次`);
check('发道具后自动推了 R17001', bagPush.length > 0, bagPush.length ? '' : '（没推 → 背包里看不到，要刷新）');

console.log('\n=== ③ GM 加资源 → 顶栏应自动推 R12011 ===');
mark = pushed.length;
send(10110, { cmd: '获得非绑铜钱 99999' }, 10110);
await wait(1200);
const rolePush = pushesOf(12011, mark);
console.log(`   自动收到 R12011 ${rolePush.length} 次  coin=${rolePush.length ? rolePush[rolePush.length - 1].data.coin : '?'}`);
check('加资源后自动推了 R12011', rolePush.length > 0);

console.log('\n=== ④ 领成就 → 成就/资源/背包 都应同步 ===');
send(10110, { cmd: '重置领取状态 成就' }, 10110);
await wait(900);
const ac = await ask(12501);
const ready = ((ac?.achieve_list ?? []) as any[]).find((x) => x.status === 1);
mark = pushed.length;
if (ready) {
  await ask(12503, { id: Number(ready.id) });
  await wait(1400);
  const aP = pushesOf(12501, mark);
  const rP = pushesOf(12011, mark);
  const bP = pushesOf(17001, mark);
  console.log(`   领成就 #${ready.id} 后自动推送: R12501×${aP.length}  R12011×${rP.length}  R17001×${bP.length}`);
  check('成就面板同步 (R12501)', aP.length > 0);
  check('资源栏同步 (R12011)', rP.length > 0);
  check('背包同步 (R17001)', bP.length > 0);
} else {
  console.log('   (没有可领成就，跳过)');
}

console.log('\n=== ⑤ 神器搜寻 → 神器信息应自动推 R31401 ===');
mark = pushed.length;
const art = await ask(31402, { type: 1 });
console.log(`   搜寻 res=${art?.res}`);
await wait(1200);
const artPush = pushesOf(31401, mark);
console.log(`   自动收到 R31401 ${artPush.length} 次`);
check('搜寻后自动推了 R31401', artPush.length > 0);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
/** 汇总所有自动推送 */
const byCmd = new Map<number, number>();
for (const p of pushed) byCmd.set(p.cmd, (byCmd.get(p.cmd) ?? 0) + 1);
console.log('全程收到的协议: ' + [...byCmd.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c, n]) => `${c}×${n}`).join(' '));
client.close();
process.exit(0);
