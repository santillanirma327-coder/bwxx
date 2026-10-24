/**
 * 神器碎片合成（`S17055`）回归测试。
 *
 * ## 用户实测
 *
 * 「神器点击合成也合成不了」+ 控制台 hook 抓到 **`↑发送协议 17055`**；
 * 服务端**只定义常量、没注册处理器** → 点了没反应。
 *
 * ## ★★ 碎片 ↔ 神器 的 id 映射（`item_data.get_data`，`group=14`）
 * ```
 * 神器 13020010 翠竹杖  ←→  碎片 14020010 翠竹杖碎片   （首位 13 → 14）
 * 神器 13020020 玄机伞  ←→  碎片 14020020 玄机伞碎片
 * 神器 13040070 盘古斧  ←→  碎片 14040070 盘古斧碎片
 * ```
 * 且碎片的 `icon` 字段**就是**对应神器 id（可直接反查）。
 *
 * ## ⚠️ 「需要多少个碎片」配置里找不到
 * 用户截图实测：玄机伞（color2）20 个、昊天塔等（color4）80 个
 * → 按品质推导（`FRAGMENT_NEED_BY_COLOR`），拿到原版数值后替换。
 *
 * 用法: node server/tools/artifactCombineTest.ts [ws://127.0.0.1:9001]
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
/** 配置：碎片（group=14）→ 神器（icon） */
const itemCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/item_data.json'), 'utf8')) as Record<string, unknown>;
const fragments = Object.entries(itemCfg['get_data'] as Record<string, { name: string; icon: number; group: number; color: number }>)
  .filter(([, r]) => Number(r.group) === 14)
  .map(([k, r]) => ({ fragId: Number(k), artifactId: Number(r.icon), name: String(r.name), color: Number(r.color) }));
console.log(`配置里神器碎片 ${fragments.length} 个:`);
for (const f of fragments) console.log(`  碎片 ${f.fragId} ${f.name}  →  神器 ${f.artifactId}（color ${f.color}）`);
if (fragments.length === 0) { console.log('没有碎片配置，退出'); process.exit(1); }
const NEED: Record<number, number> = { 1: 10, 2: 20, 3: 40, 4: 80, 5: 120, 6: 160 };
const testFrag = fragments.find((f) => f.color === 2) ?? fragments[0];
const need = NEED[testFrag.color] ?? 20;
console.log(`\n用「${testFrag.name}」测：color ${testFrag.color} → 需要 ${need} 个/组`);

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
send(10000, { account: `ac_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `C${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}`);

/** ⚠️ `R17000` 的数量字段是 **`quantity`**（不是 `num`），第一版读错导致误判 */
const fragCount = async (): Promise<number> => {
  const bag = await ask(17000, {});
  const items = (bag?.items ?? []) as { base_id: number; quantity: number }[];
  return items.filter((i) => Number(i.base_id) === testFrag.fragId).reduce((a, i) => a + Number(i.quantity ?? 0), 0);
};
const slots = async (): Promise<{ pos: number; id: number }[]> => ((await ask(31301, {}))?.list ?? []) as { pos: number; id: number }[];

console.log('\n=== ① 碎片不够时必须被拒 ===');
const r0 = await ask(17055, { pieces_bid: BigInt(testFrag.fragId), num: 1 });
console.log(`  碎片 0 个时合成: res=${r0?.res} msg=${r0?.msg ?? ''}`);
check('★ 碎片不足被拒', Number(r0?.res) === 0, r0?.msg ?? '');

console.log('\n=== ② 发碎片 → 合成成功 → 神器进包 + 可上阵 ===');
send(10110, { cmd: `获得物品 ${testFrag.fragId} ${need + 5}` }); await wait(600);
const have0 = await fragCount();
console.log(`  发完后碎片数量 = ${have0}（需要 ${need}）`);
const artBefore = (await ask(31301, {}))?.list as { pos: number; id: number }[];
const r1 = await ask(17055, { pieces_bid: BigInt(testFrag.fragId), num: 1 });
console.log(`  合成: res=${r1?.res} msg=${r1?.msg ?? ''}`);
check('★ 合成成功', Number(r1?.res) === 1, r1?.msg ?? '');
await wait(600);
const have1 = await fragCount();
console.log(`  合成后碎片 = ${have1}（应减少 ${need}）`);
check(`★ 碎片被扣掉 ${need} 个`, have1 === have0 - need, `${have0} → ${have1}`);
check('★ 合成前后 31301 都有 4 个位置', (artBefore ?? []).length === 4, `${(artBefore ?? []).length}`);

console.log('\n=== ③ 用合成出来的神器上阵（`31307`）===');
const w = await ask(31307, { id: BigInt(testFrag.artifactId), pos: BigInt(1) });
console.log(`  上阵 ${testFrag.artifactId} → pos1: res=${w?.res} msg=${w?.msg ?? ''}`);
check('★★ 合成出来的神器可以上阵', Number(w?.res) === 1, w?.msg ?? '');
await wait(400);
const l2 = (await ask(31301, {}))?.list as { pos: number; id: number }[];
console.log(`  上阵后 list = ${JSON.stringify(l2)}`);
check('★ pos1 显示该神器', l2?.some((x) => Number(x.pos) === 1 && Number(x.id) === testFrag.artifactId) ?? false, '');

console.log('\n=== ④ 传入非碎片物品必须被拒 ===');
const r2 = await ask(17055, { pieces_bid: BigInt(2), num: 1 }); // 2 = 元宝类道具
console.log(`  用非碎片(2)合成: res=${r2?.res} msg=${r2?.msg ?? ''}`);
check('★ 非碎片被拒', Number(r2?.res) === 0, r2?.msg ?? '');

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
