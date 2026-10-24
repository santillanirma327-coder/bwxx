/**
 * 将军府（武将置换 `303xx`）回归测试。
 *
 * ## 用户报的问题
 * 「将军府置换也没有反应，点置换之后上面武将变成空的，再次点击就弹出来
 * 『请先保存或者取消当前置换的武将信息』」。
 * 根因：**服务端一条 `303xx` 都没注册**。
 *
 * ## 客户端机制（`scmd30302Hdr`）
 * ```js
 * if (e.change_list.length > 0) { …; this.isSave = true }   // 有待保存
 * else { this.isSave = false; i.heroDt = null }             // 空 → 清空界面
 * clickHeroItem: if (this.isSave) return showErrorMsg("请先保存或者取消当前置换的武将信息")
 * ```
 *
 * ## 玩法（客户端帮助文本）
 * 1. 消耗置换玉，只对 **4 星和 5 星**武将
 * 2. 随机转换为**同国家**的其他武将
 * 3. 新武将**继承原有武将的所有属性和装备**
 *
 * 用法: node server/tools/generalReplaceTest.ts [ws://127.0.0.1:9001]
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
const heroBase = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/hero_data.json'), 'utf8'))['heroBase'] as Record<
  string,
  { name: string; realm: number; star: number }
>;
const ITEM_JADE = 1000130;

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
type H = { id: number; base_id: number; star: number; lev: number };
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `gp_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `P${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}`);

/** 发置换玉 + 招贤令，并抽一批 4/5 星武将 */
send(10110, { cmd: `获得物品 ${ITEM_JADE} 500` }); await wait(400);
send(10110, { cmd: '获得物品 1000120 300' }); await wait(400);
send(10110, { cmd: '获得非绑元宝 9999999' }); await wait(400);
for (let i = 0; i < 6; i++) { await ask(30402, { type: 3, times: 10 }); await wait(220); }
const heroes = (((await ask(20000, {}))?.list ?? []) as H[]);
console.log(`  武将 ${heroes.length} 个，置换玉待查`);

const target = heroes.find((h) => Number(h.star) === 4 || Number(h.star) === 5);
if (!target) { console.log('  ❌ 没有 4/5 星武将，无法测试'); process.exit(1); }
const oldBase = Number(target.base_id);
const oldInfo = heroBase[String(oldBase)] ?? { name: '?', realm: -1, star: 0 };
console.log(`\n  目标武将: id=${target.id} base=${oldBase}(${oldInfo.name}) realm=${oldInfo.realm} ★${target.star}`);

console.log('\n=== ① 初始查询：change_list 必须为空 ===');
const q0 = await ask(30302, {});
const n0 = ((q0?.change_list ?? []) as unknown[]).length;
console.log(`  change_list 条数 = ${n0}`);
check('★ 初始为空', n0 === 0, `${n0}`);

console.log('\n=== ② 执行置换（`S30303`）===');
const r1 = await ask(30303, { id: BigInt(target.id) });
console.log(`  置换: res=${r1?.res} msg="${r1?.msg ?? ''}" 新 base_id=${r1?.base_id}`);
check('★ 置换成功', Number(r1?.res) === 1, r1?.msg ?? '');
const newBase = Number(r1?.base_id ?? 0);
const newInfo = heroBase[String(newBase)] ?? { name: '?', realm: -1, star: 0 };
console.log(`  换成: ${newBase}(${newInfo.name}) realm=${newInfo.realm} ★${newInfo.star}`);
check('★★ 换的是同国家武将', Number(newInfo.realm) === Number(oldInfo.realm), `${oldInfo.realm} vs ${newInfo.realm}`);
check('★★ 星级不变', Number(newInfo.star) === Number(target.star), `${target.star} vs ${newInfo.star}`);
check('★ base_id 真的变了', newBase !== oldBase, `${oldBase} → ${newBase}`);

console.log('\n=== ③ 查询必须能看到待保存的置换（这是"武将变空"的关键）===');
const q1 = await ask(30302, {});
const list1 = (q1?.change_list ?? []) as { id: number; base_id: number }[];
console.log(`  change_list = ${JSON.stringify(list1.map((x) => ({ id: Number(x.id), base_id: Number(x.base_id) })))}`);
check('★★ 有 1 条待保存', list1.length === 1, `${list1.length} 条`);
check('★ 记录的是刚置换的武将', Number(list1[0]?.id) === Number(target.id), '');
check('★ change_list 里的 base_id 是新的', Number(list1[0]?.base_id) === newBase, '');

console.log('\n=== ④ 未保存时列表保持原武将，预览由30302/30303单独提供 ===');
const mid = (((await ask(20000, {}))?.list ?? []) as H[]).find((h) => Number(h.id) === Number(target.id));
console.log(`  R20000 里该武将 base_id=${mid?.base_id} lev=${mid?.lev} ★${mid?.star}`);
check('★★ 列表身份与实际出战保持一致', Number(mid?.base_id) === oldBase, `${mid?.base_id} vs ${oldBase}`);
check('★★ 待保存武将带有置换保护', Number(mid?.replace_status) === 1, `${mid?.replace_status}`);
check('★★ 等级继承（不变）', Number(mid?.lev) === Number(target.lev), `${target.lev} vs ${mid?.lev}`);

console.log('\n=== ⑤ 重复置换应被拒（有未保存的）===');
const r2 = await ask(30303, { id: BigInt(target.id) });
console.log(`  再置换: res=${r2?.res} msg="${r2?.msg ?? ''}"`);
check('★ 重复被拒', Number(r2?.res) === 0, r2?.msg ?? '');

console.log('\n=== ⑥ 保存（`S30304`）→ 落定 + 清空待保存 ===');
const r3 = await ask(30304, { id: BigInt(target.id) });
console.log(`  保存: res=${r3?.res} msg="${r3?.msg ?? ''}"`);
check('★ 保存成功', Number(r3?.res) === 1, r3?.msg ?? '');
await wait(500);
const q2 = await ask(30302, {});
check('★ 保存后待保存清空', ((q2?.change_list ?? []) as unknown[]).length === 0, '');
const after = (((await ask(20000, {}))?.list ?? []) as H[]).find((h) => Number(h.id) === Number(target.id));
check('★★ 保存后 base_id 就是新的', Number(after?.base_id) === newBase, `${after?.base_id}`);

console.log('\n=== ⑦ 取消（`S30305`）→ 不改 base_id ===');
const t2 = heroes.find((h) => (Number(h.star) === 4 || Number(h.star) === 5) && Number(h.id) !== Number(target.id));
if (t2) {
  const b2 = Number(t2.base_id);
  await ask(30303, { id: BigInt(t2.id) });
  await wait(300);
  const rc = await ask(30305, { id: BigInt(t2.id) });
  console.log(`  取消: res=${rc?.res}`);
  check('★ 取消成功', Number(rc?.res) === 1, '');
  await wait(400);
  const now2 = (((await ask(20000, {}))?.list ?? []) as H[]).find((h) => Number(h.id) === Number(t2.id));
  console.log(`  取消后 base_id=${now2?.base_id}（原 ${b2}）`);
  check('★★ 取消后 base_id 回到原值', Number(now2?.base_id) === b2, `${now2?.base_id} vs ${b2}`);
  const q3 = await ask(30302, {});
  check('★ 取消后待保存清空', ((q3?.change_list ?? []) as unknown[]).length === 0, '');
} else {
  console.log('  （没有第二个 4/5 星武将，跳过）');
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail > 0 ? 1 : 0);
