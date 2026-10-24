/**
 * 过关斩将 / 跑男（`11301~11313`）回归测试★ *
 * ## 用户报的问题
 * 「过关斩将不行」——塔能显示但没有层节点、底部「剩余扫荡次」0 / 购买次数 0」★ * 「奖励预 不足undefined个」。抓包只 `S11301 {is_hard:0}` —— * **服务端一 113xx 都没注册**（`defaultReply` 兜底的空  客户端渲染不出节点）★ *
 * ## 覆盖★ * ```
 *  11301 is_hard=0，200  / 当前 / 宝箱列表 / 免费次数（与 dungeon 共享进度★ *  11301 is_hard=1，200  / 独立进度
 *  11311 困难开 = 1（客户端 `diffStatus`，为 0 时困难标签点不开★ *  11302 敌方预览（普 1  / 困难双队，`base_id` 必须是真实武将，否则客户端崩★ *  11303 最低战力记录（回空 + 自己战力★ *  普通推进：S11001 通关  11301  `id`/`is_pass` 前进（★ 与副本同一份存档）
 *  11306 扫荡已通关 / 次数不足要拒★ *  11307 购买次数（普通按 costConfig 档位 20/30/40/50；困 3 档后拒绝★ *  11308 宝箱：普 = dungeon `pass_award`（打 10 层后领取，重复领要拒★ *  11304 困难挑战（双 2 场，`index_list` 必须 2 条且带双方阵容）
 *  11309/11310 困难双队布阵存取
 *  11305 回显 / 11312 res=1 / 11313 静默
 * ```
 *
 * 用法: node server/tools/rgmanTest.ts [ws://127.0.0.1:9001]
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
const hardCfg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data/config/config/hard_tower_data.json'), 'utf8')
) as Record<string, Record<string, { fc_1?: number; fc_2?: number }>>;
console.log('参考配 ');
console.log(`  hard_tower#2  层数=${Object.keys(hardCfg['2']).length}   fc_1=${hardCfg['2']['1'].fc_1} fc_2=${hardCfg['2']['1'].fc_2}`);
console.log(`  hard_tower#3  宝箱档位=${Object.keys(hardCfg['3']).length}  hard_tower#4 购买档位=${Object.keys(hardCfg['4']).length}`);

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
client.on('message', (frame: Buffer) => {
  const total = frame.readUInt32LE(0);
  const cmd = frame.readUInt16LE(4);
  if (!recvTable[cmd]) return;
  try {
    const p = decode(recvTable[cmd], new ByteReader(frame.subarray(6, 4 + total)));
    if (p) {
      pushed.push({ cmd, data: p as Record<string, unknown> });
      hits.set(cmd, (hits.get(cmd) ?? 0) + 1);
    }
  } catch {
    /* ignore */
  }
});
function send(cmd: number, data: Record<string, unknown> = {}): void {
  const schema = sendTable[cmd];
  if (!schema) return;
  const w = new ByteWriter(65536);
  encode(schema, data, w, { fillDefaults: true });
  client.sendBinary(packFrame(cmd, w.toBuffer()));
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * 发一条协议并等它的回包。
 *
 * ⚠️ **必须能按内容筛选**（2026-10-04 修抖动）：服务端会**主动补推** `R11301`
 * （过关斩将通关后按时间表连推几次），而普通/困难的推送会交错到达。
 * 原来的实现只取"最后一条收到的 R11301" ⇒ 偶发抓到**另一种模式**的那条 ✗
 * （实测报过错：断言困难进度时抓到 id=1010031 的普通层节点）。
 * 加个 `match` 参数就稳了 —— 只在**符合本次请求**的包里挑。
 */
async function ask(
  cmd: number,
  data: Record<string, unknown> = {},
  tries = 60,
  match?: (d: any) => boolean
): Promise<any> {
  const before = pushed.length;
  // 12011 is a server push; 12066 requests a fresh role snapshot.
  send(cmd === 12011 ? 12066 : cmd, data);
  for (let attempt = 0; attempt < tries; attempt++) {
    await wait(50);
    for (let i = pushed.length - 1; i >= before; i--) {
      if (pushed[i].cmd !== cmd) continue;
      if (match && !match(pushed[i].data)) continue;
      return pushed[i].data;
    }
  }
  return undefined;
}
let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) {
    pass++;
    console.log(`  [OK] ${n}${d ? '  ' + d : ''}`);
  } else {
    fail++;
    console.log(`  [NG] ${n}${d ? '  ' + d : ''}`);
  }
};

const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `rgm_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `RG${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(2200);
console.log(`\n新号 rid=${rid}`);

/** 一键角色：等级200 / VIP15 / 元宝1000万 / 铜钱1亿（过关斩将 lev 16 的进入条件） */
send(10110, { cmd: '一键角色' });
await wait(900);
const role0 = await ask(12011, {});
const gold0 = Number((role0 as { gold?: number })?.gold ?? 0);
check('读取本次完整角色资源快照', Number.isFinite(role0?.gold) && gold0 >= 10_000_000);
console.log(`  元宝=${gold0}`);

/** 初始武将（困难布阵要用真实武将实 id★*/
const heroList = (await ask(20000, {}))?.list as { id: number; base_id: number }[] | undefined;
const heroId = Number(heroList?.[0]?.id ?? 0);
console.log(`  武将 ${heroList?.length ?? 0} 首个实例 id=${heroId} base_id=${heroList?.[0]?.base_id}`);

/* ------------------------------------------------------------------ */
console.log('\n===  `S11301 {is_hard:0}` 普通：1200  / 当前 / 宝箱 / 次数 ===');
const n0 = await ask(11301, { is_hard: 0 });
check(' 有应答（原来完全没注册）', !!n0, n0 ? '' : '无回 ');
check(' is_hard=0', Number(n0?.is_hard) === 0, `${n0?.is_hard}`);
check('★★ 层节点只发「当前层 ±2」的窗口（防止客户端滚动算错被夹到底部）', ((n0?.list ?? []) as unknown[]).length >= 3 && ((n0?.list ?? []) as unknown[]).length <= 5, `${((n0?.list ?? []) as unknown[]).length} 个`);
check('★★ 当前 = 1010001', Number(n0?.id) === 1010001, `${n0?.id}`);
const first = (n0?.list ?? [])[0] as { id: number; hero_base_id: number; is_pass: number } | undefined;
check('★★ 首层 id=1010001  hero_base_id 是真实武将（0 会让客户端崩', Number(first?.id) === 1010001 && Number(first?.hero_base_id) > 100000, `id=${first?.id} hero_base_id=${first?.hero_base_id}`);
check(' 宝箱列表 120 个（ 10 层一档）', (n0?.draw_list ?? []).length === 120, `${(n0?.draw_list ?? []).length} 个`);
check(' 首个宝箱 = 1010010 status 0（未达成', Number(n0?.draw_list?.[0]?.id) === 1010010 && Number(n0?.draw_list?.[0]?.status) === 0, JSON.stringify(n0?.draw_list?.[0]));
check('★★ 免费次数 2（与 typeConfig#1.count 对齐', Number(n0?.free_complete_times) === 2, `${n0?.free_complete_times}`);
check(' 购买次数 0', Number(n0?.buy_complete_times) === 0, `${n0?.buy_complete_times}`);

console.log('\n===  `S11301 {is_hard:1}` 困难 +  `S11311` 开 ===');
const h0 = await ask(11301, { is_hard: 1 });
check('★★ is_hard=1 且当前层 = 1', Number(h0?.is_hard) === 1 && Number(h0?.id) === 1, `is_hard=${h0?.is_hard} id=${h0?.id}`);
check('★★ 困难也是「当前层 ±2」窗口', ((h0?.list ?? []) as unknown[]).length >= 3 && ((h0?.list ?? []) as unknown[]).length <= 5, `${((h0?.list ?? []) as unknown[]).length} 个`);
check(' 困难首层 hero_base_id 有效', Number(h0?.list?.[0]?.hero_base_id) > 100000, `${h0?.list?.[0]?.hero_base_id}`);
check(' 困难宝箱 120 ', (h0?.draw_list ?? []).length === 120, `${(h0?.draw_list ?? []).length} 个`);
check(' 困难免费次数 2', Number(h0?.free_complete_times) === 2, `${h0?.free_complete_times}`);
const s11 = await ask(11311, {});
check('★★ 困难开 status=1  时客户端点不开困难标签', Number(s11?.status) === 1, `${s11?.status}`);

console.log('\n===  `S11302` 敌方预览 ===');
const e0 = await ask(11302, { is_hard: 0, id: 1010001 });
const g0 = (e0?.enemy_index_list ?? [])[0] as { index: number; enemy_list: { pos: number; base_id: number; realm: number }[] } | undefined;
check(' 普 res=1', Number(e0?.res) === 1, `${e0?.msg ?? ''}`);
check('★★ 普通敌 6 人（pos 1~6', (g0?.enemy_list ?? []).length === 6, `${(g0?.enemy_list ?? []).length} 人`);
check('★★ 敌方 base_id / realm 有效', (g0?.enemy_list ?? []).every((x) => Number(x.base_id) > 100000 && Number(x.realm) >= 0), JSON.stringify((g0?.enemy_list ?? [])[0]));
const e1 = await ask(11302, { is_hard: 1, id: 1 });
const groups = (e1?.enemy_index_list ?? []) as { index: number; enemy_list: unknown[] }[];
check('★★ 困难双队   × 6 人）', groups.length === 2 && groups.every((g) => g.enemy_list.length === 6), `${groups.length}  / ${groups.map((g) => g.enemy_list.length).join(',')}`);
const eBad = await ask(11302, { is_hard: 0, id: 99999999 });
check(' 不存在的关卡要拒', Number(eBad?.res) === 0, eBad?.msg ?? '');
/**  高层关卡 `unit_id` 不再 101000+层（1200  = 107300），这里护一下兜底路★*/
const eTop = await ask(11302, { is_hard: 1, id: 1200 });
const topGroups = (eTop?.enemy_index_list ?? []) as { enemy_list: { base_id: number; lev: number }[] }[];
check(
  '★★  1200 层困难预览也能出双队 6+6（单位要按配置行查，不能 101000+层推 ',
  Number(eTop?.res) === 1 && topGroups.length === 2 && topGroups.every((g) => g.enemy_list.length === 6),
  `${topGroups.map((g) => g.enemy_list.length).join(',')} 首个 base_id=${topGroups[0]?.enemy_list?.[0]?.base_id} lev=${topGroups[0]?.enemy_list?.[0]?.lev}`
);
check(
  '★★ 窗口里每个节点的 hero_base_id 都是真实武将（0 会让客户端崩在 `h.name`）',
  ((n0?.list ?? []) as { hero_base_id?: number }[]).every((x) => Number(x.hero_base_id) > 100000),
  JSON.stringify(((n0?.list ?? []) as { hero_base_id?: number }[]).map((x) => x.hero_base_id))
);

console.log('\n===  `S11303` 最低战力记 ===');
const r0 = await ask(11303, { is_hard: 0, id: 1010001 });
check(' 未通关无个人战力快照', Number(r0?.res) === 1 && Number(r0?.self_fc) === 0 && (r0?.self_record_id_list ?? []).length === 0, `self_fc=${r0?.self_fc}`);
check(' 公共最低战力为空或为真实记录', Number(r0?.minfc_role_id) === 0 || (Number(r0?.minfc_value) > 0 && (r0?.minfc_record_id_list ?? []).length > 0));

const normalBases = [105140, 205050, 405140, 105040, 105060, 105050];
// 十星队伍仅用于覆盖20层宝箱的正向流程；新手难度由newbieStageTest单独验收。
for (const base of normalBases) await ask(10110, { cmd: `发武将 ${base} 10 200` });
const prepared = ((await ask(20000, {}))?.list ?? []).filter((h: any) => Number(h.lev) === 200 && normalBases.includes(Number(h.base_id)));
if (prepared.length !== 6) throw new Error('普通塔测试队伍准备失败');
const formationReply = await ask(14010, { type: 1, sign: 0, list: prepared.map((h: any, i: number) => ({ pos: i + 1, id: Number(h.id) })) });
check('普通塔使用实际200级六人主阵容', Number(formationReply?.res) === 1);

console.log('\n===  普通推进：S11001 通关  11301 前进（★ 与副本共享进度）===');
/** 挑战必须同时 `R14002` 战报 ——少了它客户端只会跳到「征战」页不打（用户报的正是这个） */
const r14002Before = hits.get(14002) ?? 0;
/**
 * ★★★**玩家看到的塔 = `_knCn`(cp8) / 滚动 `cp7`，数据源就是 `R11301`**
 *    026-10-03 客户端控制台实测：`listCollection` 还是界面初始 `[0,0,0,0,0]`★ *    `content` 从没滚过，而屏幕上的塔有「挑 免费扫荡」按 = 只有 11301 的节点才有这些字段；
 *    `cur_length` 实测 1200 = 11301 的节点数）★ *
 * 所以通关后必须补 `R11301`，而且**要推多次**（时间表 2/6/12/20 秒）★ * 塔隐藏时 `cp7.viewport.scrollV = …` 不生效，只有落在"塔已显示"的那一次才会滚到当前层★ */
const r11301Before = hits.get(11301) ?? 0;
/**
 * ★★★**普通塔的数据源 `R11004 {type:1}`，不 `R11301`** 026-10-03 第三次修才弄明白）：
 * ```
 * 普通塔 = this.content  R11004.dungeon_data_list（updateData  showItem  定位 + scrollV★ * 困难 = this._knCn     R11301.list           （sd11301Hdr  showItem2★ * ```
 * 只推 11301 = 只刷新了**隐藏的困难塔**，玩家看到的普通塔节点与滚动一动不★ * ——用户三次反馈「进去还 45/46 层」就是这么来的★ */
const r11004T1Before = pushed.filter((x) => x.cmd === 11004 && Number((x.data as { type?: number }).type) === 1).length;
const noticeBefore = pushed.filter((x) => x.cmd === 17021).length;
const f1 = await ask(11001, { dungeon_id: 1010001 });
check(' 副本挑战成功', Number(f1?.res) === 1, f1?.msg ?? '');
for (let i = 0; i < 40 && (hits.get(14002) ?? 0) === r14002Before; i++) await wait(50);
const rec = pushed.filter((x) => x.cmd === 14002).pop()?.data as
  | { type?: number; result?: number; max_round?: number; scene_id?: number; round_list?: unknown[]; role_list?: { hero_list?: unknown[] }[] }
  | undefined;
check('★★ 挑战推送了 `R14002` 战报（缺它就只有"征战"页没有战斗）', (hits.get(14002) ?? 0) > r14002Before, `${hits.get(14002) ?? 0}`);
check('★★ 战报 type=3（`ERoundFightType.dungeon`，客户端 rMFightSta 分支在这条里', Number(rec?.type) === 3, `${rec?.type}`);
check('★★ 我方阵容非空', ((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length > 0, `${((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length} 人`);
const ourCount = ((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length;
const foeCount = ((rec?.role_list?.[1]?.hero_list ?? []) as unknown[]).length;
check(
  '★★ 敌方来自 `unit_data` 那一关的阵容（人     我方+1，与主线同一套收敛规则）',
  foeCount > 0 && foeCount <= 6 && foeCount === Math.min(6, ourCount + 1),
  `${foeCount} 人（我方 ${ourCount} 人）`
);
check('200级测试队伍真实胜利后才验证通关奖励', Number(rec?.result) === 1, `result=${rec?.result}`);
check(' 有回合数据可', ((rec?.round_list ?? []) as unknown[]).length > 0, `${((rec?.round_list ?? []) as unknown[]).length} 回合`);
check(' 场景 id  `fight_scene_data` 范围', Number(rec?.scene_id) >= 101 && Number(rec?.scene_id) <= 109, `${rec?.scene_id}`);
const notice = pushed.filter((x) => x.cmd === 17021).slice(noticeBefore).pop()?.data as { notice_type?: number } | undefined;
check('★★ 战斗奖励 `17021 notice_type=4`（结算面板读的是它，不是通用"恭喜获得"', Number(notice?.notice_type) === 4, `notice_type=${notice?.notice_type}`);
/**
 * ★★ 客户★*不会**自己重拉塔数据（`exeRunMan` 只在界面第一次创建时跑，打完只是把界面显示回来）★ *    所以服务端必须在通关后主动补推一 `R11301` ——否则玩家打到 52 层、塔还停 46 层★ */
const auto11301 = pushed.filter((x) => x.cmd === 11301).pop()?.data as { id?: number; is_hard?: number } | undefined;
check(
  '★★ 通关后主动补 `R11301`（塔的节 + 次数 / 「还差N关」）',
  (hits.get(11301) ?? 0) > r11301Before && Number(auto11301?.id) === 1010002,
  `补推 ${(hits.get(11301) ?? 0) - r11301Before}  id=${auto11301?.id} is_hard=${auto11301?.is_hard}`
);
/**  时间表（2/6/12/20 秒）里的第二次必须在 ~3 秒内 ——这是"塔隐藏时滚动不生 的兜★*/
const afterFirst = hits.get(11301) ?? 0;
for (let i = 0; i < 40 && (hits.get(11301) ?? 0) <= afterFirst; i++) await wait(100);
check(
  '★★ 时间表补推生效（2 秒后还会再推一次，覆盖「塔刚显示出来」的时刻 ',
  (hits.get(11301) ?? 0) > afterFirst,
  `又补推了 ${(hits.get(11301) ?? 0) - afterFirst} 次`
);
/**
 * 顺带确认 11004 也会被补推（它喂的是**另一★*列表 ——不是玩家看到的塔★ * 见上面的说明；但发一份代价很小，留着当保险）★ */
for (let i = 0; i < 20 && pushed.filter((x) => x.cmd === 11004 && Number((x.data as { type?: number }).type) === 1).length === r11004T1Before; i++) {
  await wait(50);
}
const auto11004 = pushed
  .filter((x) => x.cmd === 11004 && Number((x.data as { type?: number }).type) === 1)
  .pop()?.data as { type?: number; his_list?: unknown[]; dungeon_list?: unknown[] } | undefined;
check(
  '★★ 通关后也补推 `R11004 {type:1}`（保险；塔的真身 11301 ',
  pushed.filter((x) => x.cmd === 11004 && Number((x.data as { type?: number }).type) === 1).length > r11004T1Before &&
    Number(auto11004?.type) === 1 &&
    ((auto11004?.dungeon_list ?? []) as unknown[]).length === 1200,
  `type=${auto11004?.type} 节点=${((auto11004?.dungeon_list ?? []) as unknown[]).length} 已通关=${((auto11004?.his_list ?? []) as unknown[]).length}`
);
await wait(300);
const n1 = await ask(11301, { is_hard: 0 });
check('★★ 当前关推进到 1010002', Number(n1?.id) === 1010002, `${n1?.id}`);
check('★★ 首层 is_pass=1', Number(n1?.list?.[0]?.is_pass) === 1, `${n1?.list?.[0]?.is_pass}`);
check(
  '★★ 挑战**不消★*次数（次数是"扫荡次数"，挑战照 2 次）',
  Number(n1?.free_complete_times) === 2,
  `${n1?.free_complete_times}`
);

console.log('\n===  `S11305` 回显 / `S11306` 扫荡 / 次数限制 ===');
const st = await ask(11305, { id: 1010002, index: 1 });
check(' 11305 没有困难挑战记录时拒绝', Number(st?.res) === 0, `res=${st?.res}`);
const sw0 = await ask(11306, { is_hard: 0, id: 1010001 });
check('★★ 扫荡 1 层成', Number(sw0?.res) === 1, sw0?.msg ?? '');
check('★★ 扫荡**消★* 1 次（2  1', Number(sw0?.free_complete_times) === 1, `${sw0?.free_complete_times}`);
const swNew = await ask(11306, { is_hard: 0, id: 1010002 });
check(' 没通关的关卡不能扫', Number(swNew?.res) === 0, swNew?.msg ?? '');
/**  只允许打当前层：老层不给"挑战"（否则可以无限刷老层奖励★*/
const fOld = await ask(11001, { dungeon_id: 1010001 });
check(' 已通关的老层不能重复挑战', Number(fOld?.res) === 0, fOld?.msg ?? '');
const f2 = await ask(11001, { dungeon_id: 1010002 });
check('★★ 没扫荡次数了也能继续挑战当前层（原来会回"今日挑战次数已用 ', Number(f2?.res) === 1, f2?.msg ?? '');

console.log('\n===  `S11307` 购买次数 ===');
const b1 = await ask(11307, { is_hard: 0, buy_type: 0 });
check('★★ 普通购买成', Number(b1?.res) === 1, b1?.msg ?? '');
check(' 已购次数 = 1', Number(b1?.day_buy_complete_times) === 1, `${b1?.day_buy_complete_times}`);
check(' 剩余已购次数 = 1', Number(b1?.buy_complete_times) === 1, `${b1?.buy_complete_times}`);
await wait(300);
const goldAfterBuy = Number(((await ask(12011, {})) as { gold?: number })?.gold ?? 0);
check('★★ 扣了 20 元宝（costConfig  1 档）', gold0 - goldAfterBuy === 20, `${gold0} -> ${goldAfterBuy}`);
const f3 = await ask(11001, { dungeon_id: 1010003 });
check(' 购买后继续挑战当前层', Number(f3?.res) === 1, f3?.msg ?? '');
const hb1 = await ask(11307, { is_hard: 1, buy_type: 0 });
check('★★ 困难购买成功', Number(hb1?.res) === 1 && Number(hb1?.buy_complete_times) === 1, `res=${hb1?.res} buy=${hb1?.buy_complete_times}`);
await ask(11307, { is_hard: 1, buy_type: 0 });
const hb3 = await ask(11307, { is_hard: 1, buy_type: 0 });
check(' 困难买到 3 ', Number(hb3?.day_buy_complete_times) === 3, `${hb3?.day_buy_complete_times}`);
const hb4 = await ask(11307, { is_hard: 1, buy_type: 0 });
check('★★ 困难 4 次购买被拒（sheet4 只有 3 档）', Number(hb4?.res) === 0, hb4?.msg ?? '');

console.log('\n===  `S11304` 困难挑战（双 2 场）===');
// 困难失败分支使用初始低级武将，独立于普通塔通关队伍。
await ask(10110, { cmd: '发武将 101010 1 1' });
const lowHeroes = ((await ask(20000, {}))?.list ?? []).filter((h: any) => Number(h.lev) === 1).slice(0, 2);
if (lowHeroes.length !== 2) throw new Error('困难败局需要两名实际低级武将');
await ask(11309, { list: lowHeroes.map((h: any, i: number) => ({ type: 44 + i, pos_list: [{ pos: 1, id: h.id }] })) });
const hf = await ask(11304, { id: 1 });
check(' res=1', Number(hf?.res) === 1, hf?.msg ?? '');
check('★★ `index_list` 两条（双队）', (hf?.index_list ?? []).length === 2, `${(hf?.index_list ?? []).length} 条`);
const idx0 = (hf?.index_list ?? [])[0] as { is_win: number; s_hero_list: unknown[]; t_hero_list: unknown[] } | undefined;
check('★★ 每场都带双方阵容', (idx0?.s_hero_list ?? []).length > 0 && (idx0?.t_hero_list ?? []).length === 6, `s=${(idx0?.s_hero_list ?? []).length} t=${(idx0?.t_hero_list ?? []).length}`);
check(
  ' 两支低级单人队伍实际战败 → is_all_win=0',
  Number(hf?.is_all_win) === 0,
  `is_all_win=${hf?.is_all_win}（本服战力上限约 2000 万，见下方说明）`
);
const hAfter = await ask(11301, { is_hard: 1 });
check(' 未通关则层数不前进', Number(hAfter?.id) === 1, `${hAfter?.id}`);
const hfLocked = await ask(11304, { id: 5 });
check(' 跳关挑战被拒', Number(hfLocked?.res) === 0, hfLocked?.msg ?? '');

console.log('\n===  `S11309` / `S11310` 困难双队布阵 ===');
const se = await ask(11309, { list: [{ type: 44, pos_list: [{ pos: 1, id: heroId }] }] });
check(' 保存成功', Number(se?.res) === 1, se?.msg ?? '');
const qe = await ask(11310, {});
const q44 = ((qe?.list ?? []) as { type: number; pos_list: { pos: number; id: number }[] }[]).find((x) => Number(x.type) === 44);
check('★★ 回读布阵一', Number(q44?.pos_list?.[0]?.pos) === 1 && Number(q44?.pos_list?.[0]?.id) === heroId, JSON.stringify(q44?.pos_list));

console.log('\n===  `S11308` 宝箱（普 = dungeon pass_award 里程碑）===');
/** 打到 10 层（挑战免费；被拒就买一次再试），然后领 1010010 的宝★*/
async function pushTo(targetFloor: number): Promise<number> {
  let cur = 1010001;
  for (let guard = 0; guard < 80; guard++) {
    cur = Number((await ask(11301, { is_hard: 0 }))?.id ?? 0);
    const clearedNow = cur - 1010001;
    if (clearedNow >= targetFloor) return clearedNow;
    const r = await ask(11001, { dungeon_id: cur });
    if (Number(r?.res) !== 1) {
      const buy = await ask(11307, { is_hard: 0, buy_type: 0 });
      if (Number(buy?.res) !== 1) return clearedNow;
    }
    await wait(100);
    if (Number((await ask(11301, { is_hard: 0 }))?.id ?? 0) <= cur) return clearedNow;
  }
  return cur - 1010001;
}
let cleared = await pushTo(10);
console.log(`  已通关 ${cleared} 层`);
const n2 = await ask(11301, { is_hard: 0 });
const draw10 = ((n2?.draw_list ?? []) as { id: number; status: number }[]).find((x) => Number(x.id) === 1010010);
check('★★ 打 10 层后宝箱 可领"(status=1)', cleared >= 10 && Number(draw10?.status) === 1, `cleared=${cleared} status=${draw10?.status}`);
const d1 = await ask(11308, { is_hard: 0, id: 1010010 });
check('★★ 领取宝箱成功', Number(d1?.res) === 1, d1?.msg ?? '');
const d2 = await ask(11308, { is_hard: 0, id: 1010010 });
check(' 重复领取被拒', Number(d2?.res) === 0, d2?.msg ?? '');
const n3 = await ask(11301, { is_hard: 0 });
const draw10b = ((n3?.draw_list ?? []) as { id: number; status: number }[]).find((x) => Number(x.id) === 1010010);
check(' 领完 status=2', Number(draw10b?.status) === 2, `${draw10b?.status}`);
const d3 = await ask(11308, { is_hard: 0, id: 1010011 });
check(' 没有宝箱的关卡要拒绝', Number(d3?.res) === 0, d3?.msg ?? '');

console.log('\n===  b `S11006`  `S11308` 共享宝箱领取状 ===');
const chest20Before = ((await ask(11301, { is_hard: 0 }))?.draw_list ?? []) as { id: number; status: number }[];
check(
  '  20 档还没打  status=0',
  Number(chest20Before.find((x) => Number(x.id) === 1010020)?.status) === 0,
  `${chest20Before.find((x) => Number(x.id) === 1010020)?.status}`
);
const early = await ask(11006, { dungeon_id: 1010020 });
check(' 未通关 11006 拒绝', Number(early?.res) === 0, early?.msg ?? '');
/** 继续打到 20 层，然后用【副本面板的 11006】领这一档宝★*/
const cleared2 = await pushTo(20);
const chest20 = ((await ask(11301, { is_hard: 0 }))?.draw_list ?? []) as { id: number; status: number }[];
check('★★ 打到 20   status=1（可领）', cleared2 >= 20 && Number(chest20.find((x) => Number(x.id) === 1010020)?.status) === 1, `cleared=${cleared2}`);
const claim = await ask(11006, { dungeon_id: 1010020 });
check('★★ `S11006`（副本面板）领取成功', Number(claim?.res) === 1, claim?.msg ?? '');
const chest20After = ((await ask(11301, { is_hard: 0 }))?.draw_list ?? []) as { id: number; status: number }[];
check(
  '★★ 领完  `R11301.draw_list` 立刻 status=2（过关斩将与副本共享 `is_pass_award` ',
  Number(chest20After.find((x) => Number(x.id) === 1010020)?.status) === 2,
  `${chest20After.find((x) => Number(x.id) === 1010020)?.status}`
);
const again = await ask(11006, { dungeon_id: 1010020 });
check(' 11006 重复领取被拒', Number(again?.res) === 0, again?.msg ?? '');
const cross = await ask(11308, { is_hard: 0, id: 1010020 });
check(' 11308 也认这个已领状态（反方向同步）', Number(cross?.res) === 0, cross?.msg ?? '');

console.log('\n===  `S11312` 录像 / `S11313` 静默 ===');
const v1 = await ask(11312, { id: 1, index: 1 });
check(' 11312 res=1', Number(v1?.res) === 1, `${v1?.res}`);
const before13 = hits.get(11313) ?? 0;
send(11313, { id: 1, index: 1 });
await wait(600);
check('★★ 11313 无回包（协议表里没有 R11313', (hits.get(11313) ?? 0) === before13, `${hits.get(11313) ?? 0}`);

console.log('\n===  `S11004.his_list` 只放已通关的副本（否则客户 当前 会取最后一条）===');
const d11004 = await ask(11004, { type: 1 });
const hisList = (d11004?.his_list ?? []) as { dungeon_id: number }[];
check(
  '★★ his_list 条数 = 已通关层数（不 1200 ',
  hisList.length === cleared2 && hisList.length < 1200,
  `${hisList.length}  / 已通关 ${cleared2} 层`
);
check(
  '★★ 最后一 = 通关的最高层（客户端 `gCurDgnId()` 取它 next_id ',
  Number(hisList[hisList.length - 1]?.dungeon_id) === 1010000 + cleared2,
  `${hisList[hisList.length - 1]?.dungeon_id}`
);

console.log('\n===  过关斩将排行榜（左侧「排行前三」）===');
/** 客户端：`RankCtrl.send15001(RankConst.RankType.runningMan=4, 1, 3, true)` */
const rk4 = await ask(15001, { type: 4, page: 1, num: 50 });
const rk4list = (rk4?.list ?? []) as { role_id: unknown; name: string; val1: unknown }[];
const me4 = rk4list.find((x) => Number(x.role_id) === rid);
check('★★ `type=4`（普通）榜不再为空（原来 valueOf 没这 case  永远"暂无"', rk4list.length > 0, `${rk4list.length} 条`);
check(
  '★★ 自己进榜 val1 = 已通关层数',
  !!me4 && Number(me4.val1) >= cleared2 - 20 && Number(me4.val1) <= cleared2,
  `val1=${me4?.val1}（已通关 ${cleared2}  ${rk4list.map((x) => `${String(x.role_id)}:${String(x.val1)}`).join(' ')}`
);
check(
  ' 降序排列（val1 从大到小 ',
  rk4list.every((x, i) => i === 0 || Number(rk4list[i - 1].val1) >= Number(x.val1)),
  rk4list.map((x) => String(x.val1)).join(',')
);
const rk5 = await ask(15001, { type: 5, page: 1, num: 50 });
check(' `type=5`（试练塔）与普通同一口径', Number(rk5?.total) === Number(rk4?.total), `total=${rk5?.total} vs ${rk4?.total}`);
const rk25 = await ask(15001, { type: 25, page: 1, num: 50 });
const rk25list = (rk25?.list ?? []) as { val1: unknown }[];
check(
  ' `type=25`（困难）已实现：只放通关过的人（val1 > 0，没人通关时就是空榜显 暂无" ',
  rk25list.every((x) => Number(x.val1) > 0),
  `total=${rk25?.total} val1=${rk25list.map((x) => String(x.val1)).join(',') || '( '}`
);

console.log('\n===  GM「设过关斩将」补进度（`dungeon` 以前不落盘，老存档靠它补 ==');
const gm1 = await ask(10110, { cmd: '设过关斩将 30' });
console.log(`  GM: ${gm1?.msg ?? JSON.stringify(gm1)}`);
await wait(300);
const n30 = await ask(11301, { is_hard: 0 });
/** ★ 窗口只有 5 格 ⇒ 按 id 找节点（下标不再等于层号） */
const node30 = ((n30?.list ?? []) as { id: number; is_pass: number }[]).find((x) => Number(x.id) === 1010030);
check('★★ 设完当前层 = 1010031', Number(n30?.id) === 1010031, `${n30?.id}`);
check('★★ 第 30 层标记已通关（窗口里能找到它）', Number(node30?.is_pass) === 1, `is_pass=${node30?.is_pass} 窗口=${JSON.stringify(((n30?.list ?? []) as { id: number; is_pass: number }[]).map((x) => `${x.id}:${x.is_pass}`))}`);
const rk30 = await ask(15001, { type: 4, page: 1, num: 50 });
const me30 = ((rk30?.list ?? []) as { role_id: unknown; val1: unknown }[]).find((x) => Number(x.role_id) === rid);
/** ★ 同 type=25 那条：翻页找不到时回退 `self_val1`（测试号攒多了会掉出第 1 页） */
check('★★ 榜单 val1 跟着变成 30', Number(me30?.val1 ?? rk30?.self_val1) === 30, `${me30?.val1 ?? rk30?.self_val1}`);
const gm2 = await ask(10110, { cmd: '设过关斩将 困难 5' });
console.log(`  GM: ${gm2?.msg ?? JSON.stringify(gm2)}`);
await wait(300);
const h5 = await ask(11301, { is_hard: 1 }, 60, (d) => Number(d?.is_hard) === 1);
const stage5 = ((h5?.list ?? []) as { id: number; is_pass: number }[]).find((x) => Number(x.id) === 5);
check('★★ 困难进度也补上了（当前层 = 6，窗口里第 5 层已通关）', Number(h5?.id) === 6 && Number(stage5?.is_pass) === 1, `id=${h5?.id} 第5层is_pass=${stage5?.is_pass}`);
const rk255 = await ask(15001, { type: 25, page: 1, num: 50 });
/**
 * ★ 用 `self_val1` / `self_rank` 断言，**不靠翻榜单页**：
 *   每次跑测试都会新建一个号（`hard_pass=5`），攒够 50 个同分号之后
 *   自己就掉出第 1 页了（`num` 服务端夹到 50）→ 断言会假红。
 */
check(
  '★★ 困难榜（type=25）也开始有数据',
  Number(rk255?.self_val1) === 5 && Number(rk255?.self_rank) > 0,
  `self_val1=${rk255?.self_val1} self_rank=${rk255?.self_rank} total=${rk255?.total}`
);

console.log('\n===  ★★ VIP 任务 41「过关斩将通关10层」读的是真实层数 ===');
/**
 * 用户实测：VIP 面板里这条任务永远 `1/10`（原 `vipTaskValue()` 读的 `adv.bestLayer`
 * **字段根本不存在**）⇒ 那一档 4 个任务永远集不齐 ⇒ 官职/属性加成一直卡住
 * （用户原话：「我上面大将军了，然后这里还是绿的，而且实际上的增益也没有」）。
 *
 * 口径（2026-10-04 统一，见 `recharge.ts` 顶部）：`R12401.vip_lv` = **权威等级**
 * `player.row.vip_lev`，任务列表按它取 `vip_data#1[lv].task_list`：
 *   等级 0 = `1,14,27,40`    等级 1 = `2,15,28,41` ← 41 就是「过关斩将通关10层」
 * 所以这里先用 GM 把等级压到 1（`一键角色` 把它顶到 13 了，任务列表会是空的），
 * 再断言 41 的进度 = 真实通关层数（本场已用 `设过关斩将 30` 打到 30 层）。
 */
const gm3 = await ask(10110, { cmd: '设VIP官职 1' });
console.log(`  GM: ${gm3?.msg ?? JSON.stringify(gm3)}`);
await wait(300);
const vipInfo = (await ask(12401, {})) as
  | { vip_lv?: number; task_list?: { task_id: number; progress: number; status: number }[] }
  | undefined;
const t41 = (vipInfo?.task_list ?? []).find((x) => Number(x.task_id) === 41);
check(' 官职等级 = 1（`设VIP官职 1`', Number(vipInfo?.vip_lv) === 1, `vip_lv=${vipInfo?.vip_lv}`);
check(
  '★★ 任务 41 的进 = 真实通关层数（应  10，而不是永 1 ',
  Number(t41?.progress ?? -1) >= 10,
  `progress=${t41?.progress}`
);
check('★★ 任务 41 已达标（status=1 可领', Number(t41?.status) === 1, `status=${t41?.status}`);
/** 领掉  顺便验证官职属性真的进了战斗属性（`vipAchAttr` 之前根本不存在） */
const take41 = await ask(12403, { task_id: 41 });
check(' 领取任务 41 奖励成功', Number(take41?.res) === 1, take41?.msg ?? '');
const fHard = await ask(11304, { id: 2 });
check(' 困难只能打当前层（第 2 层未通关前打 5 层会被拒', Number(fHard?.res) === 0, fHard?.msg ?? '');

console.log('\n=== 高层真实败局不推进、不发放通关奖励 ===');
// 低级新号有新手保护；使用已完成正向流程的200级队伍挑战600级末层。
await ask(10110, { cmd: '设过关斩将 1199' });
const lossStage = 1011200;
const beforeLoss = await ask(11301, { is_hard: 0 }, 60, d => Number(d.is_hard) === 0);
check('败局测试从未通关末层开始', Number(beforeLoss?.id) === lossStage);
const resourcesBeforeLoss = await ask(12011, {});
const lossOffset = pushed.length;
const lossReply = await ask(11001, { dungeon_id: lossStage });
check('末层挑战被接受', Number(lossReply?.res) === 1, lossReply?.msg ?? '');
const lossPackets = pushed.slice(lossOffset);
const lossRecord = lossPackets.find(x => x.cmd === 14002)?.data;
check('收到本次实际失败战报', !!lossRecord && Number(lossRecord.result) === 0);
const afterLoss = await ask(11301, { is_hard: 0 }, 60, d => Number(d.is_hard) === 0);
const lastNode = (afterLoss?.list ?? []).find((x: any) => Number(x.id) === lossStage);
check('失败不推进或标记通关', Number(afterLoss?.id) === lossStage && Number(lastNode?.is_pass) === 0);
check('失败不推送通关奖励', !lossPackets.some(x => x.cmd === 17021 && Number(x.data.notice_type) === 4));
const resourcesAfterLoss = await ask(12011, {});
check('失败不增加通关资源', ['gold', 'coin', 'hero_exp'].every(key => Number.isFinite(resourcesBeforeLoss?.[key]) && resourcesBeforeLoss[key] === resourcesAfterLoss?.[key]));

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
console.log('说明: 困难双队胜负来自实际战斗；敌人暂按现有预览阵容生成，隐藏单位数值尚未校准原服。');
client.close();
process.exit(fail > 0 ? 1 : 0);
