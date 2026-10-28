/**
 * 零依赖 WebSocket 服务端实现（RFC6455）。
 *
 * 客户端 egret.WebSocket 走的是标准浏览器 WebSocket 协议，因此这里实现完整的:
 *   - HTTP Upgrade 握手 (Sec-WebSocket-Accept)
 *   - 二进制/文本帧、分片帧 (continuation)
 *   - 客户端掩码解码、服务端不掩码
 *   - ping/pong/close 控制帧
 *
 * 之所以不用 npm 的 ws 包: 该环境无法访问 npm registry，服务端必须零外部依赖。
 */
import crypto from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createLogger } from '../core/log.ts';
import { ByteQueue } from './byteQueue.ts';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// Shared upper bound for transport messages and the game packet carried inside them.
export const MAX_FRAME_SIZE = 16 * 1024 * 1024;

const OP = {
  CONT: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
} as const;

export class WebSocketConnection extends EventEmitter {
  readonly id: string;
  socket: Duplex;
  remoteAddress: string;
  closed = false;

  private log = createLogger('ws');
  private pending = new ByteQueue();
  private fragments: Buffer[] = [];
  private fragmentOpcode = 0;
  private fragmentTotal = 0;
  private closeEmitted = false;

  constructor(socket: Duplex, remote: string) {
    super();
    this.socket = socket;
    this.remoteAddress = remote;
    this.id = crypto.randomBytes(6).toString('hex');

    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('close', () => this.finish());
    /**
     * ★ 连接级 socket 错误（`ECONNRESET` 等）**不要 `emit('error')`**。
     *
     *   EventEmitter 的约定是「`error` 事件没有监听者就抛出」→ 变成进程级
     *   `uncaughtException`，日志里刷一堆
     *   `[boot] 未捕获异常: Error: read ECONNRESET`。
     *   而玩家刷新页面 / 切网络本来就会触发 ECONNRESET，属于**正常现象**。
     *
     *   这里就地收掉：通知一下订阅者（如果有人在听），然后关连接。
     */
    socket.on('error', (err: Error) => {
      /** 只有真的有人在监听时才 emit，避免变成 uncaughtException */
      if (this.listenerCount('error') > 0) this.emit('error', err);
      this.finish();
    });
    socket.setNoDelay(true);
  }

  /** 发送二进制帧 */
  sendBinary(data: Buffer): void {
    this.sendFrame(OP.BINARY, data);
  }

  sendText(text: string): void {
    this.sendFrame(OP.TEXT, Buffer.from(text, 'utf8'));
  }

  ping(payload: Buffer = Buffer.alloc(0)): void {
    this.sendFrame(OP.PING, payload);
  }

  pong(payload: Buffer = Buffer.alloc(0)): void {
    this.sendFrame(OP.PONG, payload);
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    const reasonBuf = Buffer.from(reason, 'utf8');
    const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    this.sendFrame(OP.CLOSE, payload);
    this.closed = true;
    this.clearReceiveBuffer();
    // 给对端一点时间收到 close 帧
    setTimeout(() => {
      try {
        this.socket.end();
      } catch {
        /* ignore */
      }
      setTimeout(() => {
        try {
          this.socket.destroy();
        } catch {
          /* ignore */
        }
      }, 200);
    }, 20);
  }

  destroy(): void {
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {
      /* ignore */
    }
    this.finish();
  }

  private finish(): void {
    if (this.closeEmitted) return;
    this.closeEmitted = true;
    this.closed = true;
    this.clearReceiveBuffer();
    this.emit('close');
  }

  private clearReceiveBuffer(): void {
    this.pending.clear();
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.fragmentTotal = 0;
  }

  private sendFrame(opcode: number, payload: Buffer): void {
    if (this.socket.destroyed) return;
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (e) {
      this.log.warn(`发送失败 ${this.id}: ${(e as Error).message}`);
      this.finish();
    }
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    this.pending.append(chunk);
    try {
      while (!this.closed && this.parseFrame()) {
        /* 继续解析 */
      }
    } catch (e) {
      this.log.warn(`帧解析失败 ${this.id}: ${(e as Error).message}`);
      this.close(1002, 'protocol error');
    }
  }

  /** 解析一帧，返回是否还需要继续解析 */
  private parseFrame(): boolean {
    const buf = this.pending.peek(Math.min(this.pending.length, 14));
    if (buf.length < 2) return false;

    const b0 = buf[0];
    const b1 = buf[1];
    const fin = (b0 & 0x80) !== 0;
    const rsv = b0 & 0x70;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;

    if (rsv !== 0) throw new Error('RSV 位非零');

    if (len === 126) {
      if (buf.length < offset + 2) return false;
      len = buf.readUInt16BE(offset);
      offset += 2;
    } else if (len === 127) {
      if (buf.length < offset + 8) return false;
      const big = buf.readBigUInt64BE(offset);
      if (big > BigInt(MAX_FRAME_SIZE)) throw new Error(`帧过大: ${big}`);
      len = Number(big);
      offset += 8;
    }
    if (len > MAX_FRAME_SIZE) throw new Error(`帧过大: ${len}`);

    let maskKey: Buffer | null = null;
    if (masked) {
      if (buf.length < offset + 4) return false;
      maskKey = buf.subarray(offset, offset + 4);
      offset += 4;
    }

    if (this.pending.length < offset + len) return false;

    this.pending.discard(offset);
    let payload = this.pending.read(len);
    if (maskKey) {
      // 复制一份再解码，避免污染待处理缓冲
      const copy = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) copy[i] = payload[i] ^ maskKey[i & 3];
      payload = copy;
    }
    this.handleFrame(opcode, fin, payload);
    return this.pending.length >= 2;
  }

  private handleFrame(opcode: number, fin: boolean, payload: Buffer): void {
    switch (opcode) {
      case OP.PING:
        this.pong(payload);
        this.emit('ping');
        return;
      case OP.PONG:
        this.emit('pong');
        return;
      case OP.CLOSE: {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        this.emit('closeFrame', code);
        this.closed = true;
        this.clearReceiveBuffer();
        this.sendFrame(OP.CLOSE, payload.subarray(0, Math.min(2, payload.length)));
        setTimeout(() => this.destroy(), 10);
        return;
      }
      case OP.CONT:
      case OP.TEXT:
      case OP.BINARY: {
        if (opcode !== OP.CONT) {
          this.fragmentOpcode = opcode;
          this.fragments = [];
          this.fragmentTotal = 0;
        } else if (this.fragmentOpcode === 0 && this.fragments.length === 0) {
          throw new Error('孤立的 continuation 帧');
        }
        this.fragmentTotal += payload.length;
        if (this.fragmentTotal > MAX_FRAME_SIZE) throw new Error('分片消息过大');
        // Empty continuation frames are legal, but retaining each one bypasses the byte cap.
        // fragmentOpcode already records the open message, including an entirely empty one.
        if (payload.length > 0) this.fragments.push(payload);
        if (!fin) return;
        const full = this.fragments.length === 1 ? this.fragments[0] : Buffer.concat(this.fragments, this.fragmentTotal);
        const op = this.fragmentOpcode;
        this.fragments = [];
        this.fragmentOpcode = 0;
        this.fragmentTotal = 0;
        if (op === OP.BINARY) this.emit('message', full);
        else this.emit('text', full.toString('utf8'));
        return;
      }
      default:
        throw new Error(`未知 opcode: ${opcode}`);
    }
  }
}

export interface WebSocketServerOptions {
  server?: http.Server;
  path?: string;
  /** 握手校验，返回 false 则拒绝连接 */
  verifyClient?: (req: http.IncomingMessage) => boolean;
}

export class WebSocketServer extends EventEmitter {
  private log = createLogger('ws-server');
  private httpServer: http.Server;
  private ownsServer: boolean;
  private path: string;
  private verifyClient?: (req: http.IncomingMessage) => boolean;
  readonly connections = new Set<WebSocketConnection>();

  constructor(opts: WebSocketServerOptions = {}) {
    super();
    this.path = opts.path ?? '/';
    this.verifyClient = opts.verifyClient;
    if (opts.server) {
      this.httpServer = opts.server;
      this.ownsServer = false;
    } else {
      this.httpServer = http.createServer((_req, res) => {
        res.writeHead(426, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('请使用 WebSocket 连接');
      });
      this.ownsServer = true;
    }
    this.httpServer.on('upgrade', (req, socket, head) => this.onUpgrade(req, socket as Duplex, head));
  }

  listen(port: number, host = '0.0.0.0', cb?: () => void): void {
    this.httpServer.listen(port, host, cb);
  }

  address(): { port: number; address: string } | null {
    const a = this.httpServer.address();
    if (!a || typeof a === 'string') return null;
    return { port: a.port, address: a.address };
  }

  close(cb?: () => void): void {
    for (const c of this.connections) c.destroy();
    this.connections.clear();
    if (this.ownsServer) this.httpServer.close(cb);
    else if (cb) cb();
  }

  private onUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers.upgrade ?? '').toLowerCase();
    if (upgrade !== 'websocket' || typeof key !== 'string') {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    if (this.path !== '/' && this.path !== '*') {
      const url = req.url ?? '/';
      if (!url.startsWith(this.path)) {
        socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
        return;
      }
    }
    if (this.verifyClient && !this.verifyClient(req)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }

    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
    ];
    const proto = req.headers['sec-websocket-protocol'];
    if (typeof proto === 'string' && proto.length > 0) {
      headers.push(`Sec-WebSocket-Protocol: ${proto.split(',')[0].trim()}`);
    }
    socket.write(headers.join('\r\n') + '\r\n\r\n');

    const remote = `${req.socket.remoteAddress ?? '?'}:${req.socket.remotePort ?? 0}`;
    const conn = new WebSocketConnection(socket, remote);
    this.connections.add(conn);
    conn.on('close', () => this.connections.delete(conn));
    if (head && head.length > 0) socket.unshift(head);
    this.log.debug(`新连接 ${conn.id} 来自 ${remote}`);
    this.emit('connection', conn, req);
  }
}
