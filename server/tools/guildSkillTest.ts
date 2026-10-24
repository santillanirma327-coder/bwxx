/**
 * ★★★ **军团技能（S18030/18031/18032）语义修正**回归测试。
 *
 *   node server/tools/guildSkillTest.ts ws://127.0.0.1:9001
 *
 * ## 背景（用户实测驱动）
 *
 * 用户点军团技能「升级」时，客户端发的是 **`S18031 {career}`**（`main.beautified.js:51918`
 * `send18031Msg(this.curCareer)`），但我们把它注册成了**捐献**（`onDonate`）⇒
 * 弹「今日捐献次数已用完」、给活跃 +20、而且技能涨在哪一格完全随机（还写坏了键格式）。
 *
 * 修正后语义：
 * - `S18030 {}` → `R18030 {list[{career,pos_lev_list[{pos,lev}]}], reset_count}`（技能树）
 * - `S18031 {career}` → **升级**：按 1→6 顺序推进「等级最小的那一格」，消耗 `guild_skill_data#2` 的铜钱+贡献，无次数上限
 * - `S18032 {career}` → **重置**：清空该页签并返还累计消耗，`reset_count` 递减
 *
 * 本测试验证：顺序推进、一轮 6 格、第二轮从 1 号格再开始、资源被扣、重置返还且清空。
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

/** 取某页签的 6 格等级（R18030.list） */
function levels(career: number, panel: any): number[] {
  const row = (panel?.list ?? []).find((x: any) => Number(x.career) === career);
  const out = [0, 0, 0, 0, 0, 0];
  for (const p of row?.pos_lev_list ?? []) {
    const pos = Number(p.pos);
    if (pos >= 1 && pos <= 6) out[pos - 1] = Number(p.lev);
  }
  return out;
}
const wallet = (): Record<string, unknown> => last(12011) ?? {};
const coin = (): number => Number((wallet() as any).coin ?? 0);
const contrib = (): number => Number((wallet() as any).contribution ?? 0);

await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `gsk_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `GS${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((last(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(1800);
console.log(`新号 rid=${rid}`);
send(10110, { cmd: '模拟后台充值 30' });
await wait(400);
send(10110, { cmd: '获得非绑元宝 5000000' });
await wait(300);
send(10110, { cmd: '设等级 120' });
await wait(300);
/** 技能升级要 **铜钱 + 军团贡献**（`guild_skill_data#2.loss`），先备好铜钱 */
send(10110, { cmd: '获得非绑铜钱 20000000' });
await wait(400);
const r3 = await ask(18003, { name: `技能团${stamp % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
check('建团成功', Number(r3?.res) === 1, `msg=${r3?.msg ?? ''}`);

/* ---------------- ⓪ 用祭祀拿军团贡献（客户端语义：**每天只能祭祀一次**，挑 800 那档） ---------------- */
console.log('\n=== ⓪ 备资源：祭祀（每天一次，选贡献最高的档 3）===');
const rf = await ask(18036, { type: 3 });
check('祭祀档 3 成功（贡献 +800）', Number(rf?.res) === 1, `msg=${rf?.msg ?? ''}`);
await wait(300);
const rf2 = await ask(18036, { type: 1 });
check('再祭祀应被拒（客户端语义：fate_type 单值 = 今天用了哪一档）', Number(rf2?.res) === 0, `msg=${rf2?.msg ?? ''}`);
const cStart = coin();
const gStart = contrib();
console.log(`   铜钱=${cStart} 贡献=${gStart}`);
check('贡献已备好（≥800）', gStart >= 800, `contrib=${gStart}`);

/* ---------------- ① 初始技能树 ---------------- */
console.log('\n=== ① `S18030` 技能树初始状态 ===');
const p0 = await ask(18030);
check('`S18030` 有回包（4 页签 × 6 格）', Array.isArray(p0?.list) && p0.list.length >= 1, `list=${p0?.list?.length}`);
check('页签 1 初始 6 格全 0', levels(1, p0).every((v) => v === 0), `[${levels(1, p0).join(',')}]`);
check('`reset_count` 存在（重置次数）', Number(p0?.reset_count ?? -1) >= 0, `${p0?.reset_count}`);

/* ---------------- ② 顺序推进 ---------------- */
console.log('\n=== ② `S18031` 连点 6 次：应依次推进 1→6 格（每格 +1）===');
const expectRound1 = [
  [1, 0, 0, 0, 0, 0],
  [1, 1, 0, 0, 0, 0],
  [1, 1, 1, 0, 0, 0],
  [1, 1, 1, 1, 0, 0],
  [1, 1, 1, 1, 1, 0],
  [1, 1, 1, 1, 1, 1],
];
for (let i = 1; i <= 6; i++) {
  const r = await ask(18031, { career: 1 });
  const panel = await ask(18030);
  const got = levels(1, panel);
  const want = expectRound1[i - 1];
  check(
    `第 ${i} 次升级 → 等级 [${got.join(',')}]（期望 [${want.join(',')}]）`,
    Number(r?.res) === 1 && got.join(',') === want.join(','),
    `res=${r?.res} msg=${r?.msg ?? ''}`
  );
}

/* ---------------- ③ 第二轮从 1 号格再开始（无次数上限） ---------------- */
console.log('\n=== ③ 第 7 次（第二轮开始）：应回到 1 号格 → 2 ===');
const r7 = await ask(18031, { career: 1 });
const p7 = await ask(18030);
const l7 = levels(1, p7);
check('第 7 次仍允许升级（**没有每日次数上限**）', Number(r7?.res) === 1, `res=${r7?.res} msg=${r7?.msg ?? ''}`);
check('7 次后等级 = [2,1,1,1,1,1]（回到第 1 格）', l7.join(',') === '2,1,1,1,1,1', `[${l7.join(',')}]`);

/* ---------------- ④ 页签独立 ---------------- */
console.log('\n=== ④ 页签彼此独立 ===');
const p2 = await ask(18030);
check('页签 2 仍全 0（未受影响）', levels(2, p2).every((v) => v === 0), `[${levels(2, p2).join(',')}]`);

/* ---------------- ⑤ 资源被扣 ---------------- */
console.log('\n=== ⑤ 升级要消耗铜钱 + 军团贡献 ===');
const c0 = coin();
const g0 = contrib();
const r8 = await ask(18031, { career: 2 });
await wait(300);
check('页签 2 第 1 格升到 1', Number(r8?.res) === 1, `res=${r8?.res} msg=${r8?.msg ?? ''}`);
check('铜钱减少', coin() < c0, `${c0} → ${coin()}`);
check('贡献减少', contrib() < g0, `${g0} → ${contrib()}`);

/* ---------------- ⑥ 重置 ---------------- */
console.log('\n=== ⑥ `S18032` 重置页签 1：清空 + 返还 ===');
const cBefore = coin();
const gBefore = contrib();
const rr = await ask(18032, { career: 1 });
await wait(300);
const pr = await ask(18030);
check('重置成功', Number(rr?.res) === 1, `res=${rr?.res} msg=${rr?.msg ?? ''}`);
check('页签 1 已清空', levels(1, pr).every((v) => v === 0), `[${levels(1, pr).join(',')}]`);
check('铜钱有返还（增加）', coin() > cBefore, `${cBefore} → ${coin()}`);
check('贡献有返还（增加）', contrib() > gBefore, `${gBefore} → ${contrib()}`);
check('`reset_count` 递减', Number(pr?.reset_count) === Number(p0?.reset_count) - 1, `${p0?.reset_count} → ${pr?.reset_count}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail === 0 ? 0 : 1);
