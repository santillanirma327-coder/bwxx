/** 九州秘境（type=7）验证：11004 列表 → 11001 进入 → 11005 扫荡 */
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
const log = new Map<number, Record<string, unknown>>();
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) {
      log.set(cmd, p);
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    }
  } catch { /* ignore */ }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const w = new ByteWriter(4096);
  encode(sendTable[cmd], data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 等新包 */
async function ask(cmd: number, data: Record<string, unknown> = {}, ms = 700): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 14 && (hits.get(cmd) ?? 0) === before; i++) await wait(60);
  return log.get(cmd) as any;
}

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);

const r = await ask(11004, { type: 7 });
const list = (r?.dungeon_list ?? []) as any[];
console.log(`① R11004(type=7 秘境副本):`);
console.log(`   关卡数=${list.length}  剩余次数=${r?.enter_count}  已购=${r?.buy_count}  今日通关=${r?.today_pass}  上限=${r?.pass_limit}`);
const his = (r?.his_list ?? []) as any[];
console.log(`   历史记录: ${his.length} 条  ${his.slice(0, 4).map((h) => `${h.dungeon_id}(count=${h.count})`).join(' ')}`);
console.log(`   前 4 关 id: ${list.slice(0, 4).map((d) => d.dungeon_id).join(' ')}`);

/* ② 读配置确认 4 大秘境 */
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/dungeon_data.json'), 'utf8'));
const fa = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/fairyland_data.json'), 'utf8'));
console.log(`\n② 配置确认:`);
console.log(`   fairyland_data#secretArea: ${Object.keys(fa.secretArea ?? {}).length} 个秘境`);
for (const [k, v] of Object.entries(fa.secretArea ?? {})) console.log(`     ${k}: ${(v as any).name} — ${(v as any).txt}`);
const t7 = Object.entries(cfg.baseConfig ?? {}).filter(([, v]) => Number((v as any).type) === 7);
console.log(`   dungeon_data 里 type=7 共 ${t7.length} 关`);

/* ③ 进第一关 */
const first = list[0]?.dungeon_id ?? 1071001;
const r1 = await ask(11001, { dungeon_id: first }, 900);
console.log(`\n③ 进入 ${first}: res=${r1?.res} msg=${r1?.msg ?? ''}`);
console.log(`   (若失败是今天的 week_day 不在 [1,5,7] 或次数/前置条件——都属于正确行为)`);

/* ④ 扫荡 */
const r5 = await ask(11005, { dungeon_id: first }, 900);
console.log(`\n④ 扫荡 ${first}: res=${r5?.res} msg=${r5?.msg ?? ''}`);

/* ⑤ 再拉一次列表看次数变化 */
const r2 = await ask(11004, { type: 7 });
console.log(`\n⑤ 再看列表: 剩余次数=${r2?.enter_count}  今日通关=${r2?.today_pass}`);
const h2 = (r2?.his_list ?? []) as any[];
const passed = h2.filter((h) => h.count > 0);
console.log(`   有通关记录: ${passed.length} 关  ${passed.slice(0, 3).map((h) => `${h.dungeon_id}×${h.count}`).join(' ')}`);

console.log(`\n(收到的包: ${[...log.keys()].sort((a, b) => a - b).join(' ')})`);
client.close();
process.exit(0);
