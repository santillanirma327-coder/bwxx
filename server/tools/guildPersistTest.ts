/**
 * 军团持久化验证（跨重启）。
 * 用法:
 *   node tools/guildPersistTest.ts create     # 建号 + 建团，打印 guild_id
 *   node tools/guildPersistTest.ts check      # 重新登录，确认军团还在
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WsClient } from '../src/net/wsClient.ts';
import { ByteReader, ByteWriter, decode, encode, packFrame } from '../src/net/codec.ts';
import type { SchemaTable } from '../src/net/codec.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const STATE = path.join(ROOT, 'data/save/_guild_persist_test.json');
const sendTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/send.json'), 'utf8')) as SchemaTable;
const recvTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/recv.json'), 'utf8')) as SchemaTable;

const mode = process.argv[2] ?? 'create';
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
const account = state.account ?? `gp_${Date.now() % 1000000}`;
const gname = state.gname ?? `持久军团${Date.now() % 10000}`;

const log = new Map<number, Record<string, unknown>>();
const client = new WsClient({ url: process.argv[3] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) log.set(cmd, p);
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(1024);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account, pf: 'release', zoneid: 1 }); await wait(500);
/** 已存在的账号会直接进游戏（10004 被拒），所以两种都处理 */
send(10004, { realm: 0, career: 0, sex: 1, name: `久${Date.now() % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
/**
 * ★ 取 rid 的顺序很重要：
 *   1. **state.rid 优先** —— 账号已存在时 `10004` 可能又给一个新 id（客户端建号流程），
 *      用它就登录到别的角色上去了（实测踩过：check 时 rid 变成 257，而军团 leader 是 255）
 *   2. 没有 state 时才用 `10004` 回的 id
 */
const rid = Number(state.rid ?? (log.get(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);
console.log(`实际使用 rid=${rid}（state.rid=${state.rid ?? '(首次)'}，10004 回的=${String((log.get(10004) as { id?: bigint })?.id ?? '无')}）`);

if (mode === 'create') {
  send(10110, { cmd: '获得非绑元宝 5000000' }, 10110); await wait(400);
  send(10110, { cmd: '设等级 60' }, 10110); await wait(400);
  send(18003, { name: gname, board: '持久化测试', join_type: 0, need_lev: 1, flag_id: 2, banner: '' });
  await wait(700);
  const r3 = log.get(18003) as any;
  send(18000, {}); await wait(400);
  const info = log.get(18000) as any;
  console.log(`创建: res=${r3?.res} msg=${r3?.msg ?? ''}`);
  console.log(`军团: id=${info?.guild_id} name="${info?.name}" lev=${info?.lev} 人数=${info?.mem_num}`);
  fs.writeFileSync(STATE, JSON.stringify({ account, rid, gname, guildId: Number(info?.guild_id ?? 0) }, null, 1));
  console.log(`状态已存到 ${path.relative(ROOT, STATE)}（重启服务端后再跑 check）`);
} else {
  send(18000, {}); await wait(500);
  const info = log.get(18000) as any;
  console.log(`check: 账号=${account} rid=${rid}`);
  console.log(`R18000: guild_id=${info?.guild_id} name="${info?.name}" lev=${info?.lev} board="${info?.board}" 人数=${info?.mem_num}/${info?.max_mem_num}`);
  const ok = Number(info?.guild_id ?? 0) === Number(state.guildId ?? 0) && String(info?.name ?? '') === String(state.gname ?? '');
  console.log(ok ? '✅ 军团在重启后仍然存在（持久化生效）' : '❌ 军团丢了（持久化没生效）');
  send(18001, {}); await wait(400);
  const ms = (log.get(18001) as any)?.members ?? [];
  console.log(`成员列表: ${ms.length} 人  ${ms.map((m: any) => m.name + '(post=' + m.post + ')').join(' ')}`);
}
client.close();
process.exit(0);
