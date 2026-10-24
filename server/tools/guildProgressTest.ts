/**
 * 军团副本：实测 R18051 / R18040 / R18050 的真实数字，
 * 并验证 dungeon 状态**跨重启**是否保留。
 *
 * 客户端进度条读的是 R18051 的 hp / hp_max：
 *   text = Math.ceil(hp / hp_max * 100) + "%"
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
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  const schema = recvTable[cmd];
  if (!schema) return;
  try {
    const p = decode(schema, new ByteReader(frame.subarray(6, 4 + total)));
    if (p) { seq.push({ cmd, data: p }); hits.set(cmd, (hits.get(cmd) ?? 0) + 1); }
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

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(600);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1800);

let r = await ask(18000);
console.log(`军团: id=${r?.guild_id} "${r?.name}" post=${r?.post}`);
if (!Number(r?.guild_id ?? 0)) {
  console.log('\n⚠️ 该账号当前没有军团 —— 先建一个再测');
  const c = await ask(18003, { name: `进度${Date.now() % 10000}`, board: '', join_type: 0, need_lev: 1, flag_id: 0, banner: '' });
  console.log(`建团 res=${c?.res}`);
}

/** 读进度 */
async function showProgress(tag: string): Promise<void> {
  const p = await ask(18050);
  const gd = await ask(18040);
  const rd = await ask(18051, { id: Number(p?.cur_id ?? 1) });
  const hp = Number(rd?.hp ?? 0);
  const hpMax = Number(rd?.hp_max ?? 0);
  const pct = hpMax > 0 ? Math.ceil((hp / hpMax) * 100) : 0;
  console.log(`\n【${tag}】`);
  console.log(`  R18050 当前章节=${p?.cur_id}`);
  console.log(`  R18051 第${rd?.id}章 hp=${hp} hp_max=${hpMax} 已击杀=${rd?.is_fin} 排行=${(rd?.rank_list ?? []).length}人`);
  console.log(`  → 客户端进度条会显示 ${pct}%（= ceil(hp/hp_max*100)）`);
  console.log(`  R18040 剩余次数=${gd?.count}/${gd?.max_count} 我的布阵=${(gd?.my_list ?? []).length}`);
  const fin = ((p?.list ?? []) as any[]).filter((x) => x.is_fin).length;
  console.log(`  已通关章节=${fin}/65`);
}

await showProgress('当前状态');

/** 挑战一次（用 18041 布阵保证能过校验） */
await ask(18041, { pos: 1, base_id: 100001 });
const f = await ask(18053, { id: 0 });
console.log(`\n挑战: res=${f?.res} 伤害=${f?.hurt} msg=${f?.msg ?? ''}`);

await showProgress('挑战一次后');
client.close();
process.exit(0);
