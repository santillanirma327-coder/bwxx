/**
 * 头像框「累计充值」门槛回归测试（`S12222` 穿戴 / `S12223` 解锁）。
 *
 * ## 用户报的问题
 * 「头像框充值金额不足为什么还可以戴着呢？应该是显示灰色的才对呀」
 *
 * ## 根因
 * `tryUnlock` 只看 `cond1/cond2`，而 **`image_frame_data#1` 没有这两个字段**
 * → 条件恒满足 → `S12223`（那个【更换】按钮发错成的解锁）**无条件发放**。
 *
 * ## ★ `show` ≠ 充值门槛（这是关键误解）
 * | id | 名字 | `show` | `desc` 里的真实要求 |
 * |---|---|---|---|
 * | 10000001 | 略显峥嵘 | 0 | **10 元** |
 * | 10000004 | 成王封侯 | 100 | **600 元** |
 * | 10000007 | 四海君王 | 1000 | **8000 元** |
 * | 10000008 | 八荒霸主 | 3000 | **15000 元** |
 *
 * → 门槛统一从 `desc` 抓 `累计充值(\d+)元`（`frameRechargeNeed`）。
 *
 * 用法: node server/tools/frameGateTest.ts [ws://127.0.0.1:9001]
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
const frames = Object.values(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/image_frame_data.json'), 'utf8'))['1'] as Record<
    string,
    { id: number; name: string; show: number; desc: string }
  >
);
/** 从 desc 解析真实充值门槛 */
const needOf = (desc: string): number => {
  const m = /累计充值(\d+)元/.exec(desc ?? '');
  return m ? Number(m[1]) : 0;
};
console.log('配置里的门槛（desc 解析 vs show 字段）：');
for (const f of frames.filter((x) => Number(x.id) >= 10000000 && Number(x.id) <= 10000008)) {
  console.log(`  id=${f.id} ${f.name}  show=${f.show}  真实门槛=${needOf(f.desc)}`);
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
send(10000, { account: `fg_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `F${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}（累计充值 0 元）`);

/** 找一个"要求 3000 元"的框（远超当前充值） */
const locked = frames.find((f) => needOf(f.desc) === 3000);
/** 找一个无门槛的框 */
const free = frames.find((f) => needOf(f.desc) === 0);
console.log(`\n测试用框：锁定=${locked?.id}(${locked?.name} 需${needOf(locked?.desc ?? '')}元)  免费=${free?.id}(${free?.name})`);

console.log('\n=== ① 门槛不够时【穿戴】必须被拒（用户报的核心问题）===');
if (locked) {
  const r = await ask(12222, { id: BigInt(locked.id) });
  console.log(`  S12222 id=${locked.id} → res=${r?.res} msg="${r?.msg ?? ''}"`);
  check('★★ 穿戴被拒', Number(r?.res) === 0, r?.msg ?? '');
  /** 再确认它确实没穿上 */
  const list = ((await ask(12221, {}))?.arr ?? []) as { id: number; state: number }[];
  const cur = list.filter((x) => Number(x.state) === 1).map((x) => Number(x.id));
  console.log(`  当前使用中: [${cur.join(',')}]`);
  check('★★ 没被戴上', !cur.includes(Number(locked.id)), '');
}

console.log('\n=== ② 门槛不够时【解锁】也必须被拒（原来无条件发放）===');
if (locked) {
  const r = await ask(12223, { id: BigInt(locked.id) });
  console.log(`  S12223 id=${locked.id} → res=${r?.res} msg="${r?.msg ?? ''}"`);
  check('★★ 解锁被拒', Number(r?.res) === 0, r?.msg ?? '');
}

console.log('\n=== ③ 无门槛的框仍然可以正常穿戴 ===');
if (free) {
  const r = await ask(12222, { id: BigInt(free.id) });
  console.log(`  S12222 id=${free.id} → res=${r?.res} msg="${r?.msg ?? ''}"`);
  check('★ 无门槛框可穿戴', Number(r?.res) === 1, r?.msg ?? '');
}

console.log('\n=== ④ 充值足够后，同一个框就能戴了 ===');
if (locked) {
  const need = needOf(locked.desc);
  send(10110, { cmd: `模拟后台充值 ${need}` }); await wait(900);
  const role = ((await ask(12011, {})) ?? {}) as { money?: number };
  console.log(`  充值 ${need} 元后 money=${role.money}`);
  const r = await ask(12222, { id: BigInt(locked.id) });
  console.log(`  S12222 id=${locked.id} → res=${r?.res} msg="${r?.msg ?? ''}"`);
  check('★★ 充值达标后可穿戴', Number(r?.res) === 1, r?.msg ?? '');
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
