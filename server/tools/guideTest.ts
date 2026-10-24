/** 验证关闭新手引导：新号、旧进度上报、升级均不触发引导。 */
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
const gd = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/guide_data.json'), 'utf8')) as Record<string, unknown>;
const steps = Object.values(gd['1'] as Record<string, { id: number; name: string; prev: number; lev: number; remark: string }>);
const pages = Object.values(gd['2'] as Record<string, { id: number; voice: string; txt: string }>);
console.log(`配置: guide_data#1 ${steps.length} 步, #2 ${pages.length} 页`);
const first = steps.find((s) => Number(s.prev) === 0);
console.log(`起点引导: id=${first?.id} ${first?.name}（需 ${first?.lev} 级）`);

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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `gu_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `G${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}（1 级）`);

const firstReply = await ask(11201, {});
check('新号没有引导', Number(firstReply?.id) === 0);
for (const id of [Number(first?.id), Number(steps.at(-1)?.id), 999999]) {
  const reply = await ask(11202, { id: BigInt(id) });
  check('兼容旧客户端的完成上报', Number(reply?.res) === 1);
  check('旧上报不触发下一段引导', Number((await ask(11201, {}))?.id) === 0);
}
send(10110, { cmd: '一键角色' }); await wait(400);
check('升级后不触发功能引导', Number((await ask(11201, {}))?.id) === 0);
check('进场及所有推送都没有非零引导', pushed.filter(p => p.cmd === 11201).every(p => Number(p.data.id) === 0));

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail ? 1 : 0);
