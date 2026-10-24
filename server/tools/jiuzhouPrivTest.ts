/** 验证「九州特权」生效时次数 10 → 12，未生效时 10 */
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
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) { log.set(cmd, p); hits.set(cmd, (hits.get(cmd) ?? 0) + 1); }
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(2048);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 14 && (hits.get(cmd) ?? 0) === before; i++) await wait(60);
  return log.get(cmd) as any;
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);

let r = await ask(11004, { type: 7 });
console.log(`【无特权】type=7 剩余=${r?.enter_count} 上限=${r?.pass_limit}`);
console.log(`   （配置 count=10 + privilege_count=2，无特权应只有 10）`);

/** 发九州特权（id 73） */
send(10110, { cmd: '获得特权 73 30' }, 10110); await wait(600);
r = await ask(11004, { type: 7 });
console.log(`\n【有特权】type=7 剩余=${r?.enter_count} 上限=${r?.pass_limit}`);
console.log(`   期望 12 = 10 + 2`);

/** 对比其它类型（privilege_count=0，应该不变） */
for (const t of [2, 3, 4]) {
  const x = await ask(11004, { type: t });
  console.log(`   type=${t} 上限=${x?.pass_limit}`);
}
client.close();
process.exit(0);
