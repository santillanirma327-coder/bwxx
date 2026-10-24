/**
 * 量一下自动推送的包体积 —— 全量列表会不会太大。
 * 分别测：R20000（武将，654 个）/ R17001（背包）/ R12011（角色）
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
/** 记录每个协议的：帧数、总字节、最大单帧 */
const stats = new Map<number, { n: number; bytes: number; max: number }>();
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  const s = stats.get(cmd) ?? { n: 0, bytes: 0, max: 0 };
  s.n++;
  s.bytes += total;
  s.max = Math.max(s.max, total);
  stats.set(cmd, s);
  hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
  try {
    decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(65536);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<void> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 30 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
stats.clear();

/** 触发各系统的全量推送 */
await ask(20000);            // 武将列表
await ask(17000, { storagetype: 1 }); // 背包
send(10110, { cmd: '获得物品 1000050 1' }, 10110); await wait(900);  // 触发自动推送
send(10110, { cmd: '获得非绑铜钱 1' }, 10110); await wait(900);
await ask(12501);            // 成就
await ask(31401);            // 神器
await ask(30501);            // 日常

console.log('协议    帧数   总字节     最大帧   平均帧');
const rows = [...stats.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
for (const [cmd, s] of rows) {
  const avg = Math.round(s.bytes / s.n);
  const flag = s.max > 512 * 1024 ? '  ⚠️ 超过 512KB' : s.max > 128 * 1024 ? '  ⚠️ 偏大' : '';
  console.log(
    `${cmd}  ${String(s.n).padStart(4)}  ${String(Math.round(s.bytes / 1024)).padStart(7)}KB  ${String(Math.round(s.max / 1024)).padStart(6)}KB  ${String(Math.round(avg / 1024)).padStart(6)}KB${flag}`
  );
}
console.log('\n（WebSocket 单帧上限通常 1MB 左右，超过就要考虑增量推送）');
client.close();
process.exit(0);
