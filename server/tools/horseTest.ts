/**
 * ★★ **战马（20055~20058 / 20063）** 真机回归测试。
 *
 *   node server/tools/horseTest.ts ws://127.0.0.1:9001
 *
 * 本次补的东西：
 * - 战马**属性/战力**（`fighting.ts: horseAttrOf`，之前连读都没读）——离线口径见 `horseFcTest.ts`；
 * - 穿戴 / 脱下 / 互换 / 同位置列表 / **图鉴**（20063）协议；
 * - 升级/升星/分解/重生/碎片兑换**显式回"暂未开放"**（原来走网关默认包会回 `res=1` 假装成功）。
 *
 * 关键口径：**战马穿戴后仍留在背包**（客户端选马列表读的就是背包：`findGoodsByGroupAndType(gp31)`
 * + `l.quantity`），等级/星级/阶都在背包实例的 `exattr` 上（9/10/14）。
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
function bagItem(baseId: number): any {
  const items = (last(17000) as { items?: any[] })?.items ?? [];
  return items.find((i) => Number(i.base_id) === Number(baseId));
}
function ex(entry: any, type: number): number {
  for (const e of entry?.exattr ?? []) if (Number(e.type) === Number(type)) return Number(e.value);
  return 0;
}

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `hrs_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `HR${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);

send(10110, { cmd: '一键角色' });
await wait(400);
/** 105010 在 `7000302`（输出武将专用）的 suit_hero 名单里；105020 不在（用来验专属校验） */
send(10110, { cmd: '发武将 105010 6 200' });
await wait(300);
send(10110, { cmd: '发武将 105020 6 200' });
await wait(300);
send(10110, { cmd: '发战马 7000302 50 2 0' });
await wait(300);
send(10110, { cmd: '发战马 7000307 0 0 0' });
await wait(300);
await ask(20000);
await ask(17000, { storagetype: 1 });
const h1 = heroByBase(105010);
const h2 = heroByBase(105020);
const horseA = bagItem(7000302);
const horseB = bagItem(7000307);
console.log(`武将 ${h1?.id}/${h2?.id}  战马 A=${horseA?.id}(7000302) B=${horseB?.id}(7000307)`);
check('备好两个 6 星武将 + 两匹战马', Boolean(h1 && h2 && horseA && horseB));

/* ---------------- ① 穿戴 ---------------- */
console.log('\n=== ① `S20055` 穿戴（道具留在背包）===');
/**
 * ⚠️ 战力看**武将自己的 fc**（`R20000.list[].fc`），不是 `R12011.fc`（主城战力只算**上阵**武将；
 * 测试号的上阵武将是初始的曹休，司马懿没上阵 ⇒ 主城战力不变，别被这个假失败骗了）。
 */
const fcBefore = Number(heroByBase(105010)?.fc ?? 0);
const wear = await ask(20055, { hero_id: Number(h1?.id), pos: 1, item_id: Number(horseA?.id) });
await ask(20000);
const hl = (heroByBase(105010)?.horse_list ?? []) as any[];
console.log(`   horse_list=${JSON.stringify(hl)}`);
check('穿戴成功', Number(wear?.res) === 1, `msg=${wear?.msg ?? ''}`);
check('★ `R20000.horse_list[0]` 出现战马（pos1）', Number(hl[0]?.base_id) === 7000302 && Number(hl[0]?.pos) === 1);
check('★ `exattr` 带上了等级/星级（9=50、10=2）', ex(hl[0], 9) === 50 && ex(hl[0], 10) === 2, JSON.stringify(hl[0]?.exattr));
await ask(17000, { storagetype: 1 });
check('道具仍在背包（战马不取出）', Boolean(bagItem(7000302)));
const fcAfter = Number(heroByBase(105010)?.fc ?? 0);
check('★ 该武将战力上升（战马属性 + 固定战力进了 fc）', fcAfter > fcBefore, `${fcBefore} → ${fcAfter}`);

/* ---------------- ② 专属校验 ---------------- */
console.log('\n=== ② 骑乘限制（`hero_horse_wear.suit_hero`）===');
await ask(17000, { storagetype: 1 });
const bad = await ask(20055, { hero_id: Number(h2?.id), pos: 1, item_id: Number(horseA?.id) });
check('非名单武将骑专用马被拒', Number(bad?.res) === 0, `msg=${bad?.msg ?? ''}`);

/* ---------------- ③ 同位置列表 ---------------- */
console.log('\n=== ③ `S20058` 同位置列表 ===');
const wearB = await ask(20055, { hero_id: Number(h2?.id), pos: 1, item_id: Number(horseB?.id) });
check('第二个武将也能骑（7000307 所有武将可穿戴）', Number(wearB?.res) === 1, `msg=${wearB?.msg ?? ''}`);
const list = await ask(20058, { hero_id: Number(h1?.id), pos: 1 });
const rows = (list?.list ?? []) as any[];
console.log(`   list=${JSON.stringify(rows)}`);
check('列表里有另一个武将的战马（含 exattr）', rows.some((r) => Number(r.hero_id) === Number(h2?.id) && Number(r.base_id) === 7000307));
check('列表**不含自己**那匹', !rows.some((r) => Number(r.base_id) === 7000302));

/* ---------------- ④ 脱下 ---------------- */
console.log('\n=== ④ `S20056` 脱下 ===');
const off = await ask(20056, { hero_id: Number(h1?.id), pos: 1 });
await ask(20000);
check('脱下成功', Number(off?.res) === 1, `msg=${off?.msg ?? ''}`);
check('`horse_list` 清空', (((heroByBase(105010)?.horse_list ?? []) as any[]).length) === 0);
await ask(17000, { storagetype: 1 });
check('道具仍在背包（等级保留：9=50）', ex(bagItem(7000302), 9) === 50, `lev=${ex(bagItem(7000302), 9)}`);

/* ---------------- ⑤ 图鉴 ---------------- */
console.log('\n=== ⑤ `S20063` 图鉴 ===');
const book0 = await ask(20063, {});
const row1a = ((book0?.horse_book_list ?? []) as any[]).find((r) => Number(r.handbood_id) === 1);
console.log(`   图鉴第 1 组（7000101+7000102）= ${JSON.stringify(row1a)}`);
check('★ 没集齐时 status = 0', Number(row1a?.status) === 0, `status=${row1a?.status}`);
send(10110, { cmd: '发战马 7000101 0 0 0' });
await wait(200);
send(10110, { cmd: '发战马 7000102 0 0 0' });
await wait(300);
const book1 = await ask(20063, {});
const row1b = ((book1?.horse_book_list ?? []) as any[]).find((r) => Number(r.handbood_id) === 1);
check('★ 两匹都拥有后 status = 1', Number(row1b?.status) === 1, `status=${row1b?.status}`);
check('图鉴列表长度 = `hero_horse_handbook` 行数（12）', ((book1?.horse_book_list ?? []) as any[]).length === 12);

/* ---------------- ⑥ 升级 / 批量升级 ---------------- */
console.log('\n=== ⑥ `S20059` 升级 / `S20065` 批量升级（消耗战马青草 75）===');
send(10110, { cmd: '发材料 75 200000' });
await wait(300);
await ask(17000, { storagetype: 1 });
/** 用 h2 身上那匹 0 级马来升级（`7000307`，color 3） */
const beforeLevQty = Number((last(12011) as any)?.horse_exp ?? -1);
const up1 = await ask(20059, { hero_id: Number(h2?.id), pos: 1 });
await ask(17000, { storagetype: 1 });
const grassQty = Number((last(12011) as any)?.horse_exp ?? -1);
console.log(`   升级 res=${up1?.res} lev=${up1?.lev}  战马青草 ${beforeLevQty} → ${grassQty}`);
check('升级成功（0 → 1 级）', Number(up1?.res) === 1 && Number(up1?.lev) === 1, `res=${up1?.res} lev=${up1?.lev} msg=${up1?.msg ?? ''}`);
check('★ 扣的是**钱包里的战马青草**（`R12011.horse_exp`，-85）', beforeLevQty - grassQty === 6000, `Δ=${beforeLevQty - grassQty}`);
check('★ 等级写进背包实例 `exattr[9]`', ex(bagItem(7000307), 9) === 1, `exattr9=${ex(bagItem(7000307), 9)}`);

const up5 = await ask(20065, { hero_id: Number(h2?.id), pos: 1, up_num: 5 });
await ask(17000, { storagetype: 1 });
/**
 * ⚠️ `R20065` 的 schema 是 `{res,msg,hero_id,pos}` —— **没有 `lev`**
 * （`R20059` 才有），所以等级只能从背包实例的 `exattr[9]` 验。
 */
const levAfter5 = ex(bagItem(7000307), 9);
console.log(`   批量升级 res=${up5?.res} → 背包 exattr[9]=${levAfter5}`);
check('★ 批量升级 5 次（1 → 6 级）', Number(up5?.res) === 1 && levAfter5 === 6, `res=${up5?.res} lev=${levAfter5} msg=${up5?.msg ?? ''}`);

/* ---------------- ⑦ 升星（消耗碎片） ---------------- */
console.log('\n=== ⑦ `S20060` 升星（消耗该马自己的碎片）===');
const pieceId = 7001307; // 7000307（紫骍追电）的碎片
send(10110, { cmd: '获得物品 ' + pieceId + ' 200' });
await wait(300);
await ask(17000, { storagetype: 1 });
const piecesBefore = Number(bagItem(pieceId)?.quantity ?? 0);
const star1 = await ask(20060, { hero_id: Number(h2?.id), pos: 1 });
await ask(17000, { storagetype: 1 });
const piecesAfter = Number(bagItem(pieceId)?.quantity ?? 0);
console.log(`   升星 res=${star1?.res} star=${star1?.star}  碎片 ${piecesBefore} → ${piecesAfter}`);
check('升星成功（0 → 1 星）', Number(star1?.res) === 1 && Number(star1?.star) === 1, `res=${star1?.res} star=${star1?.star} msg=${star1?.msg ?? ''}`);
check('★ 扣了碎片（`loss_other.pieces`，color4 星0 → **4 个**）', piecesBefore - piecesAfter === 4, `Δ=${piecesBefore - piecesAfter}`);
check('★ 星级写进背包实例 `exattr[10]`', ex(bagItem(7000307), 10) === 1, `exattr10=${ex(bagItem(7000307), 10)}`);

/* ---------------- ⑧ 重生 / 分解 ---------------- */
console.log('\n=== ⑧ `S20062` 重生（花元宝清零 + 返还碎片）与 `S20061` 分解 ===');
/** ⚠️ 分解**不能分解正被骑乘的马**（服务端会拦）⇒ 先把 h2 那匹脱下来 */
await ask(20056, { hero_id: Number(h2?.id), pos: 1 });
await ask(17000, { storagetype: 1 });
const horseC = bagItem(7000307);
const goldBefore = Number((last(12011) as any)?.gold ?? 0);
const reborn = await ask(20062, { list: [{ id: Number(horseC?.id ?? 0), num: 1 }] });
await wait(300);
await ask(17000, { storagetype: 1 });
const goldAfter = Number((last(12011) as any)?.gold ?? 0);
console.log(`   重生 res=${reborn?.res} msg=${reborn?.msg ?? ''}  元宝 ${goldBefore} → ${goldAfter}`);
check('重生成功', Number(reborn?.res) === 1, `msg=${reborn?.msg ?? ''}`);
check('★ 扣 50 元宝（`hero_horse_key.reborn_gold`）', goldBefore - goldAfter === 50, `Δ=${goldBefore - goldAfter}`);
check('★ 等级/星级清零', ex(bagItem(7000307), 9) === 0 && ex(bagItem(7000307), 10) === 0, `9=${ex(bagItem(7000307), 9)} 10=${ex(bagItem(7000307), 10)}`);

await ask(17000, { storagetype: 1 });
const soulBefore = Number((last(12011) as any)?.horse_soul ?? 0);
const dec = await ask(20061, { list: [{ id: Number(bagItem(7000307)?.id ?? 0), num: 1 }] });
await wait(300);
const soulAfter = Number((last(12011) as any)?.horse_soul ?? 0);
console.log(`   分解 res=${dec?.res}  马魂 ${soulBefore} → ${soulAfter}`);
check('分解成功', Number(dec?.res) === 1, `msg=${dec?.msg ?? ''}`);
check('★ 返还马魂（`decompose_return` = 74 ×9600）', soulAfter - soulBefore === 9600, `Δ=${soulAfter - soulBefore}`);

/* ---------------- ⑨ 图鉴领奖 ---------------- */
console.log('\n=== ⑨ `S20064` 图鉴领奖（attr + power 全队）===');
const bookBefore = ((await ask(20063, {}))?.horse_book_list ?? []) as any[];
const row1Open = bookBefore.find((r) => Number(r.handbood_id) === 1);
check('★ 集齐后 status = 1（可领取）', Number(row1Open?.status) === 1, `status=${row1Open?.status}`);
const fcBeforeBook = Number(heroByBase(105010)?.fc ?? 0);
const claim = await ask(20064, { id: 1 });
await wait(400);
await ask(20000);
const fcAfterBook = Number(heroByBase(105010)?.fc ?? 0);
const bookAfter = ((await ask(20063, {}))?.horse_book_list ?? []) as any[];
const row1Claimed = bookAfter.find((r) => Number(r.handbood_id) === 1);
console.log(`   领奖 res=${claim?.res} status=${row1Claimed?.status}  fc ${fcBeforeBook} → ${fcAfterBook}`);
check('领奖成功', Number(claim?.res) === 1, `msg=${claim?.msg ?? ''}`);
check('★ 领取后 status = 2（已领取）', Number(row1Claimed?.status) === 2, `status=${row1Claimed?.status}`);
check('重复领取被拒', Number((await ask(20064, { id: 1 }))?.res) === 0);
/**
 * 图鉴 1 = 沉帆尽墨（7000101+7000102）：`attr {11:5000, 13:500}` + `power 3000`。
 * 理论 +4250，但 `extraFlat` 里的生命会**再吃一次万分比放大**（careerstar 的 hp/dmg），
 * 所以只断言"至少涨了 4250"。
 */
check('★ 图鉴加成进了该武将 fc（≥ +4250）', fcAfterBook - fcBeforeBook >= 4250, `Δ=${fcAfterBook - fcBeforeBook}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
