/**
 * ★★ **神兵系统（20020~20023）+ 武将觉醒（20015）** 真机回归测试。
 *
 *   node server/tools/weaponTest.ts ws://127.0.0.1:9001
 *
 * 本次修的两件事：
 * 1. **神兵有了真正的入口**：原来只把神兵属性算进战力，玩家**没法穿、没法强化**
 *    （`S20020/20021/20022/20023` 一条都没注册 → 走网关默认包"假装成功"）；
 * 2. **`S20015` 语义纠正**：它**不是神兵强化**，是**武将觉醒**（客户端 `HeroGodUi`
 *    `viewName = 'herogodui'`，面板显示"等级上限 cur → 下一级"+觉醒材料，@86937-86952）。
 *    神兵强化是 `S20022`（`weapon.ts`）。
 *
 * 覆盖点：
 * - 穿戴后**道具仍留在背包**（客户端 `bagCtrl.gItemData(weapon_list[0])` 要靠它读强化等级）；
 * - 强化只认 `strengthen[当前等级].loss`（老实现用了 `[lev+1]`，**多收一级**）；
 * - 专属校验（别的武将的神兵穿不上）；
 * - 分解返还 `strengthen[lev].back`（`artifact_soul` + 材料），且**已穿戴的不能分解**；
 * - 觉醒：道具 + 材料武将都扣、`wake_lev` +1、再觉醒被拒（`heroBase.wake_lev = 1` 只 1 级）。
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

let testHeroId = 0;
function myHero(): any {
  const list = (last(20000) as { list?: any[] })?.list ?? [];
  return list.find((h) => Number(h.id) === testHeroId) ?? list[0];
}
function bagItem(baseId: number): any {
  const items = (last(17000) as { items?: any[] })?.items ?? [];
  return items.find((i) => Number(i.base_id) === Number(baseId));
}
function bagById(id: number): any {
  const items = (last(17000) as { items?: any[] })?.items ?? [];
  return items.find((i) => Number(i.id) === Number(id));
}
const wallet = (): any => last(12011) ?? {};

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `wpn_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `WP${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);

send(10110, { cmd: '一键角色' });
await wait(400);
/** 司马懿（105010，神兵 11105010，need_star 6） + 曹操的神兵（用来验专属校验） */
send(10110, { cmd: '发武将 105010 6 200' });
await wait(400);
send(10110, { cmd: '获得物品 11105010 2' });
await wait(300);
send(10110, { cmd: '获得物品 11105020 1' });
await wait(300);
await ask(20000);
await ask(17000, { storagetype: 1 });
/** ★ 必须挑**刚发的那张卡**（司马懿 105010）：`list[0]` 是初始的曹休（星上限 1、不能觉醒） */
const hero = (((last(20000) as any)?.list ?? []) as any[]).find((h) => Number(h.base_id) === 105010);
testHeroId = Number(hero?.id ?? 0);
const weapon = bagItem(11105010);
console.log(`武将 id=${testHeroId}(${hero?.base_id}) 星=${hero?.star}  神兵 11105010 实例 id=${weapon?.id} ×${weapon?.quantity}`);
check('备好 6 星司马懿与神兵', testHeroId > 0 && Number(hero?.star) >= 6 && Boolean(weapon), `star=${hero?.star} weapon=${weapon?.id}`);

/* ---------------- ① 穿戴（道具留在背包） ---------------- */
console.log('\n=== ① `S20020` 穿戴：道具**仍留在背包** ===');
const coinBefore = Number(wallet()?.coin ?? 0);
const wear = await ask(20020, { hero_id: testHeroId, item_id: Number(weapon?.id ?? 0) });
check('穿戴成功', Number(wear?.res) === 1, `msg=${wear?.msg ?? ''}`);
await ask(20000);
const w1 = (myHero()?.weapon_list ?? [])[0];
check('★ `R20000.weapon_list[0]` 出现神兵', Number(w1?.base_id) === 11105010, JSON.stringify(w1));
await ask(17000, { storagetype: 1 });
check('★ 道具**没有**从背包里消失（客户端靠它读强化等级）', Boolean(bagById(Number(weapon?.id ?? 0))), `id=${weapon?.id}`);

/* ---------------- ② 专属校验 ---------------- */
console.log('\n=== ② 专属校验（曹操的神兵不能给司马懿）===');
await ask(17000, { storagetype: 1 });
const otherWeapon = bagItem(11105020);
const badWear = await ask(20020, { hero_id: testHeroId, item_id: Number(otherWeapon?.id ?? 0) });
check('非专属神兵被拒', Number(badWear?.res) === 0, `msg=${badWear?.msg ?? ''}`);

/* ---------------- ③ 强化（+1 级，按 `strengthen[当前等级].loss` 收费） ---------------- */
console.log('\n=== ③ `S20022` 强化 +1（★ 老实现多收一级的钱）===');
const r1 = await ask(20022, { hero_id: testHeroId, pos: 1 });
await ask(17000, { storagetype: 1 });
await ask(20000);
const bagLev1 = Number(bagById(Number(weapon?.id ?? 0))?.lev ?? 0);
const coinAfter1 = Number(wallet()?.coin ?? 0);
console.log(`   强化后：背包 lev=${bagLev1} 铜钱 ${coinBefore} → ${coinAfter1}（差 ${coinBefore - coinAfter1}）`);
check('强化成功', Number(r1?.res) === 1, `msg=${r1?.msg ?? ''}`);
check('★ 等级写进**背包道具**的 `lev`（R17001）', bagLev1 === 1, `lev=${bagLev1}`);
check('★ 扣的是 `strengthen[0].loss` = 铜钱 4000（不是 [1] 的 6000）', coinBefore - coinAfter1 === 4000, `Δ=${coinBefore - coinAfter1}`);
/**
 * ⚠️ **不要断言 `R20000.weapon_list[0].lev`**：`recv.json` 里 `weapon_list` 的字段是
 * `{id, base_id, pos, exattr}` —— **没有 `lev`**，客户端也是拿 `weapon_list[0].id`
 * 回背包读等级的（`bagCtrl.gItemData(...)`）。所以"等级同步"只需验背包那一处（上面已验）。
 */
check('武将侧仍引用同一个实例 id', Number((myHero()?.weapon_list ?? [])[0]?.id ?? 0) === Number(weapon?.id ?? 0));

const r2 = await ask(20022, { hero_id: testHeroId, pos: 1 });
await ask(17000, { storagetype: 1 });
const coinAfter2 = Number(wallet()?.coin ?? 0);
check('再强化一次 → +2 级', Number(r2?.res) === 1 && Number(bagById(Number(weapon?.id ?? 0))?.lev ?? 0) === 2, `lev=${bagById(Number(weapon?.id ?? 0))?.lev}`);
check('第二次扣 `strengthen[1].loss` = 铜钱 6000', coinAfter1 - coinAfter2 === 6000, `Δ=${coinAfter1 - coinAfter2}`);

/* ---------------- ④ 脱下 ---------------- */
console.log('\n=== ④ `S20021` 脱下 ===');
const off = await ask(20021, { hero_id: testHeroId, pos: 1 });
await ask(20000);
check('脱下成功', Number(off?.res) === 1, `msg=${off?.msg ?? ''}`);
check('`weapon_list` 清空', ((myHero()?.weapon_list ?? []) as any[]).length === 0);
await ask(17000, { storagetype: 1 });
check('道具仍在背包（等级保留 +2）', Number(bagById(Number(weapon?.id ?? 0))?.lev ?? -1) === 2);

/* ---------------- ⑤ 分解 ---------------- */
console.log('\n=== ⑤ `S20023` 分解（返还 `strengthen[lev].back`）===');
await ask(17000, { storagetype: 1 });
const soulBefore = Number(wallet()?.artifact_soul ?? 0);
const spare = bagItem(11105020);
const res = await ask(20023, { list: [{ id: Number(spare?.id ?? 0), num: 1 }] });
await wait(300);
const soulAfter = Number(wallet()?.artifact_soul ?? 0);
check('分解成功', Number(res?.res) === 1, `msg=${res?.msg ?? ''}`);
check('返还神器之魂（`back` 里 `artifact_soul` 4500）', soulAfter - soulBefore === 4500, `${soulBefore} → ${soulAfter}`);
await ask(17000, { storagetype: 1 });
check('被分解的道具消失', !bagById(Number(spare?.id ?? 0)));

/* ---------------- ⑥ 觉醒（20015） ---------------- */
console.log('\n=== ⑥ `S20015` 武将觉醒（语义纠正后的实现）===');
send(10110, { cmd: '发材料 1000050 20000' });
await wait(300);
send(10110, { cmd: '发武将 105010 6 1' });
await wait(400);
await ask(20000);
const heroes = ((last(20000) as any)?.list ?? []) as any[];
const spareHero = heroes.find((h) => Number(h.id) !== testHeroId && Number(h.base_id) === 105010);
console.log(`   本体 id=${testHeroId} 材料武将 id=${spareHero?.id}  当前 wake_lev=${myHero()?.wake_lev}`);
const wake = await ask(20015, { id: testHeroId, loss_list: [{ ids: [{ id: Number(spareHero?.id ?? 0) }], item_ids: [] }] });
await ask(20000);
check('觉醒成功', Number(wake?.res) === 1, `res=${wake?.res} msg=${wake?.msg ?? ''} lev=${wake?.lev}`);
check('★ `wake_lev` = 1（R20000 里能看到）', Number(myHero()?.wake_lev ?? 0) === 1, `wake_lev=${myHero()?.wake_lev}`);
const wake2 = await ask(20015, { id: testHeroId, loss_list: [{ ids: [{ id: Number(spareHero?.id ?? 0) }], item_ids: [] }] });
check('再觉醒被拒（`heroBase.wake_lev = 1` 只有一级）', Number(wake2?.res) === 0, `msg=${wake2?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
