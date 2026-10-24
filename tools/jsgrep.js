#!/usr/bin/env node
/**
 * jsgrep.js -- 在美化版客户端 JS 里按正则搜索，输出**有界上下文**（避免整行几万字符灌爆终端）。
 *
 * 用法:
 *   node tools/jsgrep.js <pattern> [--ctx=180] [--max=60] [--file=reference/third-party/main.beautified.js] [--out=文件]
 *   node tools/jsgrep.js <pattern> --lines        # 只打印「行号: 命中片段」，不给上下文
 *
 * 说明:
 *  - 默认搜 reference/third-party/main.beautified.js（我方 1.01.92 客户端的美化版，行号可直接写进文档）。
 *  - 每个命中打印 `行号 |` + 命中点前后 ctx 个字符；换行折成 \n 显示。
 *  - 用 --out 写文件时同样内容（编码 UTF-8），便于用编辑器细看。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const opts = { ctx: 180, max: 60, file: 'reference/third-party/main.beautified.js', out: null, lines: false };
const positional = [];
for (const a of argv) {
  if (a === '--lines') { opts.lines = true; continue; }
  const m = /^--(\w+)=(.*)$/.exec(a);
  if (m) { opts[m[1]] = m[1] === 'ctx' || m[1] === 'max' ? Number(m[2]) : m[2]; continue; }
  positional.push(a);
}
const pattern = positional[0];
if (!pattern) {
  console.error('用法: node tools/jsgrep.js <pattern> [--ctx=180] [--max=60] [--file=...] [--out=...] [--lines]');
  process.exit(1);
}

const ROOT = path.resolve(__dirname, '..');
const file = path.isAbsolute(opts.file) ? opts.file : path.join(ROOT, opts.file);
const src = fs.readFileSync(file, 'utf8');
const re = new RegExp(pattern, 'g');

/** 行首 offset 表（一次构建，二分查行号；逐匹配线性扫 8.5MB 会慢到不可用） */
const lineStarts = [0];
for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
function lineOf(offset) {
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

const out = [];
const rel = path.relative(ROOT, file).replace(/\\/g, '/');
out.push(`# jsgrep /${pattern}/  (${rel}, ${src.length} chars)`);
let n = 0;
const seen = new Set();
for (const m of src.matchAll(re)) {
  if (n >= opts.max) { out.push(`... 已达 --max=${opts.max}，停止`); break; }
  const line = lineOf(m.index);
  if (opts.lines) {
    if (seen.has(line)) continue;
    seen.add(line);
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const lineEnd = src.indexOf('\n', m.index);
    const text = src.slice(lineStart, lineEnd < 0 ? src.length : lineEnd);
    const cut = Math.max(0, m.index - lineStart - 40);
    out.push(`${line}: ${text.slice(cut, cut + 260).replace(/\s+/g, ' ')}`);
    n++;
    continue;
  }
  const s = Math.max(0, m.index - opts.ctx);
  const e = Math.min(src.length, m.index + m[0].length + opts.ctx);
  const body = src.slice(s, e).replace(/\r?\n/g, '\\n');
  out.push(`\n--- #${n + 1} @行 ${line} (off ${m.index}) ---\n${body}`);
  n++;
}
out.push(`\n(共 ${n} 处${n >= opts.max ? '，可能被截断' : ''})`);
const text = out.join('\n');
if (opts.out) {
  const outFile = path.isAbsolute(opts.out) ? opts.out : path.join(ROOT, opts.out);
  fs.writeFileSync(outFile, text, 'utf8');
  console.log(`wrote ${outFile} (${n} 处命中)`);
} else {
  console.log(text);
}
