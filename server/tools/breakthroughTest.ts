/** 完整链路：卡在上限的武将 → 进阶 → 继续升级 */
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
const detail = (id: number) => {
  const d = (log.get(20001) as any) ?? {};
  return d.hero_data ?? d;
};

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1300);

// 给足材料（进阶丹 + 铜钱）
send(10110, { cmd: '获得物品 1000050 500' }, 10110); await wait(300);
send(10110, { cmd: '获得非绑铜钱 1000000' }, 10110); await wait(300);
// 把 id=44（诸葛瑾）拉到 30 级卡上限
send(20000, {}); await wait(600);
const heroes = (log.get(20000) as any)?.list ?? [];
const h44 = heroes.find((h: any) => h.id === 44);
console.log(`武将 44: lev=${h44?.lev} star=${h44?.star} stage=${h44?.stage}`);

// 连点到上限为止（最多 40 次）
let got = 0;
for (let i = 0; i < 40; i++) {
  const r = log.get(20004) as any;
  if (r && r.res === 0) break;
  send(20004, { id: 44 }); await wait(140);
  got++;
}
send(20001, { id: 44 }); await wait(400);
let d = detail(44);
console.log(`\n① 连点升级到上限: lev=${d?.lev}（点了 ${got} 次）  stage=${d?.stage}`);
const cappedLev = d?.lev;

send(20008, { id: 44, stage: Number(d?.stage ?? 0) + 1 }); await wait(700);
const r5 = log.get(20005) as any;
console.log(`\n② 进阶 → res=${r5?.res} msg=${r5?.msg ?? ''} stage=${r5?.stage}`);
send(20001, { id: 44 }); await wait(400);
d = detail(44);
console.log(`   进阶后 stage=${d?.stage}`);

let ok2 = 0;
for (let i = 0; i < 5; i++) {
  send(20004, { id: 44 }); await wait(200);
  const r = log.get(20004) as any;
  if (r?.res === 1) ok2++;
}
send(20001, { id: 44 }); await wait(400);
d = detail(44);
console.log(`\n③ 进阶后再连点 5 次升级: 成功 ${ok2}  lev=${cappedLev} → ${d?.lev}`);
console.log(ok2 >= 5 ? '✅ 突破上限后能继续升级' : '❌ 仍然升不了');
client.close();
process.exit(0);
