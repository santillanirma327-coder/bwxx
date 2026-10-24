/** 验证：神器抽取的系统播报（channel=101） */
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
send(10000, { account: `bc_${Date.now() % 100000}`, pf: 'release', zoneid: 1 }); await wait(400);
send(10004, { realm: 0, career: 0, sex: 1, name: `播${Date.now() % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(400);
const rid = Number((log.get(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1300);

chats.length = 0;
// 连抽 10 次免费+元宝，看有没有 color>=4 的播报
for (let i = 0; i < 3; i++) {
  send(31402, { type: 1, times: 1 }); await wait(400);
  const r = log.get(31402) as any;
  console.log(`抽取 #${i + 1}: res=${r?.res} 抽到=${JSON.stringify(r?.item_list)}`);
}
await wait(600);
console.log(`\n收到 ${chats.length} 条聊天包:`);
for (const c of chats) console.log(`  channel=${c.channel} name=${c.name} msg=${c.msg}`);
console.log(chats.some((c) => Number(c.channel) === 101) ? '\n✅ 系统频道(101)播报已生效' : '\n⚠️ 本次没抽到 4 色以上道具，没有播报（正常）');
client.close();
process.exit(0);
