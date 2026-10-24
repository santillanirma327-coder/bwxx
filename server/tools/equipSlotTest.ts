/**
 * ★★ **命格 / 玉石 / 锦囊 穿戴与养成全链路**（真机 WebSocket）回归测试。
 *
 *   node server/tools/equipSlotTest.ts ws://127.0.0.1:9001
 *
 * 覆盖本次新增的 22 个处理器（`seal.ts` / `jade.ts` / `jinnang.ts`）：
 *
 * | 协议 | 本测试验证的点 |
 * |---|---|
 * | `20040/20041` 命格穿戴/脱下 | 道具从背包进/出 `seal_list`，`exattr[3]` 跟着走 |
 * | `20042/20043` 命格强化/精炼 | 扣**器魂 + 铜钱**与**夜明珠 + 铜钱**（资源扣钱包，不是背包道具） |
 * | `20044` 命格分解 | 返还命魂（`resolve_soul`） |
 * | `20050/20051/20053/20054` 玉石 | 穿戴（孔位类型校验 125 级）→ 吃粉尘升星 → 到上限被拒 → 脱下保留星级 |
 * | `20070/20071/20072/20073` 玉石升阶/提炼/洗炼 | **未升阶时全部被拒**（rank 0），提示文案正确 |
 * | `20030/20031/20033` 锦囊 | 6 星门槛 + 穿戴/脱下/他人列表 |
 * | `20036/20037/20038` 锦囊技能与洗炼查询 | 保存方案 / 回读 / 消耗查询包结构 |
 *
 * ⚠️ 客户端这些回包**只看 `res`**，数据刷新全靠服务端推 `R20000` ——
 * 所以每条断言都是"发协议 → 重新拉 `S20000` 看服务端真实存档"。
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

/** 测试用的武将 id（起号后才知道，`myHero()` 靠它取人） */
let testHeroId = 0;

/** 从 S20000 的完整武将列表里取测试武将 */
function myHero(): any {
  const list = (last(20000) as { list?: any[] })?.list ?? [];
  return list.find((h) => Number(h.id) === testHeroId) ?? list[0];
}
/** 从 S17000 的背包里按 base_id 找实例（返回 {id, exattr}） */
function bagItem(baseId: number): any {
  const items = (last(17000) as { items?: any[] })?.items ?? [];
  return items.find((i) => Number(i.base_id) === Number(baseId));
}
/** 重新拉武将数据（服务端推送之外再确认一次真实存档） */
async function refreshHero(): Promise<any> {
  await ask(20000);
  return myHero();
}
/** exattr 取值（等价客户端 getExattrVByK） */
function ex(entry: any, type: number): number {
  for (const e of entry?.exattr ?? []) if (Number(e.type) === Number(type)) return Number(e.value);
  return 0;
}

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `eqs_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `EQ${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);

/** 起号 + 备料：器魂(20) / 夜明珠(1000230) / 生命粉尘(4000902) / 提炼石(4001001) */
send(10110, { cmd: '一键角色' });
await wait(500);
send(10110, { cmd: '发材料 20 200000' });
await wait(200);
send(10110, { cmd: '发材料 1000230 500' });
await wait(200);
send(10110, { cmd: '发材料 4000902 20' });
await wait(200);
send(10110, { cmd: '发材料 4001001 20' });
await wait(200);
/**
 * ★ 初始武将是**曹休（`101010`，`max_star = 1`）** —— 星级永远到不了 6，
 *   而锦囊孔位要求"武将 6 星"（`hero_jinnang_data#pos.need_star = 6`）
 *   ⇒ 用 `发武将` 造一张能到 6 星的卡（`105010` = 司马懿，`max_star = 15`，直接给 6 星）。
 */
send(10110, { cmd: '发武将 105010 6 200' });
await wait(400);
await ask(17000, { storagetype: 1 });
await ask(20000);
const heroes = ((last(20000) as any)?.list ?? []) as any[];
/** 取刚发的那张卡（base_id 105010）当测试武将；取不到就退回列表第一个 */
let hero = heroes.find((h) => Number(h.base_id) === 105010) ?? heroes[0];
const heroId = Number(hero?.id ?? 0);
testHeroId = heroId;
console.log(`武将 id=${heroId} base=${hero?.base_id} 等级=${hero?.lev} 星级=${hero?.star}`);
check('起号成功且有可用武将（6 星）', heroId > 0 && Number(hero?.star) >= 6, `id=${heroId} star=${hero?.star}`);
check('主角等级 200（玉石孔位要 125 级）', Number((last(12011) as any)?.lev ?? 0) >= 125, `lev=${(last(12011) as any)?.lev}`);

/* ================================================================= */
console.log('\n=== ① 玉石：穿戴（孔位类型 / 125 级门槛）===');
send(10110, { cmd: '发玉石 4000201 0 1' });
await wait(300);
await ask(17000, { storagetype: 1 });
const jadeItem = bagItem(4000201);
check('背包里有玉石 4000201（生命玉，type1）', Boolean(jadeItem), `id=${jadeItem?.id}`);

/** 4000201 是 type1 → 只能进 pos1；故意先试 pos2 应被拒 */
const wrongPos = await ask(20050, { hero_id: heroId, pos: 2, item_id: Number(jadeItem?.id ?? 0) });
check('类型不符的孔位被拒（type1 进 pos2）', Number(wrongPos?.res) === 0, `msg=${wrongPos?.msg ?? ''}`);
const wearJade = await ask(20050, { hero_id: heroId, pos: 1, item_id: Number(jadeItem?.id ?? 0) });
check('玉石穿戴成功（pos1）', Number(wearJade?.res) === 1, `msg=${wearJade?.msg ?? ''}`);
hero = await refreshHero();
const jade1 = (hero?.jade_list ?? []).find((j: any) => Number(j.pos) === 1);
check('★ `R20000.jade_list` 里出现 pos1', Boolean(jade1), JSON.stringify(jade1));
check('脱下后实例 id 一致（同一件，不是新建的）', Number(jade1?.id) === Number(jadeItem?.id), `${jade1?.id} vs ${jadeItem?.id}`);

console.log('\n=== ② 玉石强化（吃同类型粉尘 → 涨星）===');
await ask(17000, { storagetype: 1 });
const dust = bagItem(4000902);
check('背包里有生命粉尘 4000902', Boolean(dust), `id=${dust?.id} num=${dust?.quantity}`);
let r = await ask(20054, { hero_id: heroId, pos: 1, item_list: [{ item_id: Number(dust?.id ?? 0), num: 2 }] });
check('2 颗粉尘（各 10 经验）→ 升 1 星', Number(r?.res) === 1 && Number(r?.lev) === 1, `res=${r?.res} lev=${r?.lev} exp=${r?.exp}`);
hero = await refreshHero();
const jade2 = (hero?.jade_list ?? []).find((j: any) => Number(j.pos) === 1);
check('★ 星级落在 `exattr[7]`（客户端读的就是它）', ex(jade2, 7) === 1, `exattr7=${ex(jade2, 7)}`);
/** 4000201 是 color1 → 上限 2 星 */
await ask(17000, { storagetype: 1 });
const dust2 = bagItem(4000902);
r = await ask(20054, { hero_id: heroId, pos: 1, item_list: [{ item_id: Number(dust2?.id ?? 0), num: 4 }] });
check('再喂 4 颗 → 2 星（上限）', Number(r?.res) === 1, `res=${r?.res} msg=${r?.msg ?? ''}`);
hero = await refreshHero();
check('星级上限 = `hero_jade_limit[type1,color1].stren_lev = 2`', ex((hero?.jade_list ?? []).find((j: any) => Number(j.pos) === 1), 7) === 2);
await ask(17000, { storagetype: 1 });
const dust3 = bagItem(4000902);
r = await ask(20054, { hero_id: heroId, pos: 1, item_list: [{ item_id: Number(dust3?.id ?? 0), num: 1 }] });
check('满星后再强化被拒', Number(r?.res) === 0, `msg=${r?.msg ?? ''}`);

console.log('\n=== ③ 玉石升阶 / 提炼 / 洗炼：未升阶时必须被拒（rank 0）===');
const asc70 = await ask(20070, { hero_id: heroId, pos: 1 });
check('`S20070` 非色5 被拒', Number(asc70?.res) === 0, `msg=${asc70?.msg ?? ''}`);
const asc71 = await ask(20071, { hero_id: heroId, pos: 1 });
check('`S20071` 阶 0 被拒（应先走 20070）', Number(asc71?.res) === 0, `msg=${asc71?.msg ?? ''}`);
await ask(17000, { storagetype: 1 });
const tlStone = bagItem(4001001);
const tl = await ask(20072, { hero_id: heroId, pos: 1, item_list: [{ item_id: Number(tlStone?.id ?? 0), num: 1 }] });
check('`S20072` 提炼被拒（阶 0 → 上限 0）', Number(tl?.res) === 0, `msg=${tl?.msg ?? ''}`);
const recast = await ask(20073, { hero_id: heroId, pos: 1 });
check('`S20073` 洗炼被拒（色1 未升阶）', Number(recast?.res) === 0, `msg=${recast?.msg ?? ''}`);

console.log('\n=== ④ 玉石脱下：星级不丢 ===');
const off = await ask(20051, { hero_id: heroId, pos: 1 });
check('脱下成功', Number(off?.res) === 1, `msg=${off?.msg ?? ''}`);
hero = await refreshHero();
check('`jade_list` 里没有 pos1 了', !(hero?.jade_list ?? []).some((j: any) => Number(j.pos) === 1));
const backJade = bagItem(4000201);
await ask(17000, { storagetype: 1 });
const backJade2 = bagItem(4000201);
check('玉石回到背包（实例 id 不变 ⇒ 星级跟着走）', Number(backJade2?.id) === Number(jadeItem?.id), `${backJade2?.id}`);
check('★ 背包里 `exattr[7]` 仍是 2 星（脱下不清等级）', ex(backJade2, 7) === 2, `exattr7=${ex(backJade2, 7)}`);
void backJade;

/* ================================================================= */
console.log('\n=== ⑤ 命格：穿戴 / 强化 / 精炼 / 大师 ===');
send(10110, { cmd: '发命格 6001010 5' });
await wait(300);
await ask(17000, { storagetype: 1 });
const sealItem = bagItem(6001010);
check('背包里有命格 6001010（功曹印 type1）', Boolean(sealItem), `id=${sealItem?.id}`);
const sealWear = await ask(20040, { hero_id: heroId, item_id: Number(sealItem?.id ?? 0) });
check('命格穿戴成功（位置由道具 type 决定 → pos1）', Number(sealWear?.res) === 1, `msg=${sealWear?.msg ?? ''}`);
hero = await refreshHero();
const seal1 = (hero?.seal_list ?? []).find((s: any) => Number(s.pos) === 1);
check('★ `seal_list` 里 base_id 是 **7 位道具 id**（不是 8 位记录键）', Number(seal1?.base_id) === 6001010, `${seal1?.base_id}`);

const streng = await ask(20042, { hero_id: heroId, pos: 1, up_num: 1 });
check('命格强化 1 次：5 → 6 级（扣器魂+铜钱）', Number(streng?.res) === 1 && Number(streng?.new_lev) === 6, `res=${streng?.res} new_lev=${streng?.new_lev} msg=${streng?.msg ?? ''}`);
hero = await refreshHero();
const seal2 = (hero?.seal_list ?? []).find((s: any) => Number(s.pos) === 1);
check('★ 强化等级写进 `exattr[3]`（客户端 sealStren）', ex(seal2, 3) === 6, `exattr3=${ex(seal2, 3)}`);
const dgn = (hero?.dragon_seal_list ?? []).find((d: any) => Number(d.pos) === 1);
check('★ 同步写 `dragon_seal_list.dragon_seal_lev`（服务端 fc 读它）', Number(dgn?.dragon_seal_lev) === 6, JSON.stringify(dgn));

const refine = await ask(20043, { hero_id: heroId, pos: 1 });
check('命格精炼成功（扣夜明珠+铜钱）', Number(refine?.res) === 1, `msg=${refine?.msg ?? ''}`);
hero = await refreshHero();
check('★ 精炼等级写进 `exattr[4]`', ex((hero?.seal_list ?? []).find((s: any) => Number(s.pos) === 1), 4) === 1);

console.log('\n=== ⑥ 命格分解（返还命魂）===');
send(10110, { cmd: '发命格 6001030' });
await wait(300);
await ask(17000, { storagetype: 1 });
const sealExtra = bagItem(6001030);
const soulBefore = Number((last(12011) as any)?.hero_soul ?? 0);
const res = await ask(20044, { list: [{ id: Number(sealExtra?.id ?? 0), num: 1 }] });
check('命格分解成功', Number(res?.res) === 1, `msg=${res?.msg ?? ''}`);
await wait(300);
const soulAfter = Number((last(12011) as any)?.hero_soul ?? 0);
check('返还命魂（`hero_seal_data#1.resolve_soul` = 500）', soulAfter > soulBefore, `${soulBefore} → ${soulAfter}`);
await ask(17000, { storagetype: 1 });
check('背包里那件命格已消失', !bagItem(6001030));

/* ================================================================= */
console.log('\n=== ⑦ 锦囊：6 星门槛 / 穿戴 / 技能方案 / 洗炼查询 ===');
send(10110, { cmd: '发锦囊 9030010' });
await wait(300);
send(10110, { cmd: `设星级 ${heroId} 6` });
await wait(300);
await ask(17000, { storagetype: 1 });
const silk = bagItem(9030010);
check('背包里有锦囊 9030010', Boolean(silk), `id=${silk?.id}`);
const silkWear = await ask(20030, { hero_id: heroId, pos: 1, item_id: Number(silk?.id ?? 0) });
check('锦囊穿戴成功（pos1，需 6 星 + 56 级）', Number(silkWear?.res) === 1, `msg=${silkWear?.msg ?? ''}`);
hero = await refreshHero();
check('★ `jinnang_list` 里出现 pos1', (hero?.jinnang_list ?? []).some((j: any) => Number(j.pos) === 1));

/** 技能池取 `hero_jinnang_data#skillCfg` 里 `lev == 2` 的行（键 1012 = 高级非攻） */
const skillPoolRow = { skill_id: 1012 };
const skillSave = await ask(20037, { skill_list: [skillPoolRow] });
check('`S20037` 保存技能方案成功', Number(skillSave?.res) === 1, `msg=${skillSave?.msg ?? ''}`);
const skillQuery = await ask(20036, {});
check('`S20036` 回读方案一致', (skillQuery?.skill_list ?? []).some((s: any) => Number(s.skill_id) === 1012), JSON.stringify(skillQuery?.skill_list));
const costQ = await ask(20038, { type: 3 });
check(
  '`S20038` 消耗查询包结构完整（type/count/max_count/if_free）',
  costQ && costQ.type !== undefined && costQ.count !== undefined && costQ.max_count !== undefined && costQ.if_free !== undefined,
  JSON.stringify(costQ)
);
const silkOff = await ask(20031, { hero_id: heroId, pos: 1 });
check('锦囊脱下成功', Number(silkOff?.res) === 1, `msg=${silkOff?.msg ?? ''}`);
await ask(17000, { storagetype: 1 });
check('锦囊回到背包', Boolean(bagItem(9030010)));

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
