/**
 * 改名链路诊断（`S12072` = 个人空间铅笔按钮的改名提交）。
 *
 * ## 客户端真相（`ChangeNameUi`，客户端 @2676936）
 * ```js
 * skinName = "resource/eui_skins/ui/setting/ChangeNameSkin.exml"
 * btnClick: okBtn → RoleCtrl.gInst().send12072(this.textDisplay.text)   // ★ 提交改名
 * setData:  rename_cnt <= 1 ? "首次更改免费哦~" : "改名需消耗200"
 * ```
 * → **`S12072 {name}` 就是改名提交**（我之前误以为它只是"重名检查"）。
 *
 * ## 服务端现状
 * `role.ts` 的 `onCheckName(ctx)` 只做**长度 + 重名**校验，**从不真的改名**！
 * 它会回 `{res:1}`（名字可用），但**不会写 `rename_cnt`、不会改数据库里的名字**
 * → 玩家点了确定，名字没变 → 「改不了名字」。
 *
 * 用法: node server/tools/renameProbe.ts [ws://127.0.0.1:9001]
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
const stamp = Date.now() % 1000000;
const NAME_A = `测${stamp % 10000}`;
const NAME_B = `试${stamp % 10000}`;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `rn_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: NAME_A, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}  初始名字=${NAME_A}`);

const roleName = async (): Promise<string> => String(((await ask(12011, {})) ?? {}).name ?? '?');
const renameCnt = async (): Promise<number> => Number(((await ask(12011, {})) ?? {}).rename_cnt ?? -1);

console.log('\n=== ① 提交改名（`S12072 {name}`）—— 这就是铅笔按钮发的 ===');
const before = await roleName();
const cntBefore = await renameCnt();
console.log(`  改名前: name=${before} rename_cnt=${cntBefore}`);
const r = await ask(12072, { name: NAME_B });
console.log(`  S12072 name=${NAME_B} → res=${r?.res} msg="${r?.msg ?? ''}"`);
await wait(600);
const after = await roleName();
const cntAfter = await renameCnt();
console.log(`  改名后: name=${after} rename_cnt=${cntAfter}`);
check('★ 名字真的改了', after === NAME_B, `${before} → ${after}（期望 ${NAME_B}）`);
check('★ rename_cnt 增加了', cntAfter > cntBefore, `${cntBefore} → ${cntAfter}`);

console.log('\n=== ② 改成已被占用的名字必须被拒 ===');
const dup = await ask(12072, { name: NAME_A });
console.log(`  改回 ${NAME_A}: res=${dup?.res} msg="${dup?.msg ?? ''}"`);
/** 自己的旧名字现在应该没人用，所以预期成功；先看行为 */
console.log(`  （${NAME_A} 是自己旧名，预期可用；res=${dup?.res}）`);

console.log('\n=== ③ 非法长度必须被拒 ===');
for (const bad of ['x', '1234567890']) {
  const rb = await ask(12072, { name: bad });
  console.log(`  name="${bad}"（${bad.length} 字）→ res=${rb?.res} msg="${rb?.msg ?? ''}"`);
  check(`★ 长度 ${bad.length} 被拒`, Number(rb?.res) === 0, rb?.msg ?? '');
  await wait(200);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
