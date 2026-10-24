/**
 * 武将献祭（`S20012`）/ 锁定（`S20014`）回归测试。
 *
 * ## 用户实测
 *
 * 「武将献祭献祭不了，武将格子满了这样我获取不了新的」
 * → 控制台 hook 抓到 **`↑发送协议 20012`**；服务端**只定义常量、没注册处理器**
 *   → 点了没反应 → 格子永远满。
 *
 * ## 规则（客户端 `quickAddResolve` 写死的筛选）
 * - 一次最多 **8** 个
 * - `lock_status == 1` 的（已锁定）**不能献祭**
 * - **上阵/助战中的不能献祭**（否则阵容指向不存在的武将）
 *
 * 用法: node server/tools/heroResolveTest.ts [ws://127.0.0.1:9001]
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
type H = { id: number; base_id: number; star: number; lock_status: number; lev: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `hr_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `R${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

const readHeroes = async (): Promise<H[]> => ((await ask(20000, {}))?.list ?? []) as H[];
/**
 * ⚠️ `R12011`（`pushRoleData`）里的将魂字段名是 **`hero_soul`**（`RES_ATTR.hero_soul = -45`）。
 *   第一版这里读错了字段 → 误判"没拿到将魂"。
 */
const readSoul = async (): Promise<number> => Number(((await ask(12011, {})) ?? {}).hero_soul ?? -1);

/** 先造几个武将（招募） */
send(10110, { cmd: '获得非绑元宝 9999999' }); await wait(400);
for (let i = 0; i < 3; i++) { await ask(30402, { type: 3, times: 10 }); await wait(250); }
let hs = await readHeroes();
console.log(`  拥有武将 ${hs.length} 个（初始 1 + 招募）`);

console.log('\n=== ① 献祭 2 个（应成功，武将数 -2）===');
/** 挑不在阵容里、未锁定的（阵容 1 号位是第一个武将） */
const inFormation = new Set<number>([Number((await ask(14012, { type: 0, sign: 0 }))?.pos_list?.[0]?.id ?? 0)]);
const targets = hs.filter((h) => !inFormation.has(Number(h.id)) && Number(h.lock_status) !== 1).slice(0, 2);
if (targets.length < 2) {
  console.log('  可献祭的武将不足 2 个，跳过');
} else {
  const before = hs.length;
  const soulBefore = await readSoul();
  const r = await ask(20012, { ids: targets.map((t) => ({ id: BigInt(t.id) })) });
  console.log(`  献祭 ${targets.map((t) => `${t.id}(${t.base_id}★${t.star})`).join(', ')}: res=${r?.res} msg=${r?.msg ?? ''}`);
  check('★ 献祭成功', Number(r?.res) === 1, r?.msg ?? '');
  await wait(600);
  hs = await readHeroes();
  console.log(`  武将数 ${before} → ${hs.length}`);
  check('★ 武将数减少 2', hs.length === before - 2, `${before} → ${hs.length}`);
  check('★ 被献祭的武将不在列表里', targets.every((t) => !hs.some((h) => Number(h.id) === Number(t.id))), '');
  const soulAfter = await readSoul();
  console.log(`  将魂 ${soulBefore} → ${soulAfter}`);
  check('★ 拿到将魂', soulAfter > soulBefore, `+${soulAfter - soulBefore}`);
}

console.log('\n=== ② 已锁定的不能献祭（`S20014` 上锁 → 再献祭）===');
hs = await readHeroes();
const lockTarget = hs.find((h) => !inFormation.has(Number(h.id)));
if (lockTarget) {
  const lk = await ask(20014, { hero_id: BigInt(lockTarget.id), status: 1 });
  console.log(`  锁定 ${lockTarget.id}: res=${lk?.res} status=${lk?.status}`);
  await wait(400);
  const r2 = await ask(20012, { ids: [{ id: BigInt(lockTarget.id) }] });
  console.log(`  献祭已锁定的: res=${r2?.res} msg=${r2?.msg ?? ''}`);
  check('★ 已锁定被拒', Number(r2?.res) === 0, r2?.msg ?? '');
  /** 解锁后再献祭应成功（⚠️ 必须重新读一次列表，不能复用旧对象） */
  await ask(20014, { hero_id: BigInt(lockTarget.id), status: 0 });
  await wait(400);
  const afterUnlock = (await readHeroes()).find((h) => Number(h.id) === Number(lockTarget.id));
  console.log(`  解锁后 lock_status=${afterUnlock?.lock_status}`);
  check('★ 解锁生效（lock_status=0）', Number(afterUnlock?.lock_status ?? 1) === 0, `lock_status=${afterUnlock?.lock_status}`);
  const r2b = await ask(20012, { ids: [{ id: BigInt(lockTarget.id) }] });
  console.log(`  解锁后再献祭: res=${r2b?.res} msg=${r2b?.msg ?? ''}`);
  check('★ 解锁后可献祭', Number(r2b?.res) === 1, r2b?.msg ?? '');
}

console.log('\n=== ③ 超上限（>8 个）必须被拒 ===');
hs = await readHeroes();
const many = hs.filter((h) => !inFormation.has(Number(h.id))).slice(0, 9);
const r3 = await ask(20012, { ids: many.map((h) => ({ id: BigInt(h.id) })) });
console.log(`  献祭 ${many.length} 个: res=${r3?.res} msg=${r3?.msg ?? ''}`);
check('★ 超过 8 个被拒', Number(r3?.res) === 0, r3?.msg ?? '');

console.log('\n=== ④ 空列表必须被拒 ===');
const r4 = await ask(20012, { ids: [] });
console.log(`  空列表: res=${r4?.res} msg=${r4?.msg ?? ''}`);
check('★ 空列表被拒', Number(r4?.res) === 0, r4?.msg ?? '');

console.log('\n=== ⑤ 上阵中的不能献祭 ===');
const fid = Number((await ask(14012, { type: 0, sign: 0 }))?.pos_list?.[0]?.id ?? 0);
if (fid > 0) {
  const r5 = await ask(20012, { ids: [{ id: BigInt(fid) }] });
  console.log(`  献祭上阵中的 ${fid}: res=${r5?.res} msg=${r5?.msg ?? ''}`);
  check('★ 上阵中的被拒', Number(r5?.res) === 0, r5?.msg ?? '');
} else {
  console.log('  （阵容为空，跳过）');
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
