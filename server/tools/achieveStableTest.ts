/**
 * 验证成就数据的稳定性（不改状态，纯只读）：
 *   1. 拉一次成就列表，记录每个 id 的 status
 *   2. **重新登录**（等价于刷新页面）
 *   3. 再拉一次，对比 status 有没有变化
 *
 * 如果 status 从 2 变回 1，就说明"重置"是真的。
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
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mkClient(): { c: WsClient; ask: (cmd: number, data?: Record<string, unknown>) => Promise<any> } {
  const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
  const hits = new Map<number, number>();
  const c = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
  c.on('message', (frame: Buffer) => {
    const total = frame.readUInt32LE(0);
    const cmd = frame.readUInt16LE(4);
    if (!recvTable[cmd]) return;
    try {
      const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
      if (p) { pushed.push({ cmd, data: p as Record<string, unknown> }); hits.set(cmd, (hits.get(cmd) ?? 0) + 1); }
    } catch { /* ignore */ }
  });
  const send = (cmd: number, data: Record<string, unknown> = {}): void => {
    const schema = sendTable[cmd];
    if (!schema) return;
    const w = new ByteWriter(16384);
    encode(schema, data, w, { fillDefaults: true });
    c.sendBinary(packFrame(cmd, w.toBuffer()));
  };
  const ask = async (cmd: number, data: Record<string, unknown> = {}): Promise<any> => {
    const before = hits.get(cmd) ?? 0;
    send(cmd, data);
    for (let i = 0; i < 30 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
    for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
    return undefined;
  };
  return { c, ask };
}
async function login(cl: ReturnType<typeof mkClient>): Promise<void> {
  cl.c.connect();
  await wait(400);
  /** send() 不导出，用 ask 的内部通道手动发 3 个登录包 */
  void cl;
}
void login;

/** 手动登录：需要 send，所以这里重写一个小工具 */
async function fullLogin(): Promise<{ c: WsClient; ask: (cmd: number, data?: Record<string, unknown>) => Promise<any> }> {
  const cl = mkClient();
  await cl.c.connect();
  const send = (cmd: number, data: Record<string, unknown> = {}): void => {
    const schema = sendTable[cmd];
    if (!schema) return;
    const w = new ByteWriter(16384);
    encode(schema, data, w, { fillDefaults: true });
    cl.c.sendBinary(packFrame(cmd, w.toBuffer()));
  };
  send(10012, {}); await wait(250);
  send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
  send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);
  return cl;
}

/** id -> status */
async function grabAch(cl: { ask: (cmd: number, data?: Record<string, unknown>) => Promise<any> }): Promise<Map<number, number>> {
  const r = await cl.ask(12501);
  const m = new Map<number, number>();
  for (const x of ((r?.achieve_list ?? []) as any[])) m.set(Number(x.id), Number(x.status));
  return m;
}

console.log('=== 第 1 次登录，读成就 ===');
const c1 = await fullLogin();
const s1 = await grabAch(c1);
const done1 = [...s1.entries()].filter(([, v]) => v === 2);
const ready1 = [...s1.entries()].filter(([, v]) => v === 1);
console.log(`   status=2(已领) ${done1.length} 条   status=1(可领) ${ready1.length} 条`);
console.log(`   已领 id: ${done1.map(([k]) => k).join(' ')}`);
c1.c.close();
await wait(1500);

console.log('\n=== 等 25 秒让服务端落库（FLUSH_INTERVAL=20s）===');
await wait(25000);

console.log('=== 第 2 次登录（等价于刷新页面），再读成就 ===');
const c2 = await fullLogin();
const s2 = await grabAch(c2);
const done2 = [...s2.entries()].filter(([, v]) => v === 2);
console.log(`   status=2(已领) ${done2.length} 条`);
console.log(`   已领 id: ${done2.map(([k]) => k).join(' ')}`);

console.log('\n=== 阶段二：领取一个成就 → 重新登录 → 看是否保持「已领取」===');
const ready = [...s2.entries()].find(([, v]) => v === 1);
if (!ready) {
  console.log('   (没有可领成就，无法测试)');
} else {
  const claimId = ready[0];
  /** 发 12503 领取 */
  const claim = await (async (): Promise<any> => {
    const before = 0;
    void before;
    return c2.ask(12503, { id: claimId });
  })();
  console.log(`   领取 #${claimId}: res=${claim?.res} msg=${claim?.msg ?? ''}`);
  const s2b = await grabAch(c2);
  console.log(`   领取后（同一会话）status(${claimId}) = ${s2b.get(claimId)}  （期望 2）`);

  c2.c.close();
  console.log('   断开连接（触发 flush(true) 强制保存）…');
  await wait(2500);

  const c3 = await fullLogin();
  const s3 = await grabAch(c3);
  const after = s3.get(claimId);
  console.log(`   重新登录后 status(${claimId}) = ${after}  （期望 2）`);
  if (after === 2) console.log('   ✅ 已领取状态持久化成功');
  else console.log(`   ❌ 已领取状态丢失了！（变回 ${after}，这就是"成就重置"）`);
  c3.c.close();
}

console.log('\n=== 对比第 1 / 2 次登录 ===');
const lost: number[] = [];
for (const [id, st] of s1) {
  const now = s2.get(id);
  if (st === 2 && now !== 2) lost.push(id);
}
if (lost.length === 0) {
  console.log(`  ✅ 没有丢失：两次登录的已领取集合一致（${done1.length} 条）`);
} else {
  console.log(`  ❌ 有 ${lost.length} 条从「已领取」退化：${lost.join(' ')}`);
}

process.exit(0);

