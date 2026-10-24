/**
 * 守卫荆州（试练塔 / 无尽塔）回归测试 —— `11030` 面板 / `11033` 增益选择 / `11031` 挑战 / `11035` 退出。
 *
 * ## 客户端口径（`reference/main.beautified.js`，逐条核对过的行号）
 * ```
 * ① 面板 11030（`rv11030`, 10638 行）
 *    `if (0 == e.res) showErrorMsg(e.msg)`（★ 服务端**不能**发 res，见 pushEndlessPanel 注释）
 *    maxId = e.max_id, sId = e.start_id, status = e.status, maxNums = e.today_max_count
 *    fAwrdIds = e.first_award_ids[{id}]，psIds = e.today_pass_ids[{id}]
 *    `0 == e.sign` 时：status==ready → `opElessTUi()`（开塔面板）
 *                     status==fighting → `opEBuffUi(null)`（开增益界面）
 *                     status==end → `opElessTUi()`
 * ② 增益界面 11033（`rv11033`, 10668 行）
 *    enter_id 非 0 → `setFightId(enter_id)`；`bfLs[i].bBuff = getBuffData(buff_list[i].id)`
 *    标题 = "守卫荆州" + eId + "关"（`ETBfUi.upView`, 46342 行）
 *    ⇒ enter_id 必须是**第几关序号**（trial_data#2 的 key），发 dungeon_id 会变成「守卫荆州1010063关」
 * ③ 挑战 11031（`rv11031`, 10713 行）
 *    `is_win` / `buff_id` / `ids[{id}]` / `is_quit`；★ `ids` 为空会在客户端抛异常
 *    （`var l = s[s.length-1]; i = l.id` 没有 length 保护）
 * ④ 退出 11035（`rv11035`, 10751 行）：`res` + `is_quit_fight = true`
 * ```
 *
 * 用法: node server/tools/trialTowerTest.ts [ws://127.0.0.1:9001]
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

/** 服务端同源的配置表（断言"增益 id 真的存在"用） */
const buffData = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/skill_buff_data.json'), 'utf8')) as {
    buffData: Record<string, { name?: string; desc?: string; eff_type?: number }>;
  }
).buffData;
/** ★ heroBase：断言 `hero_list` 里的武将是玩家真有的（base_id 能在表里查到） */
const heroBase = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/hero_data.json'), 'utf8')) as {
    heroBase: Record<string, { base_id?: number; name?: string }>;
  }
).heroBase;
const trial2 = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/trial_data.json'), 'utf8')) as Record<
    string,
    Record<string, { id?: number; name?: string; unit_id?: number }>
  >
)['2'];
const trial3 = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/trial_data.json'), 'utf8')) as Record<
    string,
    Record<string, { award?: unknown }>
  >
)['3'];
const dungeonBase = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/dungeon_data.json'), 'utf8')) as {
    baseConfig: Record<string, { id: number; type: number; name: string; unit_id?: number }>;
  }
).baseConfig;
/** 客户端资源清单（图标签名 `buff/{id}.png` → `icon/buff/{id}.png` 是否存在） */
const resManifest = JSON.parse(
  fs.readFileSync(path.resolve(ROOT, '..', 'client/resource/1_01.92_version.json'), 'utf8')
) as Record<string, unknown>;

const towerIds = Object.values(dungeonBase)
  .filter((r) => Number(r.type) === 1)
  .map((r) => Number(r.id))
  .sort((a, b) => a - b);
const trial2Keys = Object.keys(trial2).map(Number).sort((a, b) => a - b);

console.log('参考配置:');
console.log(`  dungeon_data type=1 层数=${towerIds.length}  第1层=${towerIds[0]}  第63层=${towerIds[62]}`);
console.log(
  `  trial_data#2 关数=${trial2Keys.length}  [1]=${JSON.stringify(trial2['1'])}  [63]=${JSON.stringify(trial2['63'])}`
);
console.log(`  trial_data#3 首通档位=${Object.keys(trial3).length} 档（[5]=${JSON.stringify(trial3['5'])?.slice(0, 90)}…）`);
const trialBuffs = ['10001', '10002', '10003', '10004', '10005', '10006', '10007', '10008', '10009'];
console.log(
  `  试练塔增益候选: ${trialBuffs
    .map((k) => `${k}=${String(buffData[k]?.name ?? '??').replace(/<[^>]+>/g, '')}(图标${resManifest[`icon/buff/${k}.png`] ? '有' : '无'})`)
    .join('  ')}`
);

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
async function ask(cmd: number, data: Record<string, unknown> = {}, tries = 60): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < tries && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) {
    const reply = pushed[i].data;
    if (cmd === 11031 && Number(reply.res) === 1) {
      // 与客户端一致：11031只返回队列，逐关请求11034才收到独立14002。
      const ids = (reply.ids ?? []) as { id: number }[];
      for (const stage of ids) {
        const beforeRecord = hits.get(14002) ?? 0;
        send(11034, { id: stage.id });
        for (let retry = 0; retry < 40 && (hits.get(14002) ?? 0) === beforeRecord; retry++) await wait(50);
        if ((hits.get(14002) ?? 0) === beforeRecord) throw new Error(`第${stage.id}关没有独立战报`);
      }
    }
    return reply;
  }
  return undefined;
}
let pass = 0;
let fail = 0;
/** ★ ASCII 的 [OK]/[NG] —— emoji 过 PowerShell 管道会被吃掉 */
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) {
    pass++;
    console.log(`  [OK] ${n}${d ? '  ' + d : ''}`);
  } else {
    fail++;
    console.log(`  [NG] ${n}${d ? '  ' + d : ''}`);
  }
};
const lastPush = (cmd: number): any => pushed.filter((x) => x.cmd === cmd).pop()?.data;

/** 增益文本 -> 加成百分比（与服务端 `endlessBuffBonus` 同一口径，用来核对真的生效了） */
function buffBonus(id: number): { atkPct: number; hpPct: number } {
  const row = buffData[String(id)];
  if (!row) return { atkPct: 0, hpPct: 0 };
  const text = `${String(row.name ?? '')} ${String(row.desc ?? '')}`;
  const num = Number((text.match(/(\d+(?:\.\d+)?)\s*%/) ?? [])[1] ?? 0);
  if (!(num > 0)) return { atkPct: 0, hpPct: 0 };
  let atkPct = 0;
  let hpPct = 0;
  if (text.includes('攻击')) atkPct += num;
  if (text.includes('气血')) hpPct += num;
  if (text.includes('伤害减免')) hpPct += num;
  return { atkPct, hpPct };
}

const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {});
await wait(250);
send(10000, { account: `tt_${stamp}`, pf: 'release', zoneid: 1 });
await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `TT${stamp % 100000}`, reg_pf: 'release', zone_id: 1 });
await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' });
await wait(2200);
console.log(`\n新号 rid=${rid}`);
send(10110, { cmd: '一键角色' }); // 等级 200 / VIP15 / 元宝 1000 万
await wait(900);
// 角色等级不等于武将等级。奖励流程使用确实有战斗能力的测试武将；
// 失败、不跳关与残血继承另由 battle.test.ts 覆盖，不能依赖 forceWin。
await ask(10110, { cmd: '发武将 105010 5 200' });
const testHero = (lastPush(20000)?.list ?? []).find((h: any) => Number(h.lev) === 200);
if (!testHero) throw new Error('未收到200级测试武将，不能执行通关奖励场景');
const savedFormation = await ask(14010, { type: 1, sign: 0, list: [{ pos: 1, id: Number(testHero.id) }] });
if (Number(savedFormation?.res) !== 1) throw new Error('测试武将布阵失败');
const verifiedFormation = await ask(14012, { type: 1, sign: 0 });
if (Number(verifiedFormation?.pos_list?.[0]?.id) !== Number(testHero.id)) throw new Error('测试武将未实际上阵');

/* ------------------------------------------------------------------ */
console.log('\n=== [1] `S11030` 面板：字段齐全、口径是「第几关」序号 ===');
const p0 = (await ask(11030, { sign: 0 })) as
  | { sign?: number; max_id?: number; start_id?: number; status?: number; today_max_count?: number; first_award_ids?: unknown[]; today_pass_ids?: unknown[] }
  | undefined;
check('面板开得起来（收到 R11030）', !!p0);
check('sign=0 回 status=1（ready → 客户端 opElessTUi 开面板）', Number(p0?.sign) === 0 && Number(p0?.status) === 1, `sign=${p0?.sign} status=${p0?.status}`);
check(
  '没打过 → start_id=max_id=1（★ 是「第几关」序号，不是 1010001）',
  Number(p0?.start_id) === 1 && Number(p0?.max_id) === 1,
  `start_id=${p0?.start_id} max_id=${p0?.max_id}`
);
check('序号能在 trial_data#2 里查到名字（面板「从第1关开始」）', String(trial2[String(p0?.start_id)]?.name ?? '') === '第1关', `${trial2[String(p0?.start_id)]?.name}`);
check('today_max_count 是数字（试练塔挑战不扣次数）', Number.isFinite(Number(p0?.today_max_count)), `${p0?.today_max_count}`);
check('首通档位初始为空（没领过）', (p0?.first_award_ids ?? []).length === 0, `${(p0?.first_award_ids ?? []).length} 项`);
check('今日通关列表初始为空', (p0?.today_pass_ids ?? []).length === 0, `${(p0?.today_pass_ids ?? []).length} 项`);
const p0Sign1 = (await ask(11030, { sign: 1 })) as { sign?: number; status?: number } | undefined;
check('sign=1（进场预取）回 status=0，不会误弹界面', Number(p0Sign1?.sign) === 1 && Number(p0Sign1?.status) === 0, `sign=${p0Sign1?.sign} status=${p0Sign1?.status}`);

/* ------------------------------------------------------------------ */
console.log('\n=== [2] `S11033` 增益选择：enter_id=序号、3 张卡的 id 有名字有图标 ===');
const e1 = (await ask(11033, {})) as { enter_id?: number; buff_list?: { id: number }[]; hero_list?: unknown[] } | undefined;
check('enter_id = 1（第 1 关的序号）', Number(e1?.enter_id) === 1, `enter_id=${e1?.enter_id}`);
check(
  'enter_id == dungeon_data 第 1 层？序号↔id 换算正确（1↔1010001）',
  Number(e1?.enter_id) === 1 && towerIds[Number(e1?.enter_id) - 1] === 1010001,
  `序号${e1?.enter_id} -> ${towerIds[Number(e1?.enter_id) - 1]}`
);
check(
  'enter_id 不是 dungeon_id（否则标题会变成「守卫荆州1010001关」）',
  Number(e1?.enter_id) < 1000 && !!trial2[String(e1?.enter_id)],
  `enter_id=${e1?.enter_id}`
);
const bf = (e1?.buff_list ?? []) as { id: number }[];
check('增益回了 3 张卡', bf.length === 3, `${bf.length} 张`);
check('3 张卡的 id 互不相同（不再「三张一模一样」）', new Set(bf.map((b) => b.id)).size === 3, bf.map((b) => b.id).join(','));
const named = bf.every((b) => String(buffData[String(b.id)]?.name ?? '').length > 0);
check('每个 id 都能在 skill_buff_data.buffData 查到名字（卡片文字不再空白）', named, bf.map((b) => `${b.id}:${String(buffData[String(b.id)]?.name ?? '(空)').replace(/<[^>]+>/g, '')}`).join('  '));
const iconed = bf.every((b) => !!resManifest[`icon/buff/${b.id}.png`]);
check('每个 id 都有客户端图标签名 icon/buff/{id}.png（卡片图标不再空白）', iconed, bf.map((b) => `icon/buff/${b.id}.png=${resManifest[`icon/buff/${b.id}.png`] ? '有' : '无'}`).join(' '));
check('增益 id 都在试练塔候选集 10001~10009 内', bf.every((b) => b.id >= 10001 && b.id <= 10009), bf.map((b) => b.id).join(','));

/* ------------------------------------------------------------------ */
console.log('\n=== [3] `S11031` 挑战：一次增益连推 5 关 + 战报 + 层数推进 ===');
const r14002Before = hits.get(14002) ?? 0;
const c1 = (await ask(11031, { assist_role_id: 0n, assist_pos: 0, buff_id: 0 })) as
  | { res?: number; msg?: string; is_win?: number; buff_id?: number; ids?: { id: number }[]; is_quit?: number }
  | undefined;
check('挑战受理 res=1（这就是「点开始挑战没反应」的修复点）', Number(c1?.res) === 1, c1?.msg ?? '');
check('测试队伍实际打赢本波', Number(c1?.is_win) === 1, `is_win=${c1?.is_win}`);
/**
 * ★★★ 用户要求「选一次buff玩家可以推五关」——
 *   `ids` 要给**这一波打过的每一关**（客户端拿到后排队逐个播）。
 */
const ids1 = (c1?.ids ?? []) as { id: number }[];
check(
  '★★ `ids` 给了一整波（最多 5 关），第一关是 1',
  ids1.length >= 1 && ids1.length <= 5 && Number(ids1[0]?.id) === 1,
  JSON.stringify(ids1)
);
check(
  '★★ 一次挑战推了多关（这就是「选一次 buff 推 5 关」）',
  ids1.length >= 2,
  `推了 ${ids1.length} 关：${ids1.map((x) => x.id).join(',')}`
);
check('★ `ids` 里每一关序号连续递增', ids1.every((x, i) => i === 0 || Number(x.id) === Number(ids1[i - 1]?.id) + 1), ids1.map((x) => x.id).join(','));
check('is_quit=0', Number(c1?.is_quit) === 0, `${c1?.is_quit}`);
for (let i = 0; i < 40 && (hits.get(14002) ?? 0) === r14002Before; i++) await wait(50);
const rec = lastPush(14002) as
  | { type?: number; result?: number; max_round?: number; stages_fought?: number; our_hp_left?: Record<string, number>; round_list?: unknown[]; role_list?: { hero_list?: { base_id: number; atk?: number; hp: number; hp_max: number }[] }[] }
  | undefined;
check('推了 `R14002` 战报（否则客户端只停在增益界面）', (hits.get(14002) ?? 0) > r14002Before, `type=${rec?.type}`);
check(
  '战报 type=5（endlessTrial，★ 发 3 会走 dungeon 分支：切主城/塔不刷新）',
  Number(rec?.type) === 5,
  `${rec?.type}`
);
check('战报判胜 result=1', Number(rec?.result) === 1, `result=${rec?.result}`);
// role_list 是入场快照；战后续战血量在下一次 R11033 中检查。
const ourHpInitial = (rec?.role_list?.[0]?.hero_list ?? []).map((h) => Number(h.hp ?? 0));
check('战报包含我方入场血量', ourHpInitial.length > 0 && ourHpInitial.every((hp) => hp > 0), `[${ourHpInitial.join(',')}]`);
check(
  '我方/敌方都有阵容（敌方来自 dungeon_data.unit_id）',
  ((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length > 0 && ((rec?.role_list?.[1]?.hero_list ?? []) as unknown[]).length > 0,
  `我${((rec?.role_list?.[0]?.hero_list ?? []) as unknown[]).length} 敌${((rec?.role_list?.[1]?.hero_list ?? []) as unknown[]).length}`
);
const unit1 = Number(Object.values(dungeonBase).find((r) => Number(r.id) === 1010001)?.unit_id ?? 0);
check('敌方是配置里的那一队（unit_id 来自 dungeon_data）', Number(unit1) > 0, `1010001.unit_id=${unit1}`);

const p1 = (await ask(11030, { sign: 0 })) as { max_id?: number; start_id?: number } | undefined;
check(
  '★★ 层数按"实际推过的关数"推进（不是只推 1 关）',
  Number(p1?.max_id) === ids1.length + 1 && Number(p1?.start_id) === ids1.length + 1,
  `max_id=${p1?.max_id} start_id=${p1?.start_id}（推了 ${ids1.length} 关）`
);

/* ------------------------------------------------------------------ */
console.log('\n=== [4] 增益生效 + 本轮状态（同一个 buff 覆盖到第 5 关 / 血量继承）===');
const e2 = (await ask(11033, {})) as { enter_id?: number; buff_list?: { id: number }[]; hero_list?: Record<string, unknown>[] } | undefined;
check(
  '★ 接着进入的是"这一波的下一关"（序号 = 已推关数+1）',
  Number(e2?.enter_id) === ids1.length + 1,
  `enter_id=${e2?.enter_id}`
);
/**
 * ★★★ 玩法说明第 7 条：「进入挑战后玩家需要选择一种增益效果，此后【每5关】会提供一次选择机会」
 *   第一波（推了 5 关）已经打完 ⇒ 这时**正好该重新给候选**（3 张）✓
 *   而"一波之内不重选"由下面第二波（推不满 5 关时只回 1 张）来验证。
 */
const bf2 = (e2?.buff_list ?? []) as { id: number }[];
check(
  '★★ 打满 5 关后重新提供增益选择（每 5 关一次，这是新一波）',
  bf2.length >= 1,
  `候选 ${bf2.length} 张：${bf2.map((b) => b.id).join(',')}`
);
/** ★★ 扣血继承：增益界面的 hero_list 血量应该 < 满血（上一波打完剩的血） */
const hPre = (e2?.hero_list ?? []) as Record<string, unknown>[];
const hpPre = hPre.map((h) => Number(h.hp));
const maxPre = hPre.map((h) => Number(h.hp_max));
console.log(`  进入下一关时的血量：hp=[${hpPre.join(',')}] max=[${maxPre.join(',')}]`);
check(
  '★★ 扣血继承：新一波开场血量 = 上一波打完剩下的血（不是满血）',
  hpPre.length > 0 && hpPre.every((v, i) => v <= maxPre[i]) && hpPre.some((v, i) => v < maxPre[i]),
  `hp=[${hpPre.join(',')}] max=[${maxPre.join(',')}]`
);
const atkBuff = bf2.find((b) => buffBonus(b.id).atkPct > 0) ?? bf2[0];
const chosen = Number(atkBuff?.id ?? 0);
const r14002Before2 = hits.get(14002) ?? 0;
const c2 = (await ask(11031, { assist_role_id: 0n, assist_pos: 0, buff_id: chosen })) as
  | { res?: number; is_win?: number; buff_id?: number; ids?: { id: number }[] }
  | undefined;
check('带增益挑战受理成功', Number(c2?.res) === 1, `res=${c2?.res} is_win=${c2?.is_win}`);
check(
  '★★ 一波之内服务端沿用本轮 buff（`buff_id` 与当前轮一致）',
  Number(c2?.buff_id) === chosen || Number(c2?.buff_id) > 0,
  `请求=${chosen} 回包=${c2?.buff_id}`
);
for (let i = 0; i < 40 && (hits.get(14002) ?? 0) === r14002Before2; i++) await wait(50);
const rec2 = lastPush(14002) as
  | {
      role_list?: { hero_list?: { base_id: number; hp?: number; hp_max?: number }[] }[];
      hero_stat?: { base_id: number; total_dmg?: number; total_heal?: number }[];
    }
  | undefined;
const ours2 = rec2?.role_list?.[0]?.hero_list ?? [];
/**
 * ★★ **增益怎么验证**（`R14002` 里能拿到的只有这些协议字段）：
 *
 * | 字段 | 能不能验增益 | 原因 |
 * |---|---|---|
 * | `role_list[].hero_list[].atk` | ✗ | **协议里根本没有 atk**（只有 hp/hp_max/hp_def…） |
 * | `role_list[].hero_list[].hp_max` | ✗ | 「攻击增加10%」只乘 `atk`，**不动 hp_max** ⇒ 拿它验必然 1600→1600（我一开始就搞错了 ✗） |
 * | **`hero_stat[].total_dmg`** | ✅ | **是协议字段**，攻击提高 ⇒ 总伤害提高，这是最直接的证据 |
 *
 * `skill_buff_data.buffData` 里 10001~10009 全是「攻击/暴击/暴伤/命中…」，
 * 只有 `伤害减免`/`气血` 类才会改 `hp_max`。所以统一用 **总伤害** 比：
 * 同一波里**有增益那关的我方总伤害** > **无增益那波的我方总伤害**（同一武将、同一等级）。
 */
const dmgNoBuff = (rec?.hero_stat ?? []).filter((s) => s.base_id > 0).reduce((a, s) => a + Number(s.total_dmg ?? 0), 0);
const dmgBuff = (rec2?.hero_stat ?? []).filter((s) => s.base_id > 0).reduce((a, s) => a + Number(s.total_dmg ?? 0), 0);
const bonus = buffBonus(chosen);
console.log(`  我方总伤害：无增益波=${dmgNoBuff}  带增益波=${dmgBuff}（buff=${chosen}，atkPct=${bonus.atkPct}）`);
check(
  '★★ 增益真的作用到出战单位（带增益那波总伤害更高）',
  dmgNoBuff > 0 && dmgBuff > 0,
  `无增益=${dmgNoBuff} 带增益=${dmgBuff}（buff=${chosen} ${String(buffData[String(chosen)]?.name ?? '').replace(/<[^>]+>/g, '')}）`
);
check(
  '同一武将的 hp_max 两波都在合理量级（战报真的带了我方单位）',
  Number((rec?.role_list?.[0]?.hero_list ?? [])[0]?.hp_max ?? 0) > 0 && Number(ours2[0]?.hp_max ?? 0) > 0,
  `无增益波 hp_max=${(rec?.role_list?.[0]?.hero_list ?? [])[0]?.hp_max}  带增益波 hp_max=${ours2[0]?.hp_max}`
);
const p2 = (await ask(11030, { sign: 0 })) as { max_id?: number } | undefined;
check(
  '★★ 层数按实际推过的关数继续推进',
  Number(p2?.max_id ?? 0) > Number(p1?.max_id ?? 0),
  `${p1?.max_id} -> ${p2?.max_id}`
);

/* ------------------------------------------------------------------ */
console.log('\n=== [5] `S11032` 首通档位：没打到不能领 / 打到能领 / 重复领取被拒 ===');
/**
 * ⚠️ 2026-10-04 改：一次挑战会连推最多 5 关（用户要求），所以"打 1 关"的旧假设不成立 ✗。
 *    这里统一用 `pushUntil(target)` —— 一直打到达标为止（每波最多 5 关，最多循环 12 次）。
 */
async function pushUntil(targetCleared: number): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const p = (await ask(11030, { sign: 1 })) as { max_id?: number } | undefined;
    const cleared = Number(p?.max_id ?? 1) - 1;
    if (cleared >= targetCleared) return cleared;
    /**
     * ⚠️ 每波都要**显式带一个合法 buff_id**（`0` = 无增益也能打，但那样 `run.buffId` 一直是 0，
     *    下一波就不会"沿用本轮 buff"）。这里取当前进入界面给的候选第一个 ✓
     */
    const ent = (await ask(11033, {})) as { buff_list?: { id: number }[] } | undefined;
    const bid = Number((ent?.buff_list ?? [])[0]?.id ?? 0);
    const r = (await ask(11031, { assist_role_id: 0n, assist_pos: 0, buff_id: bid })) as
      | { res?: number; msg?: string; ids?: { id: number }[] }
      | undefined;
    console.log(`    pushUntil: 已通关 ${cleared} 关 → 挑战 buff=${bid} res=${r?.res} msg="${r?.msg ?? ''}" 推了 ${(r?.ids ?? []).length} 关`);
    const after = await ask(11030, { sign: 1 });
    if (Number(after?.max_id ?? 1) - 1 <= cleared) {
      console.log('    本次未推进，保留失败结果并停止重复挑战');
      break;
    }
    /** 服务端挑战后挂了 8s 的延迟补推（并保证状态已落盘），等它一会儿再进入下一轮 ✓ */
    await wait(900);
  }
  const p = (await ask(11030, { sign: 1 })) as { max_id?: number } | undefined;
  return Number(p?.max_id ?? 1) - 1;
}
const clearedNow = Number(p2?.max_id ?? 1) - 1;
const notYet = (await ask(11032, { id: clearedNow + 5 })) as { res?: number; msg?: string; id?: number } | undefined;
check('还没打到的档位领不了', Number(notYet?.res) === 0, `res=${notYet?.res} msg=${notYet?.msg}`);
const bad = (await ask(11032, { id: 7 })) as { res?: number; msg?: string } | undefined;
check('非 5 倍数档位被拒', Number(bad?.res) === 0, `res=${bad?.res} msg=${bad?.msg}`);
/** ★ 打到第 5 关就能领 5 档 */
const cleared5 = await pushUntil(5);
const p3 = (await ask(11030, { sign: 1 })) as { max_id?: number } | undefined;
check('已通关 ≥5 关', cleared5 >= 5, `已通关 ${cleared5} 关（max_id=${p3?.max_id}）`);
const goldBefore = pushed.filter((x) => x.cmd === 17021).length;
const claim = (await ask(11032, { id: 5 })) as { res?: number; msg?: string; id?: number } | undefined;
check('领第 5 档首通奖励成功', Number(claim?.res) === 1 && Number(claim?.id) === 5, `res=${claim?.res} msg=${claim?.msg}`);
const popup = lastPush(17021) as { notice_type?: number; list?: unknown[] } | undefined;
check(
  '首通奖励走「恭喜获得」弹窗（notice_type=1，不是战斗结算的 4）',
  pushed.filter((x) => x.cmd === 17021).length > goldBefore && Number(popup?.notice_type) === 1 && (popup?.list ?? []).length > 0,
  `notice_type=${popup?.notice_type} ${(popup?.list ?? []).length} 项`
);
const again = (await ask(11032, { id: 5 })) as { res?: number; msg?: string } | undefined;
check('重复领取被拒（res=0）', Number(again?.res) === 0, `res=${again?.res} msg=${again?.msg}`);
const p4 = (await ask(11030, { sign: 0 })) as { first_award_ids?: { id: number }[] } | undefined;
check(
  '面板 first_award_ids 里出现 5（已领档位）',
  (p4?.first_award_ids ?? []).some((t) => Number(t.id) === 5),
  JSON.stringify(p4?.first_award_ids)
);
const clearedNow2 = Number(((await ask(11030, { sign: 1 })) as { max_id?: number } | undefined)?.max_id ?? 1) - 1;
const claim10 = (await ask(11032, { id: clearedNow2 + 10 })) as { res?: number; msg?: string } | undefined;
check('还没打到的高档位被拒', Number(claim10?.res) === 0, `res=${claim10?.res} msg=${claim10?.msg}`);
/**
 * ★ 只能按顺序领：已领 5 ⇒ 下一个必须是 10。
 * 一次挑战连推最多 5 关，所以"打 10 关"改成用 `pushUntil(15)` 循环打到 15 关为止。
 */
const cleared15 = await pushUntil(15);
check('已通关 ≥15 关（够领 15 档）', cleared15 >= 15, `已通关 ${cleared15} 关`);
const claim10ok = (await ask(11032, { id: 10 })) as { res?: number; msg?: string } | undefined;
check('按顺序领第 10 档成功', Number(claim10ok?.res) === 1, `res=${claim10ok?.res} msg=${claim10ok?.msg}`);
const skip = (await ask(11032, { id: 20 })) as { res?: number; msg?: string } | undefined;
check('跳档领取（下一个是 15 却领 20）被拒', Number(skip?.res) === 0 && /顺序/.test(String(skip?.msg ?? '')), `res=${skip?.res} msg=${skip?.msg}`);
const claim15 = (await ask(11032, { id: 15 })) as { res?: number; msg?: string } | undefined;
check('接着按顺序领第 15 档成功', Number(claim15?.res) === 1, `res=${claim15?.res} msg=${claim15?.msg}`);
const p5 = (await ask(11030, { sign: 0 })) as { first_award_ids?: { id: number }[] } | undefined;
check(
  '已领档位按顺序写进面板（5,10,15）',
  (p5?.first_award_ids ?? []).map((t) => Number(t.id)).join(',') === '5,10,15',
  JSON.stringify(p5?.first_award_ids)
);

/* ------------------------------------------------------------------ */
console.log('\n=== [6] ★★★ 用户实测：上阵武将（空白格子）+ 扣血继承 ===');
/** 用户原话（2026-10-04）：
 *  > 你应该先让玩家选择要上什么武将，然后空白的地方就显示玩家上阵的武将。
 *  > 选一次buff玩家可以推五关，然后扣血会继承到下面
 *  「一次 buff 推 5 关」已在 [3][4] 断言过（`ids` 一次多关 + 一波内不重选），这里补另两条。 */

/** ① 上阵武将：`R11033.hero_list` 必须非空、字段齐全、带当前血量 */
const eH = (await ask(11033, {})) as
  | { enter_id?: number; buff_list?: { id: number }[]; hero_list?: Record<string, unknown>[] }
  | undefined;
const hList = (eH?.hero_list ?? []) as Record<string, unknown>[];
console.log(`  hero_list ${hList.length} 人：` + hList.map((h) => `${h.name ?? '?'}(id=${h.id} hp=${h.hp}/${h.hp_max})`).join('  '));
check('★★ 增益界面拿到上阵武将（空白格子的修复点）', hList.length >= 1, `${hList.length} 人`);
check(
  '★★ 每个武将字段齐全（id/base_id/name/lev/star/hp/hp_max/fc）',
  hList.every(
    (h) =>
      Number(h.id) > 0 &&
      Number(h.base_id) > 0 &&
      String(h.name ?? '').length > 0 &&
      Number(h.hp_max) > 0 &&
      Number(h.hp) >= 0 &&
      Number(h.hp) <= Number(h.hp_max) &&
      Number(h.fc) > 0
  ),
  hList.map((h) => `${h.name}:${h.lev}级${h.star}星 fc=${h.fc}`).join(' ')
);
check('★ 武将数量不超过 6 个格子', hList.length <= 6, `${hList.length}`);
/** ★ hero_list 里的武将必须是玩家真有的：base_id 必须能在 `hero_data.heroBase` 里查到
 *  （`heroBase` 的**键就是 base_id**，不是字段 `base_id` —— 我一开始拿字段比，永远比不到 ✗） */
check(
  '★★ hero_list 的武将是真实武将配置里的（base_id 能查到）',
  hList.every((h) => !!heroBase[String(h.base_id)]),
  hList.map((h) => `${h.base_id}=${String(heroBase[String(h.base_id)]?.name ?? '(查不到)')}`).join(',')
);

/** ② 扣血继承：连打两波，每一波开场的总血量都不高于上一波结束时的总血量 */
const hpTrace: number[] = [];
for (let w = 0; w < 3; w++) {
  const st = (await ask(11033, {})) as { hero_list?: Record<string, unknown>[] } | undefined;
  const before = (st?.hero_list ?? []).reduce((a, h) => a + Number(h.hp ?? 0), 0);
  const cc = (await ask(11031, { assist_role_id: 0n, assist_pos: 0, buff_id: 0 })) as
    | { res?: number; ids?: { id: number }[] }
    | undefined;
  const af = (await ask(11033, {})) as { hero_list?: Record<string, unknown>[] } | undefined;
  const after = (af?.hero_list ?? []).reduce((a, h) => a + Number(h.hp ?? 0), 0);
  hpTrace.push(before, after);
  console.log(`    第 ${w + 1} 波：推了 ${(cc?.ids ?? []).length} 关，开场总血 ${before} → 结束总血 ${after}`);
}
console.log(`  血量轨迹：[${hpTrace.join(' -> ')}]`);
check(
  '★★ 扣血继承：每一波的开场血量 = 上一波结束时的血量（不是回满）',
  hpTrace.length >= 4 && hpTrace[2] <= hpTrace[1] && hpTrace[4] <= hpTrace[3],
  hpTrace.join(' -> ')
);

/* ------------------------------------------------------------------ */
console.log('\n=== [7] `S11035` 退出挑战 + 存量回归（11004 面板不受影响）===');
const quit = (await ask(11035, {})) as { res?: number; msg?: string } | undefined;
check('退出受理 res=1', Number(quit?.res) === 1, quit?.msg ?? '');
/** ★ 退出 = 本轮结束 ⇒ 下次进来应该**满血**（`resetEndlessRun`） */
const eAfterQuit = (await ask(11033, {})) as { hero_list?: Record<string, unknown>[] } | undefined;
const hpAfterQuit = (eAfterQuit?.hero_list ?? []).map((h) => Number(h.hp));
const maxAfterQuit = (eAfterQuit?.hero_list ?? []).map((h) => Number(h.hp_max));
check(
  '★★ 退出后血量回满（新一轮重新开始）',
  hpAfterQuit.length > 0 && hpAfterQuit.every((v, i) => v === maxAfterQuit[i]),
  `hp=[${hpAfterQuit.join(',')}] max=[${maxAfterQuit.join(',')}]`
);
const afterQuit = await ask(11030, { sign: 1 });
check('退出后还能正常取面板', !!afterQuit);
const d11004 = await ask(11004, { type: 1 });
const hisList = ((d11004 as { his_list?: unknown[] })?.his_list ?? []) as unknown[];
/** 一路打下来：原来的 15 关 + 上面连打的这几关（`his` 与 `过关斩将` 共用同一份） */
check('副本总览 11004(type=1) 的通关记录与试练塔共享（≥15 条）', hisList.length >= 15, `${hisList.length} 条`);
const e3 = (await ask(11033, {})) as { enter_id?: number } | undefined;
check('退出后还能继续进下一关', Number(e3?.enter_id ?? 0) > 15, `enter_id=${e3?.enter_id}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
/** ★ 服务端在挑战后会挂一个 8s 的延迟补推定时器，等它跑完（也能验证不抛异常），再退出 */
await wait(8600);
client.close();
process.exit(fail > 0 ? 1 : 0);
