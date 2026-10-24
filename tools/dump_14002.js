#!/usr/bin/env node
/** 打印 14002（战报）协议结构，带缩进 */
'use strict';
const path = require('path');
const recv = require(path.resolve(__dirname, '..', 'protocol', 'recv.json'));
function fmt(f, depth) {
  const pad = '  '.repeat(depth);
  if (f.type === 'array') {
    return `${pad}${f.name}: array[\n` + (f.fields || []).map((x) => fmt(x, depth + 1)).join('\n') + `\n${pad}]`;
  }
  return `${pad}${f.name}: ${f.type}`;
}
for (const cmd of ['14002']) {
  const s = recv[cmd];
  console.log(`===== ${cmd} =====`);
  console.log(s ? s.map((f) => fmt(f, 0)).join('\n') : '(未定义)');
}
