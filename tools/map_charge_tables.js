/**
 * 找出「没接发货的 charge_data.type」对应**哪张本地配置表**。
 *
 * 原理（从客户端代码确认）：
 *   活动面板不是按 `charge_data.type` 分发的，而是活动表里存 **`charge_id`** 指向
 *   `charge_data.id`：
 *     var a = getChargeData(o.charge_id);   // 活动行 → charge_id → charge_data
 *     n.price = a.price; n.status = o.buy_times < o.limit ? 0 : 1;
 *
 *   所以：遍历 143 张本地表的每一行，找**任何值等于未接商品 id** 的列。
 *   命中越多的表就越可能是那个 type 的内容表。
 *
 *   node tools/map_charge_tables.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const CFG = path.join(WS, 'server', 'data', 'config', 'config');

/** 服务端**已经接**的 charge_data.type（见 welfare.ts 的 deliverChargeProduct） */
const CONNECTED = new Set([0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 32]);

const charge = JSON.parse(fs.readFileSync(path.join(CFG, 'charge_data.json'), 'utf8'));
const products = Object.values(charge.product);

/** 未接的商品 */
const todo = products.filter((p) => !CONNECTED.has(Number(p.type)));
const todoIds = new Set(todo.map((p) => Number(p.id)));
const byType = {};
for (const p of todo) {
  byType[p.type] = byType[p.type] || [];
  byType[p.type].push(p);
}
console.log(`charge_data 商品 ${products.length} 个，已接 type ${[...CONNECTED].sort((a, b) => a - b).join(',')}`);
console.log(`未接 type ${Object.keys(byType).length} 种、商品 ${todo.length} 个\n`);
console.log('type | 档数 | 价格 | 商品名样例');
for (const t of Object.keys(byType).sort((a, b) => a - b)) {
  const rows = byType[t];
  const prices = rows.map((r) => r.price).join(',');
  console.log(
    `${String(t).padEnd(4)} | ${String(rows.length).padStart(4)} | ${prices.slice(0, 46).padEnd(46)} | ${rows[0].name}`
  );
}

/* ---- 扫描所有表，只认「列名像 charge 外键」的列 ---- */
/**
 * ★ 为什么要卡列名：不卡的话，`activity_east_han_data#3.id` 这种**表自己的 id**
 *   会碰巧命中（170 = 未接商品总数，纯属巧合），产生一堆假阳性。
 *   从客户端确认过的真实外键列名是 `charge_id`（`getChargeData(o.charge_id)`）。
 */
const FK_RE = /^(charge_id|chargeid|charge|gift_id|product_id|pay_id|recharge_id)$/i;
const hits = {}; // "表#分表" -> { col -> { ids:Set, rows:number } }
const files = fs.readdirSync(CFG).filter((f) => f.endsWith('.json'));
for (const f of files) {
  const table = f.replace(/\.json$/, '');
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(CFG, f), 'utf8')); } catch { continue; }
  if (!j || typeof j !== 'object') continue;
  for (const [sub, rowsRaw] of Object.entries(j)) {
    const rows = Array.isArray(rowsRaw) ? rowsRaw : rowsRaw && typeof rowsRaw === 'object' ? Object.values(rowsRaw) : null;
    if (!rows || !rows.length || typeof rows[0] !== 'object') continue;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      for (const [col, val] of Object.entries(row)) {
        if (!FK_RE.test(col)) continue;
        const n = Number(val);
        if (!Number.isFinite(n) || !todoIds.has(n)) continue;
        const key = `${table}#${sub}`;
        hits[key] = hits[key] || {};
        hits[key][col] = hits[key][col] || { ids: new Set(), rows: 0 };
        hits[key][col].ids.add(n);
        hits[key][col].rows++;
      }
    }
  }
}

console.log('\n\n=== 命中（只认 charge_id 类外键列）===');
const ranked = Object.entries(hits)
  .map(([k, cols]) => ({ k, cols, total: Object.values(cols).reduce((s, o) => s + o.ids.size, 0) }))
  .sort((a, b) => b.total - a.total);

if (!ranked.length) console.log('（无命中）');
for (const { k, cols, total } of ranked) {
  console.log(`\n  ★ ${k}   覆盖 ${total} 个未接商品`);
  for (const [col, o] of Object.entries(cols).sort((a, b) => b[1].ids.size - a[1].ids.size)) {
    const types = {};
    for (const id of o.ids) {
      const t = products.find((p) => Number(p.id) === id)?.type;
      types[t] = (types[t] || 0) + 1;
    }
    const typeStr = Object.entries(types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `type${t}×${n}`).join(' ');
    console.log(`     列 ${col.padEnd(14)} ${String(o.ids.size).padStart(3)} 个 id（${o.rows} 行）→ ${typeStr}`);
  }
}

/** 顺便看看候选表里到底有哪些列，方便人工判断 */
const topTables = ranked.slice(0, 4).map((r) => r.k.split('#')[0]);
for (const t of [...new Set(topTables)]) {
  const j = JSON.parse(fs.readFileSync(path.join(CFG, t + '.json'), 'utf8'));
  console.log(`\n=== 候选表 ${t} 的分表与字段 ===`);
  for (const [sub, rowsRaw] of Object.entries(j)) {
    const rows = Array.isArray(rowsRaw) ? rowsRaw : Object.values(rowsRaw);
    const cols = rows[0] && typeof rows[0] === 'object' ? Object.keys(rows[0]) : [];
    console.log(`   #${sub}  ${rows.length} 行  字段: ${cols.join(', ')}`);
  }
}
