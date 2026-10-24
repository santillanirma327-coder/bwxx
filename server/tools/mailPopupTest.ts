/**
 * 邮件附件领取的「恭喜获得」弹窗验证：
 *   1. GM 发一封带附件的测试邮件
 *   2. 单独领取（16002）→ 应弹一次
 *   3. 再发两封 → 一键领取（16007）→ **只弹一次**（汇总）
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
const seq: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const popups: { notice_type: number; list: { base_id: number; num: number }[] }[] = [];
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (!p) return;
    seq.push({ cmd, data: p });
    hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    if (cmd === 17021) popups.push(p as unknown as { notice_type: number; list: { base_id: number; num: number }[] });
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(8192);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 20 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = seq.length - 1; i >= 0; i--) if (seq[i].cmd === cmd) return seq[i].data;
  return undefined;
}
function report(tag: string, from: number): void {
  const n1 = popups.slice(from).filter((p) => p.notice_type === 1);
  if (n1.length > 0) {
    console.log(`  ✅ ${tag}: 弹窗 ${n1.length} 个`);
    for (const p of n1) {
      console.log(`     道具 ${(p.list ?? []).length} 种: ${(p.list ?? []).slice(0, 8).map((x) => `${x.base_id}×${x.num}`).join(' ')}`);
    }
  } else {
    console.log(`  ❌ ${tag}: 没有 notice_type=1 弹窗`);
  }
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

/* ① 发一封测试邮件 */
/** 先清掉旧邮件（避免旧格式附件干扰判断） */
await ask(10110, { cmd: '清空邮件' });
await wait(600);
console.log('① GM 邮件发送测试');
await ask(10110, { cmd: '邮件发送测试' });
await wait(600);
let list = await ask(16000);
let mails = (list?.mails ?? []) as any[];
console.log(`   邮件数=${mails.length}  ${mails.slice(0, 3).map((m) => `#${m.id}(${m.subject ?? ''})`).join(' ')}`);

/* ② 单独领取第一封 */
if (mails.length > 0) {
  let mark = popups.length;
  const target = mails[0];
  /** ★ `16002 S` 的 schema 是 `ids[{ id:int64 }]` —— 数组里是**对象**不是裸 int64 */
  const r = await ask(16002, { ids: [{ id: BigInt(target.id) }] });
  console.log(`\n② 单独领取 #${target.id}: code=${r?.code}`);
  report('单独领取', mark);
} else {
  console.log('\n② 没有邮件可领');
}

/* ③ 再发两封，一键领取 */
console.log('\n③ 再发 2 封后一键领取');
await ask(10110, { cmd: '邮件发送测试' });
await wait(400);
await ask(10110, { cmd: '邮件发送测试' });
await wait(600);
let mark2 = popups.length;
const r2 = await ask(16007);
console.log(`   一键领取: error_code=${r2?.error_code}`);
report('一键领取（应只有 1 个弹窗）', mark2);

list = await ask(16000);
mails = (list?.mails ?? []) as any[];
const unclaimed = mails.filter((m) => Number(m.attach_status ?? 0) === 0);
console.log(`\n剩余未领取邮件: ${unclaimed.length} 封`);

console.log(`\n累计 17021 弹窗 ${popups.length} 个`);
client.close();
process.exit(0);
