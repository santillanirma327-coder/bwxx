/**
 * 验证「创建军团需要累计充值 ¥30」。
 * 用一个**全新账号**（0 充值）尝试建团 → 应被拦；充值 ¥30 后再试 → 应通过。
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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `gate_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `G${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`新号 rid=${rid}（0 充值）`);

console.log('\n=== ① 0 充值建团 → 应被拦 ===');
const try1 = await ask(18003, { name: `A${stamp % 100000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`   res=${try1?.res} msg=${try1?.msg ?? ''}`);
check('被充值门槛拦住', try1?.res === 0 && String(try1?.msg ?? '').includes('累计充值'));

console.log('\n=== ② 充 ¥6（不够 30）→ 仍应被拦 ===');
await ask(12302, { type: 0, reward_id: 1 });  // charge_data id=1 是 ¥6
await wait(500);
const try2 = await ask(18003, { name: `B${stamp % 100000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`   res=${try2?.res} msg=${try2?.msg ?? ''}`);
check('充 6 元仍被拦', try2?.res === 0 && String(try2?.msg ?? '').includes('累计充值'), `msg=${try2?.msg}`);

console.log('\n=== ③ 再充到 ¥30+ → 应通过门槛 ===');
/** charge_data id=5 大概是 ¥30 档；先看看能不能用 id=8（¥648）保证够 */
const buy = await ask(12302, { type: 0, reward_id: 8 });
console.log(`   充值 id=8: res=${buy?.res}`);
await wait(600);
const try3 = await ask(18003, { name: `C${stamp % 100000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`   res=${try3?.res} msg=${try3?.msg ?? ''}`);
const passed = !String(try3?.msg ?? '').includes('累计充值');
check('充值够了就不再被门槛拦', passed, `msg=${try3?.msg ?? ''}`);
if (try3?.res === 1) console.log('   （建团成功）');

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
