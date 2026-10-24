/**
 * ★★ **英魂（`20090` 激活 / `20091` 升级）** 真机回归测试（2026-10-05 新增）。
 *
 *   node server/tools/braveSoulTest.ts ws://127.0.0.1:9001
 *
 * ## 这套系统的口径
 *
 * - **激活** `S20090 {hero_id}`：吃 `hero_brave_soul_data#soul_data[base].loss`
 *   （低阶游魂 `1000600` ×50）→ `brave_soul_status = 1`；
 *   门槛：主角 110 级（`soul_info.unlock_role_lev`）、武将 10 星（`active_star`）、
 *   且 `soul_data[base].is_open === 1`；
 * - **升级** `S20091 {hero_id}`：吃 `soul_str[{career*1000 + brave_soul_lev}].loss`
 *   → `brave_soul_lev + 1`（上限 35，实测 `soul_str` 最大 lev）；
 * - **属性/战力**：`soul_str.attr` 进属性表、`soul_str.power` 进 fc。
 *
 * ⚠️ 这条协议在缺口清单里被标成"魂石"，实为**英魂**。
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
/** 司马懿 105010（`soul_data` 里有英魂，career 1） */
const HERO_BASE = 105010;
function heroByBase(baseId: number): any {
  const list = (last(20000) as { list?: any[] })?.list ?? [];
  return list.find((h) => Number(h.base_id) === baseId);
}
function bagNum(baseId: number): number {
  const items = (last(17000) as { items?: any[] })?.items ?? [];
  return Number(items.find((i) => Number(i.base_id) === Number(baseId))?.quantity ?? 0);
}

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `bsl_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `BS${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
send(10110, { cmd: '一键角色' });
await wait(400);
send(10110, { cmd: `发武将 ${HERO_BASE} 10 200` });
await wait(400);
await ask(20000);
const hero = heroByBase(HERO_BASE);
const hid = Number(hero?.id ?? 0);
console.log(`武将 ${hid}(base=${hero?.base_id}) star=${hero?.star} lev=${hero?.lev} brave_soul=${hero?.brave_soul_status}/${hero?.brave_soul_lev}`);
check('备好 10 星司马懿', hid > 0 && Number(hero?.star) >= 10, `star=${hero?.star}`);
check('★ `R20000` 初始的英魂字段是 0（未激活）', Number(hero?.brave_soul_status) === 0 && Number(hero?.brave_soul_lev) === 0);

/* ---------------- ① 没材料时激活要被拒 ---------------- */
console.log('\n=== ① 没有游魂时激活被拒 ===');
send(20090, { hero_id: hid });
await wait(600);
const noMat = last(20090);
await ask(20000);
check('★ 缺低阶游魂 ⇒ 拒绝并提示', Number(noMat?.res) === 0, `res=${noMat?.res} msg=${noMat?.msg ?? ''}`);
check('拒绝后 `brave_soul_status` 仍是 0', Number(heroByBase(HERO_BASE)?.brave_soul_status) === 0);

/* ---------------- ② 激活 ---------------- */
console.log('\n=== ② `S20090` 激活（低阶游魂 1000600 ×50）===');
send(10110, { cmd: '发材料 1000600 500' });
await wait(400);
await ask(17000, { storagetype: 1 });
const soulBefore = bagNum(1000600);
const fcBefore = Number(heroByBase(HERO_BASE)?.fc ?? 0);
send(20090, { hero_id: hid });
await wait(600);
const act = last(20090);
await wait(400);
await ask(20000);
await ask(17000, { storagetype: 1 });
const soulAfter = bagNum(1000600);
const fcAfter = Number(heroByBase(HERO_BASE)?.fc ?? 0);
console.log(`   激活 res=${act?.res} status=${act?.brave_soul_status}  游魂 ${soulBefore} → ${soulAfter}  fc ${fcBefore} → ${fcAfter}`);
check('激活成功', Number(act?.res) === 1, `msg=${act?.msg ?? ''}`);
check('★ 回包 `brave_soul_status = 1`', Number(act?.brave_soul_status) === 1);
check('★★ `R20000.brave_soul_status` 变成 1（原来恒 0）', Number(heroByBase(HERO_BASE)?.brave_soul_status) === 1);
check('★ 扣了 50 个低阶游魂', soulBefore - soulAfter === 50, `Δ=${soulBefore - soulAfter}`);
/**
 * ⚠️ 激活那一级（`soul_str[1000]`）的 `attr` 是 `{27,28,51,53,77}`、`power = 0`。
 * `fc` 的权重表只认 **13/29/30/11**（见 `fighting.ts` 文件头），所以这些属性**不进 fc** ——
 * 这是**客户端公式如此**，不是 bug。fc 的涨幅只来自 `soul_str.power`（高等级才有）。
 * 所以这里断言的是"**属性进表了**"（`R20000.attr_list`），不是 fc 变大。
 */
const attrList = ((heroByBase(HERO_BASE)?.attr_list ?? []) as { key: number; value: number }[]) ?? [];
const attrSum = attrList.reduce((a, x) => a + Number(x.value ?? 0), 0);
console.log(`   attr_list 共 ${attrList.length} 项，值和=${attrSum}`);
check('★ 属性进了 `attr_list`（英魂 `soul_str[1000].attr`）', attrList.length > 0);
/** 重复激活：同样用"发+等+读"的写法（`ask()` 的"等新包"在连续两次同协议时会读错那一次） */
send(20090, { hero_id: hid });
await wait(600);
check('重复激活被拒', Number(last(20090)?.res) === 0, `msg=${last(20090)?.msg ?? ''}`);

/* ---------------- ③ 升级 ---------------- */
console.log('\n=== ③ `S20091` 升级 ===');
send(10110, { cmd: '发材料 1000600 5000' });
await wait(400);
await ask(17000, { storagetype: 1 });
const before1 = bagNum(1000600);
const up1 = await ask(20091, { hero_id: hid });
await wait(500);
await ask(20000);
await ask(17000, { storagetype: 1 });
const after1 = bagNum(1000600);
const fcLv1 = Number(heroByBase(HERO_BASE)?.fc ?? 0);
console.log(`   升级 res=${up1?.res} lev=${up1?.brave_soul_lev}  游魂 ${before1} → ${after1}（Δ=${before1 - after1}）  fc=${fcLv1}`);
check('升级成功', Number(up1?.res) === 1, `msg=${up1?.msg ?? ''}`);
check('★ 回包 `brave_soul_lev = 1`', Number(up1?.brave_soul_lev) === 1);
check('★★ `R20000.brave_soul_lev` 变成 1（原来恒 0）', Number(heroByBase(HERO_BASE)?.brave_soul_lev) === 1);
/** `soul_str[1000].loss = 1000600 ×60`（lev0 那一行） */
check('★ 扣 60 个低阶游魂（`soul_str[1000].loss`）', before1 - after1 === 60, `Δ=${before1 - after1}`);

/* ---------------- ④ 连升到上限 ---------------- */
console.log('\n=== ④ 连续升级到上限（`soul_str` 最大 lev = 35）===');
/**
 * ⚠️ 升级材料**分档**（`soul_str[..].loss`）：
 *   0~9 级 → `1000600` 低阶游魂；10~19 → `1000610` 中阶；20 级以上 → `1000620` 高阶。
 * 另外有几级（`lev=9`/`lev=34`）的 `loss` 是**空串**，改用 `loss_hero_num`
 * （吃同名武将个数）—— 这两级我们**不消耗**同名武将（见 `braveSoul.ts` 的说明：会误删玩家主力）。
 */
for (const mat of [1000600, 1000610, 1000620]) {
  send(10110, { cmd: `发材料 ${mat} 200000` });
  await wait(250);
}
await wait(400);
let lastRes = 0;
let lv = Number(heroByBase(HERO_BASE)?.brave_soul_lev ?? 0);
for (let i = 0; i < 45; i++) {
  const r = await ask(20091, { hero_id: hid });
  lastRes = Number(r?.res);
  lv = Number(r?.brave_soul_lev ?? lv);
  if (lastRes !== 1) break;
}
await wait(400);
await ask(20000);
const finalLv = Number(heroByBase(HERO_BASE)?.brave_soul_lev ?? 0);
const finalFc = Number(heroByBase(HERO_BASE)?.fc ?? 0);
console.log(`   连升结果：最后 res=${lastRes} 等级=${finalLv} fc ${fcBefore} → ${finalFc}`);
check('★ 能升到 35 级上限', finalLv === 35, `lev=${finalLv}`);
send(20091, { hero_id: hid });
await wait(600);
check('★ 到顶后再升被拒（`英魂已满级`）', Number(last(20091)?.res) === 0, `msg=${last(20091)?.msg ?? ''}`);
/** 满级 `soul_str[1035].power = 5000` ⇒ fc 应当比"未激活"时高 5000 */
check('★★ 固定战力 `soul_str.power` 进了 fc（+5000）', finalFc - fcBefore === 5000, `Δ=${finalFc - fcBefore}`);

/* ---------------- ⑤ 不该有英魂的武将 ---------------- */
console.log('\n=== ⑤ 没有英魂的武将被拒 ===');
send(10110, { cmd: '发武将 101010 10 200' });
await wait(400);
await ask(20000);
const plain = heroByBase(101010);
send(20090, { hero_id: Number(plain?.id ?? 0) });
await wait(600);
const plainAct = last(20090);
check('★ 配置里 `is_open != 1` 的武将不能激活', Number(plainAct?.res) === 0, `msg=${plainAct?.msg ?? ''}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
