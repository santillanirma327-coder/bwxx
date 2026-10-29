/** 会话: 一条 WebSocket 连接上的登录状态机 */
import type { WebSocketConnection } from '../net/wsServer.ts';
import type { Gateway } from '../net/gateway.ts';
import type { AccountRow, RoleRow } from '../db/repo.ts';
import type { Player } from './player.ts';
import type { World } from './world.ts';
import { settleOnlineGift } from './modules/olgift.ts';
import type {TicketPrincipal} from './services/accessPolicy.ts';

export const SessionState = {
  connected: 0,
  logged: 1,
  inGame: 2,
} as const;

export type SessionStateValue = (typeof SessionState)[keyof typeof SessionState];

export class Session {
  readonly id: string;
  readonly conn: WebSocketConnection;
  readonly openedAt = Date.now();
  state: SessionStateValue = SessionState.connected;
  account: AccountRow | null = null;
  authPrincipal: Readonly<TicketPrincipal> | null = null;
  player: Player | null = null;
  clientVer = '';
  lastHeartbeat = Date.now();
  lastUserActivityAt = Date.now();
  private idleExpired = false;
  /** 重连标记: 10007 走的是重连分支 */
  reconnecting = false;
  /** Invalidates unfinished initial pushes after re-entry, switching or logout. */
  entryGeneration = 0;
  private closed = false;

  private gateway: Gateway;
  /** 所属世界（业务模块通过它取配置表/存档/在线列表） */
  readonly world: World;

  constructor(conn: WebSocketConnection, gateway: Gateway, world: World) {
    this.id = conn.id;
    this.conn = conn;
    this.gateway = gateway;
    this.world = world;
  }

  get remote(): string {
    return this.conn.remoteAddress;
  }

  get rid(): number {
    return this.player?.row.rid ?? 0;
  }

  get role(): RoleRow | null {
    return this.player?.row ?? null;
  }

  send(cmd: number, data: Record<string, unknown> = {}): void {
    if (this.closed) return;
    this.gateway.sendFrame(this.conn, cmd, data);
  }

  /** 踢下线: 先下发 12021（客户端会弹「账号在别处登录」），再断开 */
  kick(msg: string, type = 1): void {
    try {
      this.send(12021, { code: msg, type });
    } catch {
      /* ignore */
    }
    setTimeout(() => this.close(), 200);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.conn.close(1000, 'server close');
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get acceptsCommands(): boolean { return !this.closed && !this.idleExpired; }

  noteUserActivity(now = Date.now()): void {
    if (this.acceptsCommands && this.player && this.state === SessionState.inGame)
      this.lastUserActivityAt = now;
  }

  /** Real wall time only: neither heartbeats nor GM game-clock changes renew it. */
  expireIfIdle(now = Date.now()): boolean {
    const timeout = this.world.deps.config.idleTimeoutMs ?? 300000;
    if (!this.acceptsCommands || !this.player || this.state !== SessionState.inGame || timeout <= 0 || now - this.lastUserActivityAt < timeout) return false;
    this.idleExpired = true;
    this.kick('长时间未操作，已自动下线，请重新登录', 1);
    // Detach now so frames received during the native disconnect notice cannot
    // spend resources. Failed saves remain in World's normal retry queue.
    this.cleanup();
    return true;
  }

  /** 登出清理: 落盘 + 从在线表移除 */
  cleanup(): void {
    this.entryGeneration += 1;
    const p = this.player;
    if (p) {
      try {
        settleOnlineGift(p, this.world.now(), true);
        if (!p.flush(true)) this.world.retainUnsavedPlayer(p);
      } catch {
        this.world.retainUnsavedPlayer(p);
      }
      this.world.removeOnline(this);
      this.player = null;
    }
    this.state = SessionState.connected;
  }
}
