/**
 * 临时探针：为什么 `S20008 {id, stage:2}` 没把 stage 推上去？（回包是 `R20005`，不是 `R20008`）
 *   node tools/_probeStage.ts ws://127.0.0.1:9001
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
const seq: { cmd: number; data: any }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) {
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
      seq.push({ cmd, data: p });
    }
  } catch {
    /* ignore */
  }
});
const send = (cmd: number, data: Record<string, unknown> = {}): void => {
  const w = new ByteWriter(4096);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const last = (cmd: number): any => {
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
};
const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `pst2_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `P2${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1500);
send(10110, { cmd: '一键角色' });
await wait(400);
send(10110, { cmd: '发武将 105010 6 200' });
await wait(400);
send(20000, {});
await wait(400);
const list = ((last(20000) as any)?.list ?? []) as any[];
const hero = list.find((h) => Number(h.base_id) === 105010);
console.log('before: id=%s lev=%s stage=%s star=%s', hero?.id, hero?.lev, hero?.stage, hero?.star);
const r20005Before = hits.get(20005) ?? 0;
send(20008, { id: Number(hero?.id), stage: 2 });
for (let i = 0; i < 30 && (hits.get(20005) ?? 0) === r20005Before; i++) await wait(100);
console.log('R20005 =', JSON.stringify(last(20005)));
send(20000, {});
await wait(500);
const after = (((last(20000) as any)?.list ?? []) as any[]).find((h) => Number(h.base_id) === 105010);
console.log('after : lev=%s stage=%s star=%s', after?.lev, after?.stage, after?.star);
process.exit(0);
