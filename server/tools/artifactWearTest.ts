/**
 * 神器**本体**（`313xx`）回归测试 —— 上阵 / 卸下 / 图鉴。
 *
 * ## 背景
 *
 * 用户报「神器上阵不了」。控制台实测抓到协议号（用户按指引抓的）：
 * ```
 * ↑发送协议 31301   ← 打开面板
 * ↑发送协议 31307   ← 点上阵
 * ```
 * 而服务端**只定义了常量、一条都没注册** → 全走网关兜底 →
 * `R31301 { list: [] }` → **4 个台子全空 → 上阵无从下手**。
 *
 * 而 `314xx`（神器搜寻）**已经会把神器写进 `save.owned`** ——
 * 所以是"玩家有神器，但客户端不知道"。
 *
 * 用法: node server/tools/artifactWearTest.ts [ws://127.0.0.1:9001]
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
type Slot = { pos: number; id: number; help_id: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `ga_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `G${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

console.log('\n=== ① R31301 必须返回 4 个位置（原来走兜底 → list 空）===');
const r1 = await ask(31301, {});
const list = (r1?.list ?? []) as Slot[];
console.log(`  list = ${JSON.stringify(list)}`);
check('★ 返回 4 个位置（客户端按 4 个台子渲染）', list.length === 4, `${list.length} 个`);
check('★ pos 为 1..4', list.map((x) => Number(x.pos)).join(',') === '1,2,3,4', list.map((x) => x.pos).join(','));
check('★ 新号没神器 → id 全 0', list.every((x) => Number(x.id) === 0), list.map((x) => x.id).join(','));
const ART = Number(process.argv[3] ?? 13020010);
const unowned = await ask(31307, { id: BigInt(ART), pos: 1n });
check('抽取前未拥有的合法神器被拒', Number(unowned?.res) === 0, unowned?.msg ?? '');

console.log('\n=== ② 抽神器（`31402` 神器搜寻）后再看 31301 ===');
send(10110, { cmd: '获得物品 1000240 500' }); await wait(400);
send(10110, { cmd: '获得非绑元宝 9999999' }); await wait(400);
let gotTotal = 0;
for (let i = 0; i < 8; i++) {
  const d = await ask(31402, { type: 1, times: 10 });
  const got = (d?.item_list ?? []) as unknown[];
  gotTotal += got.length;
  console.log(`  十连 #${i + 1}: res=${d?.res} ${d?.msg ?? ''} 得 ${got.length} 项`);
  await wait(250);
  if (Number(d?.res) !== 1) break;
}
console.log(`  共抽到 ${gotTotal} 项`);

console.log('\n=== ③ 非法参数必须被拒 ===');
const bad1 = await ask(31307, { id: BigInt(999999999), pos: BigInt(1) });
console.log(`  上阵不存在的神器: res=${bad1?.res} msg=${bad1?.msg ?? ''}`);
check('★ 未拥有的神器被拒', Number(bad1?.res) === 0, bad1?.msg ?? '');
const bad2 = await ask(31307, { id: BigInt(1), pos: BigInt(99) });
console.log(`  上阵到非法位置: res=${bad2?.res} msg=${bad2?.msg ?? ''}`);
check('★ 非法位置被拒', Number(bad2?.res) === 0, bad2?.msg ?? '');

console.log('\n=== ④ R31302 图鉴（原来走兜底 → [0]）===');
const hb = await ask(31302, {});
const hbl = (hb?.handbook_list ?? []) as { handbood_id: number; god_animal_1: number; god_animal_2: number; status: number }[];
console.log(`  handbook_list ${hbl.length} 条，前 2: ${JSON.stringify(hbl.slice(0, 2))}`);
check('★ 图鉴非空', hbl.length > 0, `${hbl.length} 条`);

console.log('\n=== ⑤ 用配置里的神器 id 上阵（`god_animal_data#1` 的 key）===');
/**
 * 神器 id = `god_animal_data#1` 的 **key**（不是 `modelId`）。
 * 第一个是 13020010（翠竹杖）。
 *
 * 搜寻可能已经获得该神器；未拥有的检查必须在抽取前执行。
 */
const w0 = await ask(31307, { id: BigInt(ART), pos: BigInt(1) });
console.log(`  上阵 ${ART}: res=${w0?.res} msg=${w0?.msg ?? ''}`);
if (Number(w0?.res) === 1) {
  const equipped = await ask(31301, {});
  check('抽取后上阵成功时位置列表同步', (equipped?.list ?? []).some((s: Slot) => Number(s.pos) === 1 && Number(s.id) === ART));
} else {
  check('抽取未获得时仍按拥有条件拒绝', Number(w0?.res) === 0 && String(w0?.msg).includes('没有这个神器'));
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail === 0 ? 0 : 1);
