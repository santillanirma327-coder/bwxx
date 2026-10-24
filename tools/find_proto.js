/**
 * 协议检索工具: 按字段名组合在协议表里找协议号。
 *   node tools/find_proto.js --fields name,lev,gold          # 同时含这些顶层字段
 *   node tools/find_proto.js --fields fc --dir recv
 *   node tools/find_proto.js --name Role                     # 按字段名模糊搜
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..', 'protocol');
const send = require(path.join(ROOT, 'send.json'));
const recv = require(path.join(ROOT, 'recv.json'));
const cmds = require(path.join(ROOT, 'cmds.json'));

const args = process.argv.slice(2);
function opt(name, def) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
}
const fields = (opt('--fields', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const pattern = opt('--name', '');
const dir = opt('--dir', 'both');
const max = Number(opt('--max', '40'));

const tables = [];
if (dir === 'both' || dir === 'recv') tables.push(['recv', recv]);
if (dir === 'both' || dir === 'send') tables.push(['send', send]);

const hits = [];
for (const [label, table] of tables) {
  for (const [cmd, schema] of Object.entries(table)) {
    const top = schema.map((f) => f.name);
    const flat = JSON.stringify(schema);
    if (fields.length > 0 && !fields.every((f) => top.includes(f))) continue;
    if (pattern && !new RegExp(pattern, 'i').test(flat)) continue;
    hits.push({ cmd: Number(cmd), label, count: schema.length, top });
  }
}
hits.sort((a, b) => a.cmd - b.cmd);
console.log(`命中 ${hits.length} 条${max < hits.length ? `（显示前 ${max}）` : ''}`);
for (const h of hits.slice(0, max)) {
  console.log(`  ${h.cmd} [${h.label}] ${(cmds[h.cmd] || []).join('/')}  字段(${h.count}): ${h.top.join(',')}`);
}
