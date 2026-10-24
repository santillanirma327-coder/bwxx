/**
 * ★ MIGRATE-1.3：新手保护 GM 指令联调测试（需要服务端在 ws://127.0.0.1:9001）。
 *
 *   node server/tools/gmNewbieProtectionTest.ts
 *
 * 验证的 GM 指令（客户端 GM 面板 / S10110 均可发）：
 *   新手保护               → 查看配置与策略
 *   敌人数值 {关卡号}       → 查看该关敌人生成结果（配置真实数值）
 *   新手保护 关闭 / 开启     → 运行时开关
 *   新手保护 范围 N         → 调整保护关卡范围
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
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  try {
    const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
    if (p) pushed.push({ cmd, data: p as Record<string, unknown> });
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
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) { pass++; console.log(`  [OK] ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  [NG] ${n}${d ? '  ' + d : ''}`); }
};
/** 发一条 GM 指令并拿回 R10110.msg */
async function gm(cmd: string): Promise<string> {
  const before = pushed.length;
  send(10110, { cmd });
  await wait(350);
  for (let i = pushed.length - 1; i >= before; i--) {
    if (pushed[i].cmd === 10110) return String(pushed[i].data.msg ?? '');
  }
  return '';
}

const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `gmnp_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `G${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
send(10006, { rid: BigInt(Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0)), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);

console.log('\n=== ① 查看新手保护配置 ===');
const s1 = await gm('新手保护');
console.log(`  ${s1}`);
check('新手保护 状态可查询且默认开启', s1.includes('开启'), s1);

console.log('\n=== ② 敌人数值：新手关 vs 高级关 ===');
const e1 = await gm('敌人数值 10');
const e2 = await gm('敌人数值 200');
console.log(`  ${e1}`);
console.log(`  ${e2}`);
check('敌人数值 10 返回敌方阵容', e1.includes('第 10 关') && e1.includes('血'), e1);
check('敌人数值 200 返回敌方阵容', e2.includes('第 200 关') && e2.includes('血'), e2);

console.log('\n=== ③ 运行时开关：关闭 → 开启 ===');
const off = await gm('新手保护 关闭');
const s2 = await gm('新手保护');
console.log(`  ${off}\n  ${s2}`);
check('关闭后状态显示「关闭」', s2.includes('关闭'), s2);
const on = await gm('新手保护 开启');
const s3 = await gm('新手保护');
check('重新开启成功', on.includes('开启') && s3.includes('开启'), s3);

console.log('\n=== ④ 调整保护范围 ===');
await gm('新手保护 范围 50');
const s4 = await gm('新手保护');
console.log(`  ${s4}`);
check('范围改成 50 生效', s4.includes('关卡≤50'), s4);
await gm('新手保护 范围 100');
const s5 = await gm('新手保护');
check('范围改回 100 生效', s5.includes('关卡≤100'), s5);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
