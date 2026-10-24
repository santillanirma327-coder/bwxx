/**
 * 协议表查看工具。
 *   node tools/dump_proto.js 16000 18000          # 查看指定协议号
 *   node tools/dump_proto.js --range 16000 16099  # 查看区间
 *   node tools/dump_proto.js --find mail          # 按字段名/常量名搜索
 */
const path = require('path');
const first = process.argv[2];
const hasDir = Boolean(first) && !first.startsWith('--');
const ROOT = hasDir ? path.resolve(first) : path.resolve(__dirname, '..', 'protocol');
const args = process.argv.slice(hasDir ? 3 : 2);

const send = require(path.join(ROOT, 'send.json'));
const recv = require(path.join(ROOT, 'recv.json'));
const cmds = require(path.join(ROOT, 'cmds.json'));

function fmtField(f, depth = 0) {
  const pad = '  '.repeat(depth);
  if (f.type === 'array') {
    return `${f.name}:array[\n${(f.fields || []).map((x) => pad + '    ' + fmtField(x, depth + 2)).join('\n')}\n${pad}  ]`;
  }
  return `${f.name}:${f.type}`;
}

function fmtSchema(s) {
  if (!s) return '(未定义)';
  if (s.length === 0) return '(空包, 无字段)';
  return '\n' + s.map((f) => '    ' + fmtField(f, 2)).join('\n');
}

function show(n) {
  const s = send[n];
  const r = recv[n];
  if (s === undefined && r === undefined) return;
  console.log(`\n===== ${n}  [${(cmds[n] || []).join(' / ') || '无常量名'}] =====`);
  if (s !== undefined) console.log('  S 客户端->服务器:' + fmtSchema(s));
  if (r !== undefined) console.log('  R 服务器->客户端:' + fmtSchema(r));
}

function find(kw) {
  const re = new RegExp(kw, 'i');
  const hits = new Set();
  for (const [n, schema] of Object.entries(recv)) if (re.test(JSON.stringify(schema))) hits.add(Number(n));
  for (const [n, schema] of Object.entries(send)) if (re.test(JSON.stringify(schema))) hits.add(Number(n));
  for (const [n, names] of Object.entries(cmds)) if (names.some((x) => re.test(x))) hits.add(Number(n));
  console.log(`匹配 "${kw}" 的协议号 (${hits.size} 个): ${[...hits].sort((a, b) => a - b).join(', ')}`);
  return hits;
}

if (args[0] === '--range') {
  const from = Number(args[1]);
  const to = Number(args[2]);
  for (let i = from; i <= to; i++) show(i);
} else if (args[0] === '--find') {
  const hits = find(args[1]);
  for (const n of [...hits].sort((a, b) => a - b)) show(n);
} else {
  for (const a of args) show(Number(a));
}
