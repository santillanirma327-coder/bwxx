/** 穿戴/卸下装备验证（20010 / 20011） */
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
send(10000, { account: `eq_${Date.now() % 100000}`, pf: 'release', zoneid: 1 }); await wait(400);
send(10004, { realm: 0, career: 0, sex: 1, name: `装${Date.now() % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(400);
const rid = Number((log.get(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1200);

send(20000, {}); await wait(500);
const heroId = ((log.get(20000) as any)?.list ?? [])[0]?.id ?? 1;
console.log(`武将 id=${heroId}`);

// 发 4 件装备：武器/衣服/护腿/鞋（各 2 件，验证同 base 多件不会删错）
for (const baseId of [5001010, 5001020, 5001030, 5001040, 5001010, 5001020]) {
  send(10110, { cmd: `获得物品 ${baseId} 1` }, 10110);
  await wait(220);
}
send(17000, { storagetype: 1 }); await wait(500);
const bag = (log.get(17000) as any) ?? {};
const items = (bag.items ?? bag.list ?? []) as any[];
const equips = items.filter((it) => [5001010, 5001020, 5001030, 5001040].includes(Number(it.base_id)));
console.log(`背包里的装备实例: ${equips.length} 件  ${equips.map((e) => `${e.base_id}(id=${e.id})`).join(' ')}`);

let ok = 0;
for (const e of equips.slice(0, 4)) {
  send(20010, { hero_id: heroId, item_id: Number(e.id) }); await wait(350);
  const r = log.get(20010) as any;
  if (r?.res === 1) ok++;
  else console.log(`  穿戴 ${e.base_id} 失败: res=${r?.res} msg=${r?.msg ?? ''}`);
}
send(20001, { id: heroId }); await wait(400);
const d = ((log.get(20001) as any)?.hero_data ?? log.get(20001)) as any;
console.log(`\n① 穿戴: 成功 ${ok}/4   hero.eqm_list = ${JSON.stringify(d?.eqm_list)}`);

// 卸下武器（pos=1）
send(20011, { hero_id: heroId, eqm_id: 1 }); await wait(400);
const r11 = log.get(20011) as any;
send(20001, { id: heroId }); await wait(400);
const d2 = ((log.get(20001) as any)?.hero_data ?? log.get(20001)) as any;
console.log(`② 卸下武器: res=${r11?.res} 剩余 eqm_list = ${JSON.stringify(d2?.eqm_list)}`);
client.close();
process.exit(0);
