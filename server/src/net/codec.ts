/**
 * 协议编解码层 —— 与客户端 StreamParse 逐字节对齐的实现。
 *
 * 客户端源码依据（main.min_e2686cb9.js）:
 *   StreamParse.encode（客户端发出时用）:
 *                       byte            -> writeByte(1字节)      <-- 注意: 写 1 字节
 *                       int8/uint8      -> writeByte(1字节)
 *                       int16/uint16    -> writeShort/writeUnsignedShort(2字节)
 *                       int32/uint32    -> writeInt/writeUnsignedInt(4字节)
 *                       int64           -> writeUnsignedInt(低32位) + writeInt(高32位) == 64位小端
 *                       string          -> writeUTF( uint16 字节长度 + UTF8 )
 *                       array           -> writeShort(数量) + 元素依次编码（空数组写 0）
 *   StreamParse.decode（客户端收到时用）:
 *                       byte            -> readInt(4字节长度) + 原始字节   <-- 注意: 读长度+字节
 *                       string          -> readUnsignedShort + readUTFBytes
 *                       array           -> readShort(数量) + 元素依次解码
 *   NetMgr: 所有 ByteArray 的 endian 被设为 LITTLE_ENDIAN（NNetConst.IS_REVERSE_STREAM = true）
 *   帧格式: uint32(协议体长度 + 2) + uint16(协议号) + 协议体
 *
 * ★ 方向约定（很重要）:
 *   本服务端的 encode() 用于「服务器 -> 客户端」，因此必须匹配**客户端的 decode 语义**；
 *   本服务端的 decode() 用于「客户端 -> 服务器」，因此必须匹配**客户端的 encode 语义**。
 *   两者对 byte 字段互为「相反」，这不是笔误，而是客户端实现的真实情况。
 *   value 的对应关系: 发送时 byte 字段接受 Buffer / Uint8Array（空则写长度 0）；
 *                     接收时 byte 字段按单字节无符号数读出。
 */

export type FieldType =
  | 'byte'
  | 'string'
  | 'int8'
  | 'uint8'
  | 'int16'
  | 'uint16'
  | 'int32'
  | 'uint32'
  | 'int64'
  | 'array';

export interface Field {
  name: string;
  type: FieldType;
  fields?: Field[];
}

export type Schema = Field[];

/** 协议号 -> 字段定义 */
export type SchemaTable = Record<number, Schema>;

const MAX_STRING_BYTES = 0xffff;

export class ByteWriter {
  private buf: Buffer;
  private len = 0;

  constructor(size = 512) {
    this.buf = Buffer.allocUnsafe(Math.max(16, size));
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + extra) cap *= 2;
    const nb = Buffer.allocUnsafe(cap);
    this.buf.copy(nb, 0, 0, this.len);
    this.buf = nb;
  }

  writeInt8(v: number): void {
    this.ensure(1);
    this.buf.writeInt8(clampInt(v, -128, 127), this.len);
    this.len += 1;
  }

  writeUInt8(v: number): void {
    this.ensure(1);
    this.buf.writeUInt8(clampInt(v, 0, 255), this.len);
    this.len += 1;
  }

  writeInt16(v: number): void {
    this.ensure(2);
    this.buf.writeInt16LE(clampInt(v, -32768, 32767), this.len);
    this.len += 2;
  }

  writeUInt16(v: number): void {
    this.ensure(2);
    this.buf.writeUInt16LE(clampInt(v, 0, 65535), this.len);
    this.len += 2;
  }

  writeInt32(v: number): void {
    this.ensure(4);
    this.buf.writeInt32LE(clampInt(v, -2147483648, 2147483647), this.len);
    this.len += 4;
  }

  writeUInt32(v: number): void {
    this.ensure(4);
    this.buf.writeUInt32LE(clampInt(v, 0, 4294967295), this.len);
    this.len += 4;
  }

  writeInt64(v: bigint | number): void {
    this.ensure(8);
    this.buf.writeBigInt64LE(clampBigInt64(v), this.len);
    this.len += 8;
  }

  /** 等价于 egret ByteArray.writeUTF */
  writeUTF(s: string): void {
    const bytes = Buffer.from(String(s ?? ''), 'utf8');
    if (bytes.length > MAX_STRING_BYTES) {
      throw new Error(`字符串过长: ${bytes.length} 字节`);
    }
    this.ensure(2 + bytes.length);
    this.buf.writeUInt16LE(bytes.length, this.len);
    this.len += 2;
    bytes.copy(this.buf, this.len);
    this.len += bytes.length;
  }

  writeRaw(b: Buffer): void {
    this.ensure(b.length);
    b.copy(this.buf, this.len);
    this.len += b.length;
  }

  get length(): number {
    return this.len;
  }

  toBuffer(): Buffer {
    return this.buf.subarray(0, this.len);
  }
}

export class ByteReader {
  private buf: Buffer;
  private pos = 0;

  constructor(buf: Buffer) {
    this.buf = buf;
  }

  get position(): number {
    return this.pos;
  }

  get length(): number {
    return this.buf.length;
  }

  get remaining(): number {
    return this.buf.length - this.pos;
  }

  private need(n: number): void {
    if (this.pos + n > this.buf.length) {
      throw new RangeError(`协议体越界: 需要 ${n} 字节, 仅剩 ${this.remaining}`);
    }
  }

  readInt8(): number {
    this.need(1);
    const v = this.buf.readInt8(this.pos);
    this.pos += 1;
    return v;
  }

  readUInt8(): number {
    this.need(1);
    const v = this.buf.readUInt8(this.pos);
    this.pos += 1;
    return v;
  }

  readInt16(): number {
    this.need(2);
    const v = this.buf.readInt16LE(this.pos);
    this.pos += 2;
    return v;
  }

  readUInt16(): number {
    this.need(2);
    const v = this.buf.readUInt16LE(this.pos);
    this.pos += 2;
    return v;
  }

  readInt32(): number {
    this.need(4);
    const v = this.buf.readInt32LE(this.pos);
    this.pos += 4;
    return v;
  }

  readUInt32(): number {
    this.need(4);
    const v = this.buf.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }

  readInt64(): bigint {
    this.need(8);
    const v = this.buf.readBigInt64LE(this.pos);
    this.pos += 8;
    return v;
  }

  readUTF(): string {
    const n = this.readUInt16();
    this.need(n);
    const s = this.buf.toString('utf8', this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  readRaw(n: number): Buffer {
    this.need(n);
    const b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
}

/* ------------------------------------------------------------------ */
/* 数值钳制: 客户端 writeByte/writeShort 会静默截断, 这里做同样的语义      */
/* ------------------------------------------------------------------ */

function clampInt(v: unknown, min: number, max: number): number {
  let n = typeof v === 'bigint' ? Number(v) : Number(v);
  if (!Number.isFinite(n)) n = 0;
  n = Math.trunc(n);
  if (n < min) n = min;
  if (n > max) n = max;
  return n;
}

function clampBigInt64(v: bigint | number): bigint {
  let b: bigint;
  if (typeof v === 'bigint') b = v;
  else {
    const n = Number(v);
    b = Number.isFinite(n) ? BigInt(Math.trunc(n)) : 0n;
  }
  const MIN = -(1n << 63n);
  const MAX = (1n << 63n) - 1n;
  if (b < MIN) return MIN;
  if (b > MAX) return MAX;
  return b;
}

/** byte 字段的入参归一化: Buffer / Uint8Array / ArrayBuffer / 数字 0 都接受 */
function toBytes(v: unknown): Buffer | null {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v);
  if (v instanceof ArrayBuffer) return Buffer.from(new Uint8Array(v));
  if (Array.isArray(v)) return Buffer.from(v as number[]);
  if (typeof v === 'string') return Buffer.from(v, 'utf8');
  return null;
}

/* ------------------------------------------------------------------ */
/* 编解码主逻辑                                                        */
/* ------------------------------------------------------------------ */

export interface EncodeOptions {
  /** 字段缺失时是否用默认值补齐（服务端必须补齐: 客户端 encode 遇到 undefined 会整包发送失败） */
  fillDefaults?: boolean;
  /** 补齐默认值时收集的字段路径 */
  onMissing?: (path: string) => void;
}

export function encode(schema: Schema, data: Record<string, unknown>, w: ByteWriter, opts: EncodeOptions = {}, path = ''): void {
  const fill = opts.fillDefaults !== false;
  for (const f of schema) {
    let v = data ? (data as Record<string, unknown>)[f.name] : undefined;
    if (v === undefined || v === null) {
      if (!fill) throw new Error(`协议字段缺失: ${path}${f.name} (${f.type})`);
      if (opts.onMissing) opts.onMissing(path + f.name);
      v = defaultForField(f);
    }
    const p = path + f.name + '.';
    switch (f.type) {
      case 'byte': {
        // 服务端 -> 客户端: 客户端 decode 读的是 int32 长度 + 原始字节
        const buf = toBytes(v);
        if (!buf || buf.length === 0) {
          w.writeInt32(0);
        } else {
          w.writeInt32(buf.length);
          w.writeRaw(buf);
        }
        break;
      }
      case 'int8':
        w.writeInt8(Number(v));
        break;
      case 'uint8':
        w.writeUInt8(Number(v));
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
      case 'int64':
        w.writeInt64(typeof v === 'bigint' ? v : Number(v));
        break;
      case 'string':
        w.writeUTF(typeof v === 'string' ? v : String(v));
        break;
      case 'array': {
        const arr = Array.isArray(v) ? v : [];
        if (arr.length === 0) {
          w.writeUInt16(0);
        } else {
          w.writeInt16(arr.length);
          const sub = f.fields ?? [];
          for (let i = 0; i < arr.length; i++) {
            const item = arr[i];
            /**
             * ★ 关键防御: 数组元素必须是对象。
             * 如果这里传了数字/字符串（例如把 [{chapter_id:1}] 写成了 [1]），
             * 下面 encode 取 item[field] 会得到 undefined，然后被「补默认值」静默写成 0，
             * 客户端读到的就是一串 0 —— 极难排查。所以这里显式告警。
             */
            if (sub.length > 0 && (item === null || typeof item !== 'object')) {
              if (opts.onMissing) opts.onMissing(`${p}[${i}] 期望对象却收到 ${typeof item}（值=${String(item)}）`);
              if (!fill) throw new Error(`数组元素类型错误: ${p}[${i}] 期望对象，实际 ${typeof item}`);
            }
            encode(sub, item as Record<string, unknown>, w, opts, p);
          }
        }
        break;
      }
      default:
        throw new Error(`未知字段类型: ${String(f.type)} (${path}${f.name})`);
    }
  }
}

export function decode(schema: Schema, r: ByteReader): Record<string, unknown> | null {
  if (schema.length === 0) return {};
  const out: Record<string, unknown> = {};
  for (const f of schema) {
    if (r.position >= r.length) return null;
    switch (f.type) {
      case 'byte': {
        // 客户端 -> 服务器: 客户端 encode 只写了 1 个字节
        out[f.name] = r.readUInt8();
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
      case 'int64':
        out[f.name] = r.readInt64();
        break;
      case 'string':
        out[f.name] = r.readUTF();
        break;
      case 'array': {
        const n = r.readInt16();
        const list: unknown[] = [];
        if (n > 0) {
          const sub = f.fields ?? [];
          for (let i = 0; i < n; i++) {
            const item = decode(sub, r);
            if (item === null) return null;
            list.push(item);
          }
        }
        out[f.name] = list;
        break;
      }
      default:
        throw new Error(`未知字段类型: ${String(f.type)}`);
    }
  }
  return out;
}

/** 生成一条协议的安全默认响应（未实现协议用它兜底，避免客户端卡住） */
export function defaultForField(f: Field): unknown {
  switch (f.type) {
    case 'string':
      return '';
    case 'array':
      return [];
    case 'int64':
      return 0n;
    case 'byte':
      // 二进制字段默认空: 编码时会写成 int32 长度 0
      return null;
    default:
      // 关键: 客户端普遍用 code/res == 1 表示成功
      if (f.name === 'code' || f.name === 'res') return 1;
      return 0;
  }
}

export function makeDefaultResponse(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of schema) out[f.name] = defaultForField(f);
  return out;
}

/* ------------------------------------------------------------------ */
/* 帧封装                                                             */
/* ------------------------------------------------------------------ */

export const FRAME_HEADER_SIZE = 6;

export interface Frame {
  cmd: number;
  body: Buffer;
}

/**
 * 打包一帧: uint32(协议体长度+2) + uint16(协议号) + 协议体。
 * 与客户端 NetMgr.sendMsg 完全一致。
 */
export function packFrame(cmd: number, body: Buffer): Buffer {
  const head = Buffer.allocUnsafe(FRAME_HEADER_SIZE);
  head.writeUInt32LE(body.length + 2, 0);
  head.writeUInt16LE(cmd, 4);
  return Buffer.concat([head, body], FRAME_HEADER_SIZE + body.length);
}

/** 把对象按 recv 协议表编码成完整帧 */
export function encodeFrame(cmd: number, schema: Schema, data: Record<string, unknown>, opts?: EncodeOptions): Buffer {
  const w = new ByteWriter(512);
  encode(schema, data, w, opts);
  return packFrame(cmd, w.toBuffer());
}
