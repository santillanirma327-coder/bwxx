#!/usr/bin/env node
/**
 * client_ref_lookup.js -- 在 5.7MB 压缩 JS 中安全检索 token，只打印偏移量 + 邻域窗口。
 * 绝不整行打印（压缩后单行极长）。
 *
 * 用法:
 *   node client_ref_lookup.js <token> [token2 ...] [--win=200] [--max=8] [--first]
 *   node client_ref_lookup.js --list=<fileWithOneTokenPerLine>
 * 选项:
 *   --win=N    窗口半径（默认 200 字符）
 *   --max=N    每个 token 最多打印命中数（默认 8）
 *   --from=N   只在该偏移量之后搜索（分页用）
 *   --ctx=raw|clean  clean 会把 \n \t 转义（默认 clean）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const JS_PATH = path.resolve(__dirname, '../client/js/main.min_e2686cb9.js');

function argVal(name, dflt) {
  const p = process.argv.find((a) => a.startsWith('--' + name + '='));
  return p ? p.split('=').slice(1).join('=') : dflt;
}
const WIN = Number(argVal('win', 200));
const MAX = Number(argVal('max', 8));
let FROM = Number(argVal('from', 0));

let tokens = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const listFile = argVal('list', null);
if (listFile) tokens = fs.readFileSync(listFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

const src = fs.readFileSync(JS_PATH, 'utf8');
console.log('// loaded', JS_PATH, src.length, 'chars');

function clean(s) {
  return s.replace(/\\/g, '\\\\').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
}

for (const tok of tokens) {
  console.log('\n=========== TOKEN: ' + JSON.stringify(tok) + ' ===========');
  let idx = FROM;
  let hits = 0;
  let total = 0;
  while (hits < MAX) {
    const at = src.indexOf(tok, idx);
    if (at < 0) break;
    total++;
    const a = Math.max(0, at - WIN);
    const b = Math.min(src.length, at + tok.length + WIN);
    console.log('--- offset ' + at + ' (line ' + (src.slice(0, at).split('\n').length) + ') ---');
    console.log(clean(src.slice(a, at)) + '[[[' + clean(tok) + ']]]' + clean(src.slice(at + tok.length, b)));
    idx = at + tok.length;
    hits++;
  }
  if (hits === 0) console.log('(no hits' + (FROM ? ' from offset ' + FROM : '') + ')');
  else console.log('// printed ' + hits + ' hits' + (hits === MAX ? ' (capped; use --from=' + (idx) + ' for more)' : ''));
}
