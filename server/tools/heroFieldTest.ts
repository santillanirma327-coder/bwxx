/**
 * 「武将展示」数据源回归测试 —— `R20000` 里上阵武将的 `field_list`。
 *
 * ## 用户报的问题
 * 「这个武将展示应该展示我当前上阵的武将，就像泛游这样」
 * （截图：个人空间 → 武将展示 6 个格子全是"暂无武将"）。
 *
 * ## 根因
 * 客户端 `HeroCtrl.checkHeroSysDiff` 靠 `field_list` 判断"是否上阵"：
 * ```js
 * for (var t in this.heroScmdDt) {                       // heroScmdDt = R20000 的武将
 *   var e = this.heroScmdDt[t];
 *   var i = -1 != e.field_list.indexOf(EmbattleConst.embattleType.base);   // ★ base = 1
 *   if (i) this.szHeroList.push(e);                      // 上阵 → szHeroList
 * }
 * ```
 * 而 `RoleInformUi.updateInfo` 的 6 个展示格数据源就是
 * `HeroCtrl.gInst().mainSzHeroList`（getter → `szHeroList`）。
 * 服务端原来一直发 `field_list: []` → **6 个格子全空**。
 *
 * ## 断言策略（不假设"新号阵容为空"——初始武将会被自动上阵）
 * 直接对比：**`R20000` 里带 base 标记的集合** 是否等于
 * **`R14012` 阵容里的武将集合**。这是唯一可靠的口径。
 *
 * 用法: node server/tools/heroFieldTest.ts [ws://127.0.0.1:9001]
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
/** `EmbattleConst.embattleType.base` */
const TYPE_BASE = 1;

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
type H = { id: number; base_id: number; star: number; field_list?: { type: number }[] };
const stamp = Date.now() % 1000000;

/** 当前带 base 标记的武将 id 集合 */
const markedIds = async (): Promise<number[]> => {
  const list = (((await ask(20000, {}))?.list ?? []) as H[]);
  return list.filter((h) => (h.field_list ?? []).some((f) => Number(f.type) === TYPE_BASE)).map((h) => Number(h.id));
};
/** 服务端阵容里的武将 id 集合 */
const formationIds = async (): Promise<number[]> => {
  const pos = ((await ask(14012, { type: 0, sign: 0 })) ?? {}) as { pos_list?: { pos: number; id: number }[] };
  return (pos.pos_list ?? []).filter((x) => Number(x.id) > 0).map((x) => Number(x.id));
};
const sameSet = (a: number[], b: number[]): boolean => {
  const A = [...a].sort((x, y) => x - y);
  const B = [...b].sort((x, y) => x - y);
  return A.length === B.length && A.every((v, i) => v === B[i]);
};

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `hf_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `H${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}`);

/** 发招贤令 + 元宝，凑出一批武将 */
send(10110, { cmd: '获得物品 1000120 200' }); await wait(500);
send(10110, { cmd: '获得非绑元宝 9999999' }); await wait(500);
for (let i = 0; i < 8; i++) { await ask(30402, { type: 1, times: 10 }); await wait(220); }
const heroes = (((await ask(20000, {}))?.list ?? []) as H[]);
console.log(`  拥有武将 ${heroes.length} 个`);

console.log('\n=== ① 标记集合 == 阵容集合（初始状态）===');
let marked = await markedIds();
let form = await formationIds();
console.log(`  R20000 带 base 标记: [${marked.join(',')}]`);
console.log(`  R14012 阵容:         [${form.join(',')}]`);
check('★★ 两者一致', sameSet(marked, form), `标记${marked.length}个 vs 阵容${form.length}个`);

console.log('\n=== ② 上阵 4 个 → 标记必须跟着变 ===');
const picked = heroes.slice(0, 4);
await ask(14010, { type: 0, sign: 0, list: picked.map((h, i) => ({ pos: i + 1, id: BigInt(h.id) })) });
await wait(600);
marked = await markedIds();
form = await formationIds();
console.log(`  R20000 带 base 标记: [${marked.join(',')}]`);
console.log(`  R14012 阵容:         [${form.join(',')}]`);
check('★★ 上阵后两者仍一致', sameSet(marked, form), `${marked.length} vs ${form.length}`);
check('★★ 标记数 = 4', marked.length === 4, `${marked.length}`);
check(
  '★★ 标记的正是刚上阵那 4 个',
  picked.every((h) => marked.includes(Number(h.id))),
  ''
);

console.log('\n=== ③ 下阵（清空）→ 标记必须清零 ===');
await ask(14010, { type: 0, sign: 0, list: [] }); await wait(600);
marked = await markedIds();
form = await formationIds();
console.log(`  清空后 标记=[${marked.join(',')}]  阵容=[${form.join(',')}]`);
check('★ 下阵后标记清零', marked.length === 0, `${marked.length} 个`);
check('★ 标记与阵容仍一致', sameSet(marked, form), '');

console.log('\n=== ④ 重新上阵 6 个 → 展示位正好填满 ===');
await ask(14010, {
  type: 0,
  sign: 0,
  list: heroes.slice(0, 6).map((h, i) => ({ pos: i + 1, id: BigInt(h.id) })),
});
await wait(600);
marked = await markedIds();
console.log(`  标记数 = ${marked.length}（「武将展示」有 6 格）`);
check('★★ 6 个展示位都能填满', marked.length === 6, `${marked.length}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
