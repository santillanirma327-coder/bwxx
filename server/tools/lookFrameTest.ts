/**
 * 头像框「使用中」唯一性回归测试（`S12221` / `S12222`）。
 *
 * 用户反馈（截图）：头像框列表里**好几个同时显示「使用中」**。
 *
 * 根因：`R12221.arr[].state` 被写成 `owned ? 1 : 0`（"是否拥有"），
 * 但它是 **"当前是否使用中"** —— 客户端自己的处理器就把它归一成只有一个 1：
 * ```js
 * scmd12222Handler: for (…arr…) { s.id == t.id ? s.state = 1 : s.state = 0 }
 * ```
 * 且 `R12221` 协议里**没有 `cur_id`**，所以"哪个在用"只能靠 `state` 表达。
 *
 * 用法: node server/tools/lookFrameTest.ts [ws://127.0.0.1:9001]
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
/** 确认 R12221 里确实没有 cur_id（"使用中"只能靠 state 表达） */
const r12221 = (recvTable[12221] ?? []) as { name: string }[];
console.log(`R12221 字段: ${r12221.map((f) => f.name).join(', ')}`);
console.log(`★ 含 cur_id？ ${r12221.some((f) => f.name === 'cur_id') ? '是' : '否 —— 所以"使用中"只能靠 state'}`);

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
type Frame = { id: number; time: number; state: number };

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
const rid = Number((pushed.filter((x) => x.cmd === 10000).pop()?.data as { rid?: bigint })?.rid ?? 100000000027);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n登录 rid=${rid}（测试账号，已拥有多个头像框）`);

console.log('\n=== ① R12221 里 state=1 的必须**只有一个** ===');
const f1 = await ask(12221, {});
const arr1 = (f1?.arr ?? []) as Frame[];
const used1 = arr1.filter((x) => Number(x.state) === 1);
console.log(`   共 ${arr1.length} 个头像框，state=1 的有 ${used1.length} 个: ${used1.map((x) => x.id).join(',') || '(无)'}`);
check('★ state=1 的数量 ≤ 1（修前是所有已拥有的都 =1）', used1.length <= 1, `${used1.length} 个`);

console.log('\n=== ② 换一个别的头像框 → 仍然只有一个 state=1，且换成新的 ===');
const target = arr1.find((x) => Number(x.state) !== 1);
if (!target) {
  console.log('   没有其它头像框可换，跳过');
} else {
  console.log(`   尝试换到 id=${target.id}`);
  const w = await ask(12222, { id: BigInt(Number(target.id)) });
  console.log(`   R12222 res=${w?.res} msg=${w?.msg ?? ''}`);
  /**
   * ⚠️ 换装后服务端会**异步**经 `registerSystemPush('look', …)` 再推一次
   *    `R12221`（`onWear` 里 `markSystemDirty(player,'look')`）。
   *    立刻读会拿到"改之前"的列表 → 误判。等推送落地。
   */
  await wait(1200);
  const f2 = await ask(12221, {});
  const arr2 = (f2?.arr ?? []) as Frame[];
  const used2 = arr2.filter((x) => Number(x.state) === 1);
  console.log(`   换后 state=1 的有 ${used2.length} 个: ${used2.map((x) => x.id).join(',')}`);
  check('★ 换后仍然只有一个 state=1', used2.length <= 1, `${used2.length} 个`);
  if (Number(w?.res) === 1) {
    check('★ 且换成了新选的那个', used2.length === 1 && Number(used2[0].id) === Number(target.id), `state=1 的是 ${used2.map((x) => x.id).join(',')}`);
  } else {
    console.log(`   （换装被拒：${w?.msg} —— 可能未拥有，跳过唯一性以外的断言）`);
  }
}

console.log('\n=== ③ 全量列出（人工核对）===');
for (const x of arr1) {
  console.log(`   id=${String(x.id).padEnd(9)} time=${String(x.time).padEnd(10)} state=${x.state}${Number(x.state) === 1 ? '   ← 使用中' : ''}`);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
