#!/usr/bin/env node
/**
 * 军团 BOSS（GldBsCtrl，协议 31201~31213）完整摸底。
 * 同时对比 1.01.92（我们）与 1.00.87（老包），确认结构没变。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const recv = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/recv.json'), 'utf8'));
const send = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/send.json'), 'utf8'));
const cmds = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/protocol/cmds.json'), 'utf8'));
const ours = fs.readFileSync(path.join(ROOT, 'apk_src/assets/game/js/main.min_e2686cb9.js'), 'utf8');
const scanDir = path.join(ROOT, 'build/_scan');
const d = fs.readdirSync(scanDir).find((x) => x.startsWith('8f44a59c'));
const old = fs.readFileSync(path.join(scanDir, d, fs.readdirSync(path.join(scanDir, d)).find((x) => x.endsWith('.js'))), 'utf8');

const esc = (t) => t.replace(/[\u4e00-\u9fff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const dump = (f, ind) => {
  for (const x of f ?? []) {
    if (x.type === 'array') {
      console.log('  '.repeat(ind) + x.name + '[');
      dump(x.fields, ind + 1);
      console.log('  '.repeat(ind) + ']');
    } else console.log('  '.repeat(ind) + x.name + ':' + x.type);
  }
};

console.log('========== 31201~31213 协议（收发结构）==========');
for (let c = 31201; c <= 31213; c++) {
  const k = String(c);
  if (!send[k] && !recv[k]) continue;
  console.log(`\n=== ${c} [${(cmds[k] ?? []).join('/')}]`);
  if (send[k]) { console.log(' S'); dump(send[k], 2); }
  if (recv[k]) { console.log(' R'); dump(recv[k], 2); }
}

console.log('\n\n========== 客户端 send / scmd 方法（1.01.92）==========');
for (let c = 31201; c <= 31213; c++) {
  const i = ours.indexOf(`send${c}=function`);
  const j = ours.indexOf(`prototype.send${c}Msg=function`);
  const k = ours.indexOf(`scmd${c}=function`);
  const at = i > 0 ? i : j > 0 ? j : -1;
  if (at < 0 && k < 0) continue;
  console.log(`\n--- ${c} ---`);
  if (at > 0) {
    const seg = ours.slice(at, at + 400);
    const e = seg.indexOf('},e.prototype');
    console.log('  send: ' + esc(seg.slice(0, e > 0 ? e : 220)).replace(/\s+/g, ' '));
  }
  if (k > 0) {
    const seg = ours.slice(k, k + 900);
    const e = seg.indexOf('},e.prototype');
    console.log('  scmd: ' + esc(seg.slice(0, e > 0 ? e : 700)).replace(/\s+/g, ' '));
  }
}

/** 老包对比：结构是否一致 */
console.log('\n\n========== 老包 1.00.87 对比 ==========');
for (let c = 31201; c <= 31213; c++) {
  const i = old.indexOf(`send${c}=function`);
  const k = old.indexOf(`scmd${c}=function`);
  const inOurs = ours.indexOf(`send${c}=function`) > 0 || ours.indexOf(`scmd${c}=function`) > 0;
  const inOld = i > 0 || k > 0;
  if (inOurs !== inOld) console.log(`${c}: 我们=${inOurs} 老包=${inOld}  ⚠️ 不一致`);
}
console.log('(没输出 = 两边一致)');
