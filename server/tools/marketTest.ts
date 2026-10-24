/** 集市（12110/12111/12112）实测：6 种类型的货架、价格、刷新成本 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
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
const stamp = Date.now();
send(10000, { account: `market_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `MK${stamp % 1000000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = (log.get(10004) as any)?.id;
assert.ok(rid, 'Fresh test role was created');
send(10006, { rid, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1400);
send(10110, { cmd: '一键角色' }); await wait(500);

const itemCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/item_data.json'), 'utf8')).get_data;
const NAMES: Record<number, string> = { 1: '武将集市', 2: '宝物集市', 3: '魂石集市(Spirit)', 4: '神兵集市(Weapon)', 5: '锦囊集市(Kit)', 6: '混玉集市(hy)' };

for (const type of [1, 2, 3, 4, 5, 6]) {
  send(12110, { type }); await wait(400);
  const r = log.get(12110) as any;
  assert.ok(r && Number(r.type) === type, `Market ${type} must return its own list`);
  const list = r.list ?? [];
  assert.ok(list.length > 0, `Market ${type} must have goods`);
  console.log(`\n=== ${type} ${NAMES[type]}  货架 ${list.length} 件`);
  console.log(`    刷新: 付费 ${r.total_refresh - r.refresh_count_left}/${r.total_refresh}  免费 ${r.free__count_left}/${r.total_free_refresh}  倒计时=${r.free_refresh_time}s`);
  for (const it of list.slice(0, 6)) {
    const cfg = itemCfg[String(it.base_id)];
    console.log(
      `    pos=${it.pos} ${String(cfg?.name ?? '?')}(id=${it.base_id}) x${it.num}  价=${it.price} ${it.lable}  折=${it.discount}  已买=${it.is_buy}  group=${cfg?.group} color=${cfg?.color}`
    );
  }
  const noLabel = list.filter((it: any) => !it.lable);
  const noPrice = list.filter((it: any) => !it.price);
  const badCfg = list.filter((it: any) => !itemCfg[String(it.base_id)]);
  assert.equal(noLabel.length + noPrice.length + badCfg.length, 0, `Market ${type}: all goods need currency, price and valid item`);
  assert.equal(new Set(list.map((it: any) => it.pos)).size, list.length, 'Shelf positions must be unique');
  if (noLabel.length) console.log(`    ⚠️ ${noLabel.length} 件没有 lable（售价图标会空白）`);
  if (noPrice.length) console.log(`    ⚠️ ${noPrice.length} 件 price=0`);
  if (badCfg.length) console.log(`    ❌ ${badCfg.length} 件 base_id 在 item_data 里查不到: ${badCfg.map((x: any) => x.base_id).join(' ')}`);
}

// 试买第一件
send(12110, { type: 3 }); await wait(300);
const m = log.get(12110) as any;
const first = (m?.list ?? [])[0];
assert.ok(first, 'Purchase fixture requires a real item');
if (first) {
  // R12011是服务端推送，不存在同号客户端请求。
  const owned = () => ((log.get(17000) as any)?.items ?? [])
    .filter((it: any) => Number(it.base_id) === Number(first.base_id))
    .reduce((sum: number, it: any) => sum + Number(it.quantity), 0);
  send(17000, { storagetype: 1 }); await wait(300);
  const beforeItems = owned();
  const beforeGold = Number(log.get(12011)?.gold);
  assert.equal(first.lable, 'gold', 'Spirit market uses gold');
  send(12111, { type: 3, pos: first.pos }); await wait(400);
  const b = log.get(12111) as any;
  assert.equal(Number(b?.res), 1, 'Purchase succeeds');
  const afterGold = Number(log.get(12011)?.gold);
  assert.equal(beforeGold - afterGold, Number(first.price), 'Deduct precisely the displayed price');
  send(17000, { storagetype: 1 }); await wait(300);
  assert.equal(owned() - beforeItems, Number(first.num), 'Purchased items actually enter backpack');
  send(12110, { type: 3 }); await wait(300);
  assert.equal(Number((log.get(12110) as any)?.list.find((it: any) => it.pos === first.pos)?.is_buy), 1, 'Purchased shelf is marked sold');
  send(12111, { type: 3, pos: first.pos }); await wait(300);
  assert.equal(Number(log.get(12111)?.res), 0, 'Duplicate purchase is rejected');
  assert.equal(Number(log.get(12011)?.gold), afterGold, 'Rejected purchase must not spend currency');
  send(17000, { storagetype: 1 }); await wait(300);
  assert.equal(owned() - beforeItems, Number(first.num), 'Duplicate request must not grant a second item');
  console.log(`\n购买 type=3 pos=${first.pos}: res=${b?.res} code=${b?.code}`);
}
// 刷新（看扣不扣钱）
send(12112, { type: 3 }); await wait(400);
const rf = log.get(12112) as any;
assert.equal(Number(rf?.res), 1, 'Market refresh succeeds');
console.log(`刷新 type=3: res=${rf?.res} code=${rf?.code}`);
console.log('PASS: six market lists, displayed purchase price, sold state, duplicate rejection and refresh');
client.close();
process.exit(0);
