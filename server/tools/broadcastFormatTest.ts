/** 播报格式验证（招募 + 神器） */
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
const chats: any[] = [];
const log = new Map<number, Record<string, unknown>>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    log.set(cmd, p);
    if (cmd === 10400) chats.push(p);
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(512);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1400);

send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
send(10110, { cmd: '重置每日次数 神器' }, 10110); await wait(400);

chats.length = 0;
// 招募十连 ×3（找 5 星）
for (let i = 0; i < 3; i++) {
  send(30402, { type: 3, times: 10 }); await wait(500);
}
// 神器十连
for (let i = 0; i < 2; i++) {
  send(31402, { type: 1, times: 10 }); await wait(500);
}
await wait(800);

console.log('=== 播报内容 ===');
for (const c of chats) console.log(`  [${c.channel}] ${c.name}：${c.msg}`);
console.log(`\n共 ${chats.length} 条`);
client.close();
process.exit(0);
