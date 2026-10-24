// 提取 8827wan 复活版的协议表 (NProtoNum + GProtoSendMsg + GProtoRecvMsg)
// 用法: node extract_proto_8827.js <8827wan_main.beautified.js> <输出 protocol_8827wan.json>
const fs = require('fs');

const [,, srcPath, outPath] = process.argv;
const lines = fs.readFileSync(srcPath, 'utf8').split('\n');

// 结构 (1-based):
//   96784      "NProtoNum;"  (接续上一个 var 语句)
//   96785-96787 NProtoNum 枚举 IIFE
//   96788      "var GProtoSendMsg = {"
//   128161     "NNetConst;"  (var 语句结束)
const region = 'var NProtoNum;\n'
    + lines.slice(96785 - 1, 96787).join('\n') + '\n'
    + lines.slice(96788 - 1, 128161).join('\n');

const fn = new Function(`${region}; return { NProtoNum, GProtoSendMsg, GProtoRecvMsg };`);
const { NProtoNum, GProtoSendMsg, GProtoRecvMsg } = fn();

const sNames = {}, rNames = {};
for (const [k, v] of Object.entries(NProtoNum)) {
    if (typeof v !== 'number') continue;
    if (k.startsWith('S')) sNames[v] = k;
    else if (k.startsWith('R')) rNames[v] = k;
}

const normalize = (tbl, nameMap) => {
    const out = {};
    for (const [cmd, fields] of Object.entries(tbl)) {
        out[cmd] = { name: nameMap[cmd] || '', fields };
    }
    return out;
};

const spec = {
    game: 'bwxx-8827wan',
    endian: 'little',
    packet: 'uint32 length(含命令号2字节) + uint16 cmdId + payload',
    send: normalize(GProtoSendMsg, sNames),
    recv: normalize(GProtoRecvMsg, rNames),
};

fs.writeFileSync(outPath, JSON.stringify(spec, null, 1));
console.log(`send 协议: ${Object.keys(spec.send).length} 条`);
console.log(`recv 协议: ${Object.keys(spec.recv).length} 条`);
