/**
 * 编解码保真度测试。
 *
 * 思路: 在测试里独立实现一份「客户端原始 JS 编解码逻辑」的直译版（refEncode / refDecode），
 * 然后交叉验证服务端实现:
 *
 *   服务端 encode（服务器->客户端）  必须能被 refDecode（=客户端 StreamParse.decode）还原
 *   服务端 decode（客户端->服务器）  必须能还原 refEncode（=客户端 StreamParse.encode）的输出
 *
 * 这样能覆盖字节序、长度前缀、字符串编码、数组计数、int64 高低位顺序，
 * 以及 byte 字段在两个方向上不一致这个客户端历史遗留特性。
 *
 *   node tools/codecTest.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ByteReader, ByteWriter, decode, encode, packFrame } from '../src/net/codec.ts';
import type { Field, Schema, SchemaTable } from '../src/net/codec.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const recv = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/recv.json'), 'utf8')) as SchemaTable;
const send = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/protocol/send.json'), 'utf8')) as SchemaTable;

/* ------------------------------------------------------------------ */
/* 参照实现: 客户端 StreamParse.decode 的直译（读服务端下发的内容）        */
/* ------------------------------------------------------------------ */

function refDecode(schema: Schema, r: ByteReader, depth = 0): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const f of schema) {
    if (r.position >= r.length) return null;
    switch (f.type) {
      case 'byte': {
        const len = r.readInt32();
        out[f.name] = len === 0 ? null : r.readRaw(len);
        break;
      }
      case 'int8':
        out[f.name] = r.readInt8();
        break;
      case 'uint8':
        out[f.name] = r.readUInt8();
        break;
      case 'int16':
        out[f.name] = r.readInt16();
        break;
      case 'uint16':
        out[f.name] = r.readUInt16();
        break;
      case 'int32':
        out[f.name] = r.readInt32();
        break;
      case 'uint32':
        out[f.name] = r.readUInt32();
        break;
      case 'int64': {
        // 客户端: var p=readUnsignedInt(); var d=readInt(); new int64(d,p)
        const low = r.readUInt32();
        const high = r.readInt32();
        out[f.name] = (BigInt(high) << 32n) | BigInt(low);
        break;
      }
      case 'string': {
        const n = r.readUInt16();
        out[f.name] = r.readRaw(n).toString('utf8');
        break;
      }
      case 'array': {
        const n = r.readInt16();
        const list: unknown[] = [];
        if (n > 0) {
          for (let i = 0; i < n; i++) {
            const item = refDecode(f.fields ?? [], r, depth + 1);
            if (item === null) return null;
            list.push(item);
          }
        } else if (n < 0) {
          return null;
        }
        out[f.name] = list;
        break;
      }
      default:
        throw new Error(`未知类型 ${String(f.type)}`);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 参照实现: 客户端 StreamParse.encode 的直译（写客户端发来的内容）        */
/* ------------------------------------------------------------------ */

function refEncode(schema: Schema, data: Record<string, unknown>, w: ByteWriter): void {
  for (const f of schema) {
    const v = data[f.name];
    switch (f.type) {
      case 'byte':
      case 'int8':
      case 'uint8':
        w.writeUInt8(Number(v) & 0xff);
        break;
      case 'int16':
        w.writeInt16(Number(v));
        break;
      case 'uint16':
        w.writeUInt16(Number(v));
        break;
      case 'int32':
        w.writeInt32(Number(v));
        break;
      case 'uint32':
        w.writeUInt32(Number(v));
        break;
      case 'int64': {
        const b = BigInt(v as bigint);
        w.writeUInt32(Number(b & 0xffffffffn));
        w.writeInt32(Number(BigInt.asIntN(32, b >> 32n)));
        break;
      }
      case 'string':
        w.writeUTF(String(v ?? ''));
        break;
      case 'array': {
        const arr = (v as unknown[]) ?? [];
        if (arr.length === 0) w.writeUInt16(0);
        else {
          w.writeInt16(arr.length);
          for (const item of arr) refEncode(f.fields ?? [], item as Record<string, unknown>, w);
        }
        break;
      }
      default:
        throw new Error(`未知类型 ${String(f.type)}`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 随机样本                                                            */
/* ------------------------------------------------------------------ */

let seed = 20260101;
function rnd(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 0xffffffff;
}
function rndInt(min: number, max: number): number {
  return Math.floor(rnd() * (max - min + 1)) + min;
}

/** 生成一条「按客户端解码视角」合法的数据（byte 用 Buffer） */
function sampleOut(f: Field, edge: boolean): unknown {
  switch (f.type) {
    case 'byte': {
      if (edge) return rnd() < 0.5 ? null : Buffer.from([1, 2, 3, 250, 0, 255]);
      const n = rndInt(0, 8);
      const b = Buffer.allocUnsafe(n);
      for (let i = 0; i < n; i++) b[i] = rndInt(0, 255);
      return n === 0 ? null : b;
    }
    case 'string':
      if (edge) return rnd() < 0.5 ? '' : '汉字abc🙂';
      return Math.random().toString(36).slice(2, 2 + rndInt(0, 12));
    case 'array': {
      const n = edge ? 0 : rndInt(0, 4);
      const out: unknown[] = [];
      for (let i = 0; i < n; i++) out.push(sampleOutObject(f.fields ?? [], edge));
      return out;
    }
    case 'int64':
      if (edge) return rnd() < 0.5 ? 0n : (1n << 62n) + BigInt(rndInt(0, 1e6));
      return BigInt(rndInt(-1e9, 1e9));
    case 'int8':
      return edge ? (rnd() < 0.5 ? -128 : 127) : rndInt(-128, 127);
    case 'uint8':
      return edge ? (rnd() < 0.5 ? 0 : 255) : rndInt(0, 255);
    case 'int16':
      return edge ? (rnd() < 0.5 ? -32768 : 32767) : rndInt(-32768, 32767);
    case 'uint16':
      return edge ? (rnd() < 0.5 ? 0 : 65535) : rndInt(0, 65535);
    case 'int32':
      return edge ? (rnd() < 0.5 ? -2147483648 : 2147483647) : rndInt(-100000, 100000);
    case 'uint32':
      return edge ? (rnd() < 0.5 ? 0 : 4294967295) : rndInt(0, 4000000000);
    default:
      throw new Error(`未知类型 ${String(f.type)}`);
  }
}

/** 生成一条「按客户端编码视角」合法的数据（byte 用 0-255 的数，含嵌套数组） */
function sampleIn(f: Field, edge: boolean): unknown {
  if (f.type === 'byte') return edge ? (rnd() < 0.5 ? 0 : 255) : rndInt(0, 255);
  if (f.type === 'array') {
    const n = edge ? 0 : rndInt(0, 4);
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) out.push(sampleInObject(f.fields ?? [], edge));
    return out;
  }
  return sampleOut(f, edge);
}

function sampleOutObject(schema: Schema, edge: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of schema) out[f.name] = sampleOut(f, edge);
  return out;
}
function sampleInObject(schema: Schema, edge: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of schema) out[f.name] = sampleIn(f, edge);
  return out;
}

/* ------------------------------------------------------------------ */

function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'bigint' || typeof b === 'bigint') return BigInt(a as bigint) === BigInt(b as bigint);
  if (Buffer.isBuffer(a) || Buffer.isBuffer(b)) {
    const ba = Buffer.isBuffer(a) ? a : null;
    const bb = Buffer.isBuffer(b) ? b : null;
    if (!ba || !bb) return false;
    return ba.equals(bb);
  }
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object);
    const kb = Object.keys(b as object);
    if (ka.length !== kb.length || ka.length === 0) return ka.length === kb.length;
    return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

const bigintRepl = (_k: string, v: unknown): unknown =>
  typeof v === 'bigint' ? v.toString() : Buffer.isBuffer(v) ? `<${v.length}B>` : v;
const truncate = (s: string, n = 240): string => (s.length > n ? s.slice(0, n) + '...' : s);

let cases = 0;
let ok = 0;
const failures: string[] = [];

/** 服务器 -> 客户端: 服务端 encode 的输出必须能被客户端 decode 还原 */
function testOutgoing(cmd: number, schema: Schema): void {
  for (const edge of [false, true]) {
    cases++;
    const data = sampleOutObject(schema, edge);
    let frame: Buffer;
    try {
      const w = new ByteWriter(256);
      encode(schema, data, w, { fillDefaults: false });
      frame = packFrame(cmd, w.toBuffer());
    } catch (e) {
      failures.push(`${cmd} [encode] ${(e as Error).message}`);
      continue;
    }
    // 帧头校验
    if (frame.readUInt16LE(4) !== cmd) {
      failures.push(`${cmd} [frame] 协议号错位`);
      continue;
    }
    if (frame.readUInt32LE(0) !== frame.length - 4) {
      failures.push(`${cmd} [frame] 长度字段=${frame.readUInt32LE(0)} 实际=${frame.length - 4}`);
      continue;
    }
    let back: Record<string, unknown> | null;
    try {
      back = refDecode(schema, new ByteReader(frame.subarray(6)));
    } catch (e) {
      failures.push(`${cmd} [client-decode] ${(e as Error).message}`);
      continue;
    }
    const expect: Record<string, unknown> = {};
    for (const f of schema) {
      const v = data[f.name];
      expect[f.name] = f.type === 'byte' && (!v || (Buffer.isBuffer(v) && v.length === 0)) ? null : v;
    }
    if (!back || !deepEqual(expect, back)) {
      failures.push(
        `${cmd} [compare-out] 期望=${truncate(JSON.stringify(expect, bigintRepl))} 还原=${truncate(JSON.stringify(back, bigintRepl))}`
      );
      continue;
    }
    ok++;
  }
}

/** 客户端 -> 服务器: 服务端 decode 必须能还原客户端 encode 的输出 */
function testIncoming(cmd: number, schema: Schema): void {
  for (const edge of [false, true]) {
    cases++;
    const data = sampleInObject(schema, edge);
    let body: Buffer;
    try {
      const w = new ByteWriter(256);
      refEncode(schema, data, w);
      body = w.toBuffer();
    } catch (e) {
      failures.push(`${cmd} [client-encode] ${(e as Error).message}`);
      continue;
    }
    let back: Record<string, unknown> | null;
    try {
      back = decode(schema, new ByteReader(body));
    } catch (e) {
      failures.push(`${cmd} [server-decode] ${(e as Error).message}`);
      continue;
    }
    if (!back || !deepEqual(data, back)) {
      failures.push(
        `${cmd} [compare-in] 期望=${truncate(JSON.stringify(data, bigintRepl))} 还原=${truncate(JSON.stringify(back, bigintRepl))}`
      );
      continue;
    }
    ok++;
  }
}

console.log('=== 编解码保真度测试（对客户端原始实现交叉验证）===');
for (const [c, s] of Object.entries(recv)) testOutgoing(Number(c), s);
for (const [c, s] of Object.entries(send)) testIncoming(Number(c), s);

console.log(`用例: ${cases}  通过: ${ok}  失败: ${failures.length}`);
if (failures.length > 0) {
  console.log('\n--- 失败明细（最多 25 条）---');
  for (const f of failures.slice(0, 25)) console.log('  ' + f);
  process.exitCode = 1;
} else {
  console.log('全部通过 ✅  （帧头/字节序/长度前缀/字符串/数组/int64/byte 非对称 均已覆盖）');
}
