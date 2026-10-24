/**
 * ★★ VIP 任务**升级**回归测试（`S12401` / `S12403`）。
 *
 * ## 用户实测反馈（截图）
 *
 * 「都完成了上面进度条还是 0，四个完成应该会有提示让你升级到 VIP1 啊，
 *   而且我头上的大将军和 vip 也对不上」
 *
 * ## 两个 bug
 *
 * ① `onVipInfo` 的 `vip_lv` 取 `vipLevelOf(save)`（**按累计充值额**算的充值 VIP）→
 *    充值多的号直接 13 级 → 任务列表变成 13 级的**高阶**任务，
 *    而 `task_taken` 里全是低阶的 → **进度条 0/4、一个都点不了**
 * ② **完全没有"集齐 4 个任务 → 升下一级"的逻辑** → 领完 4 个等级也不动
 *
 * 修法：新增独立的 `save.vip_ach_lev`（任务等级 0~13），
 * 本级 `task_list` 全部领完就 +1（上限 `vip_data#1` 最大 lev）。
 * 充值 VIP（外面那圈官职）仍走 `vip_lev`，两者独立。
 *
 * 用法: node server/tools/vipLevelUpTest.ts [ws://127.0.0.1:9001]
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
type Row = Record<string, unknown>;
const vip = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/vip_data.json'), 'utf8')) as Record<string, unknown>;
const lvRows = (Object.values(vip['1'] as Record<string, Row>) as Row[]).sort((a, b) => Number(a.lev) - Number(b.lev));
const taskRows = Object.values(vip['3'] as Record<string, Row>) as Row[];
const maxLev = lvRows.reduce((a, r) => Math.max(a, Number(r.lev)), 0);
const idsOf = (lev: number): number[] =>
  String(lvRows.find((r) => Number(r.lev) === lev)?.task_list ?? '').split(',').map(Number).filter((x) => x > 0);
console.log(`vip_data#1: lev 0~${maxLev}`);
console.log(`  VIP0 任务 = ${idsOf(0).join(',')}`);
console.log(`  VIP1 任务 = ${idsOf(1).join(',')}`);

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
send(10000, { account: `vl_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `L${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

console.log('\n=== ① VIP 面板的 vip_lv 应是**任务等级 0**（不是充值 VIP）===');
const v0 = await ask(12401, {});
console.log(`   vip_lv=${v0?.vip_lv} 任务数=${(v0?.task_list ?? []).length}`);
check('vip_lv=0（屯长，任务等级）', Number(v0?.vip_lv) === 0, `vip_lv=${v0?.vip_lv}`);
check('★ 任务列表是 VIP0 的 4 个（不是高阶任务）',
  (v0?.task_list ?? []).map((t: Task) => t.task_id).sort((a: number, b: number) => a - b).join(',') === idsOf(0).join(','),
  (v0?.task_list ?? []).map((t: Task) => t.task_id).join(','));

console.log('\n=== ② 把 VIP0 的 4 个任务全部做掉（GM 造条件）===');
/** 4 个任务: 通关3关(t1) / 角色5级(t14) / 武将20级(t27) / 名将招募2次(t40) */
send(10110, { cmd: '设挂机关卡 4' }); await wait(600);
send(10110, { cmd: '设等级 6' }); await wait(600);
send(10110, { cmd: '获得资源 -50 90000000' }); await wait(400);
send(10110, { cmd: '获得资源 -2 90000000' }); await wait(400);
/** 武将练到 20 级 */
send(20000, {}); await wait(700);
const heroes = (pushed.filter((x) => x.cmd === 20000).pop()?.data as { list?: { id: number }[] })?.list ?? [];
if (heroes[0]) { for (let i = 0; i < 40; i++) { const r = await ask(20004, { id: BigInt(heroes[0].id) }); if (Number(r?.res) !== 1) break; await wait(50); } }
/** 名将招募 2 次（需要元宝） */
send(10110, { cmd: '获得非绑元宝 999999' }); await wait(500);
for (let i = 0; i < 2; i++) { await ask(30402, { type: 3, times: 1 }); await wait(300); }
await wait(600);

const v1 = await ask(12401, {});
const list1 = (v1?.task_list ?? []) as Task[];
console.log(`   4 个任务状态: ${list1.map((t) => `${t.task_id}:${t.progress}(${t.status})`).join(' ')}`);
check('★ 4 个都变成"可领取"(1)', list1.every((t) => Number(t.status) === 1), list1.map((t) => t.status).join(','));

console.log('\n=== ③ 逐个领取 → 第 4 个领完后应升到 vip_lv=1（原来不会升）===');
for (const t of list1) {
  const r = await ask(12403, { task_id: Number(t.task_id) });
  console.log(`   领 task=${t.task_id} res=${r?.res} ${r?.msg ?? ''}`);
  await wait(250);
}
await wait(600);
const v2 = await ask(12401, {});
console.log(`   ★ 领完后 vip_lv=${v2?.vip_lv}，任务列表 = ${(v2?.task_list ?? []).map((t: Task) => t.task_id).join(',')}`);
check('★★ 升到 vip_lv=1（集齐 4 个就升级）', Number(v2?.vip_lv) === 1, `vip_lv=${v2?.vip_lv}`);
check('★ 列表换成 VIP1 的 4 个任务', (v2?.task_list ?? []).map((t: Task) => t.task_id).sort((a: number, b: number) => a - b).join(',') === idsOf(1).join(','), (v2?.task_list ?? []).map((t: Task) => t.task_id).join(','));
check('★ 新一级的任务初始都不可领(status=0)', (v2?.task_list ?? []).every((t: Task) => Number(t.status) === 0), (v2?.task_list ?? []).map((t: Task) => t.status).join(','));

console.log('\n=== ④ 未集齐时不能升级（VIP1 才领 1 个）===');
const first = (v2?.task_list ?? [])[0] as Task;
/** 先做掉 VIP1 的第一个任务再领，看是否只涨进度不升级 */
console.log(`   VIP1 首任务 task=${first?.task_id}，当前进度 ${first?.progress}`);
const r1 = await ask(12403, { task_id: Number(first?.task_id) });
console.log(`   领取 res=${r1?.res} ${r1?.msg ?? ''}`);
await wait(400);
const v3 = await ask(12401, {});
check('★ 只领 1 个不会升级（仍是 vip_lv=1）', Number(v3?.vip_lv) === 1, `vip_lv=${v3?.vip_lv}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
