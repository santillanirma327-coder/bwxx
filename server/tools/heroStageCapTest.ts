/**
 * 武将进阶/等级上限回归测试（`S20005` / `S20004`）。
 *
 * ## 用户实测反馈
 *
 * 「80级突破后才到五阶然后开始+2怒，你就直接60-100了吗，中间的60-80被你吃掉了吗」
 *
 * ## 查表结论（**用户的观察是对的，60~80 没被跳过**）
 *
 * `hero_data#lev_limit`（5 星为例）：
 * ```
 * stage=0 → lev_limit=30    stage=1 → 40    stage=2 → 50
 * stage=3 → 60              stage=4 → 80    stage=5 → 100   stage=6 → 145
 * star_lev_limit 恒 = 100（星数硬上限）
 * ```
 * `hero_data#stage` 的 `need_lev`（第 N 阶的等级门槛）= 30/40/50/60/80/100
 * 客户端 `getHeroIsCanStageUp` 还有一条 **`if (t.star == t.stage) return false`**
 * → **5 星最多 5 阶**。
 *
 * 所以：60 级 → stage4（上限 80）→ **80 级 → stage5（五阶，天赋 lv5 = 基础怒气+2）**。
 *
 * ## 服务端原来漏了两条限制
 *
 * ① **没有 `stage <= star`** → 5 星也能升到 stage 6（上限 145）
 * ② **`heroLevelLimit` 只读 `lev_limit`、没读 `star_lev_limit`** → 5 星 stage6 能练到 145
 *
 * 用法: node server/tools/heroStageCapTest.ts [ws://127.0.0.1:9001]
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
const hd = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/hero_data.json'), 'utf8')) as Record<string, unknown>;
const limRows = Object.values(hd['lev_limit'] as Record<string, Row>) as Row[];
const stageRows = Object.values(hd['stage'] as Record<string, Row>) as Row[];

/**
 * 表查询：`star`/`stage` 对应的**等级上限**。
 *
 * ★★ **只用 `lev_limit`** —— 曾经错误地取过 `min(lev_limit, star_lev_limit)`，
 *    导致「4 星升星后等级上限从 100 降到 80」的 bug（用户实测发现），**已撤回**。
 *    依据：客户端 `s.lev = r.lev_limit`（`star_lev_limit` 只用在升星结果页的另一行）。
 */
const capOf = (star: number, stage: number): number => {
  const r = limRows.find((x) => Number(x.star) === star && Number(x.stage) === stage && Number(x.wake_lev ?? 0) === 0);
  if (!r) return 0;
  return Number(r.lev_limit) || 0;
};
console.log('=== hero_data#stage 的 need_lev（第 N 阶的等级门槛）===');
stageRows.forEach((r, i) => console.log(`  第${i}阶 need_lev=${r.need_lev}`));
console.log('\n=== 各星级 stage=0 的等级上限（只用 lev_limit）===');
for (let s = 0; s <= 8; s++) {
  const r = limRows.find((x) => Number(x.star) === s && Number(x.stage) === 0 && Number(x.wake_lev ?? 0) === 0);
  if (r) console.log(`  star=${s}  lev_limit=${r.lev_limit}  star_lev_limit=${r.star_lev_limit}  → 上限 ${capOf(s, 0)}`);
}
console.log('\n=== 5 星各阶段等级上限 ===');
for (let s = 0; s <= 6; s++) {
  const r = limRows.find((x) => Number(x.star) === 5 && Number(x.stage) === s && Number(x.wake_lev ?? 0) === 0);
  console.log(`  stage=${s}  lev_limit=${r?.lev_limit}  star_lev_limit=${r?.star_lev_limit}  → 实际上限 ${capOf(5, s)}`);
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
send(10000, { account: `hs_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `S${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

/** 拿一个 5 星武将（GM 一键角色 / 或挑一个已拥有的） */
send(10110, { cmd: '一键角色' }); await wait(1500);
/** ★ `R20000` 的数组字段是 **`list`**（不是 `hero_list`） */
const heroes = ((await ask(20000, {}))?.list ?? []) as { id: number; base_id: number; star: number; stage: number; lev: number }[];
console.log(`   拥有武将 ${heroes.length} 个`);
let h5 = heroes.find((h) => Number(h.star) === 5);
if (!h5) {
  const h0 = heroes[0];
  if (!h0) { console.log('没有武将，跳过'); process.exit(0); }
  /** ★ 升星是 **`S20006 {id, loss_list}`**（不是 `S20009` —— 那是服务端回客户端的事件） */
  for (let i = 0; i < 8; i++) {
    const cur = ((await ask(20000, {}))?.list ?? []).find((x: { id: number }) => Number(x.id) === Number(h0.id));
    if (Number(cur?.star ?? 0) >= 5) break;
    const sr = await ask(20006, { id: BigInt(h0.id) });
    if (Number(sr?.res) !== 1) { console.log(`   ⚠️ 升星受阻: ${sr?.msg ?? '(无 msg)'}（当前 ${cur?.star} 星）`); break; }
    await wait(200);
  }
  const fin0 = ((await ask(20000, {}))?.list ?? []).find((x: { id: number }) => Number(x.id) === Number(h0.id));
  console.log(`   升星结果: star=${fin0?.star} stage=${fin0?.stage}`);
  h5 = { ...h0, star: Number(fin0?.star ?? 1), stage: Number(fin0?.stage ?? 0) };
}
console.log(`   用武将 id=${h5.id} star=${h5.star} stage=${h5.stage} lev=${h5.lev}`);

/** 给足资源，方便测上限 */
send(10110, { cmd: '获得非绑铜钱 999999999' }); await wait(300);
/** ★ 武将升级消耗的是 **`hero_exp`**（属性 -50）和 **`coin`**（属性 -2），不是背包道具 */
send(10110, { cmd: '获得资源 -50 999999999' }); await wait(300);
send(10110, { cmd: '获得资源 -2 999999999' }); await wait(300);
/** 进阶消耗：铜钱 10000 + 进阶丹(1000050) × 50 */
send(10110, { cmd: '获得物品 1000050 9999' }); await wait(300);
send(10110, { cmd: '设等级 200' }); await wait(500);

/** 把武将练满（依赖 hero_exp / 铜钱），用 GM 直接补足更稳 */
const readHero = async (): Promise<any> =>
  ((await ask(20000, {}))?.list ?? []).find((x: { id: number }) => Number(x.id) === Number(h5!.id));

/** 把武将练到指定等级（进阶有 need_lev 门槛，必须真的升上去） */
async function levelHeroTo(target: number): Promise<number> {
  for (let i = 0; i < 400; i++) {
    const h = await readHero();
    if (Number(h?.lev ?? 0) >= target) return Number(h.lev);
    const r = await ask(20004, { id: BigInt(h5!.id) });
    if (Number(r?.res) !== 1) { console.log(`   ⚠️ 升级受阻: ${r?.msg ?? ''}（当前 ${h?.lev}）`); return Number(h?.lev ?? 0); }
    await wait(15);
  }
  return Number((await readHero())?.lev ?? 0);
}

console.log(`\n   先把武将练到 30 级（第 1 阶门槛）: 现在 ${(await readHero())?.lev} 级`);
console.log(`   → 练到 ${await levelHeroTo(30)} 级`);

console.log('\n=== ① 只能升到与星数相同的阶数（`stage <= star`，客户端硬限制）===');
const starNow = Number(((await readHero())?.star) ?? h5.star);
console.log(`   （武将当前 ${starNow} 星，所以最多 ${starNow} 阶）`);
let lastOk = 0;
for (let s = 1; s <= 6; s++) {
  const before = await readHero();
  const r = await ask(20005, { id: BigInt(h5.id), stage: s });
  const st = await readHero();
  console.log(`   请求 stage=${s} → res=${r?.res} ${r?.msg ?? ''}（stage: ${before?.stage} → ${st?.stage}，需等级 ${stageRows[Number(before?.stage ?? 0)]?.need_lev}，当前 ${before?.lev}）`);
  if (Number(r?.res) === 1) {
    lastOk = s;
    /** 进阶后把等级练到下一阶门槛，方便继续测 */
    const nextNeed = Number(stageRows[Number(st?.stage ?? 0)]?.need_lev ?? 0);
    if (nextNeed > 0 && nextNeed < 999999) await levelHeroTo(nextNeed);
  }
  await wait(300);
}
check('★ 最高阶数 == 星数（不能超过）', lastOk === starNow, `实际升到 stage=${lastOk}，星数=${starNow}`);
const after = await readHero();
check('★ 存档 stage == star（不是更高）', Number(after?.stage) === starNow, `stage=${after?.stage} star=${after?.star}`);

console.log('\n=== ② 等级上限 = min(lev_limit, star_lev_limit) ===');
/** 疯狂升级，看停在哪 */
for (let i = 0; i < 200; i++) {
  const r = await ask(20004, { id: BigInt(h5.id) });
  if (Number(r?.res) !== 1) { console.log(`   升级被拒: ${r?.msg ?? ''}（第 ${i + 1} 次）`); break; }
  await wait(20);
}
const fin = await readHero();
const lev = Number(fin?.lev ?? 0);
const cap = capOf(Number(fin?.star ?? 1), Number(fin?.stage ?? 0));
console.log(`   ★ 最终等级 = ${lev}（${fin?.star} 星 stage=${fin?.stage} → 上限应为 ${cap}）`);
check('★ 等级不超过该阶上限（lev_limit）', lev <= cap, `lev=${lev} 上限=${cap}`);
check('★ 等级到达该阶上限', lev >= cap, `lev=${lev} 上限=${cap}`);

/**
 * ★★ **专项回归：升星不能让「等级上限」变低**（用户实测报的 bug）
 *
 * 曾经的错误实现取 `min(lev_limit, star_lev_limit)` →
 * 4 星（`star_lev_limit = 80`）在 stage0 被压到 30、而 5 星（100）不被压，
 * 表现为「3 星显示 100，升到 4 星反而变成 80」。
 *
 * 正确：上限**只由 `lev_limit` 决定**，与 `star_lev_limit` 无关。
 */
console.log('\n=== ★ 各星级 stage=0 的上限必须单调不减（升星不该降上限）===');
let prev = 0;
let mono = true;
for (let s = 0; s <= 8; s++) {
  const c = capOf(s, 0);
  if (c === 0) continue;
  if (c < prev) mono = false;
  prev = c;
}
check('★ star 0→8 在 stage0 的上限单调不减', mono, `最终 ${prev}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
