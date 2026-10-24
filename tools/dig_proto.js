#!/usr/bin/env node
/**
 * dig_proto.js -- 协议反查：对一段协议号区间，列出
 *   ① 客户端**发**它的地方（`NProtoNum.S<cmd>` / `send<cmd>` 所在函数名 + 有界上下文）
 *   ② 客户端**收**它的处理函数 `on<cmd>=function(...)`（有界正文）
 *
 * 用法:
 *   node tools/dig_proto.js 20000-20010 [--ctx=500] [--body=1400] [--file=reference/third-party/main.beautified.js] [--out=文件]
 *   node tools/dig_proto.js 20054            # 单个
 *   node tools/dig_proto.js 20054 --only=send|recv
 */
'use strict';
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const opts = { ctx: 500, body: 1400, file: 'reference/third-party/main.beautified.js', out: null, only: 'both' };
const positional = [];
for (const a of argv) {
  if (a === '--lines') { continue; }
  const m = /^--(\w+)=(.*)$/.exec(a);
  if (m) { opts[m[1]] = ['ctx', 'body'].includes(m[1]) ? Number(m[2]) : m[2]; continue; }
  positional.push(a);
}
const spec = positional[0];
if (!spec) { console.error('用法: node tools/dig_proto.js 20000-20099 [--ctx=500] [--body=1400]'); process.exit(1); }
let from, to;
if (spec.includes('-')) { const [a, b] = spec.split('-'); from = Number(a); to = Number(b); } else { from = to = Number(spec); }

const ROOT = path.resolve(__dirname, '..');
const file = path.isAbsolute(opts.file) ? opts.file : path.join(ROOT, opts.file);
const src = fs.readFileSync(file, 'utf8');

const lineStarts = [0];
for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
function lineOf(off) {
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1; }
  return lo + 1;
}
/** 向前找最近的 `prototype.名字=function`，用来判断"谁发的" */
function ownerFn(off) {
  const seg = src.slice(Math.max(0, off - 4000), off);
  const m = [...seg.matchAll(/prototype\.(\w+)\s*=\s*function/g)].pop();
  return m ? m[1] : '(未找到宿主函数)';
}
const one = (t) => t.replace(/\s+/g, ' ');

const out = [];
out.push(`# dig_proto ${from}${to !== from ? '-' + to : ''}  (${path.relative(ROOT, file).replace(/\\/g, '/')})`);
for (let cmd = from; cmd <= to; cmd++) {
  const hits = [];
  if (opts.only !== 'recv') {
    for (const m of src.matchAll(new RegExp(`NProtoNum\\.S${cmd}\\b`, 'g'))) {
      hits.push(`  [发] @行 ${lineOf(m.index)}  宿主 ${ownerFn(m.index)}\n     ${one(src.slice(Math.max(0, m.index - opts.ctx), m.index + 120))}`);
    }
    /** 有的地方写成 send20054 这种壳函数 */
    const shell = new RegExp(`prototype\\.send${cmd}\\s*=\\s*function`, 'g');
    for (const m of src.matchAll(shell)) {
      hits.push(`  [发壳] @行 ${lineOf(m.index)}  send${cmd}()\n     ${one(src.slice(m.index, m.index + opts.ctx))}`);
    }
  }
  let body = '';
  if (opts.only !== 'send') {
    const m = new RegExp(`prototype\\.on${cmd}\\s*=\\s*function`).exec(src);
    if (m) body = `  [收] @行 ${lineOf(m.index)}  on${cmd}()\n     ${one(src.slice(m.index, m.index + opts.body))}`;
  }
  if (hits.length === 0 && !body) continue;
  out.push(`\n===== ${cmd} =====`);
  out.push(...hits);
  if (body) out.push(body);
}
const text = out.join('\n');
if (opts.out) {
  const outFile = path.isAbsolute(opts.out) ? opts.out : path.join(ROOT, opts.out);
  fs.writeFileSync(outFile, text, 'utf8');
  console.log(`wrote ${outFile}`);
} else console.log(text);
