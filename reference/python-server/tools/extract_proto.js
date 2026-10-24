// 从美化后的 main.beautified.js 中提取 NProtoNum / GProtoSendMsg / GProtoRecvMsg
// 用法: node extract_proto.js <main.beautified.js> <输出 protocol.json>
const fs = require('fs');

const [,, srcPath, outPath] = process.argv;
const lines = fs.readFileSync(srcPath, 'utf8').split('\n');

// 协议区域: 第 97147 行 (var NProtoNum;) 到第 135108 行 (NNetConst;) —— 1-based
const START = 97147, END = 135108;
const region = lines.slice(START - 1, END).join('\n');

const sandbox = {};
const fn = new Function(`${region}; return { NProtoNum, GProtoSendMsg, GProtoRecvMsg };`);
const { NProtoNum, GProtoSendMsg, GProtoRecvMsg } = fn();

// 命令号 -> 名字 (S=客户端发, R=服务器回)，S/R 命令号相同，按表各自取名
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
    game: 'bwxx',
    version: '1.01.92',
    endian: 'little',
    packet: 'uint32 length(含命令号2字节) + uint16 cmdId + payload',
    types: ['byte', 'string', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'array'],
    send: normalize(GProtoSendMsg, sNames),
    recv: normalize(GProtoRecvMsg, rNames),
};

fs.writeFileSync(outPath, JSON.stringify(spec, null, 1));
console.log(`send 协议: ${Object.keys(spec.send).length} 条`);
console.log(`recv 协议: ${Object.keys(spec.recv).length} 条`);
console.log(`输出: ${outPath}`);
