/**
 * 写操作协议健康检查（用**新测试账号**，不碰主号存档）。
 * 遍历所有已实现协议，发最小参数，扫服务端日志里的异常。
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
const cmds = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/cmds.json'), 'utf8')) as Record<
  string,
  string[]
>;

function implementedCommands(): number[] {
  const dir = path.join(ROOT, 'src/game/modules');
  const out = new Set<number>();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of t.matchAll(/reg\.on\(NProto\.S(\d{5})/g)) out.add(Number(m[1]));
  }
  return [...out].sort((a, b) => a - b);
}

/** 跳过：登录/进场（已在前面发过）、GM（有副作用且参数特殊） */
const SKIP = new Set([10012, 10000, 10004, 10006, 10110, 10101, 10010]);

const log = new Map<number, Record<string, unknown>>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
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

if (!client.connect) throw new Error('no connect');
await client.connect();
send(10012, {}); await wait(250);
const acc = `audit_${Date.now() % 1000000}`;
send(10000, { account: acc, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `审${Date.now() % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((log.get(10004) as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);
console.log(`测试账号 ${acc} rid=${rid}\n`);

const list = implementedCommands().filter((c) => !SKIP.has(c));
console.log(`逐个发送 ${list.length} 个已实现协议（带最小参数）…`);

/** 常用 id 探测：给一个尽量有效的 id，避免全部因为"不存在"提前 return（那样测不到深层逻辑） */
const heroes = ((log.get(20000) as any)?.list ?? []) as any[];
const heroId = Number(heroes[0]?.id ?? 1);
const items = ((log.get(17000) as any)?.items ?? []) as any[];
const itemId = Number(items[0]?.id ?? 0);

for (const cmd of list) {
  const name = (cmds[String(cmd)] ?? []).join('/');
  // 通用参数填充：凡是名字里带 id 的都塞一个有效 id
  const schema = sendTable[cmd] ?? [];
  const arg: Record<string, unknown> = {};
  for (const f of schema) {
    if (f.name === 'id' || f.name === 'hero_id') arg[f.name] = heroId;
    else if (f.name === 'item_id' || f.name === 'eqm_id') arg[f.name] = itemId;
    else if (f.name === 'level' || f.name === 'lev' || f.name === 'times' || f.name === 'num') arg[f.name] = 1;
    else if (f.name === 'sign' || f.name === 'type' || f.name === 'color' || f.name === 'page') arg[f.name] = 1;
    else if (f.name === 'pos' || f.name === 'grid_id') arg[f.name] = 1;
  }
  send(cmd, arg);
  await wait(120);
  void name;
}
await wait(1500);
console.log('全部发完，检查服务端日志（异常会以 [ERROR] 记录）');
client.close();
process.exit(0);
