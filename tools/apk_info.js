/**
 * 解析 APK 的二进制 AndroidManifest.xml（AXML），打印包名/版本/SDK 等信息。
 *
 *   node tools/apk_info.js <AndroidManifest.xml 路径>
 *
 * 纯 Node 实现，不依赖 aapt。用途:
 *   1. 改造客户端前后核对清单未被破坏
 *   2. 确认 targetSdkVersion —— 决定能否只用 v1(JAR) 签名
 *      （Android 11+ 对 targetSdk>=30 的应用强制要求 v2/v3 签名）
 */
const fs = require('fs');

const AXML_TYPE = 0x00080003;
const RES_STRING_POOL = 0x0001;
const RES_XML_START_ELEMENT = 0x0102;
const RES_XML_END_ELEMENT = 0x0103;

const ATTR_IDS = {
  0x0101021b: 'versionCode',
  0x0101021c: 'versionName',
  0x0101020c: 'minSdkVersion',
  0x01010270: 'targetSdkVersion',
  0x0101026f: 'maxSdkVersion',
  0x01010003: 'name',
  0x01010000: 'theme',
  0x0101021d: 'sharedUserId',
  0x010102b1: 'compileSdkVersion',
};

function parseStringPool(buf, off) {
  const type = buf.readUInt16LE(off);
  if (type !== RES_STRING_POOL) throw new Error('不是字符串池 chunk');
  const headerSize = buf.readUInt16LE(off + 2);
  const size = buf.readUInt32LE(off + 4);
  const stringCount = buf.readUInt32LE(off + 8);
  const styleCount = buf.readUInt32LE(off + 12);
  const flags = buf.readUInt32LE(off + 16);
  const stringsStart = buf.readUInt32LE(off + 20);
  const isUtf8 = (flags & 0x100) !== 0;

  const offsets = [];
  for (let i = 0; i < stringCount; i++) offsets.push(buf.readUInt32LE(off + headerSize + i * 4));
  const dataBase = off + stringsStart;

  const strings = offsets.map((o) => {
    let p = dataBase + o;
    if (isUtf8) {
      // uleb128 字符数, uleb128 字节数
      let len = 0;
      let shift = 0;
      for (;;) {
        const b = buf[p++];
        len |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      let byteLen = 0;
      shift = 0;
      for (;;) {
        const b = buf[p++];
        byteLen |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      const s = buf.toString('utf8', p, p + byteLen);
      return s;
    }
    const len = buf.readUInt16LE(p);
    p += 2;
    const s = buf.toString('utf16le', p, p + len * 2);
    return s;
  });

  return { strings, size, stringCount, styleCount, isUtf8 };
}

function parseAxm(buf) {
  const magic = buf.readUInt16LE(0);
  if (magic !== 0x0003) throw new Error(`不是 AXML（magic=0x${magic.toString(16)}）`);
  const fileSize = buf.readUInt32LE(4);
  let off = 8;
  let pool = null;
  const elements = [];

  while (off + 8 <= Math.min(fileSize, buf.length)) {
    const type = buf.readUInt16LE(off);
    const headerSize = buf.readUInt16LE(off + 2);
    const size = buf.readUInt32LE(off + 4);
    if (size <= 0) break;

    if (type === RES_STRING_POOL) {
      const p = parseStringPool(buf, off);
      if (!pool) pool = p;
    } else if (type === RES_XML_START_ELEMENT) {
      const nsIdx = buf.readInt32LE(off + 16);
      const nameIdx = buf.readInt32LE(off + 20);
      const attrStart = buf.readUInt16LE(off + 24);
      const attrSize = buf.readUInt16LE(off + 26);
      const attrCount = buf.readUInt16LE(off + 28);
      const attrs = [];
      for (let i = 0; i < attrCount; i++) {
        const a = off + 16 + attrStart + i * attrSize;
        const aName = buf.readInt32LE(a + 4);
        const aRaw = buf.readInt32LE(a + 8);
        const dataType = buf[a + 15];
        const data = buf.readInt32LE(a + 16);
        attrs.push({ name: aName, raw: aRaw, dataType, data });
      }
      elements.push({ nameIdx, nsIdx, attrs });
    }

    off += size;
  }

  return { pool: pool ? pool.strings : [], elements };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('用法: node tools/apk_info.js <AndroidManifest.xml>');
    process.exit(1);
  }
  const buf = fs.readFileSync(file);
  const { pool, elements } = parseAxm(buf);
  const str = (i) => (i >= 0 && i < pool.length ? pool[i] : `<#${i}>`);

  const out = { package: null, versionCode: null, versionName: null, minSdk: null, targetSdk: null, permissions: [], activities: 0, launcher: null };
  for (const el of elements) {
    const tag = str(el.nameIdx);
    if (tag === 'manifest') {
      for (const a of el.attrs) {
        const id = ATTR_IDS[a.raw];
        const n = id || str(a.name);
        const v = a.dataType === 0x03 ? str(a.data) : a.data;
        if (n === 'versionCode') out.versionCode = v;
        else if (n === 'versionName') out.versionName = v;
        else if (n === 'package') out.package = v;
        else if (n === 'compileSdkVersion') out.compileSdk = v;
      }
      // package 属性名不在资源 id 表里，单独取
      for (const a of el.attrs) {
        if (str(a.name) === 'package') out.package = a.dataType === 0x03 ? str(a.data) : a.data;
      }
    } else if (tag === 'uses-sdk') {
      for (const a of el.attrs) {
        const id = ATTR_IDS[a.raw];
        const v = a.data > 0 && a.data < 0x7fffffff ? a.data : str(a.data);
        if (id === 'minSdkVersion') out.minSdk = v;
        else if (id === 'targetSdkVersion') out.targetSdk = v;
      }
    } else if (tag === 'uses-permission') {
      for (const a of el.attrs) if (str(a.name) === 'name') out.permissions.push(str(a.data));
    } else if (tag === 'activity' || tag === 'activity-alias') {
      out.activities++;
      for (const a of el.attrs) if (str(a.name) === 'name') out.launcher = out.launcher ?? str(a.data);
    }
  }

  console.log(JSON.stringify(out, null, 1));
  console.log(`\n字符串池: ${pool.length} 条, 元素 ${elements.length} 个`);
  const needV2 = Number(out.targetSdk) >= 30;
  console.log(
    needV2
      ? '⚠ targetSdk >= 30: Android 11+ 要求 v2/v3 签名，仅用 jarsigner(v1) 在 Android 11+ 上无法安装'
      : '✅ targetSdk < 30: v1(JAR) 签名即可安装（Android 11+ 也接受）'
  );
}

main();
