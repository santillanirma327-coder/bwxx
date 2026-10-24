/** 神器搜寻验证（31401 面板 + 31402 抽取） */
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
const log = new Map<number, Record<string, unknown>>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) log.set(cmd, p);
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
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1300);

send(31401, {}); await wait(500);
let r = log.get(31401) as any;
console.log(`① R31401 面板: left_free_times=${r?.left_free_times} left_buy_times=${r?.left_buy_times} active=${r?.active} next_free_time=${r?.next_free_time}`);
console.log(Number(r?.left_buy_times) > 0 ? '   ✅ 次数非 0，面板应该有内容了（原来全是 0）' : '   ❌ 次数还是 0');

send(31402, { type: 1, times: 10 }); await wait(700);
r = log.get(31402) as any;
console.log(`\n② R31402 十连: res=${r?.res} msg=${r?.msg ?? ''} 抽到 ${(r?.item_list ?? []).length} 件`);
for (const it of (r?.item_list ?? []).slice(0, 10)) console.log(`     base_id=${it.base_id} x${it.num}`);

send(31401, {}); await wait(400);
r = log.get(31401) as any;
console.log(`\n③ 抽取后: left_free_times=${r?.left_free_times} left_buy_times=${r?.left_buy_times}`);
client.close();
process.exit(0);
