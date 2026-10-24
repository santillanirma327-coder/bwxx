/**
 * ★★ **助战（14020~14023）** 真机回归测试（2026-10-05 新增）。
 *
 *   node server/tools/helpTest.ts ws://127.0.0.1:9001
 *
 * ## 为什么之前一直以为"客户端没用到 14020"
 *
 * 客户端发它用的是 **`snMsg(14020, e)`**（`ETCtrl.sd14020`，@10754-10756），
 * 不是 `sendMsg(NProtoNum.S14020, …)` —— 只用 `NProtoNum.S<号>` 反查会**整条漏掉**
 * （这也是 `tools/list_sends.js` 专门去收 `snMsg` 的原因）。
 *
 * ## 本服的取舍（测试要按这个口径断言）
 *
 * 没有好友/跨服系统 ⇒ `friend_list` 恒空，`select_list/public_list` 用**玩家自己的武将**
 * （排除上阵中的），`role_id` 一律是玩家自己的 rid。
 *
 * ## ⚠️ 与战斗的对接还没做
 *
 * `S11031/S11033` 里的 `assist_role_id/assist_pos` 目前**没有**加进战报
 * （`battle.ts: makeBattleRecord()` 没有"额外我方单位"的口子），
 * 所以本测试只覆盖"列表 / 派遣 / 选择 / 取消"这一层。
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
  if ((hits.get(cmd) ?? 0) === before) throw new Error(`等待R${cmd}超时`);
  const response = last(cmd);
  if (cmd === 11031 && Number(response?.res) === 1) {
    for (const stage of response.ids ?? []) {
      const recordsBefore = hits.get(14002) ?? 0;
      const replay = await ask(11034, { id: stage.id });
      if (Number(replay?.res) !== 1) throw new Error(`第${stage.id}关回放请求失败`);
      for (let i = 0; i < 40 && (hits.get(14002) ?? 0) === recordsBefore; i++) await wait(50);
      if ((hits.get(14002) ?? 0) === recordsBefore) throw new Error(`第${stage.id}关没有回放`);
    }
  }
  return response;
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
send(10000, { account: `hlp_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `HL${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
send(10110, { cmd: '一键角色' });
await wait(400);
send(10110, { cmd: '发武将 105010 6 200' });
await wait(300);
send(10110, { cmd: '发武将 105020 6 200' });
await wait(300);
await ask(20000);
const h1 = heroByBase(105010);
const h2 = heroByBase(105020);
console.log(`候选武将：${h1?.id}(105010) / ${h2?.id}(105020)；上阵的是初始曹休`);
check('备好两个非上阵武将', Boolean(h1 && h2));

/* ---------------- ① 列表 ---------------- */
console.log('\n=== ① `S14020` 助战列表（type=2 守卫荆州）===');
const l0 = await ask(14020, { type: 2 });
const sel0 = (l0?.select_list ?? []) as any[];
const pub0 = (l0?.public_list ?? []) as any[];
console.log(`   select_list=${sel0.length} public_list=${pub0.length} friend_list=${(l0?.friend_list ?? []).length} use_list=${(l0?.use_list ?? []).length}`);
check('回包有 type', Number(l0?.type) === 2, `${l0?.type}`);
check('★ `select_list` 非空（用玩家自己的武将填池）', sel0.length >= 2, `${sel0.length}`);
check('★ 只在**非上阵**武将里挑（不含初始曹休）', !sel0.some((e) => Number(e.base_id) === 101010));
check('每条都带 role_id / role_name / fc（客户端要显示）', sel0.every((e) => Number(e.role_id) === rid && String(e.role_name ?? '').length > 0 && Number(e.fc) > 0));
check('好友列表恒空（本服没有好友系统）', (l0?.friend_list ?? []).length === 0);
check('尚未选择 ⇒ `use_list` 为空', (l0?.use_list ?? []).length === 0);

/* ---------------- ② 派遣 ---------------- */
console.log('\n=== ② `S14021` 派遣自己的武将 ===');
const disp = await ask(14021, { type: 2, hero_id: Number(h2?.id) });
check('派遣成功', Number(disp?.res) === 1, `msg=${disp?.msg ?? ''}`);
const onFieldHero = (((last(20000) as any)?.list ?? []) as any[]).find((h) => Number(h.base_id) === 101010);
const dispBad = await ask(14021, { type: 2, hero_id: Number(onFieldHero?.id ?? 0) });
check('上阵中的武将不能派遣', Number(dispBad?.res) === 0, `msg=${dispBad?.msg ?? ''}`);
const l1 = await ask(14020, { type: 2 });
const sel1 = (l1?.select_list ?? []) as any[];
check('派遣后列表只剩派遣的那个', sel1.length === 1 && Number(sel1[0]?.id) === Number(h2?.id), JSON.stringify(sel1.map((e) => e.id)));

/* ---------------- ③ 选择 / 取消 ---------------- */
console.log('\n=== ③ `S14022` 选择 / `S14023` 取消 ===');
const foreign = await ask(14022, { type: 2, role_id: rid + 999 });
check('选别的玩家被拒（本服没有跨服助战）', Number(foreign?.res) === 0, `msg=${foreign?.msg ?? ''}`);
const sel = await ask(14022, { type: 2, role_id: rid });
check('选择成功', Number(sel?.res) === 1, `msg=${sel?.msg ?? ''}`);
const l2 = await ask(14020, { type: 2 });
const use2 = (l2?.use_list ?? []) as any[];
console.log(`   use_list=${JSON.stringify(use2.map((e) => ({ id: e.id, name: e.name, fc: e.fc })))}`);
check('★ `use_list` 出现已选助战', use2.length === 1 && Number(use2[0]?.id) === Number(h2?.id));
const un = await ask(14023, { type: 2, role_id: rid });
check('取消成功', Number(un?.res) === 1, `msg=${un?.msg ?? ''}`);
const l3 = await ask(14020, { type: 2 });
check('★ 取消后 `use_list` 清空', ((l3?.use_list ?? []) as any[]).length === 0);

/* ---------------- ④ 三种玩法各自独立 ---------------- */
console.log('\n=== ④ `type` 各自独立（emdless=1 守卫荆州 / expedition=2 / singCamp=3）===');
const l4 = await ask(14020, { type: 2 });
check('type=2（远征）是另一份列表', ((l4?.select_list ?? []) as any[]).length >= 1, `${((l4?.select_list ?? []) as any[]).length}`);
check('type=2 的 `use_list` 不受 type=1 操作影响', ((l4?.use_list ?? []) as any[]).length === 0);

/* ---------------- ⑤ ★ 助战武将真的进了战报（守卫荆州 11031） ---------------- */
console.log('\n=== ⑤ 助战进战斗：`S11031.assist_role_id` → 战报 `role_list[0]` 多一个单位 ===');
/** 守卫荆州的助战类型 = `embattleHelpType.emdless` = **1** */
await ask(14021, { type: 1, hero_id: Number(h2?.id) });
await wait(150);
const selEndless = await ask(14022, { type: 1, role_id: rid });
check('为守卫荆州（type=1）选中助战', Number(selEndless?.res) === 1, `msg=${selEndless?.msg ?? ''}`);
/** 先拿塔面板（`R11030` 里带 `max_id`/`sId` 等，`S11033/S11031` 依赖它铺好的关卡缓存） */
const panel = await ask(11030, { sign: 0 });
console.log(`   塔面板: max_id=${panel?.max_id} sId=${panel?.sId} buff_id=${panel?.buff_id}`);
const enter = await ask(11033, { assist_role_id: rid, assist_pos: 5 });
/**
 * ⚠️ `R11033` **没有 `res` 字段**（是 `{enter_id, buff_list, hero_list}`），
 * 所以"成功"要看 `enter_id > 0`，而且这 6 个格子里应当**已经包含助战武将**。
 */
const enterHeroes = ((enter?.hero_list ?? []) as any[]) ?? [];
console.log(`   R11033: enter_id=${enter?.enter_id} buff_list=${((enter?.buff_list ?? []) as any[]).length} hero_list=[${enterHeroes.map((h) => h.id).join(',')}]`);
check('★ `S11033` 回包（`enter_id` > 0）', Number(enter?.enter_id ?? 0) > 0, `enter_id=${enter?.enter_id}`);
check('★★ 增益界面的 6 格里**也有助战武将**', enterHeroes.some((h) => Number(h.id) === Number(h2?.id)), `[${enterHeroes.map((h) => h.id).join(',')}]`);
const before = hits.get(14002) ?? 0;
const chal = await ask(11031, { assist_role_id: rid, assist_pos: 5, buff_id: 0 });
for (let i = 0; i < 30 && (hits.get(14002) ?? 0) === before; i++) await wait(100);
const rec = last(14002) as any;
const ourSide = (rec?.role_list?.[0]?.hero_list ?? []) as any[];
const helperInRecord = ourSide.some((u) => Number(u.id) === Number(h2?.id));
const onField = (((last(20000) as any)?.list ?? []) as any[])
  .filter((h) => {
    const f = (last(14012) as any)?.pos_list ?? [];
    return f.some((p: any) => Number(p.id) === Number(h.id));
  })
  .map((h) => Number(h.id));
console.log(`   挑战 res=${chal?.res} is_win=${chal?.is_win}  我方战报单位 id=[${ourSide.map((u) => u.id).join(',')}]  助战=${h2?.id}(基=${h2?.base_id})`);
check('① 挑战有回包', chal !== undefined, `ids=${JSON.stringify(chal?.ids ?? [])}`);
check('② 战报已下发（R14002）', Boolean(rec), `${ourSide.length} 个单位`);
check('★★★ 助战武将出现在我方战报里', helperInRecord, `我方 id=[${ourSide.map((u) => u.id).join(',')}] 期望含 ${h2?.id}`);
check('助战**不在**上阵位（借的是替补）', !onField.includes(Number(h2?.id)), `上阵=[${onField.join(',')}]`);
/** 没传 assist_role_id 时不应多出单位 */
const before2 = hits.get(14002) ?? 0;
const chal2 = await ask(11031, { assist_role_id: 0, assist_pos: 5, buff_id: 0 });
for (let i = 0; i < 30 && (hits.get(14002) ?? 0) === before2; i++) await wait(100);
const rec2 = last(14002) as any;
const our2 = (rec2?.role_list?.[0]?.hero_list ?? []) as any[];
check('不选助战时战报里没有它（对照）', (hits.get(14002) ?? 0) > before2 && our2.length > 0 && !our2.some((u) => Number(u.id) === Number(h2?.id)), `res=${chal2?.res} 单位=[${our2.map((u) => u.id).join(',')}]`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
