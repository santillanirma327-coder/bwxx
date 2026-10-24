/**
 * 从霸王雄心 1.01.92 客户端 main.min js 中导出完整协议表。
 * 产出:
 *   protocol/send.json   客户端 -> 服务器 的字段定义 (GProtoSendMsg)
 *   protocol/recv.json   服务器 -> 客户端 的字段定义 (GProtoRecvMsg)
 *   protocol/cmds.json   协议号 -> 常量名 (NProtoNum)
 *   protocol/summary.json 统计信息
 */
const fs = require('fs');
const path = require('path');

const BUNDLE = process.argv[2];
const OUT = process.argv[3];

const src = fs.readFileSync(BUNDLE, 'utf8');

function sliceObject(startMarker, endMarkers) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error('marker not found: ' + startMarker);
  let s = i + startMarker.length;
  let e = src.length;
  for (const em of endMarkers) {
    const j = src.indexOf(em, s);
    if (j >= 0 && j < e) e = j;
  }
  return src.slice(s, e);
}

const sendText = sliceObject('var GProtoSendMsg=', [',GProtoRecvMsg=']);
const recvText = sliceObject(',GProtoRecvMsg=', [',NNetConst;', 'var NNetConst']);

// 这些对象字面量是合法 JS（数字键会被规范化），直接用 Function 求值
const GProtoSendMsg = new Function('return (' + sendText + ')')();
const GProtoRecvMsg = new Function('return (' + recvText + ')')();

// NProtoNum 枚举
const enumStart = src.indexOf('var NProtoNum');
const enumEnd = src.indexOf('}(NProtoNum||(NProtoNum={}))', enumStart);
const enumText = src.slice(enumStart, enumEnd);
const numToNames = {};
const nameToNum = {};
const re = /t\.([A-Za-z0-9_$]+)=(\d+(?:[eE]\d+)?)/g;
let m;
while ((m = re.exec(enumText))) {
  const name = m[1];
  const num = Number(m[2]);
  (numToNames[num] = numToNames[num] || []).push(name);
  nameToNum[name] = num;
}

fs.mkdirSync(OUT, { recursive: true });
const norm = (o) => {
  const r = {};
  for (const k of Object.keys(o)) r[Number(k)] = o[k];
  return r;
};
fs.writeFileSync(path.join(OUT, 'send.json'), JSON.stringify(norm(GProtoSendMsg), null, 1));
fs.writeFileSync(path.join(OUT, 'recv.json'), JSON.stringify(norm(GProtoRecvMsg), null, 1));
fs.writeFileSync(path.join(OUT, 'cmds.json'), JSON.stringify(numToNames, null, 1));

// 生成 TypeScript 常量表: server/src/protocol/consts.ts
const constsPath = process.env.CONSTS_OUT;
if (constsPath) {
  const lines = [];
  lines.push('/**');
  lines.push(' * 协议号常量 —— 由 tools/extract_protocol.js 从客户端 NProtoNum 枚举自动生成，请勿手改。');
  lines.push(' * 命名规则: S 前缀 = 客户端发出，R 前缀 = 服务器下发；两者数值相同。');
  lines.push(' */');
  lines.push('export const NProto = {');
  for (const name of Object.keys(nameToNum).sort()) {
    lines.push(`  ${name}: ${nameToNum[name]},`);
  }
  lines.push('} as const;');
  lines.push('');
  lines.push('export type NProtoName = keyof typeof NProto;');
  lines.push('');
  fs.mkdirSync(path.dirname(constsPath), { recursive: true });
  fs.writeFileSync(constsPath, lines.join('\n'));
  console.log('consts.ts 已生成: ' + constsPath + ' (' + Object.keys(nameToNum).length + ' 个常量)');
}

const sendKeys = Object.keys(GProtoSendMsg).map(Number).sort((a, b) => a - b);
const recvKeys = Object.keys(GProtoRecvMsg).map(Number).sort((a, b) => a - b);
const both = sendKeys.filter((k) => GProtoRecvMsg[k] !== undefined);
const onlySend = sendKeys.filter((k) => GProtoRecvMsg[k] === undefined);
const onlyRecv = recvKeys.filter((k) => GProtoSendMsg[k] === undefined);

const summary = {
  sendCount: sendKeys.length,
  recvCount: recvKeys.length,
  bothCount: both.length,
  onlySend,
  onlyRecv,
  enumCount: Object.keys(nameToNum).length,
  ranges: [...new Set(sendKeys.concat(recvKeys).map((k) => Math.floor(k / 1000)))].sort((a, b) => a - b),
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1).slice(0, 4000));
