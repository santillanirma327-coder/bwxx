/**
 * 解一条客户端 WebSocket 帧的 hex（DevTools → Network → WS → 消息 → Copy message）。
 *
 * 帧格式（与 `codec.ts` 的 `packFrame` / 客户端 `NetMgr.sendMsg` 一致）：
 *   uint32LE(协议体长度 + 2) + uint16LE(协议号) + 协议体
 *
 * 用法: node tools/decode_frame.js <hex...>
 *   node tools/decode_frame.js 060000001a271e3bbf6a
 */
'use strict';
const fs = require('fs');
const path = require('path');
const WS = path.resolve(__dirname, '..');
const recv = JSON.parse(fs.readFileSync(path.join(WS, 'server/data/protocol/recv.json'), 'utf8'));
const send = JSON.parse(fs.readFileSync(path.join(WS, 'server/data/protocol/send.json'), 'utf8'));

/** 协议体里消息文案是按字符拆分存在配置里的，直接展示原样足够定位 */
function decodeBody(schema, buf) {
  if (!schema) return null;
  let o = 0;
  const out = {};
  const rd = (t) => {
    if (t === 'uint8' || t === 'int8') { const v = buf.readUInt8(o); o += 1; return v; }
    if (t === 'int16' || t === 'uint16') { const v = buf.readInt16LE(o); o += 2; return v; }
    if (t === 'int32' || t === 'uint32') { const v = buf.readInt32LE(o); o += 4; return v; }
    if (t === 'int64' || t === 'uint64') { const v = buf.readBigInt64LE(o); o += 8; return v.toString(); }
    if (t === 'string') { const n = buf.readInt32LE(o); o += 4; return buf.subarray(o, (o += n)).toString('utf8'); }
    return undefined;
  };
  for (const f of schema) {
    if (f.type === 'array') {
      const n = buf.readInt32LE(o); o += 4;
      const arr = [];
      for (let i = 0; i < n && i < 8; i++) {
        if (f.fields) {
          const item = {};
          for (const g of f.fields) {
            if (g.type === 'array') { const k = buf.readInt32LE(o); o += 4; o += k; item[g.name] = `[${k}B]`; }
            else item[g.name] = rd(g.type);
          }
          arr.push(item);
        } else { const k = buf.readInt32LE(o); o += 4; o += k; arr.push(`[${k}B]`); }
      }
      if (n > 8) arr.push(`…共 ${n} 项`);
      out[f.name] = arr;
    } else out[f.name] = rd(f.type);
  }
  return out;
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('用法: node tools/decode_frame.js <hex…>      例如 060000001a271e3bbf6a');
  process.exit(1);
}
for (const raw of args) {
  const hex = raw.replace(/[^0-9a-fA-F]/g, '');
  const buf = Buffer.from(hex, 'hex');
  console.log(`\n=== ${raw}  （${buf.length} 字节）===`);
  if (buf.length < 6) { console.log('  太短，不足帧头 6 字节'); continue; }
  const total = buf.readUInt32LE(0);
  const cmd = buf.readUInt16LE(4);
  const body = buf.subarray(6, 4 + total);
  console.log(`  长度字段 = ${total}（协议体应为 ${total - 2} 字节，实际 ${body.length}）`);
  console.log(`  ★ 协议号 = ${cmd}`);
  console.log(`  协议体 hex = ${body.toString('hex')}`);
  const isRecv = !!recv[cmd];
  const schema = recv[cmd] ?? send[cmd] ?? null;
  console.log(`  方向判断: recv 表${isRecv ? '有' : '无'} / send 表${send[cmd] ? '有' : '无'}`);
  if (!schema) { console.log('  ⚠️ 协议表里没有这个号，无法解析'); continue; }
  try {
    const d = decodeBody(schema, body);
    console.log(`  解析（按 ${isRecv ? 'recv' : 'send'} 表）:`);
    console.log('    ' + JSON.stringify(d));
    if (d && d.msg !== undefined) console.log(`  ★ msg = ${JSON.stringify(d.msg)}   ← 这串就是要找的文案`);
    if (d && d.res !== undefined) console.log(`  ★ res = ${d.res}（0 = 失败，客户端会 showErrorMsg(msg)）`);
  } catch (e) {
    console.log(`  ⚠️ 解析失败: ${e.message}`);
  }
}
