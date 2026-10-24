/**
 * ★★ **武将重生（`S20016`）** 真机回归测试（2026-10-05 新增）。
 *
 *   node server/tools/heroResetTest.ts ws://127.0.0.1:9001
 *
 * 语义（客户端 `HeroCtrl.opRsetUi` @22376-22415 → `HResetUi` 面板）：
 * - 只重置**等级与进阶**（`lev → 1`、`stage → 0`），**星级/觉醒/装备不动**；
 * - 返还 = 当前 `careerstage[{career,stage}].return` + 当前 `lev[10000*career+lev].return`
 *   （两张表的 `return` 都是**累计消耗**，例：`careerstage[career1,stage2].return` = 铜钱 30000 + 道具 1000050 ×150）；
 * - `lev = 1` 时拒绝（客户端那时也不显示按钮）。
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

const seq: { cmd: number; data: Record<string, unknown> }[] = [];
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
      seq.push({ cmd, data: p as Record<string, unknown> });
    }
  } catch {
    /* ignore */
  }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(8192);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const last = (cmd: number): any => {
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
};
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 40 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  return last(cmd);
}
let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
}
const stamp = Date.now() % 1000000;
function heroByBase(baseId: number): any {
  const list = (last(20000) as { list?: any[] })?.list ?? [];
  return list.find((h) => Number(h.base_id) === baseId);
}

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `rst_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `RS${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
send(10110, { cmd: '一键角色' });
await wait(400);
send(10110, { cmd: '发武将 105010 6 200' });
await wait(400);
await ask(20000);
const hero = heroByBase(105010);
const hid = Number(hero?.id ?? 0);
console.log(`武将 ${hid}(${hero?.base_id}) lev=${hero?.lev} stage=${hero?.stage} star=${hero?.star}`);
check('备好一个 200 级武将', hid > 0 && Number(hero?.lev) >= 2, `lev=${hero?.lev}`);

/* ---------------- ① 先把进阶拉到 2（要先给进阶丹） ---------------- */
console.log('\n=== ① 先把进阶推到 2 段（`S20008`，回包是 `R20005`！）===');
/** 进阶消耗：`careerstage[{career,stage}].loss` = 铜钱 + 进阶丹(`1000050`) */
send(10110, { cmd: '发材料 1000050 500' });
await wait(300);
const stBefore = hits.get(20005) ?? 0;
send(20008, { id: hid, stage: 2 });
for (let i = 0; i < 30 && (hits.get(20005) ?? 0) === stBefore; i++) await wait(100);
const st = last(20005);
await ask(20000);
const stageNow = Number(heroByBase(105010)?.stage ?? 0);
console.log(`   升阶 res=${st?.res} msg=${st?.msg ?? ''} → stage=${stageNow}`);
check('进阶到 2 段', Number(st?.res) === 1 && stageNow === 2, `stage=${stageNow} msg=${st?.msg ?? ''}`);

/* ---------------- ② 重生 ---------------- */
console.log('\n=== ② `S20016` 重生 ===');
const coinBefore = Number((last(12011) as any)?.coin ?? 0);
const expBefore = Number((last(12011) as any)?.hero_exp ?? 0);
await ask(17000, { storagetype: 1 });
const matBefore = Number(((last(17000) as any)?.items ?? []).find((i: any) => Number(i.base_id) === 1000050)?.quantity ?? 0);
const reset = await ask(20016, { id: hid });
await wait(400);
await ask(20000);
await ask(17000, { storagetype: 1 });
const after = heroByBase(105010);
const coinAfter = Number((last(12011) as any)?.coin ?? 0);
const expAfter = Number((last(12011) as any)?.hero_exp ?? 0);
const matAfter = Number(((last(17000) as any)?.items ?? []).find((i: any) => Number(i.base_id) === 1000050)?.quantity ?? 0);
console.log(`   重生 res=${reset?.res} lev=${reset?.lev} stage=${reset?.stage}`);
console.log(`   铜钱 ${coinBefore} → ${coinAfter}（+${coinAfter - coinBefore}）`);
console.log(`   武将经验 ${expBefore} → ${expAfter}（+${expAfter - expBefore}）`);
console.log(`   进阶材料1000050 ${matBefore} → ${matAfter}（+${matAfter - matBefore}）`);
check('重生成功', Number(reset?.res) === 1, `msg=${reset?.msg ?? ''}`);
check('★ 等级回到 1', Number(after?.lev) === 1, `lev=${after?.lev}`);
check('★ 进阶回到 0', Number(after?.stage) === 0, `stage=${after?.stage}`);
check('★ 星级**不变**（还是 6 星）', Number(after?.star) === 6, `star=${after?.star}`);
/**
 * `careerstage[career1, stage2].return` = 铜钱 **30000** + 道具 1000050 ×150；
 * ⚠️ 铜钱的总增量里还含**等级返还**（200 级累计返还 3800 万+），所以这里只能断言"≥30000"。
 */
check('★ 进阶返还（铜钱 ≥ +30000）', coinAfter - coinBefore >= 30000, `Δ=${coinAfter - coinBefore}`);
check('★ 进阶返还（道具 1000050 精确 +150）', matAfter - matBefore === 150, `Δ=${matAfter - matBefore}`);
/** `lev[career1, lev200].return` 是**累计**几千个等级的经验/铜钱，只断言"确实返了一大笔" */
check('★ 等级返还（武将经验大幅增加）', expAfter - expBefore > 10000, `Δ=${expAfter - expBefore}`);

/* ---------------- ③ 1 级时再重生要被拒 ---------------- */
console.log('\n=== ③ 边界：1 级武将不能重生 ===');
const again = await ask(20016, { id: hid });
check('★ 再重生被拒（`lev = 1`）', Number(again?.res) === 0, `msg=${again?.msg ?? ''}`);
const nobody = await ask(20016, { id: 999999 });
check('不存在的武将也被拒', Number(nobody?.res) === 0, `msg=${nobody?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
