/**
 * 战法（`S12701`）**新号**回归测试 —— 验证「列表全量下发 + 进度/loss 正确」。
 *
 * 用户实测：「战法没显示」。
 * 根因：服务端 `R12701` 原来**只发已激活的战法** → 新号 `tactics_list = []`
 * → 面板一张卡都不显示（客户端把整个列表当卡片渲染，`status` 只是标记不参与过滤）。
 * 并且 `progress_list[].loss` 恒为 `[]`，客户端 `loss[0].num` 算不出材料需求。
 *
 * 用法: node server/tools/tacticsNewTest.ts [ws://127.0.0.1:9001]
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
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/tactics_data.json'), 'utf8')) as Record<string, unknown>;
const tRows = Object.values(cfg['tactics_data'] as Record<string, { tactics_id: number; color: number }>);
const wRows = Object.values(cfg['tactics_wake'] as Record<string, { color: number; active_min: number; loss: unknown }>);
const colors = [...new Set(tRows.map((r) => Number(r.color)))].sort((a, b) => a - b);
console.log(`配置: tactics_data ${tRows.length} 条（color ${colors.join('/')}）, tactics_wake ${wRows.length} 行`);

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
const lossLen = (l: unknown): number => (Array.isArray(l) ? l.length : Object.keys((l ?? {}) as object).length);
const stamp = Date.now() % 1000000;

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `tn_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `W${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
console.log(`\n新号 rid=${rid}（战法一个都没激活）`);

const r = await ask(12701, {});
const tl = (r?.tactics_list ?? []) as { base_id: number; status: number }[];
const pl = (r?.progress_list ?? []) as { color: number; active_num: number; active_num_max: number; progress: number; target: number; loss: unknown }[];
console.log('\n=== R12701 ===');
console.log(`  tactics_list: ${tl.length} 条（status=1 的 ${tl.filter((x) => Number(x.status) === 1).length} 条）`);
for (const p of pl) {
  console.log(`  color=${p.color}  已激活 ${p.active_num}/${p.active_num_max}  progress=${p.progress} target=${p.target}  loss 项数=${lossLen(p.loss)}`);
}

check('★ tactics_list 非空（原来恒空 → 面板无卡）', tl.length > 0, `${tl.length} 条`);
check('★ 覆盖配置里全部战法', tl.length >= tRows.length, `${tl.length} vs 配置 ${tRows.length}`);
check('★ 新号全为未激活(status=0)', tl.every((x) => Number(x.status) === 0), `${tl.filter((x) => Number(x.status) === 1).length} 条 status=1`);
check('★ progress_list 覆盖全部品质档', pl.length >= colors.length, `${pl.length} 档（配置 ${colors.length} 档）`);
check('★★ loss 不再是空数组（客户端 loss[0].num 要用）', pl.some((p) => lossLen(p.loss) > 0),
  `各档 loss 项数: ${pl.map((p) => lossLen(p.loss)).join(',')}`);
check('★ active_num_max 与配置条数一致', pl.every((p) => tRows.filter((t) => Number(t.color) === Number(p.color)).length === Number(p.active_num_max)),
  pl.map((p) => `${p.color}:${p.active_num_max}`).join(' '));

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
