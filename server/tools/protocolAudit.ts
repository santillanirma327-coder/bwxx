/**
 * 全协议健康检查 —— 遍历**所有已实现协议**，发最小参数请求，找出会抛异常/不回包的。
 *
 * 用法: node tools/protocolAudit.ts [ws://127.0.0.1:9001]
 * 结果写 docs/re/_raw/protocol-audit.json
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

/** 已实现协议（与 src/game/modules/index.ts 的注册保持一致，从源码里抓） */
function implementedCommands(): number[] {
  const dir = path.join(ROOT, 'src/game/modules');
  const out = new Set<number>();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of t.matchAll(/reg\.on\(NProto\.S(\d{5})/g)) out.add(Number(m[1]));
  }
  return [...out].sort((a, b) => a - b);
}

/** 只发这些“查询类”协议 —— 带副作用的一律跳过（避免改存档） */
const READ_ONLY = new Set([
  10010, 10012, 10200, 10300, 10301, 11000, 11004, 11021, 11030, 11301, 12000, 12001, 12011, 12201, 12211, 12221,
  12231, 12241, 12301, 12310, 12401, 12501, 12701, 12704, 12708, 12710, 14101, 14103, 14107, 14201, 14301, 15001,
  15006, 16000, 17000, 19000, 20000, 20001, 20007, 20013, 30001, 30101, 30401, 30501, 31001, 31003, 31004, 31301,
  31302, 31401,
]);

const log = new Map<number, Record<string, unknown>>();
const replies = new Map<number, number[]>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    log.set(cmd, p);
    const arr = replies.get(cmd) ?? [];
    arr.push(1);
    replies.set(cmd, arr);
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
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);

const list = implementedCommands().filter((c) => READ_ONLY.has(c));
console.log(`已实现协议 ${implementedCommands().length} 个，其中查询类 ${list.length} 个，逐个请求…\n`);

const results: { cmd: number; name: string; replied: boolean; fields: number }[] = [];
for (const cmd of list) {
  const before = (replies.get(cmd) ?? []).length;
  send(cmd, {});
  await wait(180);
  const after = (replies.get(cmd) ?? []).length;
  const replied = after > before;
  const payload = log.get(cmd);
  const fields = payload ? Object.keys(payload).length : 0;
  results.push({ cmd, name: (cmds[String(cmd)] ?? []).join('/'), replied, fields });
}

const noReply = results.filter((r) => !r.replied);
const emptyPayload = results.filter((r) => r.replied && r.fields === 0);
console.log(`✅ 正常回包: ${results.length - noReply.length} 个`);
console.log(`❌ 没有回包: ${noReply.length} 个  ${noReply.map((r) => r.cmd).join(' ')}`);
console.log(`⚠️ 回包但字段为空: ${emptyPayload.length} 个  ${emptyPayload.map((r) => r.cmd).join(' ')}`);

const outDir = path.join(ROOT, '..', 'docs/re/_raw');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'protocol-audit.json'), JSON.stringify(results, null, 1));
console.log(`\n明细写到 docs/re/_raw/protocol-audit.json`);
client.close();
process.exit(noReply.length > 0 ? 2 : 0);
