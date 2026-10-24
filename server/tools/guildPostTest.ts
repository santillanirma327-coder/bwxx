/**
 * 军团职位编码诊断（`R18000`/`R18001` 的 `post` 字段）。
 *
 * ## 用户报的问题
 * 「我是团长却不显示。下面的按钮我就没有办法用」——截图里
 * 「团长：牧冬」但头像下方的**职位是空白**。
 *
 * ## 根因（编码不一致）
 * ```
 * 客户端 GuildConst.Positions = { Member:10, Elder:60, ScoutLeader:80, Leader:100 }
 *                              → 10="团员" 60="长老" 80="副团长" 100="团长"
 * 服务端（旧）GUILD_POST      = { member:0, vice:1, leader:2 }
 * ```
 * 服务端发 `2` → 客户端在 `{10,60,80,100}` 里查不到 → **职位显示空白**。
 *
 * 修法：所有发给客户端的 `post` 过 `postToClient()`
 * （`leader→100`、`vice→80`、`member→10`）。
 *
 * 用法: node server/tools/guildPostTest.ts [ws://127.0.0.1:9001]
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
/** 客户端合法职位码 */
const CLIENT_POSTS: Record<number, string> = { 10: '团员', 60: '长老', 80: '副团长', 100: '团长' };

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
send(10000, { account: `gp_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `G${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}`);

/** 充够钱开军团（用户要求军团要 30 块才能开）；正确的 GM 名是「模拟后台充值」 */
send(10110, { cmd: '模拟后台充值 30' }); await wait(700);
console.log('\n=== ① 创建军团（`S18003`，不是 18002——那是搜索）===');
const cr = await ask(18003, {
  name: `军团${stamp % 10000}`,
  board: '测试宣言',
  join_type: 0,
  need_lev: 1,
  flag_id: 1,
  banner: '1',
});
console.log(`  创建: res=${cr?.res} msg="${cr?.msg ?? ''}"`);
check('★ 创建成功', Number(cr?.res) === 1, cr?.msg ?? '');
await wait(600);

console.log('\n=== ② R18000（军团详情）的 post 必须是客户端码 ===');
const info = await ask(18000, {});
const p0 = Number(info?.post ?? -1);
console.log(`  R18000 post = ${p0}  → 客户端解读为「${CLIENT_POSTS[p0] ?? '★空白（非法码）'}」`);
check(
  '★★ 团长职位显示为「团长」',
  p0 === 100,
  `post=${p0}（必须是 100；旧实现发 2 → 空白）`
);

console.log('\n=== ③ R18001（成员列表）里自己的 post 同样 ===');
const mem = await ask(18001, {});
const me = ((mem?.members ?? []) as { role_id: bigint | number; name: string; post: number }[]).find(
  (m) => Number(m.role_id) === rid
);
const p1 = Number(me?.post ?? -1);
console.log(`  成员列表里自己: name=${me?.name} post=${p1} → 「${CLIENT_POSTS[p1] ?? '★空白（非法码）'}」`);
check('★★ 成员列表里也是「团长」', p1 === 100, `post=${p1}`);
const bad = ((mem?.members ?? []) as { post: number }[]).filter((m) => CLIENT_POSTS[Number(m.post)] === undefined);
check('★ 列表里没有非法职位码', bad.length === 0, bad.length ? `${bad.length} 个非法` : '');

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
