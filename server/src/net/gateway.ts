/**
 * 网关: 负责帧解析、协议分发、心跳、限流、超时踢线。
 * 业务逻辑全部通过 HandlerRegistry 以插件形式接入。
 */
import { EventEmitter } from 'node:events';
import type { ServerConfig } from '../core/config.ts';
import type { ProtocolRegistry } from './protocol.ts';
import type { WebSocketConnection } from './wsServer.ts';
import { MAX_FRAME_SIZE, WebSocketServer } from './wsServer.ts';
import { ByteReader, FRAME_HEADER_SIZE, decode, encodeFrame, makeDefaultResponse } from './codec.ts';
import { createLogger } from '../core/log.ts';
import { ByteQueue } from './byteQueue.ts';

export interface GatewayContext {
  cmd: number;
  data: Record<string, unknown>;
  conn: WebSocketConnection;
  /** 发送一条 recv 协议（服务端 -> 客户端） */
  reply(cmd: number, data?: Record<string, unknown>): void;
  /** 当前连接绑定会话（由业务层设置） */
  session: unknown;
}

export type GatewayHandler = (ctx: GatewayContext) => void | Promise<void>;

export interface HandlerRegistry {
  get(cmd: number): GatewayHandler | undefined;
  set(cmd: number, handler: GatewayHandler): void;
  has(cmd: number): boolean;
  readonly size: number;
}

export function createRegistry(): HandlerRegistry {
  const map = new Map<number, GatewayHandler>();
  return {
    get: (c) => map.get(c),
    set: (c, h) => {
      if (!Number.isInteger(c) || c <= 0 || c > 0xffff) throw new Error(`Invalid protocol number: ${c}`);
      if (typeof h !== 'function') throw new Error(`Invalid protocol handler: ${c}`);
      if (map.has(c)) throw new Error(`Duplicate protocol handler: ${c}`);
      map.set(c, h);
    },
    has: (c) => map.has(c),
    get size() {
      return map.size;
    },
  };
}

interface ConnState {
  conn: WebSocketConnection;
  buffer: ByteQueue;
  lastActive: number;
  framesThisSecond: number;
  secondStart: number;
  dropped: boolean;
}

export interface GatewayOptions {
  config: ServerConfig;
  protocol: ProtocolRegistry;
  registry: HandlerRegistry;
  /** 连接建立/关闭回调，用于绑定会话 */
  onConnection?: (conn: WebSocketConnection) => void;
  onClose?: (conn: WebSocketConnection) => void;
  onSessionTick?: (session: unknown, now: number) => void;
}

export class Gateway extends EventEmitter {
  readonly ws: WebSocketServer;
  private log = createLogger('gateway');
  private states = new Map<string, ConnState>();
  private timer: NodeJS.Timeout | null = null;

  private opts: GatewayOptions;

  constructor(opts: GatewayOptions) {
    super();
    this.opts = opts;
    this.ws = new WebSocketServer({ path: '/', verifyClient: () => true });
    this.ws.on('connection', (conn: WebSocketConnection) => this.onConnection(conn));
  }

  listen(port: number, host: string, cb?: () => void): void {
    this.ws.listen(port, host, () => {
      this.timer = setInterval(() => this.tick(), 1000);
      cb?.();
    });
  }

  close(cb?: () => void): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ws.close(cb);
  }

  get connectionCount(): number {
    return this.states.size;
  }

  /** 主动向某连接推包 */
  pushTo(conn: WebSocketConnection, cmd: number, data: Record<string, unknown> = {}): void {
    this.sendFrame(conn, cmd, data);
  }

  private onConnection(conn: WebSocketConnection): void {
    this.states.set(conn.id, {
      conn,
      buffer: new ByteQueue(),
      lastActive: Date.now(),
      framesThisSecond: 0,
      secondStart: Date.now(),
      dropped: false,
    });

    conn.on('message', (data: Buffer) => this.onMessage(conn, data));
    conn.on('ping', () => {
      const st = this.states.get(conn.id);
      if (st) st.lastActive = Date.now();
    });
    conn.on('pong', () => {
      const st = this.states.get(conn.id);
      if (st) st.lastActive = Date.now();
    });
    conn.on('close', () => {
      this.states.delete(conn.id);
      this.opts.onClose?.(conn);
      this.emit('disconnect', conn);
    });

    this.opts.onConnection?.(conn);
    this.emit('connect', conn);
    this.log.debug(`连接建立 ${conn.id} (当前 ${this.states.size})`);
  }

  private onMessage(conn: WebSocketConnection, chunk: Buffer): void {
    const st = this.states.get(conn.id);
    if (!st || st.dropped || conn.closed) return;
    st.lastActive = Date.now();

    const now = Date.now();
    if (now - st.secondStart >= 1000) {
      st.secondStart = now;
      st.framesThisSecond = 0;
    }
    st.buffer.append(chunk);

    while (!conn.closed && st.buffer.length >= FRAME_HEADER_SIZE) {
      const header = st.buffer.peek(FRAME_HEADER_SIZE);
      const total = header.readUInt32LE(0);
      if (total < 2) {
        this.log.warn(`非法帧长度 ${total}，断开 ${conn.id}`);
        this.dropConnection(st, 1002, 'bad frame length');
        return;
      }
      // A packet can span WebSocket messages, so the outer message cap alone is insufficient.
      // total includes the command's 2 bytes, but excludes the 4-byte length prefix.
      if (total > MAX_FRAME_SIZE - 4) {
        this.log.warn(`协议帧过大 ${total + 4}，断开 ${conn.id}`);
        this.dropConnection(st, 1009, 'game frame too large');
        return;
      }
      const bodyLen = total - 2;
      if (st.buffer.length < FRAME_HEADER_SIZE + bodyLen) return; // 半包，等下一片
      const cmd = header.readUInt16LE(4);
      st.buffer.discard(FRAME_HEADER_SIZE);
      st.framesThisSecond++;

      if (this.opts.config.maxFramesPerSecond > 0 && st.framesThisSecond > this.opts.config.maxFramesPerSecond) {
        // Count complete game packets, not WebSocket fragments; avoid decoding/copying dropped bodies.
        st.buffer.discard(bodyLen);
        if (st.framesThisSecond === this.opts.config.maxFramesPerSecond + 1) {
          this.log.warn(`连接 ${conn.id} 发包超过 ${this.opts.config.maxFramesPerSecond}/s，本窗口后续帧将丢弃`);
        }
        continue;
      }

      const body = st.buffer.read(bodyLen);
      void this.dispatch(conn, cmd, body);
    }
    if (conn.closed) { st.dropped = true; st.buffer.clear(); }
  }

  private dropConnection(st: ConnState, code: number, reason: string): void {
    st.dropped = true;
    st.buffer.clear();
    st.conn.close(code, reason);
  }

  private async dispatch(conn: WebSocketConnection, cmd: number, body: Buffer): Promise<void> {
    const proto = this.opts.protocol;
    const schema = proto.sendSchema(cmd);
    if (!schema) {
      this.log.warn(`未知协议号 ${cmd} (${proto.name(cmd)})，来自 ${conn.id}，忽略`);
      return;
    }

    let data: Record<string, unknown> | null;
    try {
      data = decode(schema, new ByteReader(body));
    } catch (e) {
      this.log.warn(`协议 ${cmd} 解码失败: ${(e as Error).message}`);
      return;
    }
    if (data === null) {
      this.log.warn(`协议 ${cmd} 解码不完整，忽略`);
      return;
    }

    const handler = this.opts.registry.get(cmd);
    const session = this.getSession(conn);
    const ctx: GatewayContext = {
      cmd,
      data,
      conn,
      session,
      reply: (rcmd: number, rdata: Record<string, unknown> = {}) => this.sendFrame(conn, rcmd, rdata),
    };

    // 协议追踪: debug 级别下打出「客户端发了什么 / 是实现了还是走的默认兜底」
    this.log.debug(`← ${cmd} ${proto.name(cmd)} ${handler ? '[已实现]' : '[默认兜底]'} ${summarize(data)}`);

    /**
     * TODO(临时诊断，定位完删除):
     * 用户报「点头像改名不行」「武将融合不行」—— 服务端都有实现（`S12071` / 疑似 2001x），
     * 但客户端可能发的是**别的协议号**。这里只记**动作类**协议
     * （`12xxx` 角色 / `20xxx` 武将 / `15xxx` 融合 / `18xxx` 军团），
     * **排除** `10xxx` 心跳与 `19xxx` 活动轮询，避免刷屏。
     *
     * ⚠️ 2026-10-02 调整：**未注册的协议一律记录**（原来只记 `^1[258]|^20`，
     *    所以 `10413` 这类会被漏掉，排查"军团发布招募"时看不到真正的协议号）。
     */
    if (!handler) {
      this.log.info(`[诊断] ← S${cmd} ★未注册 ${summarize(data)}`);
    } else if (/^1[258]|^20/.test(String(cmd))) {
      this.log.info(`[诊断] ← S${cmd} ${proto.name(cmd)} [已实现] ${summarize(data)}`);
    }

    try {
      if (handler) {
        await handler(ctx);
      } else if (this.opts.config.defaultReply && proto.recvSchema(cmd)) {
        // 未实现协议: 回一条安全默认包，避免客户端一直等待
        this.sendFrame(conn, cmd, makeDefaultResponse(proto.recvSchema(cmd)!));
        this.log.debug(`协议 ${cmd} (${proto.name(cmd)}) 无实现，已回默认包`);
      }
    } catch (e) {
      this.log.error(`协议 ${cmd} (${proto.name(cmd)}) 处理异常: ${(e as Error).stack ?? e}`);
    }
  }

  /** 编码并发送一帧（自动补齐缺省字段） */
  sendFrame(conn: WebSocketConnection, cmd: number, data: Record<string, unknown>): void {
    const schema = this.opts.protocol.recvSchema(cmd);
    if (!schema) {
      this.log.warn(`尝试下发未定义的协议 ${cmd} (${this.opts.protocol.name(cmd)})，已忽略`);
      return;
    }
    const missing: string[] = [];
    let frame: Buffer;
    try {
      frame = encodeFrame(cmd, schema, data, {
        fillDefaults: true,
        onMissing: (p) => missing.push(p),
      });
    } catch (e) {
      this.log.error(`协议 ${cmd} 编码失败: ${(e as Error).message}`);
      return;
    }
    if (missing.length > 0) {
      // 补默认值意味着协议字段没填对，这类问题会让客户端拿到一串 0 且极难排查，所以用 warn
      this.log.warn(`协议 ${cmd} (${this.opts.protocol.name(cmd)}) 补齐了 ${missing.length} 个字段: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ' …' : ''}`);
    }
    conn.sendBinary(frame);
  }

  private sessionMap = new WeakMap<WebSocketConnection, unknown>();

  bindSession(conn: WebSocketConnection, session: unknown): void {
    this.sessionMap.set(conn, session);
  }

  getSession(conn: WebSocketConnection): unknown {
    return this.sessionMap.get(conn);
  }

  private tick(): void {
    const now = Date.now();
    for (const st of this.states.values()) {
      if (now - st.lastActive > this.opts.config.heartbeatTimeoutMs) {
        this.log.info(`连接 ${st.conn.id} 心跳超时，断开`);
        st.conn.close(1001, 'heartbeat timeout');
      } else {
        this.opts.onSessionTick?.(this.getSession(st.conn), now);
      }
    }
  }
}

/** 把协议体压成一行短摘要，便于日志排查 */
function summarize(data: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined) continue;
    let s: string;
    if (/^(ticket|sign|password|token|secret)$/i.test(k)) s = '<redacted>';
    else if (Array.isArray(v)) s = `[${v.length}]`;
    else if (typeof v === 'bigint') s = v.toString();
    else if (Buffer.isBuffer(v)) s = `<${v.length}B>`;
    else if (typeof v === 'object') s = '{..}';
    else s = String(v);
    if (s.length > 40) s = s.slice(0, 40) + '…';
    parts.push(`${k}=${s}`);
    if (parts.length >= 6) break;
  }
  return parts.join(' ');
}
