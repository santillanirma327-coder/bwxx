/**
 * 招募（`S30402`）诊断: 逐个 type / times 试，打印服务端返回的 msg。
 *
 * 起因: 用户报「新手有十个酒点击十连显示元宝不足？」
 *      —— 截图首页显示有 7200 金币（元宝）但点十连弹「元宝不足」。
 *
 * 用法: node server/tools/recruitProbe.ts [ws://127.0.0.1:9001]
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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `rp_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `P${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);

const role = ((await ask(12011, {})) ?? {}) as Record<string, unknown>;
console.log(`\n新号 rid=${rid}`);
console.log(`  元宝 gold=${role.gold}  gold_bind=${role.gold_bind}  coin=${role.coin}`);
console.log(`  招贤令(1000120) = ?（下面实测）`);

const bag = await ask(17000, {});
const items = ((bag?.items ?? []) as { base_id: number; quantity: number }[]);
const qty = (id: number): number => items.filter((i) => Number(i.base_id) === id).reduce((a, i) => a + Number(i.quantity ?? 0), 0);
console.log(`  背包: 招贤令=${qty(1000120)}  寻宝令=${qty(1000080)}  背包格数=${items.length}`);

console.log('\n=== 逐个 type × times 试（看服务端回的 msg）===');
for (const type of [1, 2, 3]) {
  for (const times of [1, 10]) {
    const r = await ask(30402, { type, times });
    console.log(`  type=${type} times=${times} → res=${r?.res} msg="${r?.msg ?? ''}"`);
    await wait(250);
  }
}

console.log('\n=== 发点招贤令再试十连 ===');
send(10110, { cmd: '获得物品 1000120 50' }); await wait(600);
const bag2 = await ask(17000, {});
const it2 = ((bag2?.items ?? []) as { base_id: number; quantity: number }[]);
const q2 = it2.filter((i) => Number(i.base_id) === 1000120).reduce((a, i) => a + Number(i.quantity ?? 0), 0);
console.log(`  招贤令现在=${q2}`);
for (const type of [1]) {
  const r = await ask(30402, { type, times: 10 });
  console.log(`  type=${type} times=10 → res=${r?.res} msg="${r?.msg ?? ''}"`);
  await wait(300);
  const after = ((await ask(17000, {}))?.items ?? []) as { base_id: number; quantity: number }[];
  const q3 = after.filter((i) => Number(i.base_id) === 1000120).reduce((a, i) => a + Number(i.quantity ?? 0), 0);
  console.log(`  抽完后招贤令=${q3}（应减 10）`);
}

client.close();
process.exit(0);
