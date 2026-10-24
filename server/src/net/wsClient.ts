/**
 * 零依赖 WebSocket 客户端（开发/自测用）。
 * 服务端自测脚本用它模拟 egret.WebSocket 的行为: 二进制帧、客户端掩码、close/ping 处理。
 */
import crypto from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';

const OP = { CONT: 0x0, TEXT: 0x1, BINARY: 0x2, CLOSE: 0x8, PING: 0x9, PONG: 0xa } as const;

export interface WsClientOptions {
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export class WsClient extends EventEmitter {
  private sock: net.Socket | null = null;
  private pending: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentOpcode = 0;
  private fragmentTotal = 0;
  ready = false;
  closed = false;

  private opts: WsClientOptions;

  constructor(opts: WsClientOptions) {
    super();
    this.opts = opts;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const u = new URL(this.opts.url);
      if (u.protocol !== 'ws:') return reject(new Error('仅支持 ws://'));
      const port = Number(u.port || 80);
      const key = crypto.randomBytes(16).toString('base64');
      const sock = net.connect({ host: u.hostname, port });
      this.sock = sock;

      const timer = setTimeout(() => {
        reject(new Error('连接超时'));
        sock.destroy();
      }, this.opts.timeoutMs ?? 5000);

      let handshakeDone = false;
      let headerBuf = Buffer.alloc(0);

      sock.on('connect', () => {
        const lines = [
          `GET ${u.pathname || '/'} HTTP/1.1`,
          `Host: ${u.hostname}:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
        ];
        for (const [k, v] of Object.entries(this.opts.headers ?? {})) lines.push(`${k}: ${v}`);
        sock.write(lines.join('\r\n') + '\r\n\r\n');
      });

      sock.on('data', (chunk: Buffer) => {
        if (!handshakeDone) {
          headerBuf = Buffer.concat([headerBuf, chunk]);
          const idx = headerBuf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = headerBuf.subarray(0, idx).toString('utf8');
          const rest = headerBuf.subarray(idx + 4);
          if (!/101/.test(head.split('\r\n')[0])) {
            clearTimeout(timer);
            reject(new Error('握手失败: ' + head.split('\r\n')[0]));
            sock.destroy();
            return;
          }
          const accept = /sec-websocket-accept:\s*(\S+)/i.exec(head)?.[1];
          const expect = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
          if (accept !== expect) {
            clearTimeout(timer);
            reject(new Error('Sec-WebSocket-Accept 校验失败'));
            sock.destroy();
            return;
          }
          handshakeDone = true;
          this.ready = true;
          clearTimeout(timer);
          resolve();
          if (rest.length > 0) this.onData(rest);
          return;
        }
        this.onData(chunk);
      });

      sock.on('error', (e) => {
        clearTimeout(timer);
        if (!this.ready) reject(e);
        // EventEmitter treats an unhandled `error` event as a process-level
        // exception. `connect()` already rejects before the handshake, so
        // only forward the event when a caller explicitly subscribed.
        if (this.listenerCount('error') > 0) this.emit('error', e);
      });
      sock.on('close', () => {
        this.closed = true;
        this.emit('close');
      });
    });
  }

  sendBinary(data: Buffer): void {
    if (!this.sock || this.closed) return;
    const len = data.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.allocUnsafe(6);
      header[0] = 0x80 | OP.BINARY;
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(8);
      header[0] = 0x80 | OP.BINARY;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(14);
      header[0] = 0x80 | OP.BINARY;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const maskOffset = header.length - 4;
    const mask = crypto.randomBytes(4);
    mask.copy(header, maskOffset);
    const payload = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) payload[i] = data[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([header, payload]));
  }

  close(code = 1000): void {
    if (!this.sock || this.closed) return;
    const payload = Buffer.allocUnsafe(6);
    payload[0] = 0x88;
    payload[1] = 0x80 | 2;
    payload.writeUInt16BE(code, 4);
    const mask = crypto.randomBytes(4);
    mask.copy(payload, 2);
    this.sock.write(payload);
    this.closed = true;
    setTimeout(() => this.sock?.destroy(), 50);
  }

  private onData(chunk: Buffer): void {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    while (this.parseFrame()) {
      /* 继续 */
    }
  }

  private parseFrame(): boolean {
    const buf = this.pending;
    if (buf.length < 2) return false;
    const b0 = buf[0];
    const b1 = buf[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < 4) return false;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) return false;
      len = Number(buf.readBigUInt64BE(2));
      offset = 10;
    }
    let mask: Buffer | null = null;
    if (masked) {
      if (buf.length < offset + 4) return false;
      mask = buf.subarray(offset, offset + 4);
      offset += 4;
    }
    if (buf.length < offset + len) return false;
    let payload = buf.subarray(offset, offset + len);
    if (mask) {
      const copy = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) copy[i] = payload[i] ^ mask[i & 3];
      payload = copy;
    }
    this.pending = buf.subarray(offset + len);

    if (opcode === OP.PING) {
      const pong = Buffer.allocUnsafe(6);
      pong[0] = 0x8a;
      pong[1] = 0x80 | Math.min(125, payload.length);
      const m = crypto.randomBytes(4);
      m.copy(pong, 2);
      for (let i = 0; i < Math.min(125, payload.length); i++) pong[6 + i] = payload[i] ^ m[i & 3];
      this.sock?.write(pong.subarray(0, 6 + Math.min(125, payload.length)));
      return this.pending.length >= 2;
    }
    if (opcode === OP.CLOSE) {
      this.closed = true;
      this.emit('close');
      this.sock?.destroy();
      return false;
    }
    if (opcode === OP.CONT) {
      this.fragments.push(payload);
      this.fragmentTotal += payload.length;
    } else {
      this.fragmentOpcode = opcode;
      this.fragments = [payload];
      this.fragmentTotal = payload.length;
    }
    if (!fin) return this.pending.length >= 2;
    const full = this.fragments.length === 1 ? this.fragments[0] : Buffer.concat(this.fragments, this.fragmentTotal);
    const op = this.fragmentOpcode;
    this.fragments = [];
    this.fragmentTotal = 0;
    if (op === OP.BINARY) this.emit('message', full);
    else if (op === OP.TEXT) this.emit('text', full.toString('utf8'));
    return this.pending.length >= 2;
  }
}
