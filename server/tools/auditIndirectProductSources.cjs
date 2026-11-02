'use strict';
// Read-only evidence inventory. Protocol shape is not a replacement for original reward rules.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

async function main() {
  const { GameData } = await import('../src/data/configLoader.ts');
  const base = path.resolve(__dirname, '..');
  const repo = path.dirname(base);
  const data = new GameData(path.join(base, 'data/config'));
  const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
  const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
  const clientFile = 'reference/third-party/main.beautified.js';
  const source = read(clientFile);
  const recv = JSON.parse(read('protocol/recv.json'));
  const inventory = JSON.parse(read('server/data/runtime-verification/product-payment-catalog.json'));
  const pending = inventory.entries.filter(row => row.implementation === 'pending');
  const ids = new Set(pending.map(row => row.productId));
  assert.equal(ids.size, pending.length);
  assert.ok(pending.length > 0);

  function method(name, tokens) {
    const needle = 'e.prototype.' + name + ' = function(';
    const start = source.indexOf(needle);
    assert.ok(start >= 0, 'Missing original client method ' + name);
    const end = source.indexOf('}, e.prototype.', start + needle.length);
    assert.ok(end > start, 'Missing method boundary ' + name);
    const body = source.slice(start, end + 1);
    for (const token of tokens) assert.ok(body.includes(token), name + ' no longer consumes ' + token);
    return { file: clientFile, method: name, line: source.slice(0, start).split(String.fromCharCode(10)).length,
      sha256: sha256(body), consumedTokens: tokens, originalBody: body };
  }
  function fieldPaths(fields, prefix = '') {
    return fields.flatMap(field => {
      const key = prefix ? prefix + '.' + field.name : field.name;
      return [key, ...fieldPaths(field.fields || [], key)];
    });
  }
  const paths = [
    { cmd: 19328, name: '原特惠礼包', method: 'rv19328', tokens: ['a.gift_id', 'a.limit_num', 'a.cost', 'a.items'],
      fields: ['show_list.gift_id', 'show_list.limit_num', 'show_list.cost', 'show_list.items.base_id', 'show_list.items.quantity'] },
    { cmd: 19401, name: '原活动定制礼包', method: 'on19401', tokens: ['a.charge_id', 'a.limit', 'a.fix_list', 'a.gird_list', 'm.option_list'],
      fields: ['gift_list.charge_id', 'gift_list.limit', 'gift_list.fix_list.base_id', 'gift_list.gird_list.option_list.quantity'] },
    { cmd: 19512, name: '原合服定制礼包', method: 'rv19512', tokens: ['charge_id', 'fix_list', 'gird_list', 'option_list'],
      fields: ['gift_list.charge_id', 'gift_list.limit', 'gift_list.price', 'gift_list.gird_list.option_list.base_id'] },
    { cmd: 19441, name: '原专属升星礼包', method: 'on19441', tokens: ['o.charge_id', 'o.charge_items', 'o.limit_times', 'o.charge_status', 'e.select_hero_bid'],
      fields: ['select_hero_bid', 'list.star', 'list.charge_id', 'list.charge_items.quantity', 'list.limit_times', 'list.charge_status'] },
  ].map(spec => {
    const protocolFields = fieldPaths(recv[String(spec.cmd)] || []);
    for (const field of spec.fields) assert.ok(protocolFields.includes(field), spec.cmd + ' missing wire field ' + field);
    return { cmd: spec.cmd, name: spec.name, client: method(spec.method, spec.tokens), protocolFile: 'protocol/recv.json',
      protocolFields, conclusion: 'Reward, SKU, limits and/or selection are supplied by the original server packet. Packet shape alone does not establish their values.' };
  });
  const chargeLookup = method('getChargeData', ['e.product', 't.toString()', 'this.m_chargeConfig[i]']);
  const growLookup = method('getGrowGiftList', ['grow_gift_data_json', 'show_price', 'opentime_min', 'opentime_max']);
  const semanticKeys = new Set(['charge_id', 'product_id', 'recharge_id', 'gift_id', 'chargeId', 'productId', 'rechargeId', 'giftId']);
  const semanticReferences = [];
  let visitedValues = 0;
  function walk(value, location) {
    visitedValues++;
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const next = location + '.' + key;
      if (semanticKeys.has(key) && (typeof child === 'number' || typeof child === 'string') && ids.has(Number(child))) {
        semanticReferences.push({ path: next, key, sku: Number(child) });
      }
      walk(child, next);
    }
  }
  for (const table of data.list()) if (table !== 'charge_data') walk(data.table(table), table);
  const activityTerms = [52, 59].map(type => {
    const terms = data.records('activity_data', '2').filter(row => row.type === type);
    return { type, terms: terms.map(row => ({ id: row.id, activityId: row.activity_id, rules: row.rules, rules2: row.rules2 })),
      allRulesEmpty: terms.every(row => row.rules === '' && row.rules2 === '') };
  });
  const growRows = data.records('grow_gift_data', '1');
  const growGift = { count: growRows.length, giftIds: growRows.map(row => row.gift_id),
    pendingSkuMatches: growRows.filter(row => ids.has(Number(row.gift_id))).map(row => row.gift_id),
    note: 'A matching price or an unrelated id is not a SKU foreign key.' };
  const root = path.join(base, 'data/runtime-verification/indirect-product-sources', 'audit-' + Date.now());
  fs.mkdirSync(root, { recursive: true });
  const report = { baseline: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
    passed: true, root, sourceSha256: sha256(source), protocolSha256: sha256(read('protocol/recv.json')),
    pendingCount: pending.length, pending, paths, chargeLookup, growLookup, activityTerms, growGift,
    scope: { tables: data.list().filter(name => name !== 'charge_data'), semanticKeys: [...semanticKeys], visitedValues }, semanticReferences,
    limitations: [
      'A scoped recursive semantic-key search is not proof that all indirect sources are absent.',
      'Same numeric id, name, type or price does not establish a reward or eligibility mapping.',
      'No native purchases, SQL safety probes or gameplay completions are claimed by this read-only tool.',
      'Original server packet values, missing reward tables and real eligibility still require independent evidence.',
      'No formal service, player database, backup or clock was accessed.',
    ] };
  fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ baseline: report.baseline, root, passed: true, pendingCount: pending.length,
    packetPaths: paths.map(row => row.cmd), semanticReferences, activityTerms: activityTerms.map(row => ({ type: row.type, count: row.terms.length, allRulesEmpty: row.allRulesEmpty })), growGift }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
