/**
 * 大汉皇陵：自动探索直到打赢所有守陵卫 → 首领 → 下一层。
 * 验证完整闭环，而不是只测前几个包。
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
const log = new Map<number, Record<string, unknown>>();
/**
 * ★ 每个协议收到的**次数**。
 *   直接 `log.get(cmd)` 会读到**上一次**的包 —— 拉快照后立刻读会拿到旧网格，
 *   导致测试一直重复处理同一格（实测踩过：254 次都在猜拳同一格）。
 */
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

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: '1', pf: 'release', zoneid: 1 }); await wait(500);
send(10006, { rid: 100000000027n, time: Date.now(), ticket: '', currentpf: 'release' }); await wait(1500);

/** 拉一次快照（★ 必须等到**新包**，否则读到的是旧网格） */
async function snap(): Promise<any> {
  const before = hits.get(11060) ?? 0;
  send(11060, { sign: 1 });
  for (let i = 0; i < 15 && (hits.get(11060) ?? 0) === before; i++) await wait(60);
  return log.get(11060) as any;
}

let s = await snap();
const ETYPE: Record<number, string> = { 0: '空', 1: '守陵卫', 2: '采集', 3: '答题', 4: '对话', 5: '猜拳', 6: 'buff', 7: '商贩', 8: '首领' };
console.log(`起始: 层=${s?.cur_layer} 网格=${(s?.grid_list ?? []).length} 格  武将=${(s?.hero_list ?? []).length} 人`);

let step = 0;
let gathered = 0;
let quizzed = 0;
let rpsed = 0;
let killed = 0;
let bossKilled = 0;
/** 挑战失败次数（1v1 打不过会扣血，血量归零就不能再用该武将） */
let failed = 0;

while (step < 260) {
  if (step <= 12) {
    const gs = (s?.grid_list ?? []) as any[];
    console.log(
      '  [step ' +
        step +
        '] 解锁 ' +
        gs.filter((g) => g.is_open).length +
        ' 格, 待处理 ' +
        gs.filter((g) => g.is_open && !g.is_fin).length +
        ' | 目标=' +
        JSON.stringify(
          (gs.find((g) => g.is_open && !g.is_fin) ?? {}) as Record<string, unknown>,
          (k, v) => (typeof v === 'bigint' ? String(v) : v)
        )
    );
  }
  step++;
  s = await snap();
  const grid = (s?.grid_list ?? []) as any[];
  const open = grid.filter((g) => g.is_open);
  /** 优先级：守陵卫/首领 > 未完成的可交互格 > 任意未完成格 */
  const target =
    open.find((g) => (g.etype === 1 || g.etype === 8) && !g.is_fin) ??
    open.find((g) => g.etype !== 0 && !g.is_fin) ??
    open.find((g) => !g.is_fin);
  if (!target) {
    console.log(`\n第 ${step} 步: 没有可探索的格子（已解锁 ${open.length} 格，全部完成）`);
    break;
  }
  if (target.etype === 1 || target.etype === 8) {
    const before = hits.get(11077) ?? 0;
    send(11077, { grid_id: target.id });
    for (let i = 0; i < 10 && (hits.get(11077) ?? 0) === before; i++) await wait(60);
    const r = log.get(11077) as any;
    if (r?.res === 1) {
      if (target.etype === 1) killed++;
      else bossKilled++;
      console.log(`  击杀 ${ETYPE[target.etype]} grid=${target.id}（累计 ${killed + bossKilled} 个）`);
    } else {
      failed++;
      if (failed <= 3) console.log(`  挑战失败 grid=${target.id}: ${r?.msg ?? ''}`);
    }
  } else if (target.etype === 2) {
    send(11091, { grid_id: target.id }); await wait(220);
    gathered++;
  } else if (target.etype === 3) {
    send(11069, { grid_id: target.id }); await wait(200);
    send(11070, { grid_id: target.id, answer: 1 }); await wait(220);
    quizzed++;
  } else if (target.etype === 5) {
    const before = hits.get(11074) ?? 0;
    send(11074, { grid_id: target.id, bet: 1, guess: 0 });
    for (let i = 0; i < 10 && (hits.get(11074) ?? 0) === before; i++) await wait(60);
    const rr = log.get(11074) as any;
    if (rpsed < 4) console.log(`  [猜拳] grid=${target.id} is_fin=${target.is_fin} res=${rr?.res} 对手=${rr?.tar_guess} msg=${rr?.msg ?? ''}`);
    rpsed++;
  } else {
    /** 空 / 对话 / buff / 商贩：统一用 11063 探索 */
    send(11063, { grid_id: target.id }); await wait(200);
  }
}

s = await snap();
const grid = (s?.grid_list ?? []) as any[];
console.log(`\n=== 结果（走了 ${step} 步）===`);
console.log(`层数=${s?.cur_layer}  击杀=${s?.kill_num}  已解锁=${grid.filter((g) => g.is_open).length}/${grid.length}`);
console.log(`已完成的格: ${grid.filter((g) => g.is_fin).length}`);
console.log(`挑战失败 ${failed} 次`);
console.log(`采集 ${gathered} 次 / 答题 ${quizzed} 次 / 猜拳 ${rpsed} 次 / 击杀守陵卫 ${killed} 个 / 首领 ${bossKilled} 个`);
const heroes = (s?.hero_list ?? []) as any[];
console.log(`武将血量: ${heroes.map((h) => `${h.name}=${h.hp}/${h.hp_max}`).join(' ')}`);
const prog = s?.kill_process_list ?? [];
console.log(`击杀进度档位: ${prog.map((p: any) => `${p.num}${p.status ? '✓' : ''}`).join(' ')}`);
client.close();
process.exit(0);
