/**
 * 恢复测试账号 `魏郡慕灵`(rid 100000000027) 的**被测试污染**的累计充值 / 头像框。
 *
 * ## 为什么要这个工具
 *
 * 我为了验证「累计充值」修复（`growGiftTest` 等）用 GM/充值给这个号刷过钱，
 * 导致：
 * - `money` / `every_day_charge` 被推到 3200（用户截图实际是 **1776**）
 * - `recharge.total_yuan` 被推到 1490
 * - 头像框自动解锁**按被推高的 money 结算** → 多解锁了
 *   `万人之上`(3000) 等本该锁着的框
 *
 * ## 规则（用户明确要求）
 *
 * > 「钱数不够的应该是灰色的」→ 没到阈值的框**不该已拥有**
 *
 * 所以：把累计充值改回**用户真实值**，然后**重算** `owned.frame`：
 * - 保留「非累计充值类」的框（活动送的，如 `盛世庆典` / `牛气冲天` / `五谷丰登`）
 * - 「累计充值N元」类的框，只保留阈值 ≤ 真实充值额的
 *
 *   node tools/fix_test_account.js --money 1776            # 只看会改什么（dry-run）
 *   node tools/fix_test_account.js --money 1776 --apply    # 真正写入
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const WS = path.resolve(__dirname, '..');
const DB = path.join(WS, 'server', 'data', 'save', 'game.db');
const CFG = path.join(WS, 'server', 'data', 'config', 'config');
const RID = 100000000027;

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const mi = argv.indexOf('--money');
const REAL_MONEY = mi >= 0 ? Number(argv[mi + 1]) : null;
if (!Number.isFinite(REAL_MONEY) || REAL_MONEY < 0) {
  console.error('用法: node tools/fix_test_account.js --money <真实累计充值元> [--apply]');
  process.exit(1);
}

/** 头像框配置：id -> 累计充值阈值（从 desc 解析） */
const frames = Object.values(
  JSON.parse(fs.readFileSync(path.join(CFG, 'image_frame_data.json'), 'utf8'))['1']
);
const thresholdOf = (id) => {
  const row = frames.find((f) => Number(f.id) === Number(id));
  const m = /累计充值(\d+)元/.exec(String(row?.desc ?? ''));
  return m ? Number(m[1]) : null;
};
const nameOf = (id) => String(frames.find((f) => Number(f.id) === Number(id))?.name ?? id);

const db = new DatabaseSync(DB);
const q = (m) => db.prepare('SELECT data FROM role_module WHERE rid=? AND module=?').get(RID, m);
const walletRow = q('wallet');
const rechargeRow = q('recharge');
const lookRow = q('look');
if (!walletRow || !rechargeRow || !lookRow) {
  console.error('找不到该号的存档（wallet / recharge / look）');
  process.exit(1);
}
const wallet = JSON.parse(walletRow.data);
const recharge = JSON.parse(rechargeRow.data);
const look = JSON.parse(lookRow.data);

console.log('=== 当前（被污染）===');
console.log(`  wallet.money(-59)          = ${wallet.res['-59']}`);
console.log(`  wallet.every_day_charge(-61)= ${wallet.res['-61']}`);
console.log(`  wallet.travel(-51)         = ${wallet.res['-51']}`);
console.log(`  recharge.total_yuan        = ${recharge.total_yuan}`);
console.log(`  owned.frame                = ${JSON.stringify(look.owned?.frame)}`);

/** 目标：累计充值改回真实值 */
wallet.res['-59'] = REAL_MONEY;
wallet.res['-61'] = REAL_MONEY;
recharge.total_yuan = REAL_MONEY;
/**
 * ★ 游历值封顶 22000（客户端 `TravelConst.MAX_TRAVEL_VALUE`）。
 *
 * 游历面板的环形进度条是 `Math.floor(360 * travel / 22000) - 90` 度画弧，
 * 超过就会画出 >360° 的弧 → **乱屏**（用户实测反馈）。
 * 原版提示也写明「游历值溢出部分将会损失」→ 超出部分应丢弃。
 */
const TRAVEL_CAP = 22000;
const travelBefore = Number(wallet.res['-51'] ?? 0);
if (travelBefore > TRAVEL_CAP) wallet.res['-51'] = TRAVEL_CAP;

/** 重算 owned.frame */
const keep = [];
const drop = [];
for (const id of look.owned?.frame ?? []) {
  const need = thresholdOf(id);
  if (need === null) {
    keep.push(id);                       // 活动类，不按充值门槛判定
  } else if (need <= REAL_MONEY) {
    keep.push(id);                       // 额度够，保留
  } else {
    drop.push(id);                       // ★ 钱不够 → 撤销（用户要求）
  }
}
/** 再把额度内、但漏解锁的补上（含初始赠送的 0 元档） */
const add = [];
for (const f of frames) {
  const id = Number(f.id);
  const need = thresholdOf(id);
  if (need === null) continue;
  if (need <= REAL_MONEY && !keep.includes(id)) add.push(id);
}
look.owned = look.owned ?? {};
look.owned.frame = [...new Set([...keep, ...add])].sort((a, b) => a - b);

console.log('\n=== 目标（按真实充值额重算）===');
console.log(`  wallet.money(-59)          = ${wallet.res['-59']}`);
console.log(`  wallet.travel(-51)         = ${wallet.res['-51']}${travelBefore > TRAVEL_CAP ? `（由 ${travelBefore} 封顶，丢弃 ${travelBefore - TRAVEL_CAP}）` : ''}`);
console.log(`  recharge.total_yuan        = ${recharge.total_yuan}`);
console.log(`  owned.frame                = ${JSON.stringify(look.owned.frame)}`);
console.log('\n  ★ 撤销（钱不够，不该已拥有）:');
if (!drop.length) console.log('     （无）');
for (const id of drop) console.log(`     ${id} ${nameOf(id)}（需累计充值 ${thresholdOf(id)} 元）`);
console.log('  ★ 补上（额度够但漏了）:');
if (!add.length) console.log('     （无）');
for (const id of add) console.log(`     ${id} ${nameOf(id)}（需 ${thresholdOf(id)} 元）`);
console.log('  ★ 保留（活动类，非累计充值）:');
const activityKeep = keep.filter((x) => thresholdOf(x) === null);
if (!activityKeep.length) console.log('     （无）');
for (const id of activityKeep) console.log(`     ${id} ${nameOf(id)}`);
console.log('  ★ 保留（额度内的充值类）:');
for (const id of keep.filter((x) => thresholdOf(x) !== null)) {
  console.log(`     ${id} ${nameOf(id)}（需 ${thresholdOf(id)} 元）`);
}

/** 当前佩戴的框如果被撤销了，退回初始框 */
const curFrame = Number(look.cur?.frame ?? 0);
if (!look.owned.frame.includes(curFrame)) {
  look.cur.frame = 10000000;
  console.log(`\n  ★ 当前佩戴的 ${curFrame} 已被撤销 → 退回初始框 10000000`);
}

if (!APPLY) {
  console.log('\n(dry-run) 加 --apply 才会写库');
} else {
  const upd = db.prepare('UPDATE role_module SET data=? WHERE rid=? AND module=?');
  upd.run(JSON.stringify(wallet), RID, 'wallet');
  upd.run(JSON.stringify(recharge), RID, 'recharge');
  upd.run(JSON.stringify(look), RID, 'look');
  console.log('\n✅ 已写入。**需要重启服务端**（存档是启动时读入内存的）才会生效。');
}
db.close();
