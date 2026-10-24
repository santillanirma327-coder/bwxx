/**
 * 新手关可通关回归测试（`S14102` 推关）。
 *
 * ## 用户反馈
 *
 * 「你的新手关设置的太难了 新玩家只有一个曹休打不过他们」
 *
 * ## 根因
 *
 * `enemyUnits()` 原来固定 `n = min(5, ids.length, 6)` →
 * **新号只有 1 个武将，第一关就要 1 打 5**：
 * 我方 1 级曹休 攻1600/防240/血1600；敌方每个 `血≈1650`、攻击 `mon_dmg(100)×0.6=60`
 * → 被 5 个围殴，必败。
 *
 * 现行回归要求：敌人使用各关 city_mon 配置，新号不做 GM 加成。
 *
 * 用法: node server/tools/newbieStageTest.ts [ws://127.0.0.1:9001]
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
const client = new WsClient({ url: process.argv[2] ?? `ws://127.0.0.1:${process.env.WS_PORT || 19001}` });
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
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) { pass++; console.log(`  ✅ ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${d ? '  ' + d : ''}`); }
};
const stamp = Date.now();

await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `nb_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `N${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2000);

console.log(`\n新号 rid=${rid}（未做任何 GM 操作，纯新手状态）`);
const heroes = ((await (async () => { send(20000, {}); await wait(600); return pushed.filter((x) => x.cmd === 20000).pop()?.data; })())?.list ?? []) as { id: number; base_id: number; name: string; lev: number; star: number }[];
console.log(`  初始武将 ${heroes.length} 个: ${heroes.map((h) => `${h.name}(lv${h.lev}★${h.star})`).join(', ')}`);
/**
 * ★★ 2026-10-04 用户要求：「新手会给一个少女小乔」——
 *   `server/config.json` 的 `starter.heroes` 现在是 **曹休(101010) + 少女小乔(304040, 4★)**。
 *   （官方服务端代码丢了、配置表里没有这条规则，所以按用户给的规则写在 starter 里。）
 *   原来这条断言写的是"初始只有 1 个武将"。
 */
check('初始武将是曹休 + 少女小乔（2 个）', heroes.length === 2 && heroes.some((h) => Number(h.base_id) === 304040), heroes.map((h) => `${h.name}(${h.base_id})`).join(', '));

console.log('\n=== ★ 连打前 12 关，必须能过（原来第 1 关就败）===');
/**
 * ★★★ 2026-10-03 用户报「主线六百关对面的怪是你自己编的，而且打完该掉的东西都不掉」：
 *   ① 怪物必须来自 `main_guard_data.stageData[stage].city_mon`（位置#hero_base_id）
 *   ② 掉落必须真的进资源栏，并且用 `17021 notice_type=4` 推给客户端（结算面板读它）
 *   两条都在这里守。
 */
const stageCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/main_guard_data.json'), 'utf8')) as {
  stageData: Record<string, { city_mon?: string; reward?: Record<string, { base_id?: number; num?: number }>; pm_coin?: number; pm_hero_exp?: number }>;
};
const expCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/exp_data.json'), 'utf8')) as {
  '1': Record<string, { gold?: number }>;
};
const cityMonTeam = (stageNo: number): number[][] =>
  String(stageCfg.stageData[String(stageNo)]?.city_mon ?? '')
    .split(';')
    .filter(Boolean).map(s => s.split('#').map(Number))
    .sort((a, b) => a[0] - b[0]);
const walletOf = async (): Promise<{ coin: number; hero_exp: number; gold: number }> => {
  send(12066, {}); await wait(400);
  const d = (pushed.filter((x) => x.cmd === 12011).pop()?.data ?? {}) as { coin?: number; hero_exp?: number; gold?: number };
  return { coin: Number(d.coin ?? 0), hero_exp: Number(d.hero_exp ?? 0), gold: Number(d.gold ?? 0) };
};
/** `S14102 {}` 推关；结果看战报 14002 的 result */
for (let i = 1; i <= 12; i++) {
  const w0 = await walletOf();
  const noticeBefore = pushed.filter((x) => x.cmd === 17021).length;
  const packetStart = pushed.length;
  send(14102, {}); await wait(1200);
  const fresh = pushed.slice(packetStart);
  const rep = fresh.filter((x) => x.cmd === 14002).pop()?.data as
    | { result?: number; round_list?: unknown[]; role_list?: { hero_list?: { pos?: number; base_id?: number }[] }[] }
    | undefined;
  const r = fresh.filter((x) => x.cmd === 14102).pop()?.data as { res?: number; msg?: string; next_id?: number } | undefined;
  const win = Number(rep?.result ?? 0) === 1;
  const hg = ((await (async () => { send(14101, {}); await wait(400); return pushed.filter((x) => x.cmd === 14101).pop()?.data; })()) ?? {}) as { cur_id?: number };
  console.log(`  第 ${i} 次推关: 结果=${win ? '胜' : '败'} 回合数=${(rep?.round_list ?? []).length} res=${r?.res} msg=${r?.msg ?? ''} → 当前关 ${hg?.cur_id}`);
  if (!win) { check(`★ 第 ${i} 关能打赢`, false, `战报 result=${rep?.result}`); break; }
  /** ① 敌方阵容 = 配置里的 `city_mon` */
  const foes = (rep?.role_list?.[1]?.hero_list ?? []).map(h => [Number(h.pos), Number(h.base_id)]);
  const ourCount = rep?.role_list?.[0]?.hero_list?.length ?? 0;
  // The first twelve stages intentionally retain the existing newcomer exception.
  // Check the complete configured prefix, including positions and duplicate IDs.
  const want = cityMonTeam(i).slice(0, Math.min(6, ourCount + 1));
  check(
    `★★ 第 ${i} 关新手例外阵容精确对应city_mon`,
    ourCount > 0 && JSON.stringify(foes) === JSON.stringify(want),
    `敌方=${JSON.stringify(foes)} 期望=${JSON.stringify(want)}`
  );
  /** ② 掉落：资源真的涨了 + 推了 17021 notice_type=4 */
  const w1 = await walletOf();
  const notice = pushed.filter((x) => x.cmd === 17021).slice(noticeBefore).pop()?.data as { notice_type?: number; list?: unknown[] } | undefined;
  const expReward = Object.values(stageCfg.stageData[String(i)]?.reward ?? {})
    .filter(d => Number(d.base_id) === 4).reduce((n, d) => n + Number(d.num ?? 0), 0);
  const levelRewards = pushed.slice(packetStart).filter(p => p.cmd === 12075).reduce((sum, p) => {
    for (let level = Number(p.data.old_lev); level < Number(p.data.new_lev); level++)
      sum += Number(expCfg['1'][String(level)]?.gold ?? 0);
    return sum;
  }, 0);
  check(
    `★★ 第 ${i} 关铜钱精确到账（通关${expReward}+升级${levelRewards}）`,
    w1.coin - w0.coin === expReward + levelRewards,
    `铜钱 ${w0.coin} → ${w1.coin}`
  );
  check(
    `★★ 第 ${i} 关推了 17021 notice_type=4（结算面板读它）`,
    Number(notice?.notice_type) === 4 && ((notice?.list ?? []) as unknown[]).length > 0,
    `notice_type=${notice?.notice_type} ${((notice?.list ?? []) as unknown[]).length} 项`
  );
  check(`★ 第 ${i} 关有新战报且精确推进一关`, Number(r?.res) === 1 && Number(r?.next_id) === i + 1 && Number(hg?.cur_id) === i + 1);
  if (i === 12) check('★ 前 12 关全部通关', Number(hg?.cur_id) === 13, `现在第 ${hg?.cur_id} 关`);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(fail ? 1 : 0);
