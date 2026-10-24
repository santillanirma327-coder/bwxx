/**
 * ★★★ **布阵 `sign` 语义回归**（`S14010` / `S14012`）—— 用户实测反馈驱动。
 *
 *   node server/tools/formationSignTest.ts ws://127.0.0.1:9001
 *
 * ## 用户原话
 * > 「我上阵或者下阵会又显示，然后呢你这里就什么都没提示，
 * >   而且上阵里应该是保存你就直接帮我打主线了」
 *
 * ## 客户端铁证（`reference/main.beautified.js`）
 *
 * 1. **武将面板的「布阵」按钮不传 `sign`**（85982）：
 *    ```js
 *    clickBuZhenBtnHandler = function () { EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.base) }
 *    ```
 *    ⇒ `m_embattleSgin` 未定义 ⇒ 发出去的 `S14012/S14010` 里 **`sign = 0`**。
 * 2. **按钮文案与收尾动作全靠服务端回显的 `sign`**（`udModelIt` 45526）：
 *    ```js
 *    m == g.base ? (this.embattleSign == EmbattleConst.embattleSecType.hangup       // 1
 *                     ? 「开始挑战」                                                 // ← 我们错误地变成了这个
 *                     : (d = !1, u = !0, c = !0)) : …                               // 否则「保存」
 *    ```
 * 3. **只有 `base + hangup(1)` 才会"保存后直接打主线"**（`executeSaveAction` 10112）：
 *    ```js
 *    t == embattleType.base && e == embattleSecType.hangup && HangupCtrl.gInst().reqChanllgeStage()
 *    ```
 * 4. **「保存成功」提示只在 `sign` 不回落到任何已知玩法时弹**（`sd14010Hdr` 10374 的最后 else）：
 *    ```js
 *    res != 0 ? (m_embattleSgin != hangup && (…… : GlobalCtrl.showErrorMsg("保存成功"))) : showErrorMsg(msg)
 *    ```
 *    ⇒ `sign = 0` 时才会走到那句 `showErrorMsg("保存成功")`。
 *
 * 我们原来 `Number(ctx.data.sign) || hangup` 把 **0 强行改成 1** ⇒ 三个症状同时出现：
 * ① 按钮「开始挑战」（应「保存」）② 点一下直接打主线 ③ 没有「保存成功」提示。
 *
 * ## 本测试断言
 * - `S14012 {sign:0}` **原样回显 0**（这是按钮/提示的开关）
 * - `S14010 {sign:0}` 写进**主阵容**（`S14012 {sign:1}` 能查到）—— 否则"上阵/下阵会又显示"
 * - `S14010 {sign:10}`（群雄仙境独立阵容）**不动主阵容**；军团副本的 sign 是4。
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
      seq.push({ cmd, data: p as Record<string, unknown> });
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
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
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
};
const posKey = (list: unknown): string =>
  ((list ?? []) as { pos: number; id: number }[])
    .map((p) => `${Number(p.pos)}:${Number(p.id)}`)
    .sort()
    .join(',');

const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `fs_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `FS${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
const heroes = (((await ask(20000, {}))?.list ?? []) as { id: number }[]).map((h) => Number(h.id));
console.log(`   武将 ${heroes.length} 个: ${heroes.slice(0, 4).join(',')}`);
/** 新号只有 1 个武将 —— 用招贤令再抽 1 个，否则"上阵/下阵"看不出区别 */
if (heroes.length < 2) {
  send(10110, { cmd: '获得物品 1000120 10' }, 10110);
  await wait(400);
  await ask(30402, { type: 1, times: 1 });
  await wait(300);
  heroes.length = 0;
  heroes.push(...(((await ask(20000, {}))?.list ?? []) as { id: number }[]).map((h) => Number(h.id)));
  console.log(`   抽卡后武将 ${heroes.length} 个: ${heroes.slice(0, 4).join(',')}`);
}
check('至少 2 个武将（能看出上/下阵区别）', heroes.length >= 2, `${heroes.length} 个`);

/* ================= ① sign=0 必须原样回显 ================= */
console.log('\n=== ① `S14012 {sign:0}` 原样回显 0（决定按钮「保存」+「保存成功」提示）===');
const q0 = await ask(14012, { type: 1, sign: 0 });
check('★ 回包 `sign = 0`（**不能被改成 1**）', Number(q0?.sign) === 0, `sign=${q0?.sign}`);
check('回包 `type = 1`', Number(q0?.type) === 1, `type=${q0?.type}`);
check('回包带 `pos_list`', Array.isArray(q0?.pos_list), `${(q0?.pos_list ?? []).length} 个`);
const q1 = await ask(14012, { type: 1, sign: 1 });
check('`sign:1` 也原样回 1', Number(q1?.sign) === 1, `sign=${q1?.sign}`);

/* ================= ② sign=0 保存 = 改主阵容 ================= */
console.log('\n=== ② `S14010 {sign:0}` 保存必须写进**主阵容**（否则"上阵/下阵会又显示"）===');
const only2 = [heroes[0], heroes[1]];
const s0 = await ask(14010, { type: 1, sign: 0, list: only2.map((id, i) => ({ pos: i + 1, id })) });
check('保存受理 res=1', Number(s0?.res) === 1, `msg=${s0?.msg ?? ''}`);
check('★ 回包 sign = 0（客户端据此弹「保存成功」）', Number(s0?.sign) === 0, `sign=${s0?.sign}`);
const main1 = await ask(14012, { type: 1, sign: 1 });
check(
  '★★★ 主阵容（`sign:1` 查询）== 刚才用 `sign:0` 保存的那两个',
  posKey(main1?.pos_list) === posKey(only2.map((id, i) => ({ pos: i + 1, id }))),
  `主阵容=${posKey(main1?.pos_list)}  期望=${posKey(only2.map((id, i) => ({ pos: i + 1, id })))}`
);
const main0 = await ask(14012, { type: 1, sign: 0 });
check('★ `sign:0` 查到的也是同一套（两个 sign 共享主阵容）', posKey(main0?.pos_list) === posKey(main1?.pos_list), `${posKey(main0?.pos_list)}`);

/* ================= ③ 玩法阵容（sign=10）不能动主阵容 ================= */
console.log('\n=== ③ `S14010 {sign:10}`（群雄仙境）**不动**主阵容 ===');
const s10 = await ask(14010, { type: 1, sign: 10, list: [{ pos: 1, id: heroes[0] }] });
check('保存受理 res=1 且 sign 回 10', Number(s10?.res) === 1 && Number(s10?.sign) === 10, `sign=${s10?.sign}`);
const main2 = await ask(14012, { type: 1, sign: 1 });
check(
  '★★ 主阵容没被副本阵容覆盖（还是那两个）',
  posKey(main2?.pos_list) === posKey(only2.map((id, i) => ({ pos: i + 1, id }))),
  `主阵容=${posKey(main2?.pos_list)}`
);
const q10 = await ask(14012, { type: 1, sign: 10 });
check('`sign:10` 查到的是副本那套（1 个）', (q10?.pos_list ?? []).length === 1, `${(q10?.pos_list ?? []).length} 个`);

/* ================= ④ 下阵：只剩 1 个也写主阵容 ================= */
console.log('\n=== ④ 下阵（`sign:0` 只留 1 个）也要生效 ===');
await ask(14010, { type: 1, sign: 0, list: [{ pos: 1, id: heroes[0] }] });
const main3 = await ask(14012, { type: 1, sign: 1 });
check('★★ 下阵后主阵容只剩 1 个（不会"又显示"回两个）', (main3?.pos_list ?? []).length === 1, `${(main3?.pos_list ?? []).length} 个`);

console.log('\n=== ⑤ 过关斩将备战与实际战报阵容一致 ===');
// 用户要求自动同步主阵容：在武将页换到第六位，过关斩将必须立即同步。
const towerList = [{ pos: 6, id: heroes[1] }];
const beforeHeroSync = hits.get(20000) ?? 0;
await ask(14010, { type: 1, sign: 0, list: towerList });
await wait(100);
check('保存主阵容主动推送武将上阵标记', (hits.get(20000) ?? 0) > beforeHeroSync);
const syncedHeroes = last(20000)?.list ?? [];
const inMain = (id: number) => (syncedHeroes.find((h: any) => Number(h.id) === id)?.field_list ?? []).some((f: any) => Number(f.type) === 1);
check('新上阵/已下阵的武将标记同时更新', inMain(heroes[1]) && !inMain(heroes[0]));
const towerPreview = await ask(14012, { type: 9, sign: 3 });
check('备战显示保存的过关斩将队伍', posKey(towerPreview?.pos_list) === posKey(towerList));
send(10110, { cmd: '一键角色' });
await wait(500);
const beforeBattle = hits.get(14002) ?? 0;
await ask(11001, { dungeon_id: 1010001 });
for (let i = 0; i < 60 && (hits.get(14002) ?? 0) === beforeBattle; i++) await wait(50);
const freshBattle = (hits.get(14002) ?? 0) > beforeBattle;
const record = freshBattle ? last(14002) : undefined;
check('挑战产生新的实际战报', freshBattle);
check('实际战报的武将与站位等于备战页', freshBattle && posKey(record?.role_list?.[0]?.hero_list) === posKey(towerList), posKey(record?.role_list?.[0]?.hero_list));
const mainAfter = await ask(14012, { type: 1, sign: 0 });
check('副本结束仍保持更新后的主阵容', posKey(mainAfter?.pos_list) === posKey(towerList));
const editedTower = [{ pos: 4, id: heroes[0] }];
await ask(14010, { type: 9, sign: 3, list: editedTower });
const editedMain = await ask(14012, { type: 1, sign: 0 });
check('备战中调位保存也同步回主阵容', posKey(editedMain?.pos_list) === posKey(editedTower));

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail === 0 ? 0 : 1);
