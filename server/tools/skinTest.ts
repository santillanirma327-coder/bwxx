/**
 * ★★ **武将时装（皮肤）** 真机回归测试（2026-10-05 新增）。
 *
 *   node server/tools/skinTest.ts ws://127.0.0.1:9001
 *
 * ## 这套系统的口径（逐字段核对过）
 *
 * - 皮肤的**唯一获取方式 = 使用对应道具**：`hero_skin_data#skin[].item_id`
 *   （例：华雄 405080 皮肤 1 = `23000010` 永久 / `23000011` 7 天；道具 `group = 24`）；
 * - `time = 0` → `expire = 0`（永久）；否则 `expire` = **绝对到期时间戳**（客户端 `getSkinTime` 同口径）；
 * - **穿戴按卡**（`S20046` 只传 `hero_base_id`）⇒ 同一张卡的所有实例一起换；
 * - 皮肤属性 = `item_data[item_id].attr`（`{51:200,53:200,79:200}` = 生命+2%/攻击+2%/闪避+2%），
 *   进 `fighting.ts: skinAttrOf()`，最终体现为该武将 **fc 变大**。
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
const HERO_BASE = 405080; // 华雄（`hero_skin_data#skin` 里第一张有时装的卡）
function heroByBase(baseId: number): any {
  const list = (last(20000) as { list?: any[] })?.list ?? [];
  return list.find((h) => Number(h.base_id) === baseId);
}
function bagItem(baseId: number): any {
  const items = (last(17000) as { items?: any[] })?.items ?? [];
  return items.find((i) => Number(i.base_id) === Number(baseId));
}

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `skn_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `SK${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
send(10110, { cmd: '一键角色' });
await wait(400);
send(10110, { cmd: `发武将 ${HERO_BASE} 6 200` });
await wait(400);
await ask(20000);
const hero = heroByBase(HERO_BASE);
console.log(`武将 ${hero?.id}(base=${hero?.base_id}) skin_id=${hero?.skin_id} fc=${hero?.fc}`);
check('备好一个 6 星华雄', Boolean(hero) && Number(hero?.star) >= 6);

/* ---------------- ① 初始：没有任何时装 ---------------- */
console.log('\n=== ① `S20045` 初始列表（应为空）===');
const l0 = await ask(20045, { hero_base_id: HERO_BASE });
console.log(`   active_skin_list=${JSON.stringify(l0?.active_skin_list ?? [])}`);
check('回包带 hero_base_id', Number(l0?.hero_base_id) === HERO_BASE);
check('★ 还没用过时装道具 ⇒ 列表为空', ((l0?.active_skin_list ?? []) as any[]).length === 0);

/* ---------------- ② 用道具激活（永久） ---------------- */
console.log('\n=== ② 使用时装道具激活（`S17008`，永久款 `23000010`）===');
send(10110, { cmd: '获得物品 23000010 1' });
await wait(300);
await ask(17000, { storagetype: 1 });
const skinItem = bagItem(23000010);
console.log(`   背包里的时装道具 id=${skinItem?.id}`);
check('背包里有时装道具 23000010', Boolean(skinItem));
const useBefore = hits.get(20049) ?? 0;
send(17008, { id: Number(skinItem?.id ?? 0), quantity: 1 });
for (let i = 0; i < 20 && (hits.get(20049) ?? 0) === useBefore; i++) await wait(100);
await wait(200);
await ask(17000, { storagetype: 1 });
check('★ 使用后道具消失', !bagItem(23000010));
check('★ 推了 `R20049`（客户端弹「获得时装」）', (hits.get(20049) ?? 0) > useBefore);
const l1 = await ask(20045, { hero_base_id: HERO_BASE });
const list1 = (l1?.active_skin_list ?? []) as any[];
console.log(`   active_skin_list=${JSON.stringify(list1)}`);
check('★★ `active_skin_list` 出现 skin_id=1 且 expire=0（永久）', list1.some((s) => Number(s.skin_id) === 1 && Number(s.expire) === 0));

/* ---------------- ③ 穿戴 + 属性进 fc ---------------- */
console.log('\n=== ③ `S20046` 穿戴（按卡）+ 属性进 fc ===');
const fcBefore = Number(heroByBase(HERO_BASE)?.fc ?? 0);
const wear = await ask(20046, { hero_base_id: HERO_BASE, skin_id: 1 });
await wait(300);
await ask(20000);
const fcAfter = Number(heroByBase(HERO_BASE)?.fc ?? 0);
console.log(`   穿戴 res=${wear?.res} msg=${wear?.msg ?? ''}  skin_id=${heroByBase(HERO_BASE)?.skin_id}  fc ${fcBefore} → ${fcAfter}`);
check('穿戴成功', Number(wear?.res) === 1, `msg=${wear?.msg ?? ''}`);
check('★ `R20000.skin_id` = 1', Number(heroByBase(HERO_BASE)?.skin_id) === 1);
check('★ 推了 `R20047`（当前穿戴 + 拥有列表）', hits.get(20047) !== undefined);
/** 皮肤 attr = {51:200, 53:200, 79:200}（万分比）⇒ 生命+2%、攻击+2% ⇒ fc 必涨 */
check('★★ 皮肤属性进了 fc（fc 变大）', fcAfter > fcBefore, `${fcBefore} → ${fcAfter}`);

/* ---------------- ④ 没拥有的皮肤 / 默认外观 ---------------- */
console.log('\n=== ④ 边界 ===');
const noOwn = await ask(20046, { hero_base_id: HERO_BASE, skin_id: 2 });
check('没拥有的皮肤被拒', Number(noOwn?.res) === 0, `msg=${noOwn?.msg ?? ''}`);
const def = await ask(20046, { hero_base_id: HERO_BASE, skin_id: 0 });
await ask(20000);
check('★ 换回默认外观（skin_id=0）允许', Number(def?.res) === 1, `msg=${def?.msg ?? ''}`);
check('`R20000.skin_id` 回到 0', Number(heroByBase(HERO_BASE)?.skin_id) === 0);
const bad = await ask(20046, { hero_base_id: 999999, skin_id: 0 });
check('不存在的武将被拒', Number(bad?.res) === 0, `msg=${bad?.msg ?? ''}`);

/* ---------------- ⑤ 限时款（7 天）与"永久不降级" ---------------- */
console.log('\n=== ⑤ 限时款（7 天）与"永久不降级" ===');
/** ⓐ 先用**已经拥有永久款**的华雄试 7 天款 ⇒ 应当**保持永久（expire = 0）** */
send(10110, { cmd: '获得物品 23000011 1' });
await wait(300);
await ask(17000, { storagetype: 1 });
const timeItem = bagItem(23000011);
send(17008, { id: Number(timeItem?.id ?? 0), quantity: 1 });
await wait(400);
const l2 = await ask(20045, { hero_base_id: HERO_BASE });
const row1 = ((l2?.active_skin_list ?? []) as any[]).find((s) => Number(s.skin_id) === 1);
console.log(`   华雄（已有永久）再用 7 天款 → expire=${row1?.expire}`);
check('★ 已有永久款时**不降级**（expire 仍为 0）', Number(row1?.expire ?? -1) === 0, `expire=${row1?.expire}`);

/** ⓑ 换一张卡（`305050`）试纯 7 天款 `23000021` ⇒ 绝对到期时间戳 */
const HERO_BASE2 = 305050;
send(10110, { cmd: `发武将 ${HERO_BASE2} 6 200` });
await wait(400);
send(10110, { cmd: '获得物品 23000021 1' });
await wait(300);
await ask(17000, { storagetype: 1 });
const timeItem2 = bagItem(23000021);
send(17008, { id: Number(timeItem2?.id ?? 0), quantity: 1 });
await wait(400);
const l3 = await ask(20045, { hero_base_id: HERO_BASE2 });
const row3 = ((l3?.active_skin_list ?? []) as any[]).find((s) => Number(s.skin_id) === 1);
const nowSec = Math.floor(Date.now() / 1000);
console.log(`   305050（只买 7 天款）→ expire=${row3?.expire}（now=${nowSec}，差=${Number(row3?.expire ?? 0) - nowSec}s）`);
check('★ 限时款写成**绝对到期时间戳**（约 7 天后）', Number(row3?.expire ?? 0) - nowSec > 604000, `expire=${row3?.expire}`);

/** ⓒ 再补永久款 ⇒ 应当**升级成永久（0）** */
send(10110, { cmd: '获得物品 23000020 1' });
await wait(300);
await ask(17000, { storagetype: 1 });
const permItem = bagItem(23000020);
send(17008, { id: Number(permItem?.id ?? 0), quantity: 1 });
await wait(400);
const l4 = await ask(20045, { hero_base_id: HERO_BASE2 });
const row4 = ((l4?.active_skin_list ?? []) as any[]).find((s) => Number(s.skin_id) === 1);
console.log(`   305050 补永久款后 → expire=${row4?.expire}`);
check('★ 限时 + 永久 ⇒ 升级为永久（0）', Number(row4?.expire ?? -1) === 0, `expire=${row4?.expire}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
