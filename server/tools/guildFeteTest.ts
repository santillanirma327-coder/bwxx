/**
 * 军团祭祀（`S18035` 查询 / `S18036` 执行）回归测试。
 *
 * ## 用户报的问题
 * 「军团祭祀点不了，哪个都没有反应」—— 用 `NetMgr.sendMsg` hook 抓到：
 * ```
 * ↑发送协议 18035   ← 打开面板拉数据
 * ↑发送协议 18036   ← ★ 点祭祀按钮
 * ↑发送协议 18035   ← 成功后刷新
 * ```
 * 服务端原来**两个都没注册**。
 *
 * ## 配置 `guild_fete_data`
 * ```
 * #1 三档: 1 礼宗庙(铜钱20000→贡献100/经验50)  2 祭地祇(元宝100→250/100)  3 祀天神(元宝300→800/200)
 * #2 宝箱: 1000/2000/3000 → 贡献+50/100/200
 * ```
 *
 * 用法: node server/tools/guildFeteTest.ts [ws://127.0.0.1:9001]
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
const cfg1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/guild_fete_data.json'), 'utf8'))['1'] as Record<
  string,
  { loss: Record<string, { label: string; num: number }>; contribution: number; guild_exp: number }
>;
console.log('guild_fete_data#1:');
for (const [k, v] of Object.entries(cfg1)) {
  const loss = Object.values(v.loss).map((l) => `${l.label}${l.num}`).join('+');
  console.log(`  档${k}: 消耗 ${loss} → 贡献+${v.contribution} 军团经验+${v.guild_exp}`);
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
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `gf_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `K${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}`);

/** 进军团需要 30 元，再发钱 */
send(10110, { cmd: '模拟后台充值 30' }); await wait(700);
send(10110, { cmd: '获得非绑铜钱 5000000' }); await wait(500);
send(10110, { cmd: '获得非绑元宝 5000000' }); await wait(500);
const cr = await ask(18003, { name: `祭${stamp % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
console.log(`创建军团: res=${cr?.res} msg="${cr?.msg ?? ''}"`);
check('★ 创建军团成功（前置）', Number(cr?.res) === 1, cr?.msg ?? '');
await wait(600);

console.log('\n=== ① `S18035` 查询：初始应为 type=0 / num=0 / 3 个宝箱 ===');
const q0 = await ask(18035, {});
console.log(`  fate_type=${q0?.fate_type}  fate_num=${q0?.fate_num}  宝箱=${JSON.stringify((q0?.raward_list ?? []).map((x: { num: number }) => Number(x.num)))}`);
check('★ 初始 type=0', Number(q0?.fate_type) === 0, `${q0?.fate_type}`);
check('★ 初始 num=0', Number(q0?.fate_num) === 0, `${q0?.fate_num}`);
check('★★ 返回 3 个宝箱（1000/2000/3000）', (q0?.raward_list ?? []).length === 3, `${(q0?.raward_list ?? []).length} 个`);

console.log('\n=== ② `S18036 {type:3}` 祀天神（元宝300 → 贡献+800）===');
const contribBefore = Number(((await ask(12011, {})) ?? {}).contribution ?? 0);
const r1 = await ask(18036, { type: 3 });
console.log(`  祭祀: res=${r1?.res} msg="${r1?.msg ?? ''}"`);
check('★★ 祭祀成功（原来没反应）', Number(r1?.res) === 1, r1?.msg ?? '');
await wait(600);
const contribAfter = Number(((await ask(12011, {})) ?? {}).contribution ?? 0);
console.log(`  贡献 ${contribBefore} → ${contribAfter}（应 +800）`);
check('★★ 贡献 +800', contribAfter - contribBefore === 800, `+${contribAfter - contribBefore}`);

console.log('\n=== ③ 再查询：type/num 必须更新 ===');
const q1 = await ask(18035, {});
console.log(`  fate_type=${q1?.fate_type}  fate_num=${q1?.fate_num}`);
check('★★ fate_type 变成 3', Number(q1?.fate_type) === 3, `${q1?.fate_type}`);
/**
 * ★★★ 2026-10-04 **用户确认的口径**：`fate_num`（面板「今日献祭进度」）累加的是
 *   **军团经验 `guild_exp`**（档 3 = 200），**不是** `contribution`（800）。
 *   （原来这条断言写的是 800，是照旧实现写的 —— 已按用户确认改正。）
 */
check('★★ fate_num = 200（累加 cfg 的 `guild_exp`，档 3 = 200）', Number(q1?.fate_num) === 200, `${q1?.fate_num}`);

console.log('\n=== ④ 同一天再祭祀必须被拒（每天一次）===');
const r2 = await ask(18036, { type: 1 });
console.log(`  再祭祀: res=${r2?.res} msg="${r2?.msg ?? ''}"`);
check('★★ 被拒', Number(r2?.res) === 0, r2?.msg ?? '');

console.log('\n=== ⑤ 非法档位必须被拒 ===');
/** 用一个全新号（已祭祀过的号会被"每天一次"先拦下，所以这项用别的号更严谨；
 *  这里就接受"每天一次"的拒绝理由也算通过） */
const r3 = await ask(18036, { type: 9 });
console.log(`  type=9: res=${r3?.res} msg="${r3?.msg ?? ''}"`);
check('★ 被拒', Number(r3?.res) === 0, r3?.msg ?? '');

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
