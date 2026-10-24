/**
 * 生成「`charge_data.type` → 内容表」映射报告。
 *
 * 用途：`deliverChargeProduct()` 已接 11 种 type，剩下 26 种没接。这个工具把
 * **每种 type 该去哪张表取内容**查清楚并写成报告，方便逐个接。
 *
 * 关联方式（从客户端代码确认，**不是**按 `charge_data.type` 分发）：
 *   ① **`charge_id` 外键**：活动表里存 `charge_id` 直接指向 `charge_data.id`
 *      （`getChargeData(o.charge_id)`）
 *   ② **活动总表**：`activity_data#2.rules` 字符串里编码 `{client_value,id}`，
 *      `id` → `activity_data#3` 的 `award`
 *
 *   node tools/charge_type_map.js
 *   产物: docs/reverse/charge-type-map.md
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const CFG = path.join(WS, 'server', 'data', 'config', 'config');
const OUT = path.join(WS, 'docs', 'reverse', 'charge-type-map.md');

/** 服务端已接的 type（`welfare.ts` 的 `deliverChargeProduct`） */
const CONNECTED = {
  0: '元宝充值（`charge_data.gift+gold`）',
  1: '每日礼包 → `welfare_data#3` (gift_type 100)',
  2: '每周礼包 → `welfare_data#3` (gift_type 101)',
  3: '每月礼包 → `welfare_data#3` (gift_type 102)',
  4: '礼包抢购 → `activity_gift_snap_up_data#2`',
  5: '成长基金 → `welfare_data#5/#6`',
  8: '超值基金 → `charge_fund_data#1` → 月卡',
  9: '成长礼包 → `welfare_data#3` (gift_type 103)',
  10: '养成礼 → `charge_time_limit_gift_data#1` (type=1)',
  11: '级数礼包 → `charge_time_limit_gift_data#1` (type=2)',
  32: '进阶特惠 → `welfare_data#3` (gift_type 104)',
};

/** 已查实的「未接 type → 表」映射（本工具查出来的，含依据） */
const FOUND = {
  7: { table: 'privilege_data#1', by: '名字完全一致（招贤令/快速战斗/九州秘境/搜寻神器/玉石开采礼包），且 `id` 就是 charge_data 的 id', note: '**已由 `recharge.ts` 的特权商店处理**（`S31002`），只是没走 `deliverChargeProduct`' },
  13: { table: 'war_order_data#2', by: '`charge_id` 外键', note: '战令；同族还有 duan_war_order_data / jade_mine_order_data / maze_order_data / rune_order_data / siege_order_data' },
  16: { table: 'activity_tax_data', by: '⚠️ **推测**：`activity_data#2` 里 `activity_id=3` 叫「税金征收」，与"荆州商会"未必是同一活动', note: '**未复核通过，接之前必须先确认**。表结构：`#2` 任务 `{id,type,name,value,client_value,award}`' },
  17: { table: 'duan_war_order_data#phase', by: '`charge_id` 外键', note: '段位赛战令' },
  19: { table: 'luoyang_data#luoyang_basic', by: '`charge_id` 外键（16 行全覆盖）', note: '字段最全：`gift_id/charge_id/origin/discount/price/limit/condition/time/award/name`' },
  20: { table: 'jade_mine_order_data#yszlinfo', by: '`charge_id` 外键', note: '天工之证（玉矿战令）' },
  22: { table: 'maze_order_data#order_days', by: '`charge_id` 外键', note: '单骑之证' },
  35: { table: 'siege_order_data#2', by: '`charge_id` 外键', note: '霸业之证' },
  40: { table: 'rune_order_data#order_days', by: '`charge_id` 外键', note: '冥沼凭证' },
};

const charge = JSON.parse(fs.readFileSync(path.join(CFG, 'charge_data.json'), 'utf8'));
const products = Object.values(charge.product);
const byType = {};
for (const p of products) {
  byType[p.type] = byType[p.type] || [];
  byType[p.type].push(p);
}

/** 对某个 FOUND 条目做**自动复核**：表里是否真有 charge_id 列指向该 type 的商品 */
function verify(type, spec) {
  /** 表名可能不带 `#分表`（如 `activity_tax_data`）→ 取第一个分表 */
  const [tbl, subRaw] = spec.table.split('#');
  const p = path.join(CFG, tbl + '.json');
  if (!fs.existsSync(p)) return '表不存在';
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  const sub = subRaw ?? Object.keys(j)[0];
  const rowsRaw = j[sub];
  if (!rowsRaw) return `分表 #${sub} 不存在`;
  const rows = Array.isArray(rowsRaw) ? rowsRaw : Object.values(rowsRaw);
  const ids = new Set(byType[type].map((x) => Number(x.id)));
  let chargeHits = 0, nameHits = 0;
  for (const r of rows) {
    for (const [c, v] of Object.entries(r)) {
      if (/charge_id/i.test(c) && ids.has(Number(v))) chargeHits++;
    }
    if (typeof r.name === 'string' && r.name) {
      if (byType[type].some((x) => String(x.name).startsWith(String(r.name).slice(0, 4)))) nameHits++;
    }
  }
  const where = subRaw ? spec.table : `${tbl}#${sub}`;
  if (chargeHits) return `✅ ${where} charge_id 命中 ${chargeHits} 行`;
  if (nameHits) return `✅ ${where} name 命中 ${nameHits} 行`;
  return `⚠️ ${where} 未复核到（需人工确认）`;
}

const lines = [];
lines.push('# `charge_data.type` → 内容表 映射');
lines.push('');
lines.push('> 由 `tools/charge_type_map.js` 生成，**不要手改**。');
lines.push('>');
lines.push('> 服务端 `deliverChargeProduct()` 已接 11 种 type，其余 26 种买了只加');
lines.push('> 元宝 + 累计充值 + VIP，**礼包内容不发**。这张表说明每种该去哪取内容。');
lines.push('');
lines.push('## 关联方式（从客户端代码确认）');
lines.push('');
lines.push('**不是**按 `charge_data.type` 分发。两条真实路径：');
lines.push('');
lines.push('1. **`charge_id` 外键** —— 活动表里存 `charge_id` 直接指向 `charge_data.id`：');
lines.push('   ```js');
lines.push('   var a = getChargeData(o.charge_id);   // 活动行 → charge_id → charge_data');
lines.push('   n.price = a.price; n.status = o.buy_times < o.limit ? 0 : 1;');
lines.push('   ```');
lines.push('2. **活动总表** —— `activity_data#2.rules` 字符串里编码 `{client_value,id}`，');
lines.push('   `id` → `activity_data#3.award`：');
lines.push('   ```js');
lines.push('   c.client_value = parseInt(d[0]); c.id = parseInt(d[1]);');
lines.push('   c.award = this.getRewardDataByKey(c.id).award;');
lines.push('   ```');
lines.push('');
lines.push('## ① 已接（11 种）');
lines.push('');
lines.push('| type | 内容来源 |');
lines.push('|---|---|');
for (const [t, how] of Object.entries(CONNECTED)) lines.push(`| ${t} | ${how} |`);
lines.push('');
lines.push('## ② 已查明来源、但没接（9 种）');
lines.push('');
lines.push('| type | 商品 | 档数 | 内容表 | 依据 | 复核 | 说明 |');
lines.push('|---|---|---|---|---|---|---|');
for (const [t, spec] of Object.entries(FOUND)) {
  const rows = byType[t] || [];
  const v = verify(Number(t), spec);
  lines.push(
    `| **${t}** | ${rows[0]?.name ?? '?'} | ${rows.length} | \`${spec.table}\` | ${spec.by} | ${v} | ${spec.note} |`
  );
}
lines.push('');
lines.push('## ③ 来源未定位（17 种）');
lines.push('');
lines.push('| type | 商品 | 档数 | 价格 | 线索 |');
lines.push('|---|---|---|---|---|');
const nameHint = {
  6: '武将礼包 —— 疑与 `hero_attic_data`（武将阁）相关',
  12: '限时商市 —— `activity_data#2` 有同名活动（type=8），`rules` 里嵌商品 id',
  14: '限时好礼 —— `activity_data#2` 同名',
  15: '神器特惠 —— `activity_data#2` 同名',
  18: '时装礼包 —— 疑与 `hero_skin_data` / `shop_data` 相关',
  21: '珍奇宝阁 —— 疑与 `activity_exchange_data` 相关',
  23: '玉石雕琢礼 —— `activity_data#2` 同名',
  24: '超值礼包 —— 疑与 `grow_gift_data` / `op_lev_award_data` 相关',
  25: '限时新装 —— 时装类',
  26: '超值礼包（多档）',
  27: '超值礼包（多档）',
  33: '新服限购 —— 疑与 `seven_day_*` / `activity_data` 相关',
  34: '时装商城 —— `shop_data` / `item_data` 有同名',
  36: '定制礼包 —— `activity_data#2` 同名',
  37: '结盟礼包 —— 疑与军团/结盟活动相关',
  38: '寻龙盘礼包 —— 疑与 `dragon_vein_data` 相关',
  39: '专属升星礼包 —— 疑与武将升星相关',
};
for (const t of Object.keys(byType).map(Number).sort((a, b) => a - b)) {
  if (CONNECTED[t] || FOUND[t]) continue;
  const rows = byType[t];
  lines.push(
    `| ${t} | ${rows[0]?.name ?? '?'} | ${rows.length} | ${[...new Set(rows.map((r) => r.price))].join('/')} | ${nameHint[t] ?? ''} |`
  );
}
lines.push('');
lines.push('## ④ 建议的接入顺序');
lines.push('');
lines.push('**不要按 type 顺序做。** 这 26 种不是一个功能，而是**26 个独立活动面板**，');
lines.push('各自有协议段 + 经济模型。建议按"表最全、价值最高"排：');
lines.push('');
lines.push('1. **`type=19` 洛阳商队** —— `luoyang_data#luoyang_basic` 字段最全');
lines.push('   （`price/limit/condition/time/award/name` 都有），16 档一次接完');
lines.push('2. **战令族**（`13/17/20/22/35/40`）—— 五张表**结构同构**');
lines.push('   （`term_id/charge_id/buy_preview/preview`），可以抽一个通用战令实现');
lines.push('3. **`type=12 限时商市`** —— 走 `activity_data#2.type=8` + `rules`，需先实现活动框架');
lines.push('');
lines.push('> ⚠️ 战令族的 `buy_preview` / `preview` 是**两级奖励预览**，');
lines.push('>   与 `grow_gift_data` 的 `show_price/original_price/present_price` 不是一套，别混。');

fs.writeFileSync(OUT, lines.join('\n'));
console.log(`已写 ${path.relative(WS, OUT)}（${lines.length} 行）`);
const unlocated = Object.keys(byType).map(Number).filter((t) => !CONNECTED[t] && !FOUND[t]);
console.log(`已接 ${Object.keys(CONNECTED).length} / 已查明未接 ${Object.keys(FOUND).length} / 未定位 ${unlocated.length}`);
