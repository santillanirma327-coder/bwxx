/** 诊断：GM「获得资源」是否生效 + 升级到底缺什么 */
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
send(10000, { account: `lv_${Date.now() % 100000}`, pf: 'release', zoneid: 1 }); await wait(400);
send(10004, { realm: 0, career: 0, sex: 1, name: `升${Date.now() % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(400);
const rid = Number((log.get(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1200);

send(20000, {}); await wait(500);
const heroes = (log.get(20000) as any)?.list ?? [];
const hid = heroes[0]?.id ?? 1;
console.log(`武将 id=${hid} base=${heroes[0]?.base_id} lev=${heroes[0]?.lev}`);

for (const cmd of ['获得资源 -50 500000', '获得资源 -2 5000000', '获得资源 13 500000', '获得非绑铜钱 5000000']) {
  const r = await (async () => {
    send(10110, { cmd }, 10110);
    await wait(400);
    return log.get(10110) as any;
  })();
  console.log(`GM「${cmd}」→ ${r?.msg ?? '(无响应)'}`);
}

send(20004, { id: hid }); await wait(500);
const r4 = log.get(20004) as any;
console.log(`\n升级: res=${r4?.res} msg=${r4?.msg ?? ''} lev=${r4?.lev}`);
client.close();
process.exit(0);
