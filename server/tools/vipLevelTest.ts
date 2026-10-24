/**
 * ★★★ **VIP 等级口径统一** 回归测试（`R12011` / `R12401` / `S12403` / `S12405`）。
 *
 * ## 用户实测原话
 *
 * > 「然后把 VIP 等级和我实际状况不匹配修复一下，我每次一买东西或者是点击一些按钮就会变化」
 * > 「我上面是大将军下面是郎中令前一档，希望你能好好修好」
 *
 * ## 根因（曾经有**两套** VIP，各自发给客户端，客户端都当"VIP 等级"显示）
 *
 * | 值 | 存档字段 | 旧口径 | 旧下发点 |
 * |---|---|---|---|
 * | 充值 VIP | `player.row.vip_lev` | 按累计充值额 `total_yuan` 查表 | `R12011.vip_lev`（大圈）、聊天、榜单 |
 * | VIP 官职等级 | `save.vip_ach_lev` | 领完 4 个 VIP 任务升 1 级 | **`R12401.vip_lv`**（VIP 面板） |
 *
 * 买完东西走 `R12011` 推充值 VIP；一开面板走 `R12401` 又是官职等级 ⇒ **数字来回跳** ✗
 *
 * ## 客户端依据（原文片段，逐条可复核）
 *
 * ① 面板大字画的是 `vip_lv + 1`（下一档预览），进度条是**当前档**（`main.beautified.js:74798`）：
 * ```js
 * this.vipInfo.vip_lv == this.vipInfo.next_level ? (i = this.vipInfo.vip_lv, this.rightBtn.$setVisible(!1))
 *     : (this.rightBtn.$setVisible(!0), i = this.vipInfo.vip_lv + 1),
 * this.vipLevBm.text = i.toString(), ...
 * ```
 * ② `vip_data#2`（特权/加成）按 **`R12011.vip_lev`** 索引（`main.beautified.js:138691`）：
 * ```js
 * var n = VipCtrl.gInst().getTqCfg(i.vip_lev, "goldpointing_pro");
 * ```
 * ③ 角色大圈也读它（`main.beautified.js:60216`）：
 * ```js
 * for (var f in u.looks) u.looks[f].key == SettingConst.lookType.vip && (g += u.looks[f].val);
 * var y = "office/" + (g - 119) + ".png";
 * ```
 * ⇒ 官服里 `vip_data#1/#2` 的等级**就是 `R12011.vip_lev` 这一个值**，不存在第二套。
 *
 * ## 本测试断言的口径（**统一后**）
 *
 * ```
 * player.row.vip_lev  ==  R12011.vip_lev  ==  R12401.vip_lv  ==  looks[vip].val
 * ```
 * 两条腿只涨不降：① 充值 `vipLevelOf(total_yuan)`；② 领完当前档 4 个任务 → +1 级。
 *
 * ## 实测复现（用户真实存档 rid=100000000027「牧冬」，只读副本）
 *
 * ```
 * role.vip_lev = 13    total_yuan = 30008 → vipLevelOf = 13
 * recharge.vip_ach_lev = 3        ← 旧 R12401.vip_lv
 * vip_data#1[3].task_list = 4,17,30,43   ← 与用户截图那 4 个任务完全一致
 * 两值差 10 ⇒ 面板大字 VIP4（下一档）/ 大圈 V13 ⇒「上面大将军、下面郎中令」✗
 * ```
 *
 * 用法: node server/tools/vipLevelTest.ts [ws://127.0.0.1:9001]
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
const vip = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/vip_data.json'), 'utf8')) as Record<string, unknown>;
const lvRows = Object.values(vip['1'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];
const taskRows = Object.values(vip['3'] as Record<string, Record<string, unknown>>) as Record<string, unknown>[];

/** `vip_data#1[lev].task_list` → 任务 id 数组（与服务端 `vipTaskLevel` 同一读法） */
const idsOf = (lev: number): number[] => {
  const r = lvRows.find((x) => Number(x.lev) === lev);
  return String(r?.task_list ?? '').split(',').map((x) => Number(x.trim())).filter((x) => x > 0);
};
const maxLev = lvRows.reduce((a, r) => Math.max(a, Number(r.lev ?? 0)), 0);
const targetOf = (tid: number): number => Number(taskRows.find((x) => Number(x.task_id) === tid)?.value ?? 0);
/** 充值腿的等级公式（与 `recharge.ts: vipLevelOf` **必须一致**）：等级 N 需 `10*N*(N+1)/2` 元 */
const vipLevelOf = (yuan: number): number => {
  let lv = 0;
  for (let n = 1; n <= maxLev; n++) {
    if (yuan >= (10 * n * (n + 1)) / 2) lv = n;
    else break;
  }
  return lv;
};
/**
 * 限时礼包配置（`charge_time_limit_gift_data#1`）。
 * ★ 每行都有 `charge_id` 指向 `charge_data#product` 的**真金白银**商品
 *   （1001 =「五星养成礼」¥30），`price` 单位是**元** ⇒ 买它会计入累计充值。
 */
const dbGiftRows = Object.values(
  (JSON.parse(fs.readFileSync(path.join(ROOT, 'data/config/config/charge_time_limit_gift_data.json'), 'utf8'))['1'] ?? {}) as Record<string, Record<string, unknown>>
);
const firstGiftYuan = Number(dbGiftRows[0]?.price ?? 0);

console.log(`vip_data#1: lev 0~${maxLev}（满级档 task_list = ${JSON.stringify(idsOf(maxLev))} → 空表示终点）`);
console.log(`  VIP0 任务 = ${idsOf(0).join(',')}    VIP1 任务 = ${idsOf(1).join(',')}    VIP3 任务 = ${idsOf(3).join(',')}`);

const pushed: { cmd: number; data: Record<string, unknown> }[] = [];
const hits = new Map<number, number>();
const client = new WsClient({ url: process.argv[2] ?? 'ws://127.0.0.1:9001' });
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
async function ask(cmd: number, data: Record<string, unknown> = {}): Promise<any> {
  const before = hits.get(cmd) ?? 0;
  send(cmd, data);
  for (let i = 0; i < 60 && (hits.get(cmd) ?? 0) === before; i++) await wait(50);
  for (let i = pushed.length - 1; i >= 0; i--) if (pushed[i].cmd === cmd) return pushed[i].data;
  return undefined;
}
let pass = 0, fail = 0;
/** ★ 用 ASCII [OK]/[NG] —— emoji 过 PowerShell 管道会被吃掉 */
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) { pass++; console.log(`  [OK] ${n}${d ? '  ' + d : ''}`); }
  else { fail++; console.log(`  [NG] ${n}${d ? '  ' + d : ''}`); }
};

type Task = { task_id: number; progress: number; status: number };
type Role11 = { vip_lev?: number; looks?: { key: number; val: number }[] };
type Vip1 = { vip_lv?: number; task_list?: Task[] };

/**
 * ★ 一次读全"四处 VIP 数字"。
 *
 * `R12011` 是**服务端主动推**的包，客户端没有对应的 S 包 —— 所以直接看最后一次推送，
 * 不发送任何东西（发空包也无害，但没必要）。
 */
const lastPush = (cmd: number): any => pushed.filter((x) => x.cmd === cmd).pop()?.data;
async function snapshot(): Promise<{ r12011: number; look: number; panel: number; role: Role11 | undefined }> {
  send(12066, {});           // 触发服务端重推 12011（进场闸门，客户端也是这么做的）
  await wait(700);
  const role = lastPush(12011) as Role11 | undefined;
  const panel = (await ask(12401, {})) as Vip1 | undefined;
  const lookVal = Number((role?.looks ?? []).find((l) => Number(l.key) === 5)?.val ?? -1);
  return {
    r12011: Number(role?.vip_lev ?? -1),
    look: lookVal,
    panel: Number(panel?.vip_lv ?? -1),
    role,
  };
}

const stamp = Date.now() % 1000000;
await client.connect();
send(10012, {}); await wait(250);
send(10000, { account: `vl_${stamp}`, pf: 'release', zoneid: 1 }); await wait(500);
send(10004, { realm: 0, career: 0, sex: 1, name: `VL${stamp % 100000}`, reg_pf: 'release', zone_id: 1 }); await wait(500);
const rid = Number((pushed.filter((x) => x.cmd === 10004).pop()?.data as { id?: bigint })?.id ?? 0);
send(10006, { rid: BigInt(rid), time: Date.now(), ticket: '', currentpf: 'release' }); await wait(2200);
console.log(`\n新号 rid=${rid}`);

/* ================================================================== */
console.log('\n=== (1) 起号后：R12011.vip_lev / 大圈 looks[vip] / R12401.vip_lv 必须一致 ===');
const s0 = await snapshot();
console.log(`   R12011.vip_lev=${s0.r12011}  looks[vip].val=${s0.look}  R12401.vip_lv=${s0.panel}`);
check('★ 新号三处一致（都是 0）', s0.r12011 === 0 && s0.look === 0 && s0.panel === 0,
  `R12011=${s0.r12011} look=${s0.look} panel=${s0.panel}`);
check('★ 三处**相等**（口径统一的核心断言）', s0.r12011 === s0.look && s0.look === s0.panel,
  `${s0.r12011} / ${s0.look} / ${s0.panel}`);
console.log('   依据：客户端 60216 用 looks[vip].val 画 office/N.png 大圈，74798 用 R12401.vip_lv 画面板大字');

/* ================================================================== */
console.log('\n=== (2) 做任务领奖 → 面板等级**符合规则**（集齐 4 个才 +1，不会跳回旧值）===');
/** VIP0 的 4 个任务 = 1,14,27,40；GM 把条件做满 */
send(10110, { cmd: '设等级 6' }); await wait(700);          // task 14「角色等级达到5级」
send(10110, { cmd: '设挂机关卡 6' }); await wait(700);       // task 1「通关征战关卡3关」(passCount=5)
/**
 * ★★ **另外两个 VIP0 任务也必须做满**，否则"4 个全领才升级"这条根本走不到，
 *    断言会假红（原来只做 2 个 ⇒ `claimable.length=2`，升不了级）。
 * - task 27「1 个武将达到 20 级」（trigger 122）
 * - task 40「进行 2 次名将招募」（trigger 120，计数型）
 * 配方抄 `vipLevelUpTest.ts` 的第 ② 步（那份已经 7/0 验证过）。
 */
send(10110, { cmd: '获得资源 -50 90000000' }); await wait(400);   // 武将经验
send(10110, { cmd: '获得资源 -2 90000000' }); await wait(400);    // 升级要花的铜钱
const h0 = ((await ask(20000, {})) as { list?: { id: number }[] })?.list ?? [];
if (h0[0]) {
  for (let i = 0; i < 40; i++) {
    const r = await ask(20004, { id: BigInt(h0[0].id) });
    if (Number(r?.res) !== 1) break;
    await wait(50);
  }
}
send(10110, { cmd: '获得非绑元宝 999999' }); await wait(500);
for (let i = 0; i < 2; i++) { await ask(30402, { type: 3, times: 1 }); await wait(300); }
await wait(600);
const before2 = ((await ask(12401, {})) as Vip1)?.task_list ?? [];
console.log(`   VIP0 任务进度: ${before2.map((t) => `${t.task_id}=${t.progress}/${targetOf(Number(t.task_id))}(s${t.status})`).join(' ')}`);

/** 逐个领。前 3 个领完**不能**升级；第 4 个领完才 +1 */
const claimable = before2.filter((t) => Number(t.status) === 1).map((t) => Number(t.task_id));
let afterEach: number[] = [];
for (let i = 0; i < claimable.length; i++) {
  await ask(12403, { task_id: claimable[i] });
  await wait(300);
  afterEach.push(Number(((await ask(12401, {})) as Vip1)?.vip_lv ?? -1));
}
console.log(`   逐个领取 ${claimable.join(',')} 后的面板等级: ${afterEach.join(' → ')}`);
check('★ 领完**当前档全部** 4 个任务 → 升到 1', afterEach[afterEach.length - 1] === 1,
  `claimed=${claimable.length} 最终=${afterEach[afterEach.length - 1]}`);
check('★ 没领完时**不会**升级（前 3 个领完仍为 0）',
  claimable.length < 4 || afterEach.slice(0, -1).every((v) => v === 0), afterEach.join(','));

const s2 = await snapshot();
console.log(`   升级后: R12011.vip_lev=${s2.r12011}  looks[vip]=${s2.look}  R12401.vip_lv=${s2.panel}`);
check('★★ 任务升级后**三处仍然一致**（不会"面板涨了大圈没涨"）',
  s2.r12011 === s2.look && s2.look === s2.panel, `${s2.r12011} / ${s2.look} / ${s2.panel}`);
check('★★ 任务升级**真的抬高了权威等级**（不是只改内部镜像）', s2.r12011 === 1, `R12011.vip_lev=${s2.r12011}`);
check('★ 面板任务列表换成 VIP1 的 4 个', ((await ask(12401, {})) as Vip1)?.task_list?.length === idsOf(1).length,
  ((await ask(12401, {})) as Vip1)?.task_list?.map((t) => t.task_id).join(','));

/* ================================================================== */
console.log('\n=== (3) ★★ 买东西（商城 / 特权 / GM 充值）后 VIP 等级必须**不变** ===');
const before3 = await snapshot();
console.log(`   买之前: R12011=${before3.r12011} panel=${before3.panel}`);

/** ③-1 特权商城购买（`S31002`）—— 特权不改 VIP */
send(10110, { cmd: '获得非绑元宝 500000' }); await wait(600);
const buyP = await ask(31002, { gift_id: 71 });
await wait(500);
const afterPriv = await snapshot();
console.log(`   买特权(71) res=${buyP?.res} → R12011=${afterPriv.r12011} panel=${afterPriv.panel}`);
check('★ 买特权后 VIP 不变', afterPriv.r12011 === before3.r12011 && afterPriv.panel === before3.panel,
  `${before3.r12011} → ${afterPriv.r12011}`);

/** ③-2 限时礼包（`S12311`）—— **注意**：它确实会加 `total_yuan`（真金白银买的），
 *        所以只断言"不会**降低**"，且三处仍一致 */
const beforeGift = await snapshot();
await ask(12310, {}); await wait(300);
const buyG = await ask(12311, {});
await wait(500);
const afterGift = await snapshot();
console.log(`   买限时礼包 res=${buyG?.res} msg=${buyG?.msg ?? ''} → R12011=${afterGift.r12011} panel=${afterGift.panel}`);
check('★ 买限时礼包后 VIP **不降**', afterGift.r12011 >= beforeGift.r12011, `${beforeGift.r12011} → ${afterGift.r12011}`);
check('★ 买限时礼包后三处仍一致', afterGift.r12011 === afterGift.look && afterGift.look === afterGift.panel,
  `${afterGift.r12011} / ${afterGift.look} / ${afterGift.panel}`);

/** ③-3 GM 充值（等价于客户端点充值按钮 → `模拟后台充值`）—— 只有这个**应该**涨 */
const beforeCharge = await snapshot();
send(10110, { cmd: '模拟后台充值 10' }); await wait(900);
const afterCharge = await snapshot();
console.log(`   GM 充值 ¥10 → R12011=${afterCharge.r12011}（充值前 ${beforeCharge.r12011}）`);
/**
 * ★★ 预期等级**不能硬写 1**：上面 ③-2 刚买过限时礼包，而它是
 *   `charge_data#product` 里的真金白银商品（`charge_time_limit_gift_data#1.charge_id=1001`
 *   =「五星养成礼」¥30）⇒ 服务端 `onBuyTimeLimitGift` 会把 `price` 累加进 `total_yuan`。
 *   所以此刻累计 = 礼包 ¥30 + GM 充值 ¥10 = ¥40 → VIP2（3 级门槛 ¥60 还差）。
 */
const expectChargeVip = vipLevelOf(firstGiftYuan + 10);
check(
  `★★ 真充值后 VIP = **累计充值**对应的等级（¥${firstGiftYuan} 礼包 + ¥10 → VIP${expectChargeVip}）`,
  afterCharge.r12011 === expectChargeVip,
  `${beforeCharge.r12011} → ${afterCharge.r12011}（预期 ${expectChargeVip}）`
);
check('★★ 充值后三处仍然一致', afterCharge.r12011 === afterCharge.look && afterCharge.look === afterCharge.panel,
  `${afterCharge.r12011} / ${afterCharge.look} / ${afterCharge.panel}`);

/* ================================================================== */
console.log('\n=== (4) ★★ 反复「开面板 → 买东西 → 开面板」，等级必须**稳定不变** ===');
const seq: string[] = [];
for (let i = 0; i < 3; i++) {
  const a = await snapshot();                                   // 开面板
  await ask(31002, { gift_id: 71 }); await wait(250);            // 买东西（限购会拒，但请求照样发）
  const b = await snapshot();                                   // 再开面板
  seq.push(`${a.r12011}/${a.panel}→${b.r12011}/${b.panel}`);
}
console.log(`   三轮 (R12011/panel): ${seq.join('  ')}`);
const stable = seq.every((x) => {
  const [from, to] = x.split('→');
  const [f1, f2] = from.split('/').map(Number);
  const [t1, t2] = to.split('/').map(Number);
  return f1 === t1 && f2 === t2 && f1 === f2;
});
check('★★★ 反复开关面板 + 买东西，等级**一次都不变**（用户报的"一买东西就变化"）', stable, seq.join('  '));

/* ================================================================== */
console.log('\n=== (5) ★ `S12405`「激活 VIPn」——原来服务端没注册，点了没反应 ===');
const curLv = (await snapshot()).r12011;
/** (a) 条件不满足时（当前档还有没领的任务）→ 必须被拒 */
const act0 = await ask(12405, { vip_lev: curLv + 1 });
console.log(`   VIP${curLv} 还有未领任务时激活 → res=${act0?.res} msg=${act0?.msg ?? ''}`);
check('★ 未集齐就激活 → 被拒（res=0）', Number(act0?.res) === 0, `msg=${act0?.msg ?? ''}`);

/** (b) 把当前档 4 个任务全领光 → 激活成功 */
const curTasks = ((await ask(12401, {})) as Vip1)?.task_list ?? [];
console.log(`   当前档(VIP${curLv})任务: ${curTasks.map((t) => `${t.task_id}=${t.progress}/${targetOf(Number(t.task_id))}(s${t.status})`).join(' ')}`);
/** 已经领过的直接用；没领过且进度够的补领（进度不够的就只能跳过，此时 (b) 不做） */
for (const t of curTasks) {
  if (Number(t.status) === 2) continue;
  if (Number(t.progress) >= targetOf(Number(t.task_id))) { await ask(12403, { task_id: Number(t.task_id) }); await wait(300); }
}
const allTaken = (((await ask(12401, {})) as Vip1)?.task_list ?? []).every((t) => Number(t.status) === 2)
  && (((await ask(12401, {})) as Vip1)?.task_list ?? []).length > 0;
if (allTaken) {
  const act1 = await ask(12405, { vip_lev: curLv + 1 });
  const afterAct = await snapshot();
  console.log(`   集齐后激活 → res=${act1?.res} msg=${act1?.msg ?? ''}  等级 ${curLv} → ${afterAct.r12011}`);
  check('★★ 集齐 4 个后「激活 VIPn」成功（res=1）', Number(act1?.res) === 1, `msg=${act1?.msg ?? ''}`);
  check('★★ 激活动作让**权威等级** +1，且三处一致',
    afterAct.r12011 === curLv + 1 && afterAct.r12011 === afterAct.look && afterAct.look === afterAct.panel,
    `${afterAct.r12011} / ${afterAct.look} / ${afterAct.panel}`);
} else {
  console.log('   （当前档有进度不够的任务，跳过 (b)；条件不满足被拒的断言 (a) 已覆盖该路径）');
  check('★ `S12405` 已注册（不再是"点了没反应"）', act0 !== undefined, act0 === undefined ? '无回包' : '有回包');
}

/* ================================================================== */
console.log('\n=== (6) ★ `gm.ts` 不再写出超表 / 分叉的 VIP（原来 `一键角色` 写 15、表只有 0~13）===');
send(10110, { cmd: '一键角色' }); await wait(900);
const s6 = await snapshot();
console.log(`   一键角色后: R12011=${s6.r12011} looks[vip]=${s6.look} panel=${s6.panel}（vip_data#1 上限 ${maxLev}）`);
check(`★★ 一键角色后 VIP 不超过表上限 ${maxLev}`, s6.r12011 <= maxLev, `VIP=${s6.r12011}`);
check('★★ 一键角色后三处一致', s6.r12011 === s6.look && s6.look === s6.panel,
  `${s6.r12011} / ${s6.look} / ${s6.panel}`);
check('★ 一键角色仍把 VIP 顶到满级（测试便利性没丢）', s6.r12011 === maxLev, `VIP=${s6.r12011}`);

/* ================================================================== */
console.log('\n=== (7) ★ 满级档（task_list 为空）：面板显示满级，不再有"下一档" ===');
const s7 = await snapshot();
const p7 = (await ask(12401, {})) as Vip1;
console.log(`   R12401.vip_lv=${p7?.vip_lv}  任务数=${(p7?.task_list ?? []).length}`);
check('★★ 满级档无任务（vip_data#1[13].task_list 为空）', (p7?.task_list ?? []).length === 0, `${(p7?.task_list ?? []).length} 个`);
check('★★ 此时 vip_lv == 面板"下一档" ⇒ 客户端走满级分支（`74798` 的 `vip_lv == next_level`）',
  Number(p7?.vip_lv) === maxLev, `vip_lv=${p7?.vip_lv}`);
check('★ 满级时三处一致（不再出现"上面大将军、下面小官职"）',
  s7.r12011 === s7.look && s7.look === s7.panel, `${s7.r12011} / ${s7.look} / ${s7.panel}`);

/* ================================================================== */
console.log('\n=== (8) ★ 只读校验：`R12401.vip_lv` 与大圈**永远是同一个数**（19 次采样）===');
let mismatches = 0;
const samples: string[] = [];
for (let i = 0; i < 19; i++) {
  const a = await snapshot();
  if (a.r12011 !== a.panel || a.panel !== a.look) { mismatches++; samples.push(`${a.r12011}/${a.panel}/${a.look}`); }
}
check('★★★ 19 次采样全部一致（0 次分叉）', mismatches === 0, mismatches === 0 ? '19/19 一致' : `不一致 ${mismatches} 次: ${samples.join(' ')}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
client.close();
process.exit(0);
