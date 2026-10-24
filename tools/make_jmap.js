/**
 * 生成最小可用地图文件 .jmap（用于缺失地图资源时先把战场跑起来）。
 *
 *   node tools/make_jmap.js <客户端包> <输出目录> [w] [h]
 *
 * .jmap 格式（客户端 MapInfo.loadFromByte 逆向得到）:
 *   头部 52 字节（小端）:
 *     u32 version | i32 width | i32 height | i32 bgImgNum | u32 dataSize | u32 reserved[8]
 *   之后是 dataSize 字节的 ZIP，ZIP 内有一个 "griddata" 条目
 *   griddata: width*height 条记录，每条 14 字节:
 *     u16 bgImg | u16 ftImg | u16 flag | i8 objRoot | i8 picType | u16 effectId | u16 width | u16 height
 *
 * 切片贴图路径 = "assets/map/Objects/" + 三位(objRoot) + "/" + 五位(ftImg) + ".jpg"
 * 本工具让所有格子都指向 101/00001.jpg，配合一张占位贴图即可渲染出（纯色的）战场。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readZip, readEntryData, writeZip, crc32 } = require('./apk_repack.js');

const [apkPath, outRoot, wArg, hArg] = process.argv.slice(2);
if (!apkPath || !outRoot) {
  console.error('用法: node tools/make_jmap.js <客户端包> <输出根目录> [width] [height]');
  process.exit(1);
}

/** 地图逻辑尺寸: 客户端 LOGIC_TILE_PIXEL=32, 一章怪物坐标最大约 2809x1979 */
const WIDTH = Number(wArg) || 96;
const HEIGHT = Number(hArg) || 72;
const TILE_FT = 1; // ftImg
const TILE_ROOT = 101; // objRoot -> 贴图 101/00001.jpg
const MAPFLAG_MOVEABLE = 32768;

/* ---- 从客户端清单取 jmap 的哈希文件名 ---- */
const buf = fs.readFileSync(apkPath);
const { entries } = readZip(buf);
const ver = entries.find((e) => /_version\.json$/.test(e.name));
const { raw } = readEntryData(buf, ver);
const manifest = JSON.parse((ver.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8'));

const jmaps = Object.entries(manifest).filter(([k]) => /\.jmap$/.test(k));
if (jmaps.length === 0) throw new Error('清单里没有 .jmap 条目');

/* ---- 构造 griddata ---- */
const CELL = 14;
const grid = Buffer.alloc(WIDTH * HEIGHT * CELL);
for (let i = 0; i < WIDTH * HEIGHT; i++) {
  const o = i * CELL;
  grid.writeUInt16LE(0, o); // bgImg
  grid.writeUInt16LE(TILE_FT, o + 2); // ftImg
  grid.writeUInt16LE(MAPFLAG_MOVEABLE, o + 4); // flag: 可移动
  grid.writeInt8(TILE_ROOT, o + 6); // objRoot（客户端按有符号字节读）
  grid.writeInt8(0, o + 7); // picType
  grid.writeUInt16LE(0, o + 8); // effectId
  grid.writeUInt16LE(128, o + 10); // width
  grid.writeUInt16LE(128, o + 12); // height
}

/* ---- 打包成 ZIP（内含 griddata，STORED）----
 * 注意：这里**不能**复用 apk_repack.js 的 writeZip —— 它会为 APK 的 zipalign 做 4 字节对齐，
 * 产生长度 <4 的 extra field，而 ZIP 规范要求 extra 是 TLV 结构。7-Zip 只警告
 * (Minor_Extra_ERROR)，但客户端的 JSZip 会直接报 "Corrupted zip" 并放弃解析地图。
 * 所以这里手写一个零 extra field 的最小 ZIP。
 */
function makeZip(name, data) {
  const nameBuf = Buffer.from(name, 'utf8');
  const crc = crc32(data);

  const lfh = Buffer.alloc(30);
  lfh.writeUInt32LE(0x04034b50, 0); // 本地文件头签名
  lfh.writeUInt16LE(20, 4); // version needed
  lfh.writeUInt16LE(0, 6); // flags
  lfh.writeUInt16LE(0, 8); // method = 0 (STORED)
  lfh.writeUInt16LE(0, 10); // mod time
  lfh.writeUInt16LE(0x21, 12); // mod date
  lfh.writeUInt32LE(crc, 14);
  lfh.writeUInt32LE(data.length, 18); // comp size
  lfh.writeUInt32LE(data.length, 22); // uncomp size
  lfh.writeUInt16LE(nameBuf.length, 26);
  lfh.writeUInt16LE(0, 28); // extra len = 0  ★关键

  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); // 中央目录签名
  cd.writeUInt16LE(20, 4); // version made by
  cd.writeUInt16LE(20, 6); // version needed
  cd.writeUInt16LE(0, 8);
  cd.writeUInt16LE(0, 10);
  cd.writeUInt16LE(0, 12);
  cd.writeUInt16LE(0x21, 14);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt16LE(0, 30); // extra len = 0
  cd.writeUInt16LE(0, 32); // comment len
  cd.writeUInt16LE(0, 34); // disk start
  cd.writeUInt16LE(0, 36); // internal attrs
  cd.writeUInt32LE(0, 38); // external attrs
  cd.writeUInt32LE(0, 42); // 本地头偏移 = 0

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + nameBuf.length, 12); // 中央目录大小
  eocd.writeUInt32LE(30 + nameBuf.length + data.length, 16); // 中央目录偏移
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([lfh, nameBuf, data, cd, nameBuf, eocd]);
}

const zip = makeZip('griddata', grid);

/* ---- 头部 + ZIP ---- */
function buildJmap() {
  const head = Buffer.alloc(52);
  head.writeUInt32LE(1, 0); // version
  head.writeInt32LE(WIDTH, 4);
  head.writeInt32LE(HEIGHT, 8);
  head.writeInt32LE(1, 12); // bgImgNum
  head.writeUInt32LE(zip.length, 16); // dataSize
  // 20..51 reserved
  return Buffer.concat([head, zip]);
}

const jmapBuf = buildJmap();
console.log(`地图尺寸 ${WIDTH}x${HEIGHT} 格 = ${WIDTH * 32}x${HEIGHT * 32} 逻辑像素`);
console.log(`griddata ${grid.length} B，ZIP ${zip.length} B，.jmap 共 ${jmapBuf.length} B`);

let n = 0;
for (const [logical, hash] of jmaps) {
  const dst = path.join(outRoot, 'resource', 'assets', `${hash}.jmap`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, jmapBuf);
  console.log(`  ${logical}  ->  ${path.relative(outRoot, dst)}`);
  n++;
}
console.log(`\n已生成 ${n} 个地图文件到 ${path.resolve(outRoot)}`);

/* ---- 校验：重新解析一遍 ---- */
{
  const b = fs.readFileSync(path.join(outRoot, 'resource', 'assets', `${jmaps[0][1]}.jmap`));
  const width = b.readInt32LE(4);
  const height = b.readInt32LE(8);
  const dataSize = b.readUInt32LE(16);
  const zipPart = b.subarray(52, 52 + dataSize);
  const sig = zipPart.readUInt32LE(0);
  const ok = width === WIDTH && height === HEIGHT && dataSize === zip.length && sig === 0x04034b50;
  console.log(`\n自检: width=${width} height=${height} dataSize=${dataSize} zipMagic=0x${sig.toString(16)} ${ok ? '✅' : '❌'}`);
}
