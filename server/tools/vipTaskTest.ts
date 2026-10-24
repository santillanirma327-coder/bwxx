/**
 * VIP 升级任务回归测试（`S12401` / `S12403`）。
 *
 * 用户反馈（截图）：上面是大将军(V13)，下面却是屯长(VIP0)的 4 个任务、
 * **进度全 0 且全带"可领取"标记** —— 因为服务端把 progress/status 写死：
 *
 * ```ts
 * progress: save.task_taken.includes(tid) ? target : 0,   // ← 没领过永远 0
 * status:   save.task_taken.includes(tid) ? 1 : 0,        // ← 永远 0 → 显示可领取
 * ```
 *
 * 现在改为按 `trigger_type` 真实统计（照 `achieve.ts` 的成熟模式）。
 *
 * 用法: node server/tools/vipTaskTest.ts [ws://127.0.0.1:9001]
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
const vip = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/vip_data.json'), 'utf8')) as Record<string, unknown>;
const lvRows = Object.values(vip['1'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];
const taskRows = Object.values(vip['3'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];

console.log('=== 各 VIP 等级的 4 个任务（trigger_type / target）===');
for (const r of lvRows.filter((x) => Number(x.lev) <= 2).sort((a, b) => Number(a.lev) - Number(b.lev))) {
  const ids = String(r.task_list).split(',').map(Number);
  const desc = ids.map((id) => {
    const t = taskRows.find((x) => Number(x.task_id) === id);
    return `${t?.name}(t${t?.trigger_type}→${t?.value})`;
  });
  console.log(`  VIP${r.lev}: ${desc.join('  ')}`);
}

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
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) { pass++; console.log(`  ✅ ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${d ? '  ' + d : ''}`); }
};
type Task = { task_id: number; progress: number; status: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `vip_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `V${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}（1 级，零进度）`);

/** 当前 VIP 等级对应的任务（服务端按 vip_lv 取 task_list） */
const tasksOfLv = (lv: number): number[] => {
  const r = lvRows.find((x) => Number(x.lev) === lv);
  return String(r?.task_list ?? '').split(',').map(Number).filter((x) => x > 0);
};
const targetOf = (tid: number): number => Number(taskRows.find((x) => Number(x.task_id) === tid)?.value ?? 0);

console.log('\n=== ① 新号拉 VIP 面板（S12401）===');
const v0 = await ask(12401, {});
const t0 = (v0?.task_list ?? []) as Task[];
console.log(`   vip_lv=${v0?.vip_lv}  任务 ${t0.length} 个`);
for (const t of t0) {
  const nm = taskRows.find((x) => Number(x.task_id) === Number(t.task_id))?.name;
  console.log(`      task=${t.task_id} ${nm}  进度 ${t.progress}/${targetOf(Number(t.task_id))}  status=${t.status}`);
}
check('★ 任务数 = 当前 VIP 等级的 task_list 数量', t0.length === tasksOfLv(Number(v0?.vip_lv)).length, `${t0.length}`);
check('新号 vip_lv=0（屯长）', Number(v0?.vip_lv) === 0, `vip_lv=${v0?.vip_lv}`);

console.log('\n=== ② ★ 关键：1 级新号，所有任务进度都应是 0，且 status 都应是 0（不可领）===');
const lvTask = t0.find((t) => Number(t.task_id) === 14);   // 角色等级达到5级
console.log(`   「角色等级达到5级」进度=${lvTask?.progress}/5 status=${lvTask?.status}`);
check('★ 等级类任务进度=角色等级(1)，不是 0', Number(lvTask?.progress) === 1, `progress=${lvTask?.progress}`);
check('★ status=0（进度不够，不能领）—— 修前是错的 0 也会显示可领', Number(lvTask?.status) === 0, `status=${lvTask?.status}`);
check('★ 所有任务都不是"可领取"(1) —— 新号什么都没做', t0.every((t) => Number(t.status) !== 1), t0.map((t) => t.status).join(','));

console.log('\n=== ③ 进度没到就领 → 必须被拒（修前会直接发奖）===');
const take0 = await ask(12403, { task_id: 14 });
console.log(`   R12403 res=${take0?.res} msg=${take0?.msg ?? ''}`);
check('★ 未达标不能领', Number(take0?.res) === 0, `msg=${take0?.msg ?? ''}]`);
check('提示里带进度', String(take0?.msg ?? '').includes('/'), `msg=${take0?.msg ?? ''}`);

console.log('\n=== ④ 做任务：设等级 6（超过"达到5级"）→ 进度应涨、变成可领取 ===');
send(10110, { cmd: '设等级 6' }); await wait(900);
const v1 = await ask(12401, {});
const t1 = ((v1?.task_list ?? []) as Task[]).find((t) => Number(t.task_id) === 14);
console.log(`   「达到5级」进度=${t1?.progress}/5 status=${t1?.status}`);
check('★ 进度跟随角色等级', Number(t1?.progress) >= 5, `progress=${t1?.progress}`);
check('★ status=1（可领取，等玩家自己点）', Number(t1?.status) === 1, `status=${t1?.status}`);

console.log('\n=== ⑤ 玩家自己点领取（S12403）→ 应成功，且 status 变 2 ===');
const take1 = await ask(12403, { task_id: 14 });
console.log(`   res=${take1?.res} msg=${take1?.msg ?? ''}`);
check('领取成功', Number(take1?.res) === 1, `msg=${take1?.msg ?? ''}`);
const v2 = await ask(12401, {});
const t2 = ((v2?.task_list ?? []) as Task[]).find((t) => Number(t.task_id) === 14);
check('★ 领完 status=2（已领取）', Number(t2?.status) === 2, `status=${t2?.status}`);
check('进度保留（不清零）', Number(t2?.progress) >= 5, `progress=${t2?.progress}`);

console.log('\n=== ⑥ 再领一次 → 应被拒 ===');
const take2 = await ask(12403, { task_id: 14 });
console.log(`   res=${take2?.res} msg=${take2?.msg ?? ''}`);
check('重复领取被拒', Number(take2?.res) === 0 && String(take2?.msg ?? '').includes('已领取'), `msg=${take2?.msg ?? ''}`);

console.log('\n=== ⑦ 把武将练到 20 级 → 「1个武将达到20级」进度应变 1 且可领 ===');
const heroTaskId = 27;   // 1个武将达到20级（trigger_type=122，计数型）
const before7 = ((await ask(12401, {}))?.task_list ?? []) as Task[];
const bt = before7.find((t) => Number(t.task_id) === heroTaskId);
console.log(`   练级前: 进度 ${bt?.progress}/1 status=${bt?.status}`);
check('★ 1 级武将不满足"达到20级"→ 进度 0（计数型语义）', Number(bt?.progress) === 0, `progress=${bt?.progress}`);
check('★ 且 status=0（不可领）', Number(bt?.status) === 0, `status=${bt?.status}`);

/**
 * ★ 升级需要 `hero_exp` + `coin`（`hero_data.lev` 的 `loss`）。
 *
 * ⚠️ 属性 id 是**负数**（见 `services/attrs.ts`）：
 *    `hero_exp = -50`、`coin = -2` —— 我一开始给的是 `13`（那是别的资源），
 *    所以一直报"升级材料不足"。
 */
for (const cmd of ['获得资源 -50 90000000', '获得资源 -2 90000000', '获得非绑元宝 99999']) {
  send(10110, { cmd });
  await wait(600);
}
send(20000, {}); await wait(900);
const heroList = (pushed.filter((x) => x.cmd === 20000).pop()?.data as { list?: { id: number; lev: number }[] } | undefined)?.list ?? [];
console.log(`   当前武将 ${heroList.length} 个: ${heroList.slice(0, 4).map((h) => `id=${h.id} lv=${h.lev}`).join(' ')}`);
if (heroList[0]) {
  /**
   * ⚠️ `S20004` 的字段**只有 `{id}`**（协议表实测），没有 `times` ——
   *    每次调用升 1 级，要反复调。带的额外字段会被忽略。
   */
  let lastMsg = '';
  let calls = 0;
  for (let i = 0; i < 60; i++) {
    const r = await ask(20004, { id: BigInt(heroList[0].id) });
    calls++;
    lastMsg = String(r?.msg ?? 'ok');
    if (Number(r?.res) !== 1) break;
    await wait(60);
  }
  console.log(`   升级调用 ${calls} 次，最后回包: ${lastMsg}`);
  await wait(600);
  const after7 = ((await ask(12401, {}))?.task_list ?? []) as Task[];
  const at = after7.find((t) => Number(t.task_id) === heroTaskId);
  const h2 = (pushed.filter((x) => x.cmd === 20000).pop()?.data as { list?: { id: number; lev: number }[] } | undefined)?.list ?? [];
  const lv = h2.find((h) => h.id === heroList[0].id)?.lev;
  console.log(`   练级后: 武将等级=${lv} 任务进度 ${at?.progress}/1 status=${at?.status}`);
  check('★ 武将到 20 级后进度变 1', Number(at?.progress) === 1, `progress=${at?.progress} lv=${lv}`);
  check('★ status=1（可领取）', Number(at?.status) === 1, `status=${at?.status}`);
  const take = await ask(12403, { task_id: heroTaskId });
  check('可以领取', Number(take?.res) === 1, `msg=${take?.msg ?? ''}`);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
